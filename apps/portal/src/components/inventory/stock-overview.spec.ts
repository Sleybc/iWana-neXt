import {
  InventoryItemCategory,
  InventoryItemKind,
  InventoryItemStatus,
  InventoryTrackingMode,
} from '@iwana/shared';
import type { InventoryItemRecord } from '@/lib/api-client';
import { isStockAdjustableItem } from './stock-overview';

function makeItem(overrides: Partial<InventoryItemRecord> = {}): InventoryItemRecord {
  return {
    id: 'item-001',
    tenantId: 'tenant-001',
    sku: 'CAB-01',
    name: 'Cable UTP',
    description: null,
    brand: null,
    model: null,
    itemKind: InventoryItemKind.STOCK,
    category: InventoryItemCategory.OTHER,
    categoryId: 'cat-001',
    categoryName: 'Otros',
    categoryCode: 'OTH',
    trackingMode: InventoryTrackingMode.CONSUMABLE,
    unitOfMeasure: 'UND',
    baseCost: '0',
    minimumStock: '5',
    purchasable: true,
    inventoryControlled: true,
    assetControlled: false,
    preferredSupplierRefId: null,
    supplierSku: null,
    purchaseUnitOfMeasure: null,
    purchaseToBaseUomFactor: null,
    standardCost: '0',
    lastPurchaseCost: null,
    averageCost: '0',
    reorderPoint: '10',
    targetStock: '20',
    minimumOrderQty: '1',
    orderMultiple: null,
    leadTimeDays: null,
    usefulLifeMonths: null,
    commercialReferenceId: null,
    status: InventoryItemStatus.ACTIVE,
    barcode: null,
    barcodeType: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('stock-overview', () => {
  it('marca serializados como no ajustables', () => {
    expect(isStockAdjustableItem(makeItem())).toBe(true);
    expect(
      isStockAdjustableItem(
        makeItem({
          itemKind: InventoryItemKind.SERIALIZED,
          trackingMode: InventoryTrackingMode.SERIALIZED,
        }),
      ),
    ).toBe(false);
  });
});
