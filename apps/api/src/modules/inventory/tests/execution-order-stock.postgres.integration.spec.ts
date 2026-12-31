/**
 * Consumo de una orden de trabajo y su reverso contra PostgreSQL real: condición del material,
 * reparto entre condiciones, consumos simultáneos y reversos sin existencias.
 *
 * Ejecutar (la base debe ser desechable), desde apps/api:
 *   DB_NAME=test pnpm exec jest --config jest.integration.config.js --runInBand src/modules/inventory/tests/execution-order-stock.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource, EntityManager } from 'typeorm';
import {
  AssetLifecycleEvent,
  AssetLoanAssignment,
  InventoryCategory,
  InventoryItem,
  InventoryWriteOff,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseRequestLine,
  SerializedAsset,
  StockBalance,
  StockIssueLineSerial,
  StockLocation,
  StockLot,
  StockMovement,
  StockMovementLine,
  TenantContext,
  dataSourceOptions,
  runInTenantSchema,
} from '@iwana/db';
import {
  ExecutionOrderItemAction,
  InventoryDisposition,
  InventoryItemCategory,
  InventoryItemStatus,
  InventoryResponsibleType,
  InventoryTrackingMode,
  SerializedAssetStatus,
  StockAdjustmentReason,
  StockBalanceCondition,
  StockLocationStatus,
  StockLocationType,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { AssetLifecycleService } from '../services/asset-lifecycle.service';
import { AssetLoanService } from '../services/asset-loan.service';
import { CustomerSiteLocationResolver } from '../services/customer-site-location.resolver';
import { InventoryCostingService } from '../services/inventory-costing.service';
import { InventoryDomainEventPublisher } from '../services/inventory-domain-event-publisher.service';
import { acquireTransactionAdvisoryLock } from '../services/inventory-postgres.util';
import { SerializedAssetService } from '../services/serialized-asset.service';
import {
  buildStockBalanceLocationLockKey,
  StockBalanceService,
} from '../services/stock-balance.service';
import { StockLedgerService } from '../services/stock-ledger.service';
import { holdWhile } from './support/hold-while';
import { mobileUnitConfirmationsForTest } from './helpers/mobile-unit-confirmations.fixture';

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';
const { NEW, REFURBISHED, DAMAGED } = StockBalanceCondition;

// Prefijo de categoría único por corrida: tres caracteres de un UUID pueden chocar.
let sequence = 0;
const nextSequence = () => (sequence += 1).toString(36).toUpperCase().padStart(3, '0');

const id = randomUUID();
const tenant = {
  tenantId: id,
  schemaName: ephemeralSchemaName('tenant_inv_eo_stock_'),
  slug: `inv-eo-${id.slice(0, 8)}`,
};
const { tenantId } = tenant;
const actor = { sub: randomUUID() };

(enabled ? describe : describe.skip)('consumo de una orden y su reverso (DB real)', () => {
  let dataSource: DataSource;
  let ledger: StockLedgerService;
  let balances: StockBalanceService;
  let warehouseId: string;

  const inSchema = <T>(fn: (manager: EntityManager) => Promise<T>) =>
    runInTenantSchema(dataSource, tenant.schemaName, (qr) => fn(qr.manager));
  const inTenant = <T>(fn: () => Promise<T>) => TenantContext.run(tenant as never, fn);

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        AssetLifecycleEvent,
        AssetLoanAssignment,
        InventoryCategory,
        InventoryItem,
        PurchaseOrder,
        PurchaseOrderLine,
        PurchaseRequestLine,
        InventoryWriteOff,
        SerializedAsset,
        StockBalance,
        StockIssueLineSerial,
        StockLocation,
        StockLot,
        StockMovement,
        StockMovementLine,
      ],
      synchronize: false,
      logging: false,
    });
    await dataSource.initialize();

    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Consumo sintético', $2, $3, 'ACTIVE', 'consumo@example.invalid')`,
      [tenantId, tenant.slug, tenant.schemaName],
    );
    await dataSource.query(`CREATE SCHEMA "${tenant.schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, tenant.schemaName, tenant.slug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    const lifecycle = new AssetLifecycleService(dataSource);
    const loans = new AssetLoanService(dataSource);
    balances = new StockBalanceService(dataSource);
    ledger = new StockLedgerService(
      dataSource,
      balances,
      new SerializedAssetService(dataSource, lifecycle, {} as never, {} as never, loans),
      lifecycle,
      new InventoryCostingService(),
      loans,
      new InventoryDomainEventPublisher(new EventEmitter2()),
      mobileUnitConfirmationsForTest(),
      new CustomerSiteLocationResolver(),
    );
    warehouseId = await inSchema(async (manager) => {
      const existing = await manager.findOne(StockLocation, {
        where: { tenantId, type: StockLocationType.MAIN_WAREHOUSE },
      });
      return existing?.id ?? insertLocation(manager, StockLocationType.MAIN_WAREHOUSE, null);
    });
  }, 300_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${tenant.schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
      await dataSource.destroy();
    }
  });

  async function insertLocation(
    manager: EntityManager,
    type: StockLocationType,
    responsibleRefId: string | null,
    locationId: string = randomUUID(),
  ): Promise<string> {
    await manager.insert(StockLocation, {
      id: locationId,
      tenantId,
      code: `L-${locationId.slice(0, 8)}`,
      name: 'Ubicación sintética',
      type,
      status: StockLocationStatus.ACTIVE,
      responsibleRefId,
    });
    return locationId;
  }

  /** Técnico con un producto nuevo en su bodega móvil, con la existencia indicada por condición. */
  async function custodyWith(
    stock: Partial<Record<StockBalanceCondition, number>>,
    trackingMode = InventoryTrackingMode.CONSUMABLE,
    subscriberId = randomUUID(),
  ) {
    const technicianId = randomUUID();
    const itemId = randomUUID();
    const serialNumber = `S-${itemId.slice(0, 8)}`;
    const serialized = trackingMode !== InventoryTrackingMode.CONSUMABLE;
    const custodyId = await inSchema(async (manager) => {
      const categoryId = randomUUID();
      await manager.insert(InventoryCategory, {
        id: categoryId,
        tenantId,
        code: `C-${itemId.slice(0, 8)}`,
        codePrefix: nextSequence(),
        name: `Categoría ${itemId.slice(0, 8)}`,
      });
      await manager.insert(InventoryItem, {
        id: itemId,
        tenantId,
        sku: `SKU-${itemId.slice(0, 8)}`,
        name: 'Producto sintético',
        category: InventoryItemCategory.CONSUMABLES,
        categoryId,
        trackingMode,
        unitOfMeasure: 'UNIT',
        status: InventoryItemStatus.ACTIVE,
      });
      const locationId = await insertLocation(
        manager,
        StockLocationType.MOBILE_TECHNICIAN,
        technicianId,
      );
      for (const [condition, quantity] of Object.entries(stock)) {
        await manager.insert(StockBalance, {
          tenantId,
          itemId,
          locationId,
          condition: condition as StockBalanceCondition,
          quantityOnHand: String(quantity),
        });
      }
      if (serialized) {
        await manager.insert(SerializedAsset, {
          tenantId,
          inventoryItemId: itemId,
          serialNumber,
          normalizedSerialNumber: serialNumber.toUpperCase(),
          currentStatus: SerializedAssetStatus.ASSIGNED_TO_TECHNICIAN,
          currentLocationId: locationId,
          currentResponsibleType: InventoryResponsibleType.TECHNICIAN,
          currentResponsibleRefId: technicianId,
        });
      }
      return locationId;
    });

    const consume = async (
      quantity: number,
      finalDisposition = InventoryDisposition.INSTALLED_AT_CUSTOMER,
      serial = serialized ? serialNumber : null,
    ) => {
      const executionOrderId = randomUUID();
      const { movement } = await inTenant(() =>
        ledger.recordExecutionOrderMovementForInventoryRequest(
          {
            executionOrderId,
            itemId,
            technicianCustodyId: technicianId,
            quantity,
            serialNumber: serial,
            subscriberId,
            action: ExecutionOrderItemAction.INSTALL,
            finalDisposition,
            idempotencyKey: randomUUID(),
          },
          actor,
          custodyId,
          async () => undefined,
        ),
      );
      return { executionOrderId, movementId: movement.id };
    };

    return {
      itemId,
      custodyId,
      subscriberId,
      consume,
      reverse: (original: { executionOrderId: string; movementId: string }) =>
        inTenant(() =>
          ledger.reverseExecutionOrderMovementForInventoryRequest(
            {
              executionOrderId: original.executionOrderId,
              reversalRequestId: randomUUID(),
              originalStockMovementId: original.movementId,
              technicianCustodyId: technicianId,
            },
            actor,
            async () => undefined,
          ),
        ),
      siteId: () =>
        inSchema(async (manager) => {
          const site = await manager.findOneByOrFail(StockLocation, {
            tenantId,
            type: StockLocationType.CUSTOMER_SITE,
            responsibleRefId: subscriberId,
          });
          return site.id;
        }),
      /** Existencia por condición en una ubicación, sin las que están en cero. */
      stock: (locationId: string) =>
        inSchema(async (manager) => {
          const rows = await manager.find(StockBalance, {
            where: { tenantId, itemId, locationId },
          });
          return Object.fromEntries(
            rows
              .filter((row) => Number(row.quantityOnHand) !== 0)
              .map((row) => [row.condition, Number(row.quantityOnHand)]),
          );
        }),
      move: (locationId: string, delta: number, reservedDelta = 0, condition = NEW) =>
        inSchema((manager) =>
          balances.applyDeltaWithManager(manager, {
            tenantId,
            itemId,
            locationId,
            delta,
            reservedDelta,
            condition,
          }),
        ),
    };
  }

  const linesOf = (movementId: string) =>
    inSchema(async (manager) => {
      const rows = (await manager.query(
        `SELECT condition, quantity::float AS quantity FROM stock_movement_lines
          WHERE movement_id = $1 ORDER BY quantity, condition`,
        [movementId],
      )) as Array<{ condition: string | null; quantity: number }>;
      return rows.map((row) => [row.condition, row.quantity]);
    });

  const isReversed = (movementId: string) =>
    inSchema(async (manager) =>
      Boolean(
        (await manager.findOneByOrFail(StockMovement, { id: movementId })).reversedByMovementId,
      ),
    );

  it('consume lo reacondicionado y el reverso lo repone en su condición', async () => {
    const { custodyId, consume, reverse, stock, siteId } = await custodyWith({ [REFURBISHED]: 3 });

    const consumed = await consume(2);

    const site = await siteId();
    expect(await stock(custodyId)).toEqual({ [REFURBISHED]: 1 });
    expect(await stock(site)).toEqual({ [REFURBISHED]: 2 });
    expect(await linesOf(consumed.movementId)).toEqual([
      [REFURBISHED, -2],
      [REFURBISHED, 2],
    ]);

    await reverse(consumed);

    expect(await stock(custodyId)).toEqual({ [REFURBISHED]: 3 });
    expect(await stock(site)).toEqual({});
  });

  it('reparte entre condiciones, primero lo nuevo y nunca lo dañado, y el reverso repone cada una', async () => {
    const { custodyId, consume, reverse, stock, siteId } = await custodyWith({
      [DAMAGED]: 5,
      [REFURBISHED]: 3,
      [NEW]: 2,
    });

    const consumed = await consume(4);

    expect(await stock(custodyId)).toEqual({ [REFURBISHED]: 1, [DAMAGED]: 5 });
    expect(await stock(await siteId())).toEqual({ [NEW]: 2, [REFURBISHED]: 2 });

    await reverse(consumed);

    expect(await stock(custodyId)).toEqual({ [NEW]: 2, [REFURBISHED]: 3, [DAMAGED]: 5 });
    expect(await stock(await siteId())).toEqual({});
  });

  it('lo dañado no alcanza para consumir', async () => {
    const { custodyId, consume, stock } = await custodyWith({ [NEW]: 1, [DAMAGED]: 5 });

    await expect(consume(2)).rejects.toMatchObject({ reasonCode: 'CUSTODY_INSUFFICIENT' });
    expect(await stock(custodyId)).toEqual({ [NEW]: 1, [DAMAGED]: 5 });
  });

  describe('lo dañado vuelve a bodega', () => {
    const { RETURNED_TO_WAREHOUSE, ...others } = InventoryDisposition;

    it('el material conserva su condición, después de lo utilizable, y el reverso lo repone', async () => {
      const initial = { [NEW]: 1, [REFURBISHED]: 1, [DAMAGED]: 5 };
      const { custodyId, consume, reverse, stock } = await custodyWith(initial);

      const returned = await consume(4, RETURNED_TO_WAREHOUSE);

      expect(await stock(custodyId)).toEqual({ [DAMAGED]: 3 });
      expect(await stock(warehouseId)).toEqual({ [NEW]: 1, [REFURBISHED]: 1, [DAMAGED]: 2 });
      expect(await linesOf(returned.movementId)).toEqual([
        [DAMAGED, -2],
        [NEW, -1],
        [REFURBISHED, -1],
        [NEW, 1],
        [REFURBISHED, 1],
        [DAMAGED, 2],
      ]);

      await reverse(returned);

      expect(await stock(custodyId)).toEqual(initial);
      expect(await stock(warehouseId)).toEqual({});
    });

    it('el equipo queda en bodega como dañado y el reverso lo devuelve igual', async () => {
      const { itemId, custodyId, consume, reverse, stock } = await custodyWith(
        { [DAMAGED]: 1 },
        InventoryTrackingMode.SERIALIZED,
      );
      const asset = () =>
        inSchema(async (manager) => {
          const row = await manager.findOneByOrFail(SerializedAsset, { inventoryItemId: itemId });
          return [row.currentStatus, row.currentLocationId, row.condition];
        });

      const returned = await consume(1, RETURNED_TO_WAREHOUSE);

      expect(await stock(custodyId)).toEqual({});
      expect(await stock(warehouseId)).toEqual({ [DAMAGED]: 1 });
      expect(await asset()).toEqual([SerializedAssetStatus.AVAILABLE, warehouseId, DAMAGED]);

      await reverse(returned);

      expect(await stock(custodyId)).toEqual({ [DAMAGED]: 1 });
      expect(await stock(warehouseId)).toEqual({});
      expect(await asset()).toEqual([
        SerializedAssetStatus.ASSIGNED_TO_TECHNICIAN,
        custodyId,
        DAMAGED,
      ]);
    });

    it.each(
      Object.values(others).flatMap((disposition) =>
        [InventoryTrackingMode.CONSUMABLE, InventoryTrackingMode.SERIALIZED].map(
          (trackingMode) => ({ disposition, trackingMode }),
        ),
      ),
    )('$disposition ($trackingMode) sigue rechazado', async ({ disposition, trackingMode }) => {
      const { custodyId, consume, stock } = await custodyWith({ [DAMAGED]: 1 }, trackingMode);

      await expect(consume(1, disposition)).rejects.toMatchObject({
        name: 'InventoryBusinessRejection',
        reasonCode: 'CUSTODY_INSUFFICIENT',
      });
      expect(await stock(custodyId)).toEqual({ [DAMAGED]: 1 });
    });

    it('si en bodega ya se reacondicionó, el reverso se rechaza con motivo', async () => {
      const { custodyId, consume, reverse, stock, move } = await custodyWith({ [DAMAGED]: 2 });
      const returned = await consume(2, RETURNED_TO_WAREHOUSE);
      await move(warehouseId, -2, 0, DAMAGED);
      await move(warehouseId, 2, 0, REFURBISHED);

      await expect(reverse(returned)).rejects.toMatchObject({
        reasonCode: 'REVERSAL_ASSET_MOVED',
      });
      expect(await stock(custodyId)).toEqual({});
    });

    it('dos devoluciones a la vez no toman dos veces el mismo saldo', async () => {
      const { itemId, custodyId, consume, stock } = await custodyWith({ [DAMAGED]: 3 });

      const results = await holdWhile(
        dataSource,
        tenant.schemaName,
        (manager) =>
          acquireTransactionAdvisoryLock(
            manager,
            buildStockBalanceLocationLockKey({
              tenantId,
              itemId,
              locationId: custodyId,
              condition: DAMAGED,
            }),
          ),
        [() => consume(2, RETURNED_TO_WAREHOUSE), () => consume(2, RETURNED_TO_WAREHOUSE)],
      );

      expect(results).toEqual([
        expect.objectContaining({ status: 'fulfilled' }),
        {
          status: 'rejected',
          reason: expect.objectContaining({ reasonCode: 'CUSTODY_INSUFFICIENT' }),
        },
      ]);
      expect(await stock(custodyId)).toEqual({ [DAMAGED]: 1 });
      expect(await stock(warehouseId)).toEqual({ [DAMAGED]: 2 });
    });
  });

  it('un equipo sale del saldo reacondicionado y vuelve a él', async () => {
    const { custodyId, consume, reverse, stock, siteId } = await custodyWith(
      { [REFURBISHED]: 1 },
      InventoryTrackingMode.SERIALIZED,
    );

    const consumed = await consume(1);
    expect(await stock(await siteId())).toEqual({ [REFURBISHED]: 1 });

    await reverse(consumed);
    expect(await stock(custodyId)).toEqual({ [REFURBISHED]: 1 });
  });

  it('dos consumos a la vez no toman dos veces el mismo saldo', async () => {
    const { itemId, custodyId, consume, stock, siteId } = await custodyWith({
      [NEW]: 1,
      [REFURBISHED]: 2,
    });

    const results = await holdWhile(
      dataSource,
      tenant.schemaName,
      (manager) =>
        acquireTransactionAdvisoryLock(
          manager,
          buildStockBalanceLocationLockKey({ tenantId, itemId, locationId: custodyId }),
        ),
      [() => consume(2), () => consume(2)],
    );

    expect(results).toEqual([
      expect.objectContaining({ status: 'fulfilled' }),
      {
        status: 'rejected',
        reason: expect.objectContaining({ reasonCode: 'CUSTODY_INSUFFICIENT' }),
      },
    ]);
    expect(await stock(custodyId)).toEqual({ [REFURBISHED]: 1 });
    expect(await stock(await siteId())).toEqual({ [NEW]: 1, [REFURBISHED]: 1 });
  });

  it('consumir mientras se revierte otro consumo del mismo sitio no se interbloquea', async () => {
    const { itemId, custodyId, subscriberId, consume, reverse, stock } = await custodyWith({
      [NEW]: 4,
    });
    // El sitio ordena antes que la custodia: quien bloquea en orden lo pide primero.
    const site = await inSchema((manager) =>
      insertLocation(
        manager,
        StockLocationType.CUSTOMER_SITE,
        subscriberId,
        `00000000-0000-4000-8000-${randomUUID().slice(-12)}`,
      ),
    );
    const consumed = await consume(2);

    const results = await holdWhile(
      dataSource,
      tenant.schemaName,
      (manager) =>
        acquireTransactionAdvisoryLock(
          manager,
          buildStockBalanceLocationLockKey({ tenantId, itemId, locationId: site }),
        ),
      [() => reverse(consumed), () => consume(1)],
    );

    expect(results).toEqual([
      expect.objectContaining({ status: 'fulfilled' }),
      expect.objectContaining({ status: 'fulfilled' }),
    ]);
    expect(await stock(custodyId)).toEqual({ [NEW]: 3 });
    expect(await stock(site)).toEqual({ [NEW]: 1 });
  });

  it('dos técnicos que instalan a la vez en un cliente nuevo comparten un solo sitio', async () => {
    const first = await custodyWith({ [NEW]: 1 });
    const second = await custodyWith({ [NEW]: 1 }, undefined, first.subscriberId);

    const results = await holdWhile(
      dataSource,
      tenant.schemaName,
      (manager) => manager.query('LOCK TABLE stock_locations IN SHARE MODE'),
      [() => first.consume(1), () => second.consume(1)],
    );

    expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'fulfilled']);
    const sites = await inSchema((manager) =>
      manager.findBy(StockLocation, { responsibleRefId: first.subscriberId }),
    );
    expect(sites).toHaveLength(1);
    expect(await first.stock(sites[0]!.id)).toEqual({ [NEW]: 1 });
    expect(await second.stock(sites[0]!.id)).toEqual({ [NEW]: 1 });
  });

  it('la instalación espera el sitio del cliente sin retener el saldo de la custodia', async () => {
    const { itemId, custodyId, subscriberId, consume, stock, siteId } = await custodyWith({
      [NEW]: 2,
    });
    let holder: EntityManager;

    // Quien está creando el sitio pide después el saldo que usa la instalación que lo espera.
    const results = await holdWhile(
      dataSource,
      tenant.schemaName,
      (manager) => {
        holder = manager;
        return new CustomerSiteLocationResolver().resolveOrCreateWithManager(
          manager,
          tenantId,
          subscriberId,
        );
      },
      [
        () => consume(1),
        () =>
          acquireTransactionAdvisoryLock(
            holder,
            buildStockBalanceLocationLockKey({ tenantId, itemId, locationId: custodyId }),
          ),
      ],
    );

    expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'fulfilled']);
    expect(await stock(await siteId())).toEqual({ [NEW]: 1 });
  });

  it('un movimiento anterior, sin condición guardada, se repone como nuevo', async () => {
    const { custodyId, consume, reverse, stock, siteId } = await custodyWith({ [NEW]: 3 });
    const consumed = await consume(2);
    await inSchema((manager) =>
      manager.query('UPDATE stock_movement_lines SET condition = NULL WHERE movement_id = $1', [
        consumed.movementId,
      ]),
    );

    await reverse(consumed);

    expect(await stock(custodyId)).toEqual({ [NEW]: 3 });
    expect(await stock(await siteId())).toEqual({});
  });

  it('el resultado del consumo no muestra la condición', async () => {
    const { itemId, custodyId } = await custodyWith({ [NEW]: 1 });

    const { lines } = await inSchema((manager) =>
      ledger.recordMovementWithManager(
        manager,
        tenantId,
        {
          origin: 'ADJUSTMENT' as never,
          originContext: 'inventory.adjustment',
          idempotencyKey: randomUUID(),
          lines: [{ itemId, locationId: custodyId, quantity: 1, condition: REFURBISHED }],
        },
        actor,
      ),
    );

    expect(lines[0]).not.toHaveProperty('condition');
    expect(await linesOf(lines[0]!.movementId)).toEqual([[REFURBISHED, 1]]);
  });

  describe('reverso sin existencias en el destino', () => {
    it.each([
      { name: 'el material ya salió del sitio del cliente', delta: -1, reserved: 0 },
      { name: 'el material quedó reservado', delta: 0, reserved: 1 },
    ])('se rechaza con motivo si $name', async ({ delta, reserved }) => {
      const { custodyId, consume, reverse, stock, siteId, move } = await custodyWith({ [NEW]: 3 });
      const consumed = await consume(2);
      const site = await siteId();
      await move(site, delta, reserved);

      await expect(reverse(consumed)).rejects.toMatchObject({
        name: 'InventoryBusinessRejection',
        reasonCode: 'REVERSAL_ASSET_MOVED',
      });

      expect(await stock(custodyId)).toEqual({ [NEW]: 1 });
      expect(await stock(site)).toEqual({ [NEW]: 2 + delta });
      expect(await isReversed(consumed.movementId)).toBe(false);
    });

    it('lo devuelto a bodega y ya entregado a otro se rechaza con motivo', async () => {
      const { consume, reverse, move } = await custodyWith({ [NEW]: 2 });
      const consumed = await consume(2, InventoryDisposition.RETURNED_TO_WAREHOUSE);
      await move(warehouseId, -2);

      await expect(reverse(consumed)).rejects.toMatchObject({
        reasonCode: 'REVERSAL_ASSET_MOVED',
      });
    });

    it('lo que nunca salió de la custodia se revierte aunque ya no quede existencia', async () => {
      const { custodyId, consume, reverse, stock, move } = await custodyWith({ [NEW]: 2 });
      const consumed = await consume(2, InventoryDisposition.RETURNED_TO_TECHNICIAN_STOCK);
      await move(custodyId, -2);

      await reverse(consumed);

      expect(await stock(custodyId)).toEqual({});
      expect(await isReversed(consumed.movementId)).toBe(true);
    });
  });

  describe.each([InventoryTrackingMode.SERIALIZED, InventoryTrackingMode.FIXED_ASSET])(
    'producto con control por equipo (%s)',
    (trackingMode) => {
      it('no admite ajuste manual', async () => {
        const { itemId, custodyId, stock } = await custodyWith({ [NEW]: 1 }, trackingMode);

        await expect(
          inTenant(() =>
            ledger.recordAdjustment(
              {
                itemId,
                locationId: custodyId,
                quantityDelta: 2,
                reason: StockAdjustmentReason.FOUND,
                idempotencyKey: randomUUID(),
              },
              actor as never,
            ),
          ),
        ).rejects.toThrow('no admiten ajuste manual');
        expect(await stock(custodyId)).toEqual({ [NEW]: 1 });
      });

      it('no se consume sin serial ni más de una unidad con serial', async () => {
        const { custodyId, consume, stock } = await custodyWith({ [NEW]: 2 }, trackingMode);

        const withoutSerial = consume(1, InventoryDisposition.INSTALLED_AT_CUSTOMER, null);
        await expect(withoutSerial).rejects.toMatchObject({ reasonCode: 'SERIAL_NOT_IN_CUSTODY' });
        await expect(consume(2)).rejects.toMatchObject({ reasonCode: 'SERIAL_NOT_IN_CUSTODY' });
        expect(await stock(custodyId)).toEqual({ [NEW]: 2 });
      });

      it('un consumo antiguo sin serial se revierte: vuelve la existencia', async () => {
        const { itemId, custodyId, consume, reverse, stock, siteId } = await custodyWith(
          { [NEW]: 1 },
          trackingMode,
        );
        const trackAs = (mode: InventoryTrackingMode) =>
          inSchema((manager) =>
            manager.update(InventoryItem, { id: itemId }, { trackingMode: mode }),
          );
        await trackAs(InventoryTrackingMode.CONSUMABLE);
        const old = await consume(1, InventoryDisposition.INSTALLED_AT_CUSTOMER, null);
        await trackAs(trackingMode);

        await reverse(old);

        expect(await stock(custodyId)).toEqual({ [NEW]: 1 });
        expect(await stock(await siteId())).toEqual({});
      });

      it('no se revierte si falta el registro del equipo', async () => {
        const { consume, reverse, stock, siteId } = await custodyWith({ [NEW]: 1 }, trackingMode);
        const consumed = await consume(1);
        await inSchema((manager) =>
          manager.query(
            'UPDATE asset_lifecycle_events SET stock_movement_id = NULL WHERE stock_movement_id = $1',
            [consumed.movementId],
          ),
        );

        await expect(reverse(consumed)).rejects.toMatchObject({
          reasonCode: 'REVERSAL_ORIGINAL_NOT_FOUND',
        });
        expect(await stock(await siteId())).toEqual({ [NEW]: 1 });
      });
    },
  );
});
