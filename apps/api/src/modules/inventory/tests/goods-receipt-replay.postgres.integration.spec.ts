/**
 * Recepción de una orden de compra contra PostgreSQL real: recepciones simultáneas, reintento con
 * la misma `idempotencyKey` y saldos pendientes con decimales.
 *
 * Ejecutar (la base debe ser desechable), desde apps/api:
 *   DB_NAME=test pnpm exec jest --config jest.integration.config.js --runInBand src/modules/inventory/tests/goods-receipt-replay.postgres.integration.spec.ts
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
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseRequestLine,
  SerializedAsset,
  StockBalance,
  StockCount,
  StockCountLine,
  StockLocation,
  StockLot,
  StockMovement,
  StockMovementLine,
  StockMovementTax,
  TenantContext,
  dataSourceOptions,
  runInTenantSchema,
} from '@iwana/db';
import {
  InventoryItemCategory,
  InventoryItemStatus,
  InventoryTrackingMode,
  PurchaseOrderStatus,
  StockLocationStatus,
  StockLocationType,
  UserRole,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { AssetLifecycleService } from '../services/asset-lifecycle.service';
import { AssetLoanService } from '../services/asset-loan.service';
import { CounterPurchaseService } from '../services/counter-purchase.service';
import { CycleCountService } from '../services/cycle-count.service';
import { GoodsReceiptService } from '../services/goods-receipt.service';
import { InventoryCostingService } from '../services/inventory-costing.service';
import { InventoryDomainEventPublisher } from '../services/inventory-domain-event-publisher.service';
import { acquireTransactionAdvisoryLock } from '../services/inventory-postgres.util';
import { PurchasingService } from '../services/purchasing.service';
import { SerializedAssetService } from '../services/serialized-asset.service';
import {
  buildStockBalanceLocationLockKey,
  StockBalanceService,
} from '../services/stock-balance.service';
import { StockLedgerService } from '../services/stock-ledger.service';
import { holdWhile } from './support/hold-while';
import { mobileUnitConfirmationsForTest } from './helpers/mobile-unit-confirmations.fixture';

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';

// Prefijo de categoría único por corrida: tres caracteres de un UUID pueden chocar.
let sequence = 0;
const nextSequence = () => (sequence += 1).toString(36).toUpperCase().padStart(3, '0');

const id = randomUUID();
const tenant = {
  tenantId: id,
  schemaName: ephemeralSchemaName('tenant_inv_receipt_'),
  slug: `inv-receipt-${id.slice(0, 8)}`,
  main: randomUUID(),
  office: randomUUID(),
};

interface Order {
  orderId: string;
  lineId: string;
  itemId: string;
}

(enabled ? describe : describe.skip)('recepción de una orden de compra (DB real)', () => {
  let dataSource: DataSource;
  let service: GoodsReceiptService;
  let published: jest.SpyInstance;
  let costing: InventoryCostingService;
  let purchases: CounterPurchaseService;
  let counts: CycleCountService;

  const inSchema = <T>(fn: Parameters<typeof runInTenantSchema<T>>[2]) =>
    runInTenantSchema(dataSource, tenant.schemaName, fn);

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
        PurchaseOrder,
        PurchaseOrderLine,
        PurchaseRequestLine,
        SerializedAsset,
        StockBalance,
        StockCount,
        StockCountLine,
        StockLocation,
        StockLot,
        StockMovement,
        StockMovementLine,
        StockMovementTax,
      ],
      synchronize: false,
      logging: false,
    });
    await dataSource.initialize();

    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Recepción sintética', $2, $3, 'ACTIVE', 'recepcion@example.invalid')`,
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
    await inSchema((qr) =>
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
    published = jest.spyOn(publisher, 'publishAfterCommittedMovement');
    const assets = new SerializedAssetService(
      dataSource,
      lifecycle,
      {} as never,
      {} as never,
      loans,
    );
    costing = new InventoryCostingService();
    const ledger = new StockLedgerService(
      dataSource,
      new StockBalanceService(dataSource),
      assets,
      lifecycle,
      costing,
      loans,
      publisher,
      mobileUnitConfirmationsForTest(),
    );
    service = new GoodsReceiptService(
      dataSource,
      // Solo se usa la lectura de la orden.
      { requirePurchaseOrder: PurchasingService.prototype.requirePurchaseOrder } as never,
      ledger,
      assets,
      costing,
      publisher,
    );
    counts = new CycleCountService(dataSource, ledger, publisher);
    purchases = new CounterPurchaseService(
      dataSource,
      ledger,
      assets,
      costing,
      publisher,
      { listByContext: async () => [] } as never,
      {
        assertNotBlockedForPurchasing: async () => undefined,
        assertOpenToNewPurchases: async () => undefined,
      } as never,
      { filterActiveSupplierRefs: async (refs: string[]) => new Set(refs) } as never,
    );
  }, 300_000);

  beforeEach(() => published.mockClear());

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${tenant.schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenant.tenantId]);
      await dataSource.destroy();
    }
  });

  /** Orden aprobada de una línea, de un producto nuevo o del indicado. */
  async function order(
    quantity: number,
    options: { itemId?: string; unitCost?: number; trackingMode?: InventoryTrackingMode } = {},
  ): Promise<Order> {
    const created = {
      orderId: randomUUID(),
      lineId: randomUUID(),
      itemId: options.itemId ?? randomUUID(),
    };
    await inSchema(async (qr) => {
      if (!options.itemId) {
        const categoryId = randomUUID();
        await qr.manager.insert(InventoryCategory, {
          id: categoryId,
          tenantId: tenant.tenantId,
          code: `C-${created.itemId.slice(0, 8)}`,
          codePrefix: nextSequence(),
          name: `Categoría ${created.itemId.slice(0, 8)}`,
        });
        await qr.manager.insert(InventoryItem, {
          id: created.itemId,
          tenantId: tenant.tenantId,
          sku: `SKU-${created.itemId.slice(0, 8)}`,
          name: 'Producto sintético',
          category: InventoryItemCategory.CONSUMABLES,
          categoryId,
          trackingMode: options.trackingMode ?? InventoryTrackingMode.CONSUMABLE,
          unitOfMeasure: 'UNIT',
          status: InventoryItemStatus.ACTIVE,
        });
      }
      await qr.manager.insert(PurchaseOrder, {
        id: created.orderId,
        tenantId: tenant.tenantId,
        orderNumber: `OC-${nextSequence()}`,
        partyRefId: randomUUID(),
        status: PurchaseOrderStatus.APPROVED,
      });
      await qr.manager.insert(PurchaseOrderLine, {
        id: created.lineId,
        tenantId: tenant.tenantId,
        purchaseOrderId: created.orderId,
        itemId: created.itemId,
        quantity: String(quantity),
        unitCost: String(options.unitCost ?? 1),
      });
    });
    return created;
  }

  const receive = (
    target: Order,
    quantityReceived: number,
    { line = {}, ...header }: Record<string, unknown> & { line?: Record<string, unknown> } = {},
  ) =>
    TenantContext.run(tenant as never, () =>
      service.receivePurchaseOrder(
        target.orderId,
        {
          destinationLocationId: tenant.main,
          lines: [
            {
              purchaseOrderLineId: target.lineId,
              itemId: target.itemId,
              quantityReceived,
              ...line,
            },
          ],
          ...header,
        } as never,
        {
          sub: randomUUID(),
          email: 'recepcion@example.invalid',
          role: UserRole.ADMIN,
          tenantId: tenant.tenantId,
          schemaName: tenant.schemaName,
          jti: randomUUID(),
          type: 'tenant',
        },
      ),
    );

  /** Todo lo que una recepción escribe sobre el producto y la orden. */
  const state = (target: Order) =>
    inSchema(async (qr) => {
      const { itemId } = target;
      const tenantId = tenant.tenantId;
      const balances = await qr.manager.find(StockBalance, { where: { tenantId, itemId } });
      const line = await qr.manager.findOneByOrFail(PurchaseOrderLine, { id: target.lineId });
      const purchaseOrder = await qr.manager.findOneByOrFail(PurchaseOrder, { id: target.orderId });
      return {
        receipts: await qr.manager.count(GoodsReceipt, {
          where: { tenantId, purchaseOrderId: target.orderId },
        }),
        movementLines: await qr.manager.count(StockMovementLine, { where: { tenantId, itemId } }),
        lots: await qr.manager.count(StockLot, { where: { tenantId, itemId } }),
        stock: balances.reduce((total, row) => total + Number(row.quantityOnHand), 0),
        received: line.receivedQuantity,
        order: purchaseOrder.status,
      };
    });

  const complete = (quantity: number) => ({
    receipts: 1,
    movementLines: 1,
    lots: 1,
    stock: quantity,
    received: quantity.toFixed(2),
    order: PurchaseOrderStatus.FULLY_RECEIVED,
  });

  it('dos recepciones simultáneas de la orden completa la ingresan una sola vez', async () => {
    const target = await order(5);

    const results = await Promise.allSettled([receive(target, 5), receive(target, 5)]);

    expect(await state(target)).toEqual(complete(5));
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const rejected = results.find(
      (result) => result.status === 'rejected',
    ) as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(BadRequestException);
    expect(published).toHaveBeenCalledTimes(1);
  });

  it('una segunda recepción que llega con la primera a medias no la repite', async () => {
    const target = await order(5);
    const applyCosting = costing.applyReceiptCostingWithManager.bind(costing);
    let second!: Promise<PromiseSettledResult<unknown>[]>;
    // La primera ya tomó el producto; se detiene hasta que la segunda espere por ella o termine.
    const paused = jest
      .spyOn(costing, 'applyReceiptCostingWithManager')
      .mockImplementationOnce(async (manager, ...args) => {
        await applyCosting(manager, ...args);
        const [{ pid }] = (await manager.query('SELECT pg_backend_pid() AS pid')) as [
          { pid: number },
        ];
        let finished = false;
        second = Promise.allSettled([receive(target, 5)]).finally(() => (finished = true));
        const deadline = Date.now() + 10_000;
        while (!finished) {
          const waiting = (await dataSource.query(
            'SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))',
            [pid],
          )) as unknown[];
          if (waiting.length > 0) break;
          if (Date.now() > deadline) throw new Error('La segunda no terminó ni quedó esperando.');
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      });
    try {
      await receive(target, 5);
      const [result] = await second;

      expect(await state(target)).toEqual(complete(5));
      expect(result).toMatchObject({
        status: 'rejected',
        reason: expect.any(BadRequestException),
      });
    } finally {
      paused.mockRestore();
    }
  });

  it('dos parciales simultáneas con la misma clave registran una sola', async () => {
    const target = await order(10);
    const once = () => receive(target, 2, { idempotencyKey: 'simultaneas' });

    const [one, two] = await Promise.all([once(), once()]);

    expect(two!.receipt.id).toBe(one!.receipt.id);
    expect(await state(target)).toEqual({
      ...complete(2),
      order: PurchaseOrderStatus.PARTIALLY_RECEIVED,
    });
    expect(published).toHaveBeenCalledTimes(1);
  });

  it('el reintento devuelve la misma recepción y no cambia el costo, aunque la orden ya esté completa', async () => {
    const previous = await order(2, { unitCost: 1 });
    await receive(previous, 2);
    const target = await order(2, { itemId: previous.itemId, unitCost: 3 });
    published.mockClear();
    const once = () => receive(target, 2, { idempotencyKey: 'reintento' });

    const first = await once();
    const retry = await once();

    // Por JSON, como las recibe la pantalla: la fecha de la primera respuesta aún es del driver.
    expect(JSON.parse(JSON.stringify(retry))).toMatchObject({
      receipt: {
        id: first.receipt.id,
        receiptNumber: first.receipt.receiptNumber,
        status: first.receipt.status,
      },
      movement: { id: first.movement!.id, movementNumber: first.movement!.movementNumber },
      lines: [{ id: first.lines[0]!.id }],
    });
    expect(await state(target)).toMatchObject({ receipts: 1, movementLines: 2, lots: 2, stock: 4 });
    const item = await inSchema((qr) =>
      qr.manager.findOneByOrFail(InventoryItem, { id: target.itemId }),
    );
    expect(Number(item.averageCost)).toBe(2);
    expect(published).toHaveBeenCalledTimes(1);
  });

  it('el reintento no duplica los equipos con serial, aunque lleguen en otro orden', async () => {
    const target = await order(4, { trackingMode: InventoryTrackingMode.SERIALIZED });
    const serials = [`SN-${target.itemId.slice(0, 8)}-1`, `SN-${target.itemId.slice(0, 8)}-2`];
    const once = (serialNumbers: string[]) =>
      receive(target, 2, { idempotencyKey: 'seriales', line: { serialNumbers } });

    const first = await once(serials);
    const retry = await once([...serials].reverse());

    expect(retry.receipt.id).toBe(first.receipt.id);
    expect(retry.lines.map((line) => line.id).sort()).toEqual(
      first.lines.map((line) => line.id).sort(),
    );
    expect(await state(target)).toMatchObject({ receipts: 1, lots: 1, stock: 2, received: '2.00' });
    const assets = await inSchema((qr) =>
      qr.manager.count(SerializedAsset, { where: { inventoryItemId: target.itemId } }),
    );
    expect(assets).toBe(2);
  });

  it('rechaza con 409 la misma clave con otros datos o sobre otra orden', async () => {
    const target = await order(10);
    const other = await order(10, { itemId: target.itemId });
    const key = { idempotencyKey: 'otros-datos' };
    const first = await receive(target, 2, key);
    published.mockClear();

    for (const attempt of [
      () => receive(target, 3, key),
      () => receive(target, 2, { ...key, destinationLocationId: tenant.office }),
      () => receive(target, 2, { ...key, notes: 'Otra nota' }),
      () => receive(target, 2, { ...key, line: { quantityDamaged: 1 } }),
      () => receive(other, 2, key),
      () => receive({ ...target, orderId: other.orderId }, 2, key),
    ]) {
      const retry = attempt();
      await expect(retry).rejects.toBeInstanceOf(ConflictException);
      await expect(retry).rejects.toThrow(
        `Esta recepción ya se registró como ${first.receipt.receiptNumber} con otros datos. ` +
          'Ciérrala y revisa la orden de compra antes de registrar otra.',
      );
    }

    expect(await state(target)).toMatchObject({ receipts: 1, movementLines: 1, stock: 2 });
    expect(await state(other)).toMatchObject({ receipts: 0, received: '0.00' });
    expect(published).not.toHaveBeenCalled();
  });

  it('dos parciales distintas suman, con clave propia o sin clave', async () => {
    const keyed = await order(5);
    await Promise.all([
      receive(keyed, 2, { idempotencyKey: 'parcial-1' }),
      receive(keyed, 3, { idempotencyKey: 'parcial-2' }),
    ]);
    const unkeyed = await order(4);
    await receive(unkeyed, 2);
    await receive(unkeyed, 2, { idempotencyKey: '  ' });

    expect(await state(keyed)).toEqual({ ...complete(5), receipts: 2, movementLines: 2, lots: 2 });
    expect(await state(unkeyed)).toEqual({
      ...complete(4),
      receipts: 2,
      movementLines: 2,
      lots: 2,
    });
  });

  it('si el primer intento falla, la clave queda libre', async () => {
    const target = await order(2);
    const key = { idempotencyKey: 'liberada' };

    await expect(receive(target, 3, key)).rejects.toBeInstanceOf(BadRequestException);
    await receive(target, 2, key);

    expect(await state(target)).toEqual(complete(2));
  });

  it('la misma clave en otra empresa no interfiere', async () => {
    const target = await order(2);
    await inSchema((qr) =>
      qr.query(
        `INSERT INTO goods_receipts
           (tenant_id, receipt_number, purchase_order_id, received_at, idempotency_key)
         VALUES ($1, 'GR-AJENA', $2, NOW(), 'compartida')`,
        [randomUUID(), target.orderId],
      ),
    );

    await receive(target, 2, { idempotencyKey: 'compartida' });

    expect(await state(target)).toEqual(complete(2));
  });

  it('ni la clave ni la huella salen en la respuesta', async () => {
    const target = await order(2);
    const once = () => receive(target, 1, { idempotencyKey: 'clave-oculta' });

    const responses = [await once(), await once()];

    expect(JSON.stringify(responses.map(({ receipt }) => receipt))).not.toMatch(
      /idempotencyKey|creationRequestHash/,
    );
    expect(JSON.stringify(responses)).not.toContain('clave-oculta');
  });

  it('recibe el saldo pendiente exacto con decimales', async () => {
    const partial = await order(2.3);
    await receive(partial, 2);
    await receive(partial, 0.3);
    expect(await state(partial)).toMatchObject({
      stock: 2.3,
      received: '2.30',
      order: PurchaseOrderStatus.FULLY_RECEIVED,
    });

    // 1,1 + 2,2 da 3,3000000000000003 en coma flotante.
    const withShortage = await order(3.3);
    await receive(withShortage, 1.1, { line: { quantityShortage: 2.2 } });
    expect(await state(withShortage)).toMatchObject({ stock: 1.1, received: '1.10' });
    await expect(receive(withShortage, 2.21)).rejects.toThrow('excede el saldo pendiente');
  });

  describe('varios productos en orden inverso', () => {
    const actor = { sub: randomUUID() } as never;
    const inTenant = <T>(fn: () => Promise<T>) => TenantContext.run(tenant as never, fn);

    /** Orden de dos productos, recibida del id mayor al menor. */
    async function pair() {
      const target = await order(5);
      const other = await order(5);
      const lineId = randomUUID();
      await inSchema((qr) =>
        qr.manager.insert(PurchaseOrderLine, {
          id: lineId,
          tenantId: tenant.tenantId,
          purchaseOrderId: target.orderId,
          itemId: other.itemId,
          quantity: '5',
          unitCost: '1',
        }),
      );
      const lines = [target, { ...other, lineId }]
        .sort((a, b) => (a.itemId < b.itemId ? 1 : -1))
        .map((line) => ({
          purchaseOrderLineId: line.lineId,
          itemId: line.itemId,
          quantityReceived: 5,
        }));
      const itemIds = lines.map((line) => line.itemId).reverse();
      return { itemIds, receiveBoth: () => receive(target, 5, { lines }) };
    }

    const purchase = (itemIds: string[], quantityReceived: number) =>
      inTenant(() =>
        purchases.record(
          {
            partyRefId: randomUUID(),
            invoiceNumber: `FAC-${nextSequence()}`,
            destinationLocationId: tenant.main,
            lines: itemIds.map((itemId) => ({ itemId, quantityReceived, unitCost: 1 })),
          } as never,
          actor,
        ),
      );

    const quantities = (itemIds: string[]) =>
      inSchema((qr) =>
        Promise.all(
          itemIds.map(async (itemId) =>
            (await qr.manager.findBy(StockBalance, { tenantId: tenant.tenantId, itemId }))
              .map((balance) => Number(balance.quantityOnHand))
              .sort(),
          ),
        ),
      );

    const bothFulfilled = [
      expect.objectContaining({ status: 'fulfilled' }),
      expect.objectContaining({ status: 'fulfilled' }),
    ];

    it('recibir mientras se compra en mostrador', async () => {
      const { itemIds, receiveBoth } = await pair();

      // Retiene las filas de los productos: cada una ya tomó el turno de costo del primero suyo.
      const results = await holdWhile(
        dataSource,
        tenant.schemaName,
        (manager) =>
          manager.query(
            'SELECT id FROM inventory_items WHERE id = ANY($1::uuid[]) FOR NO KEY UPDATE',
            [itemIds],
          ),
        [receiveBoth, () => purchase(itemIds, 3)],
      );

      expect(results).toEqual(bothFulfilled);
      expect(await quantities(itemIds)).toEqual([
        [3, 5],
        [3, 5],
      ]);
    });

    it('recibir mientras se cierra el conteo', async () => {
      const { itemIds, receiveBoth } = await pair();
      await purchase(itemIds, 9);
      const count = await inTenant(() =>
        counts.create({ locationId: tenant.main } as never, actor),
      );
      const lines = count.lines
        .filter((line) => itemIds.includes(line.itemId))
        .map((line) => ({ id: line.id, countedQty: 8 }));
      await inTenant(() => counts.update(count.id, { lines } as never, actor));

      // La recepción queda a mitad de sus saldos; el conteo toma los suyos por id.
      const results = await holdWhile(
        dataSource,
        tenant.schemaName,
        (manager) => manager.query('LOCK TABLE stock_balances IN EXCLUSIVE MODE'),
        [receiveBoth, () => inTenant(() => counts.close(count.id, actor))],
      );

      expect(results).toEqual(bothFulfilled);
      expect(await quantities(itemIds)).toEqual([
        [5, 8],
        [5, 8],
      ]);
    });
  });

  describe('dos acciones a la vez sobre la misma orden', () => {
    const actor = { sub: randomUUID() } as never;
    const act = (action: (purchasing: PurchasingService) => Promise<unknown>) => () =>
      TenantContext.run(tenant as never, () =>
        action(
          new PurchasingService(
            dataSource,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            { filterActiveSupplierRefs: async (refs: string[]) => new Set(refs) } as never,
          ),
        ),
      );
    const approve = ({ orderId }: Order) => act((p) => p.approvePurchaseOrder(orderId, actor));
    const cancel = ({ orderId }: Order) =>
      act((p) => p.cancelPurchaseOrder(orderId, { reason: 'Ya no se necesita' }, actor));
    const close = ({ orderId }: Order) => act((p) => p.closePurchaseOrder(orderId, {}, actor));

    it('cancelar mientras se recibe se rechaza y la orden queda recibida', async () => {
      const target = await order(5);

      const results = await holdWhile(
        dataSource,
        tenant.schemaName,
        // La recepción ya tomó la orden y espera por la existencia.
        (manager) =>
          acquireTransactionAdvisoryLock(
            manager,
            buildStockBalanceLocationLockKey({
              tenantId: tenant.tenantId,
              itemId: target.itemId,
              locationId: tenant.main,
            }),
          ),
        [() => receive(target, 5), cancel(target)],
      );

      expect(results).toEqual([
        expect.objectContaining({ status: 'fulfilled' }),
        { status: 'rejected', reason: expect.any(BadRequestException) },
      ]);
      expect(await state(target)).toEqual(complete(5));
    });

    it.each([
      {
        name: 'cancelar y aprobar',
        from: PurchaseOrderStatus.PENDING_APPROVAL,
        first: cancel,
        second: approve,
        final: PurchaseOrderStatus.CANCELLED,
      },
      {
        name: 'cerrar y cerrar',
        from: PurchaseOrderStatus.FULLY_RECEIVED,
        first: close,
        second: close,
        final: PurchaseOrderStatus.CLOSED,
      },
    ])('$name: vale la primera y la otra se rechaza', async ({ from, first, second, final }) => {
      const target = await order(5);
      await inSchema((qr) =>
        qr.manager.update(PurchaseOrder, { id: target.orderId }, { status: from }),
      );

      const results = await holdWhile(
        dataSource,
        tenant.schemaName,
        (manager) =>
          manager.findOneOrFail(PurchaseOrder, {
            where: { id: target.orderId },
            lock: { mode: 'pessimistic_write' },
          }),
        [first(target), second(target)],
      );

      expect(results).toEqual([
        expect.objectContaining({ status: 'fulfilled' }),
        { status: 'rejected', reason: expect.any(BadRequestException) },
      ]);
      expect((await state(target)).order).toBe(final);
    });
  });
});
