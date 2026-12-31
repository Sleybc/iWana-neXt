/**
 * Compra de mostrador contra PostgreSQL real: ingreso, conversión de unidad, seriales, reintento,
 * numeración simultánea y rechazos por proveedor o bodega.
 *
 * Ejecutar (la base debe ser desechable), desde apps/api:
 *   DB_NAME=test pnpm exec jest --config jest.integration.config.js --runInBand src/modules/inventory/tests/counter-purchase.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import {
  AssetLifecycleEvent,
  AssetLoanAssignment,
  InventoryCategory,
  InventoryItem,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseRequest,
  PurchaseRequestLine,
  PurchaseRequestLineAward,
  SerializedAsset,
  StockBalance,
  StockCount,
  StockCountLine,
  StockLocation,
  StockLot,
  StockMovement,
  StockMovementLine,
  StockMovementTax,
  SupplierProfile,
  TenantContext,
  dataSourceOptions,
  runInTenantSchema,
} from '@iwana/db';
import {
  InventoryItemCategory,
  InventoryItemStatus,
  InventoryTrackingMode,
  StockLocationStatus,
  StockLocationType,
  StockMovementOrigin,
  SupplierProfileStatus,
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
import { InventoryCostingService } from '../services/inventory-costing.service';
import { InventoryDomainEventPublisher } from '../services/inventory-domain-event-publisher.service';
import { acquireIdempotencyTransactionLock } from '../services/inventory-postgres.util';
import { SerializedAssetService } from '../services/serialized-asset.service';
import { StockBalanceService } from '../services/stock-balance.service';
import { StockLedgerService } from '../services/stock-ledger.service';
import { SupplierProfileService } from '../services/supplier-profile.service';
import { holdWhile } from './support/hold-while';
import { mobileUnitConfirmationsForTest } from './helpers/mobile-unit-confirmations.fixture';

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';

let sequence = 0;
const nextSequence = () => (sequence += 1).toString(36).toUpperCase().padStart(3, '0');

const id = randomUUID();
const tenant = {
  tenantId: id,
  schemaName: ephemeralSchemaName('tenant_inv_counter_'),
  slug: `inv-counter-${id.slice(0, 8)}`,
};
const { tenantId } = tenant;
const warehouse = randomUUID();
const closedWarehouse = randomUUID();
const actor = { sub: randomUUID() } as never;

(enabled ? describe : describe.skip)('compra de mostrador (DB real)', () => {
  let dataSource: DataSource;
  let service: CounterPurchaseService;
  let counts: CycleCountService;
  /** Terceros con rol de proveedor activo en Parties. */
  const activeSuppliers = new Set<string>();

  const inSchema = <T>(fn: Parameters<typeof runInTenantSchema<T>>[2]) =>
    runInTenantSchema(dataSource, tenant.schemaName, fn);
  const sql = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    (await inSchema((qr) => qr.query(text, params))) as T[];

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
        PurchaseRequest,
        PurchaseRequestLine,
        PurchaseRequestLineAward,
        SerializedAsset,
        StockBalance,
        StockCount,
        StockCountLine,
        StockLocation,
        StockLot,
        StockMovement,
        StockMovementLine,
        StockMovementTax,
        SupplierProfile,
      ],
      synchronize: false,
      logging: false,
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Mostrador sintético', $2, $3, 'ACTIVE', 'mostrador@example.invalid')`,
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
    await inSchema((qr) =>
      qr.manager.insert(StockLocation, [
        {
          id: warehouse,
          tenantId,
          code: 'PRINCIPAL',
          name: 'Principal',
          type: StockLocationType.MAIN_WAREHOUSE,
          status: StockLocationStatus.ACTIVE,
        },
        {
          id: closedWarehouse,
          tenantId,
          code: 'CERRADA',
          name: 'Cerrada',
          type: StockLocationType.MAIN_WAREHOUSE,
          status: StockLocationStatus.INACTIVE,
        },
      ]),
    );

    const lifecycle = new AssetLifecycleService(dataSource);
    const loans = new AssetLoanService(dataSource);
    const publisher = new InventoryDomainEventPublisher(new EventEmitter2());
    const costing = new InventoryCostingService();
    const parties = {
      filterPrivacyRestrictedRefs: async () => new Set<string>(),
      filterProtectedRefs: async () => new Set<string>(),
      filterActiveSupplierRefs: async (refs: string[]) =>
        new Set(refs.filter((ref) => activeSuppliers.has(ref))),
    } as never;
    const assets = new SerializedAssetService(
      dataSource,
      lifecycle,
      {} as never,
      {} as never,
      loans,
    );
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
    counts = new CycleCountService(dataSource, ledger, publisher);
    service = new CounterPurchaseService(
      dataSource,
      ledger,
      assets,
      costing,
      publisher,
      { listByContext: async () => [] } as never,
      new SupplierProfileService(dataSource, {} as never, parties),
      parties,
    );
  }, 300_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${tenant.schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
      await dataSource.destroy();
    }
  });

  async function newItem(overrides: Partial<InventoryItem> = {}): Promise<string> {
    const itemId = randomUUID();
    const categoryId = randomUUID();
    await inSchema(async (qr) => {
      await qr.manager.insert(InventoryCategory, {
        id: categoryId,
        tenantId,
        code: `C-${itemId.slice(0, 8)}`,
        codePrefix: nextSequence(),
        name: `Categoría ${itemId.slice(0, 8)}`,
      });
      await qr.manager.insert(InventoryItem, {
        id: itemId,
        tenantId,
        sku: `SKU-${itemId.slice(0, 8)}`,
        name: 'Producto sintético',
        category: InventoryItemCategory.CONSUMABLES,
        categoryId,
        trackingMode: InventoryTrackingMode.CONSUMABLE,
        unitOfMeasure: 'UNIT',
        status: InventoryItemStatus.ACTIVE,
        ...overrides,
      } as never);
    });
    return itemId;
  }

  /** Proveedor con rol activo en Parties y, si se indica, ficha comercial en ese estado. */
  async function newSupplier(status?: SupplierProfileStatus): Promise<string> {
    const partyRefId = randomUUID();
    activeSuppliers.add(partyRefId);
    if (status) {
      await inSchema((qr) =>
        qr.manager.insert(SupplierProfile, {
          tenantId,
          partyRefId,
          partyRoleId: randomUUID(),
          supplierCode: `PROV-${nextSequence()}`,
          status,
        }),
      );
    }
    return partyRefId;
  }

  const setStatus = (partyRefId: string, status: SupplierProfileStatus) =>
    sql(`UPDATE supplier_profiles SET status = $2 WHERE party_ref_id = $1`, [partyRefId, status]);

  const record = (
    partyRefId: string,
    line: Record<string, unknown>,
    overrides: Record<string, unknown> = {},
  ) =>
    TenantContext.run(tenant as never, () =>
      service.record(
        {
          partyRefId,
          invoiceNumber: `FAC-${nextSequence()}`,
          destinationLocationId: warehouse,
          lines: [{ quantityReceived: 1, unitCost: 1000, ...line }],
          ...overrides,
        } as never,
        actor,
      ),
    );

  const stockOf = (itemId: string) =>
    sql(
      `SELECT quantity_on_hand AS quantity, location_id = $2 AS here FROM stock_balances WHERE item_id = $1`,
      [itemId, warehouse],
    );
  const expectNothingRecorded = async (itemId: string) => {
    expect(await stockOf(itemId)).toEqual([]);
    expect(await sql(`SELECT id FROM stock_lots WHERE item_id = $1`, [itemId])).toEqual([]);
  };

  it('ingresa el material de un proveedor con y sin ficha comercial', async () => {
    const itemId = await newItem();

    const result = await record(await newSupplier(SupplierProfileStatus.ACTIVE), {
      itemId,
      quantityReceived: 3.5,
      unitCost: 1200,
    });
    await record(await newSupplier(), { itemId, quantityReceived: 1.5, unitCost: 1200 });

    expect(result).toMatchObject({
      movement: { origin: 'COUNTER_PURCHASE' },
      payableAmount: '4200.00',
    });
    const balances = await stockOf(itemId);
    expect(balances).toHaveLength(2);
    expect(balances).toEqual(
      expect.arrayContaining([
        { quantity: '3.50', here: true },
        { quantity: '1.50', here: true },
      ]),
    );
  });

  it('dos compras dejan saldo por lote, costo promedio y Kardex', async () => {
    const itemId = await newItem();
    const supplier = await newSupplier();

    await record(
      supplier,
      { itemId, quantityReceived: 4, unitCost: 1000, lotNumber: 'L-A' },
      { invoiceNumber: 'FAC-PROMEDIO-1' },
    );
    await record(
      supplier,
      { itemId, quantityReceived: 6, unitCost: 2000, lotNumber: 'L-B' },
      { invoiceNumber: 'FAC-PROMEDIO-2' },
    );

    expect(
      await sql(
        `SELECT l.lot_number AS lot, b.quantity_on_hand AS quantity, b.location_id = $2 AS here
           FROM stock_balances b JOIN stock_lots l ON l.id = b.lot_id
          WHERE b.item_id = $1 ORDER BY 1`,
        [itemId, warehouse],
      ),
    ).toEqual([
      { lot: 'L-A', quantity: '4.00', here: true },
      { lot: 'L-B', quantity: '6.00', here: true },
    ]);
    expect(
      await sql(
        `SELECT average_cost::float AS average, last_purchase_cost::float AS last
           FROM inventory_items WHERE id = $1`,
        [itemId],
      ),
    ).toEqual([{ average: 1600, last: 2000 }]);
    expect(
      await sql(
        `SELECT m.origin, m.notes, l.lot_number AS lot, ml.location_id = $2 AS here,
                ml.quantity::float AS units, ml.unit_cost::float AS cost
           FROM stock_movement_lines ml
           JOIN stock_movements m ON m.id = ml.movement_id
           JOIN stock_lots l ON l.id = ml.lot_id
          WHERE ml.item_id = $1 ORDER BY l.lot_number`,
        [itemId, warehouse],
      ),
    ).toEqual(
      [
        ['L-A', 'FAC-PROMEDIO-1', 4, 1000],
        ['L-B', 'FAC-PROMEDIO-2', 6, 2000],
      ].map(([lot, invoice, units, cost]) => ({
        origin: StockMovementOrigin.COUNTER_PURCHASE,
        notes: `Factura/soporte: ${invoice}`,
        lot,
        here: true,
        units,
        cost,
      })),
    );
  });

  it('convierte la unidad de compra a la unidad base', async () => {
    const itemId = await newItem({
      unitOfMeasure: 'METER',
      purchaseUnitOfMeasure: 'ROLL',
      purchaseToBaseUomFactor: '1000',
    } as never);

    await record(await newSupplier(), { itemId, quantityReceived: 2, unitCost: 500_000 });

    expect(await stockOf(itemId)).toEqual([{ quantity: '2000.00', here: true }]);
    const [line] = await sql<{ quantity: string; cost: string }>(
      `SELECT quantity, unit_cost AS cost FROM stock_movement_lines WHERE item_id = $1`,
      [itemId],
    );
    expect([Number(line!.quantity), Number(line!.cost)]).toEqual([2000, 500]);
  });

  it('registra cada serial y exige uno por unidad', async () => {
    const itemId = await newItem({ trackingMode: InventoryTrackingMode.SERIALIZED });
    const supplier = await newSupplier();
    const serials = [`SN-${itemId.slice(0, 6)}-1`, `SN-${itemId.slice(0, 6)}-2`];

    await expect(
      record(supplier, { itemId, quantityReceived: 2, serialNumbers: [serials[0]] }),
    ).rejects.toThrow('un serial por cada unidad recibida');
    await expectNothingRecorded(itemId);

    await record(supplier, { itemId, quantityReceived: 2, serialNumbers: serials });
    expect(
      await sql(
        `SELECT serial_number AS serial, current_status AS status, current_location_id = $2 AS here
           FROM serialized_assets WHERE inventory_item_id = $1 ORDER BY serial_number`,
        [itemId, warehouse],
      ),
    ).toEqual(serials.map((serial) => ({ serial, status: 'AVAILABLE', here: true })));
    expect(await stockOf(itemId)).toEqual([{ quantity: '2.00', here: true }]);
  });

  describe('proveedor (C9)', () => {
    it.each([
      [SupplierProfileStatus.BLOCKED, 'bloqueado'],
      [SupplierProfileStatus.INACTIVE, 'inactivo'],
    ])('rechaza una ficha en %s', async (status, label) => {
      const itemId = await newItem();
      const attempt = record(await newSupplier(status), { itemId });

      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toThrow(`El proveedor está ${label}`);
      await expectNothingRecorded(itemId);
    });

    it('rechaza un tercero inexistente o sin rol de proveedor activo', async () => {
      const itemId = await newItem();
      const attempt = record(randomUUID(), { itemId });

      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toThrow(
        'El proveedor no existe o no tiene rol de proveedor activo.',
      );
      await expectNothingRecorded(itemId);
    });

    it('reintentar una compra ya registrada la devuelve aunque después se bloquee al proveedor', async () => {
      const itemId = await newItem();
      const supplier = await newSupplier(SupplierProfileStatus.ACTIVE);
      const again = () =>
        record(supplier, { itemId }, { invoiceNumber: 'FAC-REINTENTO', idempotencyKey: itemId });
      const first = await again();
      await setStatus(supplier, SupplierProfileStatus.BLOCKED);

      expect((await again()).movement.id).toBe(first.movement.id);
      expect(await stockOf(itemId)).toEqual([{ quantity: '1.00', here: true }]);
    });
  });

  it('una clave ya usada por otra operación no devuelve ese movimiento ni sus costos', async () => {
    const itemId = await newItem();
    const movementId = randomUUID();
    const idempotencyKey = `traslado-${movementId}`;
    await inSchema((qr) =>
      qr.manager.insert(StockMovement, {
        id: movementId,
        tenantId,
        movementNumber: 'MOV-900001',
        origin: StockMovementOrigin.TRANSFER,
        originContext: 'inventory.manual-transfer',
        idempotencyKey,
      } as never),
    );

    const attempt = record(await newSupplier(), { itemId }, { idempotencyKey });
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toThrow(
      'Esta compra ya se registró como MOV-900001 con otros datos. Revisa el Kardex antes de registrar otra.',
    );
  });

  it('repetir la clave con otros datos responde 409 y no registra nada', async () => {
    const itemId = await newItem({ trackingMode: InventoryTrackingMode.SERIALIZED });
    const supplier = await newSupplier();
    const serials = [`SN-${itemId.slice(0, 6)}-A`, `SN-${itemId.slice(0, 6)}-B`];
    const line = { itemId, quantityReceived: 2, serialNumbers: serials };
    const request = { invoiceNumber: 'FAC-HUELLA', idempotencyKey: `huella-${itemId}` };
    const first = await record(supplier, line, request);

    // El mismo reintento, con los seriales en otro orden y en minúsculas.
    const again = await record(
      supplier,
      { ...line, serialNumbers: [...serials].reverse().map((serial) => serial.toLowerCase()) },
      request,
    );
    expect(again.movement.id).toBe(first.movement.id);

    const otherSupplier = await newSupplier();
    for (const attempt of [
      () => record(otherSupplier, line, request),
      () => record(supplier, { ...line, unitCost: 1500 }, request),
      () => record(supplier, { ...line, serialNumbers: [serials[0], 'SN-OTRO'] }, request),
      () => record(supplier, line, { ...request, invoiceNumber: 'FAC-HUELLA-2' }),
      () => record(supplier, line, { ...request, notes: 'Otra nota' }),
      () => record(supplier, line, { ...request, destinationLocationId: closedWarehouse }),
    ]) {
      const retry = attempt();
      await expect(retry).rejects.toBeInstanceOf(ConflictException);
      await expect(retry).rejects.toThrow(
        `Esta compra ya se registró como ${first.movement.movementNumber} con otros datos.`,
      );
    }
    expect(JSON.stringify([first, again])).not.toContain('creationRequestHash');
    expect(await stockOf(itemId)).toEqual([{ quantity: '2.00', here: true }]);
  });

  it('la misma clave en uso por otra empresa no la hace esperar', async () => {
    const itemId = await newItem();
    const supplier = await newSupplier();
    let recorded = false;
    let recordedWhileHeld = false;

    await holdWhile(
      dataSource,
      tenant.schemaName,
      (manager) => acquireIdempotencyTransactionLock(manager, itemId),
      [
        async () => {
          await record(supplier, { itemId }, { idempotencyKey: itemId });
          recorded = true;
        },
        async () => {
          recordedWhileHeld = recorded;
        },
      ],
    );

    expect(recordedWhileHeld).toBe(true);
  });

  it('comprar mientras se cierra el conteo del mismo producto y bodega', async () => {
    const itemId = await newItem();
    const supplier = await newSupplier();
    await record(supplier, { itemId, quantityReceived: 10 });
    const inTenant = <T>(fn: () => Promise<T>) => TenantContext.run(tenant as never, fn);
    const count = await inTenant(() => counts.create({ locationId: warehouse } as never, actor));
    const line = count.lines.find((entry) => entry.itemId === itemId)!;
    await inTenant(() =>
      counts.update(count.id, { lines: [{ id: line.id, countedQty: 8 }] } as never, actor),
    );

    // El conteo ya bloqueó el saldo; la compra toma el producto. Al soltar, cada uno pide lo otro.
    const results = await holdWhile(
      dataSource,
      tenant.schemaName,
      (manager) => manager.query('LOCK TABLE stock_movements IN EXCLUSIVE MODE'),
      [
        () => inTenant(() => counts.close(count.id, actor)),
        () => record(supplier, { itemId, quantityReceived: 5 }),
      ],
    );

    expect(results).toEqual([
      expect.objectContaining({ status: 'fulfilled' }),
      expect.objectContaining({ status: 'fulfilled' }),
    ]);
    const balances = await stockOf(itemId);
    expect(balances.map((balance) => Number(balance['quantity'])).sort()).toEqual([5, 8]);
  });

  it('dos compras a la vez del mismo producto dejan el costo promedio exacto', async () => {
    const itemId = await newItem();
    const supplier = await newSupplier();

    const results = await holdWhile(
      dataSource,
      tenant.schemaName,
      (manager) => manager.query('LOCK TABLE stock_movements IN EXCLUSIVE MODE'),
      [
        () => record(supplier, { itemId, quantityReceived: 4, unitCost: 1000 }),
        () => record(supplier, { itemId, quantityReceived: 6, unitCost: 2000 }),
      ],
    );

    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(
      await sql(`SELECT average_cost::float AS average FROM inventory_items WHERE id = $1`, [
        itemId,
      ]),
    ).toEqual([{ average: 1600 }]);
  });

  describe('varios productos en orden inverso', () => {
    const newPair = async () => [await newItem(), await newItem()].sort() as [string, string];
    const purchase = (supplier: string, itemIds: string[], quantityReceived: number) =>
      record(
        supplier,
        {},
        { lines: itemIds.map((itemId) => ({ itemId, quantityReceived, unitCost: 1000 })) },
      );
    const quantities = async (itemIds: string[]) =>
      Promise.all(
        itemIds.map(async (itemId) =>
          (await stockOf(itemId)).map((balance) => Number(balance['quantity'])).sort(),
        ),
      );

    it('dos compras a la vez se registran las dos', async () => {
      const [low, high] = await newPair();
      const supplier = await newSupplier();

      // Retiene las filas de los productos: cada compra ya tomó el turno de costo del primero suyo.
      const results = await holdWhile(
        dataSource,
        tenant.schemaName,
        (manager) =>
          manager.query(
            'SELECT id FROM inventory_items WHERE id = ANY($1::uuid[]) FOR NO KEY UPDATE',
            [[low, high]],
          ),
        [() => purchase(supplier, [low, high], 2), () => purchase(supplier, [high, low], 3)],
      );

      expect(results).toEqual([
        expect.objectContaining({ status: 'fulfilled' }),
        expect.objectContaining({ status: 'fulfilled' }),
      ]);
      expect(await quantities([low, high])).toEqual([
        [2, 3],
        [2, 3],
      ]);
    });

    it('comprar mientras se cierra el conteo de los mismos productos', async () => {
      const [low, high] = await newPair();
      const supplier = await newSupplier();
      await purchase(supplier, [low, high], 9);
      const inTenant = <T>(fn: () => Promise<T>) => TenantContext.run(tenant as never, fn);
      const count = await inTenant(() => counts.create({ locationId: warehouse } as never, actor));
      const lines = count.lines
        .filter((line) => line.itemId === low || line.itemId === high)
        .map((line) => ({ id: line.id, countedQty: 8 }));
      await inTenant(() => counts.update(count.id, { lines } as never, actor));

      // La compra queda a mitad de sus saldos; el conteo toma los suyos por id.
      const results = await holdWhile(
        dataSource,
        tenant.schemaName,
        (manager) => manager.query('LOCK TABLE stock_balances IN EXCLUSIVE MODE'),
        [
          () => purchase(supplier, [high, low], 5),
          () => inTenant(() => counts.close(count.id, actor)),
        ],
      );

      expect(results).toEqual([
        expect.objectContaining({ status: 'fulfilled' }),
        expect.objectContaining({ status: 'fulfilled' }),
      ]);
      expect(await quantities([low, high])).toEqual([
        [5, 8],
        [5, 8],
      ]);
    });
  });

  it('exige una bodega existente y activa (C14)', async () => {
    const itemId = await newItem();
    const supplier = await newSupplier();

    const missing = record(supplier, { itemId }, { destinationLocationId: randomUUID() });
    await expect(missing).rejects.toBeInstanceOf(NotFoundException);
    await expect(missing).rejects.toThrow('La bodega destino no existe.');

    const closed = record(supplier, { itemId }, { destinationLocationId: closedWarehouse });
    await expect(closed).rejects.toBeInstanceOf(BadRequestException);
    await expect(closed).rejects.toThrow('La bodega destino no está activa.');
    await expectNothingRecorded(itemId);
  });

  it('dos compras a la vez no repiten el número del movimiento (C14)', async () => {
    const supplier = await newSupplier();
    const items = [await newItem(), await newItem()];

    // Con la tabla retenida ninguna escribe todavía; al soltarla siguen las dos a la vez.
    const results = await holdWhile(
      dataSource,
      tenant.schemaName,
      (manager) => manager.query('LOCK TABLE stock_movements IN EXCLUSIVE MODE'),
      items.map((itemId) => () => record(supplier, { itemId })),
    );

    const numbers = results.map(
      (result) =>
        (result as PromiseFulfilledResult<Awaited<ReturnType<typeof record>>>).value.movement
          .movementNumber,
    );
    expect(new Set(numbers).size).toBe(2);
  });
});
