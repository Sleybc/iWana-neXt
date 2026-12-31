/**
 * Lote del equipo en venta, consumo, baja, devolución y traslado, contra PostgreSQL real. Los
 * equipos entran por la recepción real de compras, que guarda saldo y equipo bajo un lote.
 *
 * Ejecutar (la base debe ser desechable):
 *   DB_NAME=test IWANA_DB_INTEGRATION_AVAILABLE=true pnpm --filter @iwana/api test:integration -- --runTestsByPath src/modules/inventory/tests/serial-lot.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import {
  AssetLifecycleEvent,
  AssetLoanAssignment,
  GoodsReceipt,
  GoodsReceiptLine,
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
  InventoryTrackingMode,
  PurchaseOrderStatus,
  SerializedAssetStatus,
  StockLocationStatus,
  StockLocationType,
  UserRole,
  WriteOffReason,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import {
  ExecutionOrderMovementSchema,
  InternalConsumptionSchema,
  ReturnAssetSchema,
  SaleMovementSchema,
  TransferStockSchema,
  WriteOffAssetSchema,
} from '../dto';
import { AssetLifecycleService } from '../services/asset-lifecycle.service';
import { AssetLoanService } from '../services/asset-loan.service';
import { GoodsReceiptService } from '../services/goods-receipt.service';
import { InventoryDomainEventPublisher } from '../services/inventory-domain-event-publisher.service';
import { PurchasingService } from '../services/purchasing.service';
import { SerializedAssetService } from '../services/serialized-asset.service';
import { StockBalanceService } from '../services/stock-balance.service';
import { StockLedgerService } from '../services/stock-ledger.service';
import { WriteOffService } from '../services/write-off.service';
import { mobileUnitConfirmationsForTest } from './helpers/mobile-unit-confirmations.fixture';
import { writeOffRespondersForTest } from './helpers/write-off-responders.fixture';

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';

// Prefijo de categoría único por corrida: tres caracteres de un UUID pueden chocar.
let sequence = 0;
const nextSequence = () => (sequence += 1).toString(36).toUpperCase().padStart(3, '0');

const id = randomUUID();
const tenant = {
  tenantId: id,
  schemaName: ephemeralSchemaName('tenant_inv_lot_'),
  slug: `inv-lot-${id.slice(0, 8)}`,
  main: randomUUID(),
  office: randomUUID(),
  customer: randomUUID(),
  technician: randomUUID(),
};

type Request = Record<string, unknown>;
type Unit = { itemId: string; assetId: string; serial: string; lotId: string };

const FOREIGN_LOT = 'El lote indicado no es el del equipo.';

(enabled ? describe : describe.skip)('lote del equipo recibido por compra (DB real)', () => {
  let dataSource: DataSource;
  let ledger: StockLedgerService;
  let writeOffs: WriteOffService;
  let receipts: GoodsReceiptService;

  const call = <T>(fn: (actor: JwtPayload) => Promise<T>) =>
    TenantContext.run(tenant as never, () =>
      fn({
        sub: randomUUID(),
        email: 'serial@example.invalid',
        role: UserRole.ADMIN,
        tenantId: tenant.tenantId,
        schemaName: tenant.schemaName,
        jti: randomUUID(),
        type: 'tenant',
      }),
    );

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        AssetLifecycleEvent,
        AssetLoanAssignment,
        GoodsReceipt,
        GoodsReceiptLine,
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
      ],
      synchronize: false,
      logging: false,
    });
    await dataSource.initialize();

    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Lotes sintéticos', $2, $3, 'ACTIVE', 'lot@example.invalid')`,
      [tenant.tenantId, tenant.slug, tenant.schemaName],
    );
    await dataSource.query(`CREATE SCHEMA "${tenant.schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, tenant.schemaName, tenant.slug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    await runInTenantSchema(dataSource, tenant.schemaName, (qr) =>
      qr.manager.insert(
        StockLocation,
        [
          { id: tenant.main, code: 'PRINCIPAL', type: StockLocationType.MAIN_WAREHOUSE },
          { id: tenant.office, code: 'OFICINA', type: StockLocationType.OFFICE_STOCK },
          { id: tenant.customer, code: 'CLIENTE', type: StockLocationType.CUSTOMER_SITE },
          {
            id: tenant.technician,
            code: 'TECNICO',
            type: StockLocationType.MOBILE_TECHNICIAN,
            responsibleRefId: randomUUID(),
            maxCapacity: '1000',
          },
        ].map((location) => ({
          ...location,
          tenantId: tenant.tenantId,
          name: location.code,
          status: StockLocationStatus.ACTIVE,
        })),
      ),
    );

    const lifecycle = new AssetLifecycleService(dataSource);
    const loans = new AssetLoanService(dataSource);
    const publisher = new InventoryDomainEventPublisher(new EventEmitter2());
    const assets = new SerializedAssetService(
      dataSource,
      lifecycle,
      {} as never,
      {} as never,
      loans,
    );
    const costing = {
      resolveSealedUnitCostWithManager: jest.fn().mockResolvedValue(null),
      resolveUnitCostContextWithManager: jest
        .fn()
        .mockResolvedValue({ sealedUnitCost: null, baseUnitCostScale: 2 }),
      applyReceiptCostingWithManager: jest.fn(),
    } as never;
    ledger = new StockLedgerService(
      dataSource,
      new StockBalanceService(dataSource),
      assets,
      lifecycle,
      costing,
      loans,
      publisher,
      mobileUnitConfirmationsForTest(),
    );
    writeOffs = new WriteOffService(dataSource, ledger, publisher, writeOffRespondersForTest());
    receipts = new GoodsReceiptService(
      dataSource,
      // Solo se usa la lectura de la orden.
      { requirePurchaseOrder: PurchasingService.prototype.requirePurchaseOrder } as never,
      ledger,
      assets,
      costing,
      publisher,
    );
  }, 300_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${tenant.schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenant.tenantId]);
      await dataSource.destroy();
    }
  });

  const sale = (request: Request) =>
    call((actor) =>
      ledger.recordSale(
        SaleMovementSchema.parse({
          locationId: tenant.main,
          commercialRefId: 'VENTA-001',
          quantity: 1,
          ...request,
        }),
        actor,
      ),
    );
  const consume = (request: Request) =>
    call((actor) =>
      ledger.recordInternalConsumption(
        InternalConsumptionSchema.parse({
          locationId: tenant.main,
          costCenterRefId: 'CC-001',
          reason: 'Uso interno',
          quantity: 1,
          ...request,
        }),
        actor,
      ),
    );
  const transfer = (request: Request) =>
    call((actor) =>
      ledger.transfer(
        TransferStockSchema.parse({
          sourceLocationId: tenant.main,
          destinationLocationId: tenant.technician,
          handoffReference: 'ACTA-001',
          quantity: 1,
          ...request,
        }),
        actor,
      ),
    );
  const giveBack = (request: Request) =>
    call((actor) =>
      ledger.recordReturn(
        ReturnAssetSchema.parse({
          sourceLocationId: tenant.customer,
          destinationLocationId: tenant.main,
          targetStatus: SerializedAssetStatus.IN_TRANSIT,
          ...request,
        }),
        actor,
      ),
    );
  const install = (unit: Unit) =>
    call((actor) =>
      ledger.recordExecutionOrderMovement(
        ExecutionOrderMovementSchema.parse({
          executionOrderId: randomUUID(),
          itemId: unit.itemId,
          technicianCustodyId: tenant.technician,
          serialNumber: unit.serial,
          customerSiteLocationId: tenant.customer,
          subscriberId: randomUUID(),
          action: ExecutionOrderItemAction.INSTALL,
          finalDisposition: InventoryDisposition.INSTALLED_AT_CUSTOMER,
        }),
        actor,
      ),
    );
  const requestWriteOff = (request: Request) =>
    call((actor) =>
      writeOffs.createRequest(
        WriteOffAssetSchema.parse({
          locationId: tenant.main,
          reason: WriteOffReason.LOST,
          quantity: 1,
          ...request,
        }),
        actor,
      ),
    );
  const approve = (writeOffId: string) => call((actor) => writeOffs.approve(writeOffId, actor));

  /** Producto nuevo recibido por una orden de compra aprobada en la bodega principal. */
  async function receive(
    quantity: number,
    trackingMode = InventoryTrackingMode.SERIALIZED,
  ): Promise<{ itemId: string; units: Unit[] }> {
    const itemId = randomUUID();
    const purchaseOrderId = randomUUID();
    const lineId = randomUUID();
    const serialized = trackingMode !== InventoryTrackingMode.CONSUMABLE;
    const serialNumbers = serialized
      ? Array.from({ length: quantity }, () => `SN-${randomUUID().slice(0, 8)}`.toUpperCase())
      : [];
    await runInTenantSchema(dataSource, tenant.schemaName, async (qr) => {
      const categoryId = randomUUID();
      await qr.manager.insert(InventoryCategory, {
        id: categoryId,
        tenantId: tenant.tenantId,
        code: `C-${itemId.slice(0, 8)}`,
        codePrefix: nextSequence(),
        name: `Categoría ${itemId.slice(0, 8)}`,
      });
      await qr.manager.insert(InventoryItem, {
        id: itemId,
        tenantId: tenant.tenantId,
        sku: `SKU-${itemId.slice(0, 8)}`,
        name: 'Producto sintético',
        category: InventoryItemCategory.CONSUMABLES,
        categoryId,
        trackingMode,
        unitOfMeasure: 'UNIT',
        status: InventoryItemStatus.ACTIVE,
      });
      await qr.manager.insert(PurchaseOrder, {
        id: purchaseOrderId,
        tenantId: tenant.tenantId,
        orderNumber: `OC-${nextSequence()}`,
        partyRefId: randomUUID(),
        status: PurchaseOrderStatus.APPROVED,
      });
      await qr.manager.insert(PurchaseOrderLine, {
        id: lineId,
        tenantId: tenant.tenantId,
        purchaseOrderId,
        itemId,
        quantity: String(quantity),
        unitCost: '1',
      });
    });
    await call((actor) =>
      receipts.receivePurchaseOrder(
        purchaseOrderId,
        {
          destinationLocationId: tenant.main,
          lines: [
            { purchaseOrderLineId: lineId, itemId, quantityReceived: quantity, serialNumbers },
          ],
        } as never,
        actor,
      ),
    );
    const assets = await runInTenantSchema(dataSource, tenant.schemaName, (qr) =>
      qr.manager.find(SerializedAsset, {
        where: { tenantId: tenant.tenantId, inventoryItemId: itemId },
        order: { serialNumber: 'ASC' },
      }),
    );
    return {
      itemId,
      units: assets.map((asset) => ({
        itemId,
        assetId: asset.id,
        serial: asset.serialNumber!,
        lotId: asset.lotId!,
      })),
    };
  }

  /** Saldos con existencias: «UBICACIÓN lote|sin lote: cantidad». */
  const balances = (itemId: string) =>
    runInTenantSchema(dataSource, tenant.schemaName, async (qr) => {
      const rows = await qr.manager.find(StockBalance, {
        where: { tenantId: tenant.tenantId, itemId },
      });
      const locations = await qr.manager.find(StockLocation, {
        where: { tenantId: tenant.tenantId },
      });
      return rows
        .filter((row) => Number(row.quantityOnHand) !== 0)
        .map((row) => {
          const code = locations.find((location) => location.id === row.locationId)!.code;
          return `${code} ${row.lotId ? 'lote' : 'sin lote'}: ${Number(row.quantityOnHand)}`;
        })
        .sort();
    });

  const assetState = (assetId: string) =>
    runInTenantSchema(dataSource, tenant.schemaName, async (qr) => {
      const asset = await qr.manager.findOneByOrFail(SerializedAsset, { id: assetId });
      return [asset.currentStatus, asset.currentLocationId];
    });

  /** Saldo que dejaron los movimientos anteriores al lote: se pasa una unidad a «sin lote». */
  const unlot = (itemId: string) =>
    runInTenantSchema(dataSource, tenant.schemaName, async (qr) => {
      await qr.query(
        `UPDATE stock_balances SET quantity_on_hand = quantity_on_hand - 1
          WHERE item_id = $1 AND location_id = $2 AND lot_id IS NOT NULL`,
        [itemId, tenant.main],
      );
      await qr.manager.insert(StockBalance, {
        tenantId: tenant.tenantId,
        itemId,
        locationId: tenant.main,
        quantityOnHand: '1',
      });
    });

  const operations = [
    {
      name: 'venta',
      status: SerializedAssetStatus.SOLD,
      run: (unit: Unit, extra: Request = {}) =>
        sale({ itemId: unit.itemId, serialNumber: unit.serial, ...extra }),
    },
    {
      name: 'consumo',
      status: SerializedAssetStatus.INTERNAL_CONSUMED,
      run: (unit: Unit, extra: Request = {}) =>
        consume({ itemId: unit.itemId, serialNumber: unit.serial, ...extra }),
    },
    {
      name: 'traslado',
      status: SerializedAssetStatus.ASSIGNED_TO_TECHNICIAN,
      run: (unit: Unit, extra: Request = {}) =>
        transfer({ itemId: unit.itemId, serialNumber: unit.serial, ...extra }),
    },
  ];

  it('la recepción real deja el equipo y su saldo bajo un lote', async () => {
    const { itemId, units } = await receive(2);

    expect(units.map((unit) => Boolean(unit.lotId))).toEqual([true, true]);
    expect(await balances(itemId)).toEqual(['PRINCIPAL lote: 2']);
  });

  it.each(operations)(
    '$name sin lotId descuenta el lote del equipo y su reintento no da conflicto',
    async ({ name, status, run }) => {
      const { itemId, units } = await receive(1);
      const key = { idempotencyKey: `lote-${itemId}` };

      const first = await run(units[0]!, key);
      await expect(run(units[0]!, key)).resolves.toMatchObject({
        created: false,
        movement: { id: first.movement.id },
      });

      expect(await balances(itemId)).toEqual(name === 'traslado' ? ['TECNICO lote: 1'] : []);
      expect((await assetState(units[0]!.assetId))[0]).toBe(status);
    },
  );

  it('la baja solo con el equipo descuenta su lote; reintentar no la duplica', async () => {
    const { itemId, units } = await receive(1);
    const request = { serializedAssetId: units[0]!.assetId, idempotencyKey: `baja-${itemId}` };

    const pending = await requestWriteOff(request);
    expect((await requestWriteOff(request)).id).toBe(pending.id);
    const first = await approve(pending.id);
    const again = await approve(pending.id);

    expect(again.movementResult.movement.id).toBe(first.movementResult.movement.id);
    expect(await balances(itemId)).toEqual([]);
    expect(await assetState(units[0]!.assetId)).toEqual([SerializedAssetStatus.LOST, null]);
  });

  it('entrega a técnico, instalación, devolución en tránsito y recepción mueven el lote', async () => {
    const { itemId, units } = await receive(2);
    const unit = units[0]!;
    const identified = { itemId, serialNumber: unit.serial };

    await transfer(identified);
    expect(await balances(itemId)).toEqual(['PRINCIPAL lote: 1', 'TECNICO lote: 1']);

    await install(unit);
    expect(await balances(itemId)).toEqual(['CLIENTE lote: 1', 'PRINCIPAL lote: 1']);

    const toTransit = { ...identified, idempotencyKey: `retiro-${itemId}` };
    const removed = await giveBack(toTransit);
    await expect(giveBack(toTransit)).resolves.toMatchObject({
      created: false,
      movement: { id: removed.movement.id },
    });
    expect(await balances(itemId)).toEqual(['PRINCIPAL lote: 1']);

    const toTesting = {
      ...identified,
      targetStatus: SerializedAssetStatus.IN_TESTING,
      idempotencyKey: `recepcion-${itemId}`,
    };
    const received = await giveBack(toTesting);
    await expect(giveBack(toTesting)).resolves.toMatchObject({
      created: false,
      movement: { id: received.movement.id },
    });
    expect(await balances(itemId)).toEqual(['PRINCIPAL lote: 2']);
    expect(await assetState(unit.assetId)).toEqual([SerializedAssetStatus.IN_TESTING, tenant.main]);
  });

  it('la devolución con el equipo instalado entra al destino con el lote que sale', async () => {
    const { itemId, units } = await receive(1);
    await transfer({ itemId, serialNumber: units[0]!.serial });
    await install(units[0]!);

    await giveBack({
      itemId,
      serialNumber: units[0]!.serial,
      targetStatus: SerializedAssetStatus.IN_TRANSIT,
    });
    await giveBack({
      itemId,
      serialNumber: units[0]!.serial,
      targetStatus: SerializedAssetStatus.IN_TESTING,
      destinationLocationId: tenant.office,
    });

    expect(await balances(itemId)).toEqual(['OFICINA lote: 1']);
  });

  it.each(operations)(
    '$name con saldo antiguo sin lote sigue funcionando',
    async ({ name, run }) => {
      const { itemId, units } = await receive(1);
      await unlot(itemId);

      await run(units[0]!);

      expect(await balances(itemId)).toEqual(name === 'traslado' ? ['TECNICO sin lote: 1'] : []);
    },
  );

  it('con saldo en ambos, sale el lote del equipo, también al trasladar', async () => {
    const sold = await receive(2);
    await unlot(sold.itemId);
    const moved = await receive(2);
    await unlot(moved.itemId);

    await sale({ itemId: sold.itemId, serialNumber: sold.units[0]!.serial });
    await transfer({ itemId: moved.itemId, serialNumber: moved.units[0]!.serial });

    expect(await balances(sold.itemId)).toEqual(['PRINCIPAL sin lote: 1']);
    expect(await balances(moved.itemId)).toEqual(['PRINCIPAL sin lote: 1', 'TECNICO lote: 1']);
  });

  it.each(operations)(
    '$name con el lote de otro equipo responde 400 y no toca nada',
    async ({ run }) => {
      const own = await receive(1);
      const other = await receive(1);

      const attempt = run(own.units[0]!, { lotId: other.units[0]!.lotId });

      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toThrow(FOREIGN_LOT);
      expect(await balances(own.itemId)).toEqual(['PRINCIPAL lote: 1']);
    },
  );

  it('devolución con un lote ajeno responde 400; con el suyo funciona', async () => {
    const { itemId, units } = await receive(1);
    const other = await receive(1);
    await transfer({ itemId, serialNumber: units[0]!.serial, lotId: units[0]!.lotId });
    await install(units[0]!);
    const request = { itemId, serialNumber: units[0]!.serial };

    await expect(giveBack({ ...request, lotId: other.units[0]!.lotId })).rejects.toThrow(
      FOREIGN_LOT,
    );
    expect(await balances(itemId)).toEqual(['CLIENTE lote: 1']);
    await giveBack({ ...request, lotId: units[0]!.lotId });
    expect(await balances(itemId)).toEqual([]);
  });
});
