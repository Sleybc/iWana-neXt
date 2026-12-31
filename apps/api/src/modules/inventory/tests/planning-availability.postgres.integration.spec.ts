/**
 * Disponible de planeación (ADR-055, enmienda 1.1) contra PostgreSQL real.
 *
 * Ejecutar (la base debe ser desechable):
 *   DB_NAME=test IWANA_DB_INTEGRATION_AVAILABLE=true pnpm --filter @iwana/api test:integration -- --runTestsByPath src/modules/inventory/tests/planning-availability.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import {
  InventoryCategory,
  InventoryItem,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseRequestLine,
  SerializedAsset,
  StockBalance,
  StockLocation,
  StockMovement,
  StockMovementLine,
  TenantContext,
  dataSourceOptions,
  runInTenantSchema,
} from '@iwana/db';
import {
  InventoryItemCategory,
  InventoryItemKind,
  InventoryItemStatus,
  InventoryResponsibleType,
  InventoryTrackingMode,
  SerializedAssetStatus,
  StockBalanceCondition,
  StockLocationStatus,
  StockLocationType,
  UserRole,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { ListStockOverviewQuerySchema } from '../dto/stock-overview.dto';
import { INVENTORY_EVENTS } from '../events/inventory.events';
import { InventoryDomainEventPublisher } from '../services/inventory-domain-event-publisher.service';
import { InventoryItemService } from '../services/inventory-item.service';
import { ReplenishmentService } from '../services/replenishment.service';
import { StockBalanceService } from '../services/stock-balance.service';
import { InventoryDashboardService } from '../services/inventory-dashboard.service';
import { StockLedgerService } from '../services/stock-ledger.service';
import { StockOverviewService } from '../services/stock-overview.service';
import { mobileUnitConfirmationsForTest } from './helpers/mobile-unit-confirmations.fixture';

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';

const tenant = () => {
  const id = randomUUID();
  return {
    tenantId: id,
    schemaName: ephemeralSchemaName('tenant_inv_planning_'),
    slug: `inv-planning-${id.slice(0, 8)}`,
  };
};
const tenantA = tenant();
const tenantB = tenant();
/** Filas de otra empresa dentro del schema de A, sobre el mismo producto. */
const strayTenantId = randomUUID();

const LOCATIONS = {
  main: StockLocationType.MAIN_WAREHOUSE,
  tech: StockLocationType.MOBILE_TECHNICIAN,
  site: StockLocationType.CUSTOMER_SITE,
  quarantine: StockLocationType.QUARANTINE,
  repair: StockLocationType.REPAIR,
  scrap: StockLocationType.SCRAP,
  internal: StockLocationType.INTERNAL_CONSUMPTION,
} as const;
type LocationKey = keyof typeof LOCATIONS;

/** [ubicación, existencia, reservado, condición] */
type Balance = [LocationKey, number, number, StockBalanceCondition?];
const BALANCES: Balance[] = [
  ['main', 20, 3],
  ['main', 8, 0, StockBalanceCondition.DAMAGED],
  ['tech', 2, 0],
  ['site', 1, 0],
  ['quarantine', 4, 0],
  ['repair', 5, 1],
  ['scrap', 6, 0],
  ['internal', 7, 0],
];
// Existencia 53 = disponible 19 (17 en bodega + 2 en el técnico) + reservado 4 + no disponible 30.

(enabled ? describe : describe.skip)('disponible de planeación (DB real)', () => {
  let dataSource: DataSource;
  let overview: StockOverviewService;
  let catalog: InventoryItemService;
  let replenishment: ReplenishmentService;
  let publisher: InventoryDomainEventPublisher;
  let ledger: StockLedgerService;
  const emitter = new EventEmitter2();
  const stockLow: Array<{ level: string; available: number }> = [];
  const seeded = new Map<string, { itemId: string; locations: Record<LocationKey, string> }>();

  const asTenant = <T>(context: typeof tenantA, fn: () => Promise<T>) =>
    TenantContext.run(context as never, fn);

  async function seed(
    context: typeof tenantA,
    ownerId: string,
    balances: Balance[],
    itemId: string = randomUUID(),
  ) {
    const locations = Object.fromEntries(
      Object.keys(LOCATIONS).map((key) => [key, randomUUID()]),
    ) as Record<LocationKey, string>;
    const prefix = ownerId.slice(0, 3).toUpperCase();

    await runInTenantSchema(dataSource, context.schemaName, async (qr) => {
      const m = qr.manager;
      for (const [key, type] of Object.entries(LOCATIONS)) {
        await m.insert(StockLocation, {
          id: locations[key as LocationKey],
          tenantId: ownerId,
          code: `${prefix}-${key}`,
          name: `Ubicación ${key}`,
          type,
          status: StockLocationStatus.ACTIVE,
          responsibleRefId: randomUUID(),
        });
      }
      if (ownerId === context.tenantId) {
        const categoryId = randomUUID();
        await m.insert(InventoryCategory, {
          id: categoryId,
          tenantId: ownerId,
          code: `${prefix}CAT`,
          codePrefix: prefix,
          name: 'Conectores ópticos',
        });
        await m.insert(InventoryItem, {
          id: itemId,
          tenantId: ownerId,
          sku: `${prefix}-PLAN`,
          name: 'Producto planeado',
          category: InventoryItemCategory.CONSUMABLES,
          categoryId,
          itemKind: InventoryItemKind.STOCK,
          trackingMode: InventoryTrackingMode.CONSUMABLE,
          unitOfMeasure: 'UNIT',
          status: InventoryItemStatus.ACTIVE,
          purchasable: true,
          minimumStock: '0',
          reorderPoint: '25',
          targetStock: '40',
        });
      }
      for (const [key, onHand, reserved, condition] of balances) {
        await m.insert(StockBalance, {
          tenantId: ownerId,
          itemId,
          locationId: locations[key],
          condition: condition ?? StockBalanceCondition.NEW,
          quantityOnHand: String(onHand),
          quantityReserved: String(reserved),
        });
      }
    });

    return { itemId, locations };
  }

  const setMinimum = (context: typeof tenantA, minimum: number) =>
    runInTenantSchema(dataSource, context.schemaName, (qr) =>
      qr.manager.update(
        InventoryItem,
        { id: seeded.get(context.slug)!.itemId },
        { minimumStock: String(minimum) },
      ),
    );

  /** El Catálogo no devuelve la cifra: se acota con el mínimo del producto. */
  async function catalogFlags(context: typeof tenantA, minimum: number, location?: LocationKey) {
    await setMinimum(context, minimum);
    const { itemId, locations } = seeded.get(context.slug)!;
    const result = await catalog.list({
      belowMinimum: true,
      limit: 100,
      ...(location ? { stockLocationId: locations[location] } : {}),
    });
    return result.data.some((row) => row.id === itemId);
  }

  async function expectSameAvailable(context: typeof tenantA, available: number) {
    const { itemId } = seeded.get(context.slug)!;
    const fixed = available.toFixed(2);

    const rows = await overview.list(ListStockOverviewQuerySchema.parse({}));
    expect(rows.data.map((row) => row.available)).toEqual([fixed]);
    expect((await overview.getBreakdown(itemId)).available).toBe(fixed);

    const suggestions = await replenishment.listSuggestions();
    expect(suggestions.map((row) => row.available)).toEqual([fixed]);

    const snapshots = await runInTenantSchema(dataSource, context.schemaName, (qr) =>
      publisher.captureItemSnapshots(qr.manager, context.tenantId, [itemId]),
    );
    expect(snapshots.get(itemId)!.available).toBe(available);

    expect(await catalogFlags(context, available)).toBe(false);
    expect(await catalogFlags(context, available + 0.01)).toBe(true);
    await setMinimum(context, 0);
  }

  async function expectIdentity(context: typeof tenantA) {
    const { itemId } = seeded.get(context.slug)!;
    const [row] = (await overview.list(ListStockOverviewQuerySchema.parse({}))).data;
    const breakdown = await overview.getBreakdown(itemId);

    for (const entry of [row!, breakdown, ...breakdown.locations]) {
      expect(Number(entry.onHand)).toBe(
        Number(entry.available) + Number(entry.reserved) + Number(entry.unavailable),
      );
    }
    for (const key of ['onHand', 'reserved', 'available', 'unavailable'] as const) {
      expect(breakdown[key]).toBe(row![key]);
      expect(breakdown.locations.reduce((sum, l) => sum + Number(l[key]), 0)).toBe(
        Number(row![key]),
      );
    }
  }

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        InventoryCategory,
        InventoryItem,
        PurchaseOrder,
        PurchaseOrderLine,
        PurchaseRequestLine,
        SerializedAsset,
        StockBalance,
        StockLocation,
        StockMovement,
        StockMovementLine,
      ],
      synchronize: false,
      logging: false,
    });
    await dataSource.initialize();

    for (const context of [tenantA, tenantB]) {
      await dataSource.query(
        `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
         VALUES ($1, 'Planeación sintética', $2, $3, 'ACTIVE', 'planeacion@example.invalid')`,
        [context.tenantId, context.slug, context.schemaName],
      );
      await dataSource.query(`CREATE SCHEMA "${context.schemaName}"`);
      const tenantDataSource = createTenantDataSource(dataSource, context.schemaName, context.slug);
      await tenantDataSource.initialize();
      try {
        await applyTenantMigrationsInOrder(tenantDataSource);
      } finally {
        await tenantDataSource.destroy();
      }
    }

    const a = await seed(tenantA, tenantA.tenantId, BALANCES);
    seeded.set(tenantA.slug, a);
    await seed(
      tenantA,
      strayTenantId,
      [
        ['main', 500, 0],
        ['quarantine', 500, 0],
      ],
      a.itemId,
    );
    seeded.set(
      tenantB.slug,
      await seed(tenantB, tenantB.tenantId, [
        ['main', 3, 0],
        ['site', 9, 0],
      ]),
    );

    overview = new StockOverviewService(dataSource);
    catalog = new InventoryItemService(
      dataSource,
      emitter,
      { getSupplierSummariesBatch: jest.fn().mockResolvedValue(new Map()) } as never,
      {} as never,
      {} as never,
    );
    replenishment = new ReplenishmentService(dataSource, {
      getSupplierSummariesBatch: jest.fn().mockResolvedValue(new Map()),
    } as never);
    publisher = new InventoryDomainEventPublisher(emitter);
    emitter.on(INVENTORY_EVENTS.STOCK_LOW, (event) => stockLow.push(event));
    ledger = new StockLedgerService(
      dataSource,
      new StockBalanceService(dataSource),
      { resolveForMovementWithManager: jest.fn() } as never,
      { recordWithManager: jest.fn() } as never,
      {
        resolveSealedUnitCostWithManager: jest.fn().mockResolvedValue(null),
        resolveUnitCostContextWithManager: jest
          .fn()
          .mockResolvedValue({ sealedUnitCost: null, baseUnitCostScale: 2 }),
      } as never,
      {} as never,
      publisher,
      mobileUnitConfirmationsForTest(),
    );
  }, 300_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      for (const context of [tenantA, tenantB]) {
        await dataSource.query(`DROP SCHEMA IF EXISTS "${context.schemaName}" CASCADE`);
        await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [context.tenantId]);
      }
      await dataSource.destroy();
    }
  });

  it('Existencias, Catálogo, Reposición y la foto de alertas dan el mismo disponible', async () => {
    await asTenant(tenantA, async () => {
      await expectSameAvailable(tenantA, 19);
      await expectIdentity(tenantA);

      const [row] = (await overview.list(ListStockOverviewQuerySchema.parse({}))).data;
      expect(row).toMatchObject({ onHand: '53.00', reserved: '4.00', unavailable: '30.00' });

      const { locations } = await overview.getBreakdown(row!.id);
      expect(
        Object.fromEntries(locations.map((l) => [l.type, [l.available, l.unavailable]])),
      ).toEqual({
        [StockLocationType.MAIN_WAREHOUSE]: ['17.00', '8.00'],
        [StockLocationType.MOBILE_TECHNICIAN]: ['2.00', '0.00'],
        [StockLocationType.CUSTOMER_SITE]: ['0.00', '1.00'],
        [StockLocationType.QUARANTINE]: ['0.00', '4.00'],
        [StockLocationType.REPAIR]: ['0.00', '4.00'],
        [StockLocationType.SCRAP]: ['0.00', '6.00'],
        [StockLocationType.INTERNAL_CONSUMPTION]: ['0.00', '7.00'],
      });
    });
  });

  it('el filtro «bajo mínimo» por ubicación solo cuenta lo utilizable de ella', async () => {
    await asTenant(tenantA, async () => {
      expect(await catalogFlags(tenantA, 17, 'main')).toBe(false);
      expect(await catalogFlags(tenantA, 17.01, 'main')).toBe(true);
      expect(await catalogFlags(tenantA, 0, 'quarantine')).toBe(true);
      await setMinimum(tenantA, 0);
    });
  });

  it('los equipos en pruebas o en reparación no cuentan en ninguna cifra, sin restar dos veces', async () => {
    const { itemId } = seeded.get(tenantA.slug)!;
    try {
      // Bodega: 2 en pruebas y 1 en reparación (restan) y 1 disponible (no resta). Técnico: 5 en pruebas sobre
      // 2 utilizables (resta 2). Cuarentena: ya no contaba. Otra empresa: no se ve.
      await addAssets('main', SerializedAssetStatus.IN_TESTING, 2);
      await addAssets('main', SerializedAssetStatus.IN_REPAIR, 1);
      await addAssets('main', SerializedAssetStatus.AVAILABLE, 1);
      await addAssets('tech', SerializedAssetStatus.IN_TESTING, 5);
      await addAssets('quarantine', SerializedAssetStatus.IN_TESTING, 4);
      await addAssets('main', SerializedAssetStatus.IN_TESTING, 9, strayTenantId);

      await asTenant(tenantA, async () => {
        await expectSameAvailable(tenantA, 14);
        await expectIdentity(tenantA);

        const [row] = (await overview.list(ListStockOverviewQuerySchema.parse({}))).data;
        expect(row).toMatchObject({ onHand: '53.00', reserved: '4.00', unavailable: '35.00' });

        const { locations } = await overview.getBreakdown(itemId);
        const byType = Object.fromEntries(
          locations.map((l) => [l.type, [l.available, l.unavailable]]),
        );
        expect(byType[StockLocationType.MAIN_WAREHOUSE]).toEqual(['14.00', '11.00']);
        expect(byType[StockLocationType.MOBILE_TECHNICIAN]).toEqual(['0.00', '2.00']);
        expect(byType[StockLocationType.QUARANTINE]).toEqual(['0.00', '4.00']);

        expect(await catalogFlags(tenantA, 14, 'main')).toBe(false);
        expect(await catalogFlags(tenantA, 14.01, 'main')).toBe(true);
        expect(await catalogFlags(tenantA, 0, 'tech')).toBe(true);

        // Con mínimo 19 solo queda bajo mínimo por lo que está en pruebas.
        await setMinimum(tenantA, 19);
        const low = await overview.list(
          ListStockOverviewQuerySchema.parse({ level: 'below-minimum' }),
        );
        expect(low.data.map((entry) => entry.id)).toEqual([itemId]);
        expect(low.levelCounts).toMatchObject({ belowMinimum: 1, ok: 0 });
        const dashboard = await new InventoryDashboardService(dataSource).getSummary();
        expect(dashboard.stockIndicators).toMatchObject({ belowMinimum: 1, outOfStock: 0 });
        await setMinimum(tenantA, 0);
      });
    } finally {
      await runInTenantSchema(dataSource, tenantA.schemaName, (qr) =>
        qr.query('DELETE FROM serialized_assets WHERE inventory_item_id = $1', [itemId]),
      );
    }

    async function addAssets(
      location: LocationKey,
      status: SerializedAssetStatus,
      count: number,
      ownerId = tenantA.tenantId,
    ) {
      // La fila de otra empresa usa la misma ubicación: lo que la separa es el tenant.
      await runInTenantSchema(dataSource, tenantA.schemaName, async (qr) => {
        for (let index = 0; index < count; index += 1) {
          const serial = `PL-${randomUUID()}`.toUpperCase();
          await qr.manager.insert(SerializedAsset, {
            tenantId: ownerId,
            inventoryItemId: itemId,
            serialNumber: serial,
            normalizedSerialNumber: serial,
            currentStatus: status,
            currentLocationId: seeded.get(tenantA.slug)!.locations[location],
            currentResponsibleType: InventoryResponsibleType.WAREHOUSE,
          });
        }
      });
    }
  });

  it('el filtro «Bajo mínimo» del Catálogo muestra los mismos productos que cuenta el indicador', async () => {
    const { itemId } = seeded.get(tenantA.slug)!;
    const extra = [
      { status: InventoryItemStatus.INACTIVE },
      { itemKind: InventoryItemKind.SERVICE },
      {},
    ].map((patch) => ({ id: randomUUID(), ...patch }));
    try {
      await runInTenantSchema(dataSource, tenantA.schemaName, async ({ manager }) => {
        const { categoryId } = await manager.findOneByOrFail(InventoryItem, { id: itemId });
        for (const item of extra) {
          await manager.insert(InventoryItem, {
            tenantId: tenantA.tenantId,
            sku: `PL-${item.id.slice(0, 8)}`,
            name: 'Producto sin existencia',
            category: InventoryItemCategory.CONSUMABLES,
            categoryId,
            trackingMode: InventoryTrackingMode.CONSUMABLE,
            unitOfMeasure: 'UNIT',
            status: InventoryItemStatus.ACTIVE,
            ...item,
          });
        }
      });
      await asTenant(tenantA, async () => {
        const { data } = await catalog.list({ belowMinimum: true, limit: 100 });
        expect(data.map((row) => row.id)).toEqual([extra[2]!.id]);
        const { stockIndicators } = await new InventoryDashboardService(dataSource).getSummary();
        expect(stockIndicators.belowMinimum).toBe(1);
      });
    } finally {
      await runInTenantSchema(dataSource, tenantA.schemaName, (qr) =>
        qr.manager.delete(
          InventoryItem,
          extra.map(({ id }) => id),
        ),
      );
    }
  });

  it('sin control de inventario no se repone, no alerta ni cuenta por nivel; sigue visible', async () => {
    const { itemId } = seeded.get(tenantA.slug)!;
    const update = (patch: Partial<InventoryItem>) =>
      runInTenantSchema(dataSource, tenantA.schemaName, (qr) =>
        qr.manager.update(InventoryItem, { id: itemId }, patch),
      );
    try {
      await asTenant(tenantA, async () => {
        await update({ inventoryControlled: false });
        expect(await catalogFlags(tenantA, 20)).toBe(false);
        expect(await replenishment.listSuggestions()).toEqual([]);
        const snapshots = await runInTenantSchema(dataSource, tenantA.schemaName, (qr) =>
          publisher.captureItemSnapshots(qr.manager, tenantA.tenantId, [itemId]),
        );
        expect(snapshots.get(itemId)).toMatchObject({ belowMinimum: false, belowReorder: false });
        const { data, levelCounts } = await overview.list(ListStockOverviewQuerySchema.parse({}));
        expect(data.map((row) => [row.available, row.level, row.inventoryControlled])).toEqual([
          ['19.00', 'ok', false],
        ]);
        expect(levelCounts).toEqual({ all: 1, belowMinimum: 0, belowReorder: 0, ok: 0 });
        const { stockIndicators } = await new InventoryDashboardService(dataSource).getSummary();
        expect(stockIndicators).toMatchObject({ products: 1, belowMinimum: 0, outOfStock: 0 });

        await update({ inventoryControlled: true, itemKind: InventoryItemKind.SERVICE });
        expect(await replenishment.listSuggestions()).toEqual([]);
      });
    } finally {
      await update({
        inventoryControlled: true,
        itemKind: InventoryItemKind.STOCK,
        minimumStock: '0',
      });
    }
  });

  it('cada empresa ve solo lo suyo', async () => {
    await asTenant(tenantB, async () => {
      await expectSameAvailable(tenantB, 3);
      await expectIdentity(tenantB);
    });
  });

  it.each([
    ['instalar en el cliente', { location: 'site' as const, condition: StockBalanceCondition.NEW }],
    [
      'poner en cuarentena',
      { location: 'quarantine' as const, condition: StockBalanceCondition.NEW },
    ],
    ['marcar como dañado', { location: 'main' as const, condition: StockBalanceCondition.DAMAGED }],
  ])('%s avisa al cruzar el mínimo y no repite', async (_case, target) => {
    const { itemId, locations } = seeded.get(tenantB.slug)!;
    const photo = () =>
      runInTenantSchema(dataSource, tenantB.schemaName, (qr) =>
        publisher.captureItemSnapshots(qr.manager, tenantB.tenantId, [itemId]),
      );
    /** Fija el saldo utilizable de bodega y lo que salió de él hacia el destino. */
    const move = (usable: number, moved: number) =>
      runInTenantSchema(dataSource, tenantB.schemaName, async (qr) => {
        await qr.query('DELETE FROM stock_balances WHERE item_id = $1', [itemId]);
        await qr.manager.insert(StockBalance, [
          {
            tenantId: tenantB.tenantId,
            itemId,
            locationId: locations.main,
            condition: StockBalanceCondition.NEW,
            quantityOnHand: String(usable),
          },
          {
            tenantId: tenantB.tenantId,
            itemId,
            locationId: locations[target.location],
            condition: target.condition,
            quantityOnHand: String(moved),
          },
        ]);
      });
    const restore = () =>
      runInTenantSchema(dataSource, tenantB.schemaName, async (qr) => {
        await qr.query('DELETE FROM stock_balances WHERE item_id = $1', [itemId]);
        await qr.manager.insert(StockBalance, [
          { tenantId: tenantB.tenantId, itemId, locationId: locations.main, quantityOnHand: '3' },
          { tenantId: tenantB.tenantId, itemId, locationId: locations.site, quantityOnHand: '9' },
        ]);
      });

    await setMinimum(tenantB, 8);
    try {
      await move(10, 0);
      const full = await photo();
      await move(7, 3);
      const crossed = await photo();
      await move(6, 4);
      const further = await photo();
      stockLow.length = 0;
      for (const [beforeByItem, afterByItem] of [
        [full, crossed],
        [crossed, further],
      ] as const) {
        publisher.emitStockLowCrossings({
          tenantId: tenantB.tenantId,
          beforeByItem,
          afterByItem,
        });
      }

      expect(stockLow).toEqual([expect.objectContaining({ level: 'below-minimum', available: 7 })]);
    } finally {
      await restore();
      await setMinimum(tenantB, 0);
    }
  });

  it('deja sacar de reparación y avisa una sola vez al poner en cuarentena', async () => {
    await asTenant(tenantA, async () => {
      const { itemId, locations } = seeded.get(tenantA.slug)!;
      const actor: JwtPayload = {
        sub: randomUUID(),
        email: 'planeacion@example.invalid',
        role: UserRole.ADMIN,
        tenantId: tenantA.tenantId,
        schemaName: tenantA.schemaName,
        jti: randomUUID(),
        type: 'tenant',
      };
      const transfer = (from: LocationKey, to: LocationKey, quantity: number) =>
        ledger.transfer(
          {
            itemId,
            sourceLocationId: locations[from],
            destinationLocationId: locations[to],
            quantity,
            condition: StockBalanceCondition.NEW,
            handoffReference: `ACTA-${from}-${to}-${quantity}`,
          },
          actor,
        );

      await transfer('repair', 'main', 4);
      await expectSameAvailable(tenantA, 23);

      await setMinimum(tenantA, 20);
      stockLow.length = 0;
      await transfer('main', 'quarantine', 5);
      expect(stockLow).toEqual([
        expect.objectContaining({ level: 'below-minimum', available: 18 }),
      ]);

      await transfer('main', 'quarantine', 1);
      expect(stockLow).toHaveLength(1);
      await expectIdentity(tenantA);
    });
  });
});
