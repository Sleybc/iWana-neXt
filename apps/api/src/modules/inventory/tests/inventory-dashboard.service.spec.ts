import { DataSource } from 'typeorm';
import { InventoryDashboardService } from '../services/inventory-dashboard.service';

jest.mock('@iwana/db', () => ({
  InventoryCategory: class InventoryCategory {},
  InventoryItem: class InventoryItem {},
  SerializedAsset: class SerializedAsset {},
  StockBalance: class StockBalance {},
  StockLocation: class StockLocation {},
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({
      tenantId: 'tenant-001',
      schemaName: 'tenant_001',
    }),
  },
  runInTenantSchema: jest.fn(),
}));

import {
  InventoryCategory,
  InventoryItem,
  SerializedAsset,
  StockBalance,
  StockLocation,
  runInTenantSchema,
} from '@iwana/db';

/** Las dos consultas agregadas de `stockIndicators`, en el orden en que se piden. */
function indicatorsQuery() {
  return jest
    .fn()
    .mockResolvedValueOnce([{ products: 3, productsWithStock: 2, belowMinimum: 1, outOfStock: 1 }])
    .mockResolvedValueOnce([{ serializedInWarehouses: 4, serializedWithTechnicians: 5 }]);
}

describe('InventoryDashboardService', () => {
  const runInTenantSchemaMock = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('calcula estimatedTotalValue priorizando averageCost (D-F4-8)', async () => {
    const items = [
      {
        id: 'item-001',
        categoryId: 'cat-001',
        averageCost: '12.00',
        lastPurchaseCost: '10.00',
        standardCost: '8.00',
        baseCost: '5.00',
      },
      {
        id: 'item-002',
        categoryId: 'cat-002',
        averageCost: '0.00',
        lastPurchaseCost: null,
        standardCost: null as unknown as string,
        baseCost: '4.00',
      },
      {
        id: 'item-003',
        categoryId: 'cat-002',
        averageCost: '0.00',
        lastPurchaseCost: null,
        standardCost: '0.00',
        baseCost: '9.00',
      },
    ];
    const categories = [
      { id: 'cat-001', codePrefix: 'CAB', name: 'Cables' },
      { id: 'cat-002', codePrefix: 'ONU', name: 'ONUs' },
    ];
    const balances = [
      { itemId: 'item-001', locationId: 'loc-001', quantityOnHand: '3.00' },
      { itemId: 'item-002', locationId: 'loc-001', quantityOnHand: '2.00' },
      { itemId: 'item-003', locationId: 'loc-001', quantityOnHand: '1.00' },
    ];
    const locations = [{ id: 'loc-001', code: 'BC', name: 'Bodega central' }];

    const manager = {
      query: indicatorsQuery(),
      find: jest.fn().mockImplementation((entity: unknown) => {
        if (entity === InventoryItem) {
          return Promise.resolve(items);
        }

        if (entity === StockLocation) {
          return Promise.resolve(locations);
        }

        if (entity === SerializedAsset) {
          return Promise.resolve([]);
        }

        if (entity === StockBalance) {
          return Promise.resolve(balances);
        }

        if (entity === InventoryCategory) {
          return Promise.resolve(categories);
        }

        return Promise.resolve([]);
      }),
    };

    runInTenantSchemaMock.mockImplementation(async (_ds, _schema, work) =>
      work({ manager } as never),
    );

    const service = new InventoryDashboardService({} as DataSource);
    const summary = await service.getSummary(true);

    // item-001: 3 * 12 = 36 (averageCost); item-002: 2 * 4 = 8 (cae a baseCost);
    // item-003: 1 * 9 = 9 (avg/standard en 0 → baseCost; semántica || D-F4-8)
    expect(summary.estimatedTotalValue).toBe(53);
    expect(summary.totalOnHand).toBe(6);
    expect(summary.balancesByCategory).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          categoryId: 'cat-001',
          totalOnHand: 3,
          estimatedValue: 36,
        }),
        expect.objectContaining({
          categoryId: 'cat-002',
          totalOnHand: 3,
          estimatedValue: 17,
        }),
      ]),
    );
  });

  it('mantiene campos existentes del summary', async () => {
    const manager = {
      query: indicatorsQuery(),
      find: jest.fn().mockResolvedValue([]),
    };

    runInTenantSchemaMock.mockImplementation(async (_ds, _schema, work) =>
      work({ manager } as never),
    );

    const service = new InventoryDashboardService({} as DataSource);
    const summary = await service.getSummary(true);

    expect(summary).toMatchObject({
      itemsCount: 0,
      locationsCount: 0,
      serializedAssetsCount: 0,
      balancesCount: 0,
      totalOnHand: 0,
      estimatedTotalValue: 0,
      balancesByLocation: [],
      balancesByCategory: [],
      serializedAssetsByStatus: [],
      serializedAssetsByResponsibleType: [],
      stockIndicators: {
        products: 3,
        productsWithStock: 2,
        belowMinimum: 1,
        outOfStock: 1,
        serializedInWarehouses: 4,
        serializedWithTechnicians: 5,
      },
    });
  });
});
