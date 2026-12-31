/**
 * Reparto por lotes del material por cantidad cuando la petición no indica `lotId`, contra
 * PostgreSQL real. El material entra por la recepción real de compras, con su costeo.
 *
 * Ejecutar (la base debe ser desechable):
 *   DB_NAME=test IWANA_DB_INTEGRATION_AVAILABLE=true pnpm --filter @iwana/api test:integration -- --runTestsByPath src/modules/inventory/tests/quantity-lot-split.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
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
  StockLocation,
  StockLot,
  StockMovement,
  StockMovementLine,
  TenantContext,
  dataSourceOptions,
  runInTenantSchema,
} from '@iwana/db';
import {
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
  InternalConsumptionSchema,
  ReturnAssetSchema,
  SaleMovementSchema,
  TransferStockSchema,
  WriteOffAssetSchema,
} from '../dto';
import { AssetLifecycleService } from '../services/asset-lifecycle.service';
import { AssetLoanService } from '../services/asset-loan.service';
import { GoodsReceiptService } from '../services/goods-receipt.service';
import { InventoryCostingService } from '../services/inventory-costing.service';
import { InventoryDomainEventPublisher } from '../services/inventory-domain-event-publisher.service';
import { PurchasingService } from '../services/purchasing.service';
import { SerializedAssetService } from '../services/serialized-asset.service';
import {
  StockBalanceService,
  buildStockBalanceLocationLockKey,
} from '../services/stock-balance.service';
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
  schemaName: ephemeralSchemaName('tenant_inv_split_'),
  slug: `inv-split-${id.slice(0, 8)}`,
  main: randomUUID(),
  office: randomUUID(),
};

type Request = Record<string, unknown>;

(enabled ? describe : describe.skip)('reparto por lotes del material (DB real)', () => {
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
       VALUES ($1, 'Reparto sintético', $2, $3, 'ACTIVE', 'split@example.invalid')`,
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
    const costing = new InventoryCostingService();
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

  async function createItem(trackingMode = InventoryTrackingMode.CONSUMABLE) {
    const itemId = randomUUID();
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
    });
    return itemId;
  }

  /** Una orden de compra aprobada y su recepción real: un lote nuevo en la bodega principal. */
  async function receive(
    itemId: string,
    lotNumber: string,
    quantity: number,
    options: { expiryDate?: string; unitCost?: number; serialNumbers?: string[] } = {},
  ) {
    const purchaseOrderId = randomUUID();
    const lineId = randomUUID();
    await runInTenantSchema(dataSource, tenant.schemaName, async (qr) => {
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
        unitCost: String(options.unitCost ?? 1),
      });
    });
    await call((actor) =>
      receipts.receivePurchaseOrder(
        purchaseOrderId,
        {
          destinationLocationId: tenant.main,
          lines: [
            {
              purchaseOrderLineId: lineId,
              itemId,
              quantityReceived: quantity,
              lotNumber,
              expiryDate: options.expiryDate ?? null,
              serialNumbers: options.serialNumbers ?? [],
            },
          ],
        } as never,
        actor,
      ),
    );
    return runInTenantSchema(
      dataSource,
      tenant.schemaName,
      async (qr) =>
        (await qr.manager.findOneByOrFail(StockLot, { itemId, lotNumber })).id as string,
    );
  }

  /** Saldos con existencias: «UBICACIÓN lote: cantidad»; «-» es el saldo sin lote. */
  const balances = (itemId: string) =>
    runInTenantSchema(dataSource, tenant.schemaName, async (qr) => {
      const rows = await qr.manager.find(StockBalance, {
        where: { tenantId: tenant.tenantId, itemId },
      });
      const lots = await qr.manager.find(StockLot, {
        where: { tenantId: tenant.tenantId, itemId },
      });
      return rows
        .filter((row) => Number(row.quantityOnHand) !== 0)
        .map((row) => {
          const code = row.locationId === tenant.main ? 'P' : 'O';
          const lot = lots.find((candidate) => candidate.id === row.lotId)?.lotNumber ?? '-';
          return `${code} ${lot}: ${Number(row.quantityOnHand)}`;
        })
        .sort();
    });

  const setBalance = (itemId: string, lotId: string, values: Partial<StockBalance>) =>
    runInTenantSchema(dataSource, tenant.schemaName, (qr) =>
      qr.manager.update(StockBalance, { itemId, lotId, locationId: tenant.main }, values),
    );

  /** Saldo anterior a los lotes. */
  const addUnlotted = (itemId: string, quantity: number) =>
    runInTenantSchema(dataSource, tenant.schemaName, (qr) =>
      qr.manager.insert(StockBalance, {
        tenantId: tenant.tenantId,
        itemId,
        locationId: tenant.main,
        quantityOnHand: String(quantity),
      }),
    );

  const sale = (request: Request) =>
    call((actor) =>
      ledger.recordSale(
        SaleMovementSchema.parse({
          locationId: tenant.main,
          commercialRefId: 'VENTA-001',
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
          ...request,
        }),
        actor,
      ),
    );
  const giveBack = (request: Request) =>
    call((actor) =>
      ledger.recordReturn(
        ReturnAssetSchema.parse({
          sourceLocationId: tenant.main,
          destinationLocationId: tenant.office,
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
          destinationLocationId: tenant.office,
          handoffReference: 'ACTA-001',
          ...request,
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
          ...request,
        }),
        actor,
      ),
    );
  const approve = (writeOffId: string) => call((actor) => writeOffs.approve(writeOffId, actor));
  const writeOff = async (request: Request) =>
    (await approve((await requestWriteOff(request)).id)).movementResult;

  const operations = [
    { name: 'venta', run: sale, moves: false },
    { name: 'consumo', run: consume, moves: false },
    { name: 'devolución', run: giveBack, moves: true },
    { name: 'baja', run: writeOff, moves: false },
    { name: 'traslado', run: transfer, moves: true },
  ];

  describe.each(operations)('$name', ({ name, run, moves }) => {
    const arrived = (...rows: string[]) => (moves ? rows : []);

    it('con un solo lote', async () => {
      const itemId = await createItem();
      await receive(itemId, 'A', 5);

      await run({ itemId, quantity: 3 });

      expect(await balances(itemId)).toEqual([...arrived('O A: 3'), 'P A: 2'].sort());
    });

    it('con dos lotes sale primero el que vence antes', async () => {
      const itemId = await createItem();
      await receive(itemId, 'A', 2, { expiryDate: '2028-06-30' });
      await receive(itemId, 'B', 2, { expiryDate: '2028-01-31' });

      const result = await run({ itemId, quantity: 3 });

      expect(await balances(itemId)).toEqual([...arrived('O A: 1', 'O B: 2'), 'P A: 1'].sort());
      expect(result.lines).toHaveLength(moves ? 4 : 2);
    });

    it('con lote y saldo sin lote, el sin lote sale al final', async () => {
      const itemId = await createItem();
      await receive(itemId, 'A', 2);
      await addUnlotted(itemId, 2);

      await run({ itemId, quantity: 3 });

      expect(await balances(itemId)).toEqual([...arrived('O -: 1', 'O A: 2'), 'P -: 1'].sort());
    });

    it('solo con saldo antiguo sin lote funciona como antes', async () => {
      const itemId = await createItem();
      await addUnlotted(itemId, 5);

      const result = await run({ itemId, quantity: 3 });

      expect(await balances(itemId)).toEqual([...arrived('O -: 3'), 'P -: 2'].sort());
      expect(result.lines).toHaveLength(moves ? 2 : 1);
    });

    it('no toca lo comprometido', async () => {
      const itemId = await createItem();
      const first = await receive(itemId, 'A', 5, { expiryDate: '2028-01-31' });
      await receive(itemId, 'B', 5, { expiryDate: '2028-06-30' });
      await setBalance(itemId, first, { quantityReserved: '4' });

      await run({ itemId, quantity: 5 });

      expect(await balances(itemId)).toEqual(
        [...arrived('O A: 1', 'O B: 4'), 'P A: 4', 'P B: 1'].sort(),
      );
    });

    it('si el total disponible no alcanza responde 400 y no mueve nada', async () => {
      const itemId = await createItem();
      const first = await receive(itemId, 'A', 2);
      await receive(itemId, 'B', 2);
      await setBalance(itemId, first, { quantityReserved: '1' });

      const attempt = run({ itemId, quantity: 4 });

      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toThrow(
        'No hay disponible suficiente: 4.00 en existencia, 1.00 reservados.',
      );
      expect(await balances(itemId)).toEqual(['P A: 2', 'P B: 2']);
    });

    if (name !== 'baja') {
      it('con lotId sale solo ese lote', async () => {
        const itemId = await createItem();
        await receive(itemId, 'A', 3, { expiryDate: '2028-01-31' });
        const later = await receive(itemId, 'B', 3, { expiryDate: '2028-06-30' });

        await run({ itemId, quantity: 2, lotId: later });

        expect(await balances(itemId)).toEqual([...arrived('O B: 2'), 'P A: 3', 'P B: 1'].sort());
      });

      it('el reintento con clave de un movimiento repartido no depende del reparto actual', async () => {
        const itemId = await createItem();
        await receive(itemId, 'A', 2, { expiryDate: '2028-06-30' });
        await receive(itemId, 'B', 2, { expiryDate: '2028-03-31' });
        const request = { itemId, quantity: 3, idempotencyKey: `split-${itemId}` };
        const first = await run(request);
        // Un lote nuevo que vence antes cambiaría el reparto de hoy.
        await receive(itemId, 'C', 5, { expiryDate: '2028-01-31' });
        const before = await balances(itemId);

        await expect(run(request)).resolves.toMatchObject({
          created: false,
          movement: { id: first.movement.id },
        });
        await expect(run({ ...request, quantity: 2 })).rejects.toBeInstanceOf(ConflictException);
        expect(await balances(itemId)).toEqual(before);
      });

      it('reconoce un movimiento de una sola línea registrado con lote', async () => {
        const itemId = await createItem();
        const lotId = await receive(itemId, 'A', 5);
        const key = `una-${itemId}`;
        const first = await run({ itemId, quantity: 3, lotId, idempotencyKey: key });

        await expect(run({ itemId, quantity: 3, idempotencyKey: key })).resolves.toMatchObject({
          created: false,
          movement: { id: first.movement.id },
        });
      });
    }
  });

  it('baja: aprobar dos veces un reparto no lo duplica', async () => {
    const itemId = await createItem();
    await receive(itemId, 'A', 2);
    await receive(itemId, 'B', 2);
    const request = { itemId, quantity: 3, idempotencyKey: `baja-${itemId}` };
    const pending = await requestWriteOff(request);
    expect((await requestWriteOff(request)).id).toBe(pending.id);

    const first = await approve(pending.id);
    const again = await approve(pending.id);

    expect(again.movementResult.movement.id).toBe(first.movementResult.movement.id);
    expect(again.movementResult.lines).toHaveLength(2);
    expect(await balances(itemId)).toEqual(['P B: 1']);
  });

  it.each([
    { name: 'venta', run: sale },
    { name: 'traslado', run: transfer },
  ])(
    'dos operaciones de $name simultáneas que juntas superan el saldo: solo pasa una',
    async ({ run }) => {
      const itemId = await createItem();
      await receive(itemId, 'A', 2);
      await receive(itemId, 'B', 2);

      const results = await Promise.allSettled(
        ['uno', 'dos'].map((n) => run({ itemId, quantity: 3, idempotencyKey: `${n}-${itemId}` })),
      );

      expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(results.find((result) => result.status === 'rejected')).toMatchObject({
        reason: expect.any(BadRequestException),
      });
    },
  );

  it('dos ventas simultáneas que caben juntas pasan las dos: la segunda reparte lo que queda', async () => {
    const itemId = await createItem();
    await receive(itemId, 'A', 2, { expiryDate: '2028-01-31' });
    await receive(itemId, 'B', 2, { expiryDate: '2028-06-30' });

    // Se retiene el saldo para que las dos ventas lleguen a la vez al reparto.
    const gate = dataSource.createQueryRunner();
    await gate.startTransaction();
    await gate.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      buildStockBalanceLocationLockKey({
        tenantId: tenant.tenantId,
        itemId,
        locationId: tenant.main,
      }),
    ]);
    const sales = Promise.allSettled(
      ['uno', 'dos'].map((n) => sale({ itemId, quantity: 2, idempotencyKey: `${n}-${itemId}` })),
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    await gate.commitTransaction();
    await gate.release();

    expect((await sales).map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(await balances(itemId)).toEqual([]);
  });

  it('traslados simultáneos en sentidos opuestos no se bloquean entre sí', async () => {
    const itemId = await createItem();
    await receive(itemId, 'A', 10);
    await receive(itemId, 'B', 10);
    await transfer({ itemId, quantity: 10, idempotencyKey: `ida-${itemId}` });

    for (let round = 0; round < 8; round += 1) {
      const results = await Promise.allSettled([
        transfer({ itemId, quantity: 1, idempotencyKey: `a-${round}-${itemId}` }),
        transfer({
          itemId,
          quantity: 1,
          idempotencyKey: `b-${round}-${itemId}`,
          sourceLocationId: tenant.office,
          destinationLocationId: tenant.main,
        }),
      ]);
      const failures = results.flatMap((result) =>
        result.status === 'rejected' ? [String(result.reason)] : [],
      );
      // La numeración del movimiento puede chocar entre transacciones; un interbloqueo no.
      expect(failures.filter((failure) => !failure.includes('movement_number'))).toEqual([]);
    }
  }, 60_000);

  it('baja del sobrante sin equipo: reparte solo entre los lotes con sobrante', async () => {
    const itemId = await createItem(InventoryTrackingMode.SERIALIZED);
    const serials = () => [1, 2].map(() => `SN-${randomUUID().slice(0, 8)}`.toUpperCase());
    const [firstSerials, laterSerials] = [serials(), serials()];
    await receive(itemId, 'A', 2, { expiryDate: '2028-01-31', serialNumbers: firstSerials });
    await receive(itemId, 'B', 2, { expiryDate: '2028-06-30', serialNumbers: laterSerials });
    const unregister = (serialNumber: string) =>
      runInTenantSchema(dataSource, tenant.schemaName, (qr) =>
        qr.manager.update(SerializedAsset, { serialNumber }, { currentLocationId: null }),
      );

    // El sobrante está en B aunque A venza antes.
    await unregister(laterSerials[0]!);
    await writeOff({ itemId, quantity: 1 });
    expect(await balances(itemId)).toEqual(['P A: 2', 'P B: 1']);

    await unregister(firstSerials[0]!);
    await unregister(laterSerials[1]!);
    await writeOff({ itemId, quantity: 2 });
    expect(await balances(itemId)).toEqual(['P A: 1']);
  });

  it('el valor de inventario y el costo promedio quedan coherentes', async () => {
    const itemId = await createItem();
    await receive(itemId, 'A', 5, { unitCost: 10 });
    await receive(itemId, 'B', 5, { unitCost: 20 });
    const averageCost = () =>
      runInTenantSchema(dataSource, tenant.schemaName, async (qr) =>
        Number((await qr.manager.findOneByOrFail(InventoryItem, { id: itemId })).averageCost),
      );
    expect(await averageCost()).toBe(15);

    const result = await sale({ itemId, quantity: 7 });

    expect(result.lines.map((line) => [Number(line.quantity), Number(line.unitCost)])).toEqual([
      [-5, 15],
      [-2, 15],
    ]);
    expect(await averageCost()).toBe(15);
    expect(await balances(itemId)).toEqual(['P B: 3']);
  });
});
