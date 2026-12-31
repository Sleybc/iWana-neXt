/**
 * Reglas de compras contra PostgreSQL real: quién aprueba, cobertura entre proveedores, cierre con
 * saldo, reposición en unidad de compra y novedades al recibir.
 *
 * Ejecutar (la base debe ser desechable), desde apps/api:
 *   DB_NAME=test pnpm exec jest --config jest.integration.config.js --runInBand src/modules/inventory/tests/purchasing-rules.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
  PurchaseRequest,
  PurchaseRequestLine,
  PurchaseRequestLineAward,
  PurchaseRfq,
  PurchaseRfqInvitation,
  SerializedAsset,
  StockBalance,
  StockLocation,
  StockLot,
  StockMovement,
  StockMovementLine,
  StockMovementTax,
  SupplierProfile,
  SupplierQuote,
  SupplierQuoteLine,
  SupplierQuoteTax,
  TenantContext,
  dataSourceOptions,
  runInTenantSchema,
} from '@iwana/db';
import {
  DocumentTypeParty,
  InventoryItemCategory,
  InventoryItemStatus,
  InventoryTrackingMode,
  PurchaseOrderStatus,
  PurchaseRequestFulfillmentStatus,
  PurchaseRequestLineSourceKind,
  PurchaseRequestLineStatus,
  PurchaseRequestStatus,
  PurchaseRequestType,
  PurchaseRfqInvitationStatus,
  PartyRoleType,
  PartyType,
  StockBalanceCondition,
  StockLocationStatus,
  StockLocationType,
  SupplierProfileStatus,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { PartyReadAdapter } from '../../parties/adapters/party-read.adapter';
import { PartyWriteAdapter } from '../../parties/adapters/party-write.adapter';
import { PrivacyMarksAdapter } from '../../privacy/marks/privacy-marks.adapter';
import { SupplierPartyPortAdapter } from '../ports/supplier-party.port';
import { CounterPurchaseService } from '../services/counter-purchase.service';
import { AssetLifecycleService } from '../services/asset-lifecycle.service';
import { AssetLoanService } from '../services/asset-loan.service';
import { GoodsReceiptService } from '../services/goods-receipt.service';
import { InventoryCategoryService } from '../services/inventory-category.service';
import { InventoryCostingService } from '../services/inventory-costing.service';
import { InventoryDomainEventPublisher } from '../services/inventory-domain-event-publisher.service';
import { InventoryItemService } from '../services/inventory-item.service';
import { PurchasingPolicyService } from '../services/purchasing-policy.service';
import { PurchasingQueryService } from '../services/purchasing-query.service';
import { PurchasingService } from '../services/purchasing.service';
import { SupplierProfileService } from '../services/supplier-profile.service';
import { ReplenishmentService } from '../services/replenishment.service';
import { RfqService } from '../services/rfq.service';
import { SerializedAssetService } from '../services/serialized-asset.service';
import { StockBalanceService } from '../services/stock-balance.service';
import { StockLedgerService } from '../services/stock-ledger.service';
import { acquireSequenceLock } from '../utils/sequential-number';
import { holdWhile } from './support/hold-while';
import { mobileUnitConfirmationsForTest } from './helpers/mobile-unit-confirmations.fixture';

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';

let sequence = 0;
const nextSequence = () => (sequence += 1).toString(36).toUpperCase().padStart(3, '0');

const id = randomUUID();
const tenantId = id;
const tenant = {
  tenantId,
  schemaName: ephemeralSchemaName('tenant_inv_purchasing_'),
  slug: `inv-purchasing-${id.slice(0, 8)}`,
};
const warehouse = randomUUID();
const closedWarehouse = randomUUID();
const requester = { sub: randomUUID() } as never;
const approver = { sub: randomUUID() } as never;
const approverId = (approver as { sub: string }).sub;
const requesterId = (requester as { sub: string }).sub;
const supplierA = randomUUID();
const supplierB = randomUUID();
/** Sin tercero o sin rol de proveedor activo en Terceros. */
const withoutSupplierRole = randomUUID();

(enabled ? describe : describe.skip)('reglas de compras (DB real)', () => {
  let dataSource: DataSource;
  let purchasing: PurchasingService;
  let receipts: GoodsReceiptService;
  let replenishment: ReplenishmentService;
  let rfqs: RfqService;
  let queries: PurchasingQueryService;
  let items: InventoryItemService;
  let publisher: InventoryDomainEventPublisher;
  let counterPurchases: CounterPurchaseService;
  let writer: PartyWriteAdapter;
  let marksPort: SupplierPartyPortAdapter;
  let documentNumber = 800_000_000;
  const previousHashKey = process.env['PII_HASH_KEY'];

  const inSchema = <T>(fn: Parameters<typeof runInTenantSchema<T>>[2]) =>
    runInTenantSchema(dataSource, tenant.schemaName, fn);
  const run = <T>(fn: () => Promise<T>) => TenantContext.run(tenant as never, fn);
  const sql = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    (await inSchema((qr) => qr.query(text, params))) as T[];

  beforeAll(async () => {
    // Clave sintética de la huella: la suite no depende del `.env`.
    process.env['PII_HASH_KEY'] = '5a'.repeat(32);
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
        PurchaseRequest,
        PurchaseRequestLine,
        PurchaseRequestLineAward,
        PurchaseRfq,
        PurchaseRfqInvitation,
        SerializedAsset,
        StockBalance,
        StockLocation,
        StockLot,
        StockMovement,
        StockMovementLine,
        StockMovementTax,
        SupplierQuote,
        SupplierQuoteLine,
        SupplierProfile,
        SupplierQuoteTax,
        `${__dirname}/../../parties/entities/*.entity.ts`,
        `${__dirname}/../../privacy/entities/party-privacy-mark.entity.ts`,
      ],
      synchronize: false,
      logging: false,
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Compras sintéticas', $2, $3, 'ACTIVE', 'compras@example.invalid')`,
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

    const config = new ConfigService();
    const marks = new PrivacyMarksAdapter(dataSource);
    writer = new PartyWriteAdapter(config, marks);
    marksPort = new SupplierPartyPortAdapter(new PartyReadAdapter(dataSource, config, marks));
    // El rol activo es de mentira; la marca de privacidad se lee de verdad.
    const parties = {
      filterPrivacyRestrictedRefs: marksPort.filterPrivacyRestrictedRefs.bind(marksPort),
      filterProtectedRefs: marksPort.filterProtectedRefs.bind(marksPort),
      filterActiveSupplierRefs: async (refs: string[]) =>
        new Set(refs.filter((ref) => ref !== withoutSupplierRole)),
      getSupplierSummariesBatch: async () => new Map(),
    } as never;
    const suppliers = new SupplierProfileService(dataSource, {} as never, parties);
    rfqs = new RfqService(dataSource, suppliers, parties);
    purchasing = new PurchasingService(
      dataSource,
      new PurchasingPolicyService(),
      rfqs,
      suppliers,
      { listByContext: async () => [] } as never,
      parties,
    );
    queries = new PurchasingQueryService(dataSource, parties, new PurchasingPolicyService(), {
      listByContext: async () => [],
    } as never);
    replenishment = new ReplenishmentService(dataSource, parties);
    items = new InventoryItemService(
      dataSource,
      new EventEmitter2(),
      parties,
      new InventoryCategoryService(dataSource, new EventEmitter2()),
      {} as never,
    );

    const lifecycle = new AssetLifecycleService(dataSource);
    const loans = new AssetLoanService(dataSource);
    publisher = new InventoryDomainEventPublisher(new EventEmitter2());
    const assets = new SerializedAssetService(
      dataSource,
      lifecycle,
      {} as never,
      {} as never,
      loans,
    );
    const costing = new InventoryCostingService();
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
    receipts = new GoodsReceiptService(dataSource, purchasing, ledger, assets, costing, publisher);
    counterPurchases = new CounterPurchaseService(
      dataSource,
      ledger,
      assets,
      costing,
      publisher,
      { listByContext: async () => [] } as never,
      suppliers,
      parties,
    );
  }, 300_000);

  afterAll(async () => {
    if (previousHashKey === undefined) delete process.env['PII_HASH_KEY'];
    else process.env['PII_HASH_KEY'] = previousHashKey;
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

  interface Request {
    id: string;
    lines: Array<{ id: string; itemId: string }>;
  }

  async function newRequest(
    quantities: number[],
    options: { type?: PurchaseRequestType; itemIds?: string[]; unit?: string } = {},
  ): Promise<Request> {
    const itemIds = options.itemIds ?? (await Promise.all(quantities.map(() => newItem())));
    const request = await run(() =>
      purchasing.createPurchaseRequest(
        {
          title: 'Solicitud sintética',
          requestType: options.type ?? PurchaseRequestType.PROJECT,
          requestingArea: 'Bodega',
          lines: quantities.map((quantityRequested, index) => ({
            sourceKind: PurchaseRequestLineSourceKind.INVENTORY_ITEM,
            inventoryItemId: itemIds[index],
            quantityRequested,
            unitOfMeasure: options.unit ?? 'UNIT',
          })),
        } as never,
        requester,
      ),
    );
    const lines = await sql<{ id: string; item: string }>(
      `SELECT id, inventory_item_id AS item FROM purchase_request_lines WHERE purchase_request_id = $1`,
      [request.id],
    );
    return {
      id: request.id,
      lines: itemIds.map((itemId) => ({ id: lines.find((l) => l.item === itemId)!.id, itemId })),
    };
  }

  const approve = (request: Request, actor = approver) =>
    run(() => purchasing.approvePurchaseRequest(request.id, {}, actor));
  const quote = (
    request: Request,
    partyRefId: string = supplierA,
    extra: Record<string, unknown> = {},
  ) =>
    run(() =>
      purchasing.addSupplierQuote(
        request.id,
        {
          partyRefId,
          quoteNumber: `COT-${nextSequence()}`,
          currency: 'COP',
          lines: request.lines.map((line) => ({ purchaseRequestLineId: line.id, unitCost: 10 })),
          ...extra,
        },
        requester,
      ),
    );
  /** Con las ofertas de los dos proveedores: lo que se adjudique con ellas ya quedó aprobado. */
  const approveQuoted = async (request: Request) => {
    await quote(request, supplierA);
    await quote(request, supplierB);
    return approve(request);
  };
  /** Con la cotización de ese proveedor si la hay; si no, a mano. */
  const award = async (
    request: Request,
    partyRefId: string,
    awardedQuantity: number,
    line = 0,
    unitCost = '10',
  ) => {
    const [quoted] = await sql<{ id: string }>(
      `SELECT id FROM supplier_quotes WHERE purchase_request_id = $1 AND party_ref_id = $2`,
      [request.id, partyRefId],
    );
    return run(() =>
      purchasing.createLineAwards(
        request.id,
        {
          awards: [
            {
              purchaseRequestLineId: request.lines[line]!.id,
              awardedPartyRefId: partyRefId,
              awardedQuantity: String(awardedQuantity),
              unitCost,
              ...(quoted ? { supplierQuoteId: quoted.id } : {}),
            },
          ],
        },
        requester,
      ),
    );
  };
  /** Orden de las líneas indicadas; `null` es una línea que no viene de la solicitud. */
  const order = async (
    request: Request,
    partyRefId: string,
    lines: Array<{ line: number | null; quantity: number; itemId?: string }>,
    status = PurchaseOrderStatus.APPROVED,
  ) =>
    (await run(() =>
      purchasing.createPurchaseOrderFromRequest(
        {
          purchaseRequestId: request.id,
          partyRefId,
          status,
          lines: lines.map(({ line, quantity, itemId }) => ({
            purchaseRequestLineId: line === null ? null : request.lines[line]!.id,
            itemId: itemId ?? request.lines[line ?? 0]!.itemId,
            quantity,
            unitCost: 10,
          })),
        },
        requester,
      ),
    )) as PurchaseOrder;
  const close = (orderId: string, reason?: string) =>
    run(() =>
      (purchasing.closePurchaseOrder as (...args: unknown[]) => Promise<PurchaseOrder>).call(
        purchasing,
        orderId,
        { reason },
        requester,
      ),
    );
  const cancel = (orderId: string) =>
    run(() => purchasing.cancelPurchaseOrder(orderId, { reason: 'Ya no se necesita' }, requester));
  const cancelRequest = (request: Request) =>
    run(() =>
      purchasing.cancelPurchaseRequest(request.id, { reason: 'Ya no se necesita' }, requester),
    );
  /** Recibe por producto; un número es solo lo recibido. */
  const receive = async (
    orderId: string,
    quantities: Array<number | { received: number; shortage?: number; damaged?: number }>,
    destinationLocationId = warehouse,
  ) => {
    const lines = await sql<{ id: string; item: string }>(
      `SELECT id, item_id AS item FROM purchase_order_lines
        WHERE purchase_order_id = $1 ORDER BY quantity DESC, id`,
      [orderId],
    );
    return run(() =>
      receipts.receivePurchaseOrder(
        orderId,
        {
          destinationLocationId,
          lines: quantities.flatMap((value, index) => {
            const { received, shortage, damaged } =
              typeof value === 'number' ? { received: value } : value;
            return value === 0
              ? []
              : [
                  {
                    purchaseOrderLineId: lines[index]!.id,
                    itemId: lines[index]!.item,
                    quantityReceived: received,
                    quantityShortage: shortage ?? 0,
                    quantityDamaged: damaged ?? 0,
                  },
                ];
          }),
        } as never,
        requester,
      ),
    );
  };

  const statusOf = async (request: Request) => {
    const [{ status }] = (await sql<{ status: string }>(
      `SELECT status FROM purchase_requests WHERE id = $1`,
      [request.id],
    )) as [{ status: string }];
    const lines = await sql<{ id: string; status: string }>(
      `SELECT id, line_status AS status FROM purchase_request_lines WHERE purchase_request_id = $1`,
      [request.id],
    );
    return {
      request: status,
      lines: request.lines.map((line) => lines.find((row) => row.id === line.id)!.status),
    };
  };
  const orderRow = async (orderId: string) =>
    (await sql(`SELECT * FROM purchase_orders WHERE id = $1`, [orderId]))[0]!;
  const suggestion = async (itemId: string) =>
    (await run(() => replenishment.listSuggestions())).find((row) => row.itemId === itemId);

  describe('aprueba otra persona (G2)', () => {
    it('quien solicita no aprueba su solicitud; otra persona sí', async () => {
      const request = await newRequest([5]);

      const own = approve(request, requester);
      await expect(own).rejects.toBeInstanceOf(BadRequestException);
      await expect(own).rejects.toThrow(
        'El aprobador no puede ser el mismo usuario que solicitó la compra.',
      );
      expect((await statusOf(request)).request).toBe(PurchaseRequestStatus.DRAFT);

      expect(await approve(request)).toMatchObject({
        status: PurchaseRequestStatus.APPROVED,
        approvedByUserId: approverId,
        requestedByUserId: requesterId,
      });
    });

    it('dos aprobaciones a la vez: vale la primera', async () => {
      const request = await newRequest([5]);
      const other = { sub: randomUUID() } as never;

      const results = await holdWhile(
        dataSource,
        tenant.schemaName,
        (manager) =>
          manager.findOneOrFail(PurchaseRequest, {
            where: { id: request.id },
            lock: { mode: 'pessimistic_write' },
          }),
        [() => approve(request), () => approve(request, other)],
      );

      expect(results).toEqual([
        expect.objectContaining({ status: 'fulfilled' }),
        { status: 'rejected', reason: expect.any(BadRequestException) },
      ]);
      expect(
        await sql(`SELECT approved_by_user_id AS by FROM purchase_requests WHERE id = $1`, [
          request.id,
        ]),
      ).toEqual([{ by: approverId }]);
    });

    it('cerrar la ronda mientras se aprueba no devuelve la solicitud a pendiente', async () => {
      const request = await newRequest([5]);
      const rfq = await run(() => rfqs.createFromRequest(request.id, {} as never, requester));
      await run(() => rfqs.invite(rfq.id, { partyRefIds: [supplierA] }, requester));
      await run(() => rfqs.send(rfq.id, requester));

      const results = await holdWhile(
        dataSource,
        tenant.schemaName,
        (manager) =>
          manager.findOneOrFail(PurchaseRequest, {
            where: { id: request.id },
            lock: { mode: 'pessimistic_write' },
          }),
        [() => approve(request), () => run(() => rfqs.close(rfq.id, requester))],
      );

      expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
      expect((await statusOf(request)).request).toBe(PurchaseRequestStatus.APPROVED);
    });

    it('una orden pendiente no tiene aprobador y no la aprueba quien la creó', async () => {
      const request = await newRequest([5]);
      await approveQuoted(request);
      await award(request, supplierA, 5);
      const pending = await order(
        request,
        supplierA,
        [{ line: 0, quantity: 5 }],
        PurchaseOrderStatus.PENDING_APPROVAL,
      );
      expect(await orderRow(pending.id)).toMatchObject({
        status: PurchaseOrderStatus.PENDING_APPROVAL,
        approved_by_user_id: null,
        created_by_user_id: requesterId,
      });

      const own = run(() => purchasing.approvePurchaseOrder(pending.id, requester));
      await expect(own).rejects.toBeInstanceOf(BadRequestException);
      await expect(own).rejects.toThrow(
        'El aprobador no puede ser el mismo usuario que creó la orden de compra.',
      );

      await run(() => purchasing.approvePurchaseOrder(pending.id, approver));
      expect(await orderRow(pending.id)).toMatchObject({
        status: PurchaseOrderStatus.APPROVED,
        approved_by_user_id: approverId,
        created_by_user_id: requesterId,
      });
    });

    it('una orden que nace aprobada registra a quien aprobó la solicitud', async () => {
      const request = await newRequest([5]);
      await approveQuoted(request);
      await award(request, supplierA, 5);

      const created = await order(request, supplierA, [{ line: 0, quantity: 5 }]);

      expect(await orderRow(created.id)).toMatchObject({
        status: PurchaseOrderStatus.APPROVED,
        approved_by_user_id: approverId,
        created_by_user_id: requesterId,
      });
    });

    it('una solicitud aprobada por su solicitante antes de la regla sigue siendo válida', async () => {
      const request = await newRequest([5]);
      await quote(request);
      await sql(
        `UPDATE purchase_requests SET status = 'APPROVED', approved_by_user_id = $2 WHERE id = $1`,
        [request.id, requesterId],
      );
      await award(request, supplierA, 5);

      const created = await order(request, supplierA, [{ line: 0, quantity: 5 }]);

      expect(created.status).toBe(PurchaseOrderStatus.APPROVED);
    });

    it('una línea que no viene de la solicitud deja la orden pendiente aunque se pida aprobada', async () => {
      const request = await newRequest([5]);
      await approveQuoted(request);
      await award(request, supplierA, 5);
      const extra = await newItem();

      const { orders } = (await run(() =>
        purchasing.createPurchaseOrderFromRequest(
          {
            purchaseRequestId: request.id,
            status: PurchaseOrderStatus.APPROVED,
            orders: [
              {
                partyRefId: supplierA,
                lines: [
                  {
                    purchaseRequestLineId: request.lines[0]!.id,
                    itemId: request.lines[0]!.itemId,
                    quantity: 5,
                  },
                ],
              },
              { partyRefId: supplierB, lines: [{ itemId: extra, quantity: 1, unitCost: 10 }] },
            ],
          },
          requester,
        ),
      )) as { orders: PurchaseOrder[] };

      expect(orders.map((created) => created.status)).toEqual([
        PurchaseOrderStatus.APPROVED,
        PurchaseOrderStatus.PENDING_APPROVAL,
      ]);
      expect(await orderRow(orders[1]!.id)).toMatchObject({ approved_by_user_id: null });
    });

    it('no admite una cotización nueva tras aprobar, y el flujo completo sigue funcionando', async () => {
      const request = await newRequest([5], { type: PurchaseRequestType.REPLENISHMENT });
      const saved = await quote(request);
      await quote(request, supplierB);
      expect((await statusOf(request)).request).toBe(PurchaseRequestStatus.PENDING_APPROVAL);
      await approve(request);

      await expect(quote(request)).rejects.toThrow(
        'Esta solicitud ya no admite cotizaciones nuevas.',
      );

      await run(() =>
        purchasing.createLineAwards(
          request.id,
          {
            awards: [
              {
                purchaseRequestLineId: request.lines[0]!.id,
                supplierQuoteId: saved.id,
                awardedPartyRefId: supplierA,
                awardedQuantity: '5',
              },
            ],
          },
          requester,
        ),
      );
      await order(request, supplierA, [{ line: 0, quantity: 5 }]);
      expect(await statusOf(request)).toEqual({
        request: PurchaseRequestStatus.CONVERTED_TO_PO,
        lines: [PurchaseRequestLineStatus.ORDERED],
      });
    });
  });

  describe('se ordena lo que otra persona aprobó', () => {
    /** Orden de una solicitud con la oferta de A a 10, tras cambiar algo después de aprobarla. */
    const orderAfter = async (change: (request: Request) => Promise<unknown>) => {
      const request = await newRequest([5]);
      await quote(request, supplierA);
      await approve(request);
      await change(request);
      const { id: orderId } = await order(request, supplierA, [{ line: 0, quantity: 5 }]);
      return orderRow(orderId);
    };
    const manualAward = (request: Request, unitCost?: string) =>
      run(() =>
        purchasing.createLineAwards(
          request.id,
          {
            awards: [
              {
                purchaseRequestLineId: request.lines[0]!.id,
                awardedPartyRefId: supplierA,
                awardedQuantity: '5',
                ...(unitCost ? { unitCost } : {}),
              },
            ],
          },
          requester,
        ),
      );
    const pending = { status: PurchaseOrderStatus.PENDING_APPROVAL, approved_by_user_id: null };

    it('adjudicada con la cotización que vio quien aprobó, nace aprobada', async () => {
      expect(await orderAfter((request) => award(request, supplierA, 5))).toMatchObject({
        status: PurchaseOrderStatus.APPROVED,
        approved_by_user_id: approverId,
      });
    });

    it.each([
      ['a mano, con el precio en la adjudicación', '10'],
      ['a mano, con el precio en la orden', undefined],
    ])('adjudicada %s, nace pendiente', async (_name, unitCost) => {
      expect(await orderAfter((request) => manualAward(request, unitCost))).toMatchObject(pending);
    });

    it.each([
      [
        'el precio',
        `UPDATE supplier_quote_lines SET unit_cost = 11 WHERE purchase_request_line_id = $1`,
      ],
      [
        'el proveedor',
        `UPDATE supplier_quotes q SET party_ref_id = gen_random_uuid() FROM purchase_request_lines l
          WHERE l.id = $1 AND q.purchase_request_id = l.purchase_request_id`,
      ],
    ])(
      'si %s de la adjudicación no es el de su cotización, nace pendiente',
      async (_name, change) => {
        expect(
          await orderAfter(async (request) => {
            await award(request, supplierA, 5);
            await sql(change, [request.lines[0]!.id]);
          }),
        ).toMatchObject(pending);
      },
    );

    it('una línea adjudicada a mano deja pendiente toda la orden', async () => {
      const request = await newRequest([5, 3]);
      await quote(request, supplierA);
      await approve(request);
      await award(request, supplierA, 5);
      await run(() =>
        purchasing.createLineAwards(
          request.id,
          {
            awards: [
              {
                purchaseRequestLineId: request.lines[1]!.id,
                awardedPartyRefId: supplierA,
                awardedQuantity: '3',
                unitCost: '10',
              },
            ],
          },
          requester,
        ),
      );

      const { id: orderId } = await order(request, supplierA, [
        { line: 0, quantity: 5 },
        { line: 1, quantity: 3 },
      ]);
      expect(await orderRow(orderId)).toMatchObject(pending);
    });

    it('quien editó la solicitud de otra persona no la aprueba; una tercera sí', async () => {
      const request = await newRequest([5]);
      const third = { sub: randomUUID() } as never;
      const edit = (actor: never) =>
        run(() => purchasing.updatePurchaseRequest(request.id, { title: 'Otra compra' }, actor));
      await edit(approver);

      const own = approve(request);
      await expect(own).rejects.toBeInstanceOf(BadRequestException);
      await expect(own).rejects.toThrow(
        'El aprobador no puede ser el último usuario que editó la solicitud.',
      );
      expect((await statusOf(request)).request).toBe(PurchaseRequestStatus.DRAFT);

      expect(await approve(request, third)).toMatchObject({
        status: PurchaseRequestStatus.APPROVED,
      });
    });

    it('la edición de quien la solicitó no impide que otra persona la apruebe', async () => {
      const request = await newRequest([5]);
      await run(() =>
        purchasing.updatePurchaseRequest(request.id, { title: 'Otra compra' }, requester),
      );
      expect((await approve(request)).status).toBe(PurchaseRequestStatus.APPROVED);
    });

    const pendingOrder = async (partyRefId = supplierA) => {
      const request = await newRequest([5]);
      await approve(request);
      await award(request, partyRefId, 5);
      const lines = [{ line: 0, quantity: 5 }];
      return (await order(request, partyRefId, lines, PurchaseOrderStatus.PENDING_APPROVAL)).id;
    };
    const setPeople = (orderId: string, creator: string | null, previous: string | null) =>
      sql(
        `UPDATE purchase_orders SET status = 'PENDING_APPROVAL', created_by_user_id = $2,
                approved_by_user_id = $3 WHERE id = $1`,
        [orderId, creator, previous],
      );
    const approveOrder = (orderId: string, actor = approver) =>
      run(() => purchasing.approvePurchaseOrder(orderId, actor));

    it('una orden antigua sin creador compara con quien figura como aprobador', async () => {
      const orderId = await pendingOrder();
      await setPeople(orderId, null, approverId);

      await expect(approveOrder(orderId)).rejects.toThrow(
        'El aprobador no puede ser el mismo usuario que creó la orden de compra.',
      );
      expect((await approveOrder(orderId, requester)).status).toBe(PurchaseOrderStatus.APPROVED);
    });

    it('una orden de la que no se sabe quién la creó no se aprueba', async () => {
      const orderId = await pendingOrder();
      await setPeople(orderId, null, null);

      const attempt = approveOrder(orderId);
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toThrow(
        'No quedó registrado quién creó esta orden, así que no se puede aprobar. Cancélala y créala de nuevo.',
      );
      expect(await orderRow(orderId)).toMatchObject(pending);
    });

    it.each([
      [SupplierProfileStatus.BLOCKED, 'El proveedor está bloqueado'],
      [SupplierProfileStatus.INACTIVE, 'El proveedor está inactivo'],
      [null, 'rol de proveedor activo'],
    ])('no se aprueba la orden de un proveedor en %s', async (status, message) => {
      const partyRefId = randomUUID();
      const orderId = await pendingOrder(partyRefId);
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
      } else {
        await sql(`UPDATE purchase_orders SET party_ref_id = $2 WHERE id = $1`, [
          orderId,
          withoutSupplierRole,
        ]);
      }

      const attempt = approveOrder(orderId);
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toThrow(message);
      expect(await orderRow(orderId)).toMatchObject(pending);
    });

    it('la recepción no cambia el costo aprobado; el mismo costo se acepta', async () => {
      const request = await newRequest([5]);
      await approveQuoted(request);
      await award(request, supplierA, 5);
      const { id: orderId } = await order(request, supplierA, [{ line: 0, quantity: 5 }]);
      const [line] = await sql<{ id: string; item: string }>(
        `SELECT id, item_id AS item FROM purchase_order_lines WHERE purchase_order_id = $1`,
        [orderId],
      );
      const receiveAt = (unitCost: number) =>
        run(() =>
          receipts.receivePurchaseOrder(
            orderId,
            {
              destinationLocationId: warehouse,
              lines: [
                {
                  purchaseOrderLineId: line!.id,
                  itemId: line!.item,
                  quantityReceived: 5,
                  unitCost,
                },
              ],
            } as never,
            requester,
          ),
        );

      const attempt = receiveAt(12);
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toMatchObject({ response: { code: 'UNIT_COST_MISMATCH' } });
      expect(await sql(`SELECT id FROM stock_lots WHERE item_id = $1`, [line!.item])).toEqual([]);

      expect((await receiveAt(10)).lines.map((row) => Number(row.unitCost))).toEqual([10]);
    });
  });

  describe('dos operaciones a la vez no se bloquean entre sí', () => {
    it('recibir una orden y crear otra de la misma solicitud con el mismo producto', async () => {
      const request = await newRequest([10]);
      await approveQuoted(request);
      await award(request, supplierA, 6);
      await award(request, supplierB, 4);
      const first = await order(request, supplierA, [{ line: 0, quantity: 6 }]);

      // La orden nueva ya tiene la solicitud y espera su número; la recepción toma el producto.
      const results = await holdWhile(
        dataSource,
        tenant.schemaName,
        (manager) => acquireSequenceLock(manager, tenantId, 'PO-'),
        [() => order(request, supplierB, [{ line: 0, quantity: 4 }]), () => receive(first.id, [6])],
      );

      expect(results).toEqual([
        expect.objectContaining({ status: 'fulfilled' }),
        expect.objectContaining({ status: 'fulfilled' }),
      ]);
      expect((await orderRow(first.id)).status).toBe(PurchaseOrderStatus.FULLY_RECEIVED);
    });

    it('cerrar la ronda mientras se cancela la solicitud no la deja cerrada', async () => {
      const request = await newRequest([5]);
      const rfq = await run(() => rfqs.createFromRequest(request.id, {} as never, requester));
      await run(() => rfqs.invite(rfq.id, { partyRefIds: [supplierA] }, requester));
      await run(() => rfqs.send(rfq.id, requester));

      const results = await holdWhile(
        dataSource,
        tenant.schemaName,
        (manager) =>
          manager.findOneOrFail(PurchaseRequest, {
            where: { id: request.id },
            lock: { mode: 'pessimistic_write' },
          }),
        [() => cancelRequest(request), () => run(() => rfqs.close(rfq.id, requester))],
      );

      expect(results).toEqual([
        expect.objectContaining({ status: 'fulfilled' }),
        { status: 'rejected', reason: expect.any(BadRequestException) },
      ]);
      expect(
        await sql(
          `SELECT r.status, i.status AS invitation FROM purchase_rfqs r
             JOIN purchase_rfq_invitations i ON i.rfq_id = r.id WHERE r.id = $1`,
          [rfq.id],
        ),
      ).toEqual([{ status: 'CANCELLED', invitation: 'CANCELLED' }]);
    });
  });

  it('la orden exige el producto de su línea de solicitud (C8)', async () => {
    const request = await newRequest([5]);
    await approveQuoted(request);
    await award(request, supplierA, 5);

    await expect(
      order(request, supplierA, [{ line: 0, quantity: 5, itemId: await newItem() }]),
    ).rejects.toThrow('El producto de la orden no es el de su línea de solicitud.');
  });

  describe('solicitud repartida entre proveedores (C5)', () => {
    async function split(): Promise<Request> {
      const request = await newRequest([10]);
      await approveQuoted(request);
      await award(request, supplierA, 6);
      await award(request, supplierB, 4);
      return request;
    }

    it('la primera orden no cierra la solicitud; la que completa lo pedido, sí', async () => {
      const request = await split();

      await order(request, supplierA, [{ line: 0, quantity: 6 }]);
      expect(await statusOf(request)).toEqual({
        request: PurchaseRequestStatus.APPROVED,
        lines: [PurchaseRequestLineStatus.AWARDED],
      });

      const second = await order(request, supplierB, [{ line: 0, quantity: 4 }]);
      expect(await statusOf(request)).toEqual({
        request: PurchaseRequestStatus.CONVERTED_TO_PO,
        lines: [PurchaseRequestLineStatus.ORDERED],
      });

      await cancel(second.id);
      expect(await statusOf(request)).toEqual({
        request: PurchaseRequestStatus.APPROVED,
        lines: [PurchaseRequestLineStatus.AWARDED],
      });
    });

    it('el detalle dice cuánto de cada adjudicación ya está ordenado', async () => {
      const request = await split();
      const ordered = async () => {
        const { awards } = await run(() => queries.getRequestDetail(request.id));
        return awards.map((entry) => [
          entry.awardedPartyRefId,
          (entry as { orderedQuantity?: string }).orderedQuantity,
        ]);
      };
      const { id: orderId } = await order(request, supplierA, [{ line: 0, quantity: 6 }]);
      expect(await ordered()).toEqual([
        [supplierA, '6.00'],
        [supplierB, '0.00'],
      ]);

      await cancel(orderId);
      expect(await ordered()).toEqual([
        [supplierA, '0.00'],
        [supplierB, '0.00'],
      ]);
    });

    it('la parte sin adjudicar mantiene abierta la solicitud', async () => {
      const request = await newRequest([10]);
      await approveQuoted(request);
      await award(request, supplierA, 6);

      await order(request, supplierA, [{ line: 0, quantity: 6 }]);

      expect((await statusOf(request)).request).toBe(PurchaseRequestStatus.APPROVED);
    });

    it('recibir todo lo de un proveedor no da por recibida la línea', async () => {
      const request = await split();
      const first = await order(request, supplierA, [{ line: 0, quantity: 6 }]);
      await receive(first.id, [6]);
      expect(await statusOf(request)).toEqual({
        request: PurchaseRequestStatus.APPROVED,
        lines: [PurchaseRequestLineStatus.AWARDED],
      });

      const second = await order(request, supplierB, [{ line: 0, quantity: 4 }]);
      expect((await statusOf(request)).lines).toEqual([
        PurchaseRequestLineStatus.PARTIALLY_RECEIVED,
      ]);
      await receive(second.id, [4]);
      expect(await statusOf(request)).toEqual({
        request: PurchaseRequestStatus.CONVERTED_TO_PO,
        lines: [PurchaseRequestLineStatus.RECEIVED],
      });
    });

    it('dos órdenes a la vez no superan lo adjudicado', async () => {
      const request = await split();
      const once = () => order(request, supplierA, [{ line: 0, quantity: 6 }]);

      const results = await holdWhile(
        dataSource,
        tenant.schemaName,
        (manager) =>
          manager.findOneOrFail(PurchaseRequest, {
            where: { id: request.id },
            lock: { mode: 'pessimistic_write' },
          }),
        [once, once],
      );

      expect(results).toEqual([
        expect.objectContaining({ status: 'fulfilled' }),
        {
          status: 'rejected',
          reason: expect.objectContaining({
            response: expect.objectContaining({ code: 'ORDER_EXCEEDS_AWARD' }),
          }),
        },
      ]);
    });
  });

  describe('orden manual sin adjudicación', () => {
    const { ORDERED, OPEN, PENDING_QUOTE, PARTIALLY_RECEIVED, RECEIVED, CANCELLED } =
      PurchaseRequestLineStatus;
    const { APPROVED, CONVERTED_TO_PO } = PurchaseRequestStatus;
    const approvedWithoutQuotes = async (
      quantities: number[],
      options: Parameters<typeof newRequest>[1] = {},
    ) => {
      const request = await newRequest(quantities, options);
      await approve(request);
      return request;
    };
    const manual = (request: Request, quantity: number, partyRefId = supplierA) =>
      order(request, partyRefId, [
        { line: null, quantity, itemId: request.lines[0]!.itemId.toUpperCase() },
      ]);
    const linkedTo = async (orderId: string) =>
      (
        await sql<{ line: string | null }>(
          `SELECT purchase_request_line_id AS line FROM purchase_order_lines WHERE purchase_order_id = $1`,
          [orderId],
        )
      ).map(({ line }) => line);
    const exceeds = {
      response: {
        code: 'ORDER_EXCEEDS_REQUEST',
        message: 'La cantidad supera lo que falta por ordenar de este producto en la solicitud.',
      },
    };
    const awaiting = async (request: Request) =>
      (
        await run(() => queries.listRequests({ limit: 100, kpiPreset: 'pendingReceipt' } as never))
      ).data.some((row) => row.id === request.id);

    it('sin el id, queda ligada a su línea, espera aprobación y convierte la solicitud', async () => {
      const request = await approvedWithoutQuotes([5]);

      const created = await manual(request, 5);

      expect(await linkedTo(created.id)).toEqual([request.lines[0]!.id]);
      expect(created).toMatchObject({
        status: PurchaseOrderStatus.PENDING_APPROVAL,
        approvedByUserId: null,
      });
      expect(await statusOf(request)).toEqual({ request: CONVERTED_TO_PO, lines: [ORDERED] });
      await expect(
        run(() => purchasing.approvePurchaseOrder(created.id, requester)),
      ).rejects.toThrow('El aprobador no puede ser el mismo usuario que creó la orden de compra.');
    });

    it('con el id de la línea también se acepta', async () => {
      const request = await approvedWithoutQuotes([5]);
      const created = await order(request, supplierA, [{ line: 0, quantity: 5 }]);
      expect(created.status).toBe(PurchaseOrderStatus.PENDING_APPROVAL);
      expect((await statusOf(request)).lines).toEqual([ORDERED]);
    });

    it('un producto en varias líneas exige decir cuál', async () => {
      const itemId = await newItem();
      const request = await newRequest([5, 3], { itemIds: [itemId, itemId] });
      await approve(request);

      const attempt = order(request, supplierA, [{ line: null, quantity: 1, itemId }]);
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toMatchObject({
        response: {
          code: 'REQUEST_LINE_REQUIRED',
          message:
            'El producto está en varias líneas de la solicitud. Indica a cuál corresponde la orden.',
        },
      });
      const created = await order(request, supplierA, [{ line: 0, quantity: 1 }]);
      expect(await linkedTo(created.id)).toEqual([request.lines[0]!.id]);
    });

    it('no se repite la misma línea en una orden, ni con el id omitido', async () => {
      const request = await approvedWithoutQuotes([5]);
      await expect(
        order(request, supplierA, [
          { line: 0, quantity: 2 },
          { line: null, quantity: 2, itemId: request.lines[0]!.itemId },
        ]),
      ).rejects.toThrow(
        'Hay líneas duplicadas para la misma línea de solicitud dentro de la orden.',
      );
    });

    it('el tope es lo que falta por ordenar, de cualquier proveedor', async () => {
      const request = await approvedWithoutQuotes([5]);
      const first = await manual(request, 3, supplierA);
      expect(await statusOf(request)).toEqual({ request: APPROVED, lines: [OPEN] });

      const attempt = manual(request, 3, supplierB);
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toMatchObject(exceeds);
      await manual(request, 2, supplierB);
      expect(await statusOf(request)).toEqual({ request: CONVERTED_TO_PO, lines: [ORDERED] });

      // Al cancelar, la línea vuelve a estar por ordenar: nunca estuvo adjudicada.
      await cancel(first.id);
      expect(await statusOf(request)).toEqual({ request: APPROVED, lines: [OPEN] });
      await manual(request, 3, supplierB);
      expect(await statusOf(request)).toEqual({ request: CONVERTED_TO_PO, lines: [ORDERED] });
    });

    it('con cotizaciones, al cancelar vuelve a «con cotizaciones»', async () => {
      const request = await newRequest([5]);
      await approveQuoted(request);
      const { id: orderId } = await manual(request, 5);
      await cancel(orderId);
      expect(await statusOf(request)).toEqual({ request: APPROVED, lines: [PENDING_QUOTE] });
    });

    it('una línea adjudicada sigue su adjudicación aunque se omita el id', async () => {
      const request = await newRequest([5]);
      await approveQuoted(request);
      await award(request, supplierA, 3);

      await expect(manual(request, 2, supplierB)).rejects.toThrow(
        'La línea seleccionada no tiene adjudicación para el proveedor indicado.',
      );
      await expect(manual(request, 4)).rejects.toMatchObject({
        response: { code: 'ORDER_EXCEEDS_AWARD' },
      });
      expect(await linkedTo((await manual(request, 3)).id)).toEqual([request.lines[0]!.id]);
    });

    it('adjudicar después cuenta lo ya ordenado sin adjudicación', async () => {
      const request = await newRequest([10]);
      await approveQuoted(request);
      await manual(request, 4);

      const attempt = award(request, supplierB, 7);
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toMatchObject({
        response: {
          code: 'AWARD_EXCEEDS_REQUEST',
          message:
            'La adjudicación y lo que ya está en órdenes de compra superan la cantidad solicitada en la línea.',
        },
      });
      await award(request, supplierB, 6);
      await order(request, supplierB, [{ line: 0, quantity: 6 }]);
      expect(await statusOf(request)).toEqual({ request: CONVERTED_TO_PO, lines: [ORDERED] });
    });

    it('lo ya ordenado a un proveedor cuenta dentro de su propia adjudicación', async () => {
      const request = await newRequest([10]);
      await approveQuoted(request);
      await manual(request, 4);
      await award(request, supplierA, 10);
      await expect(order(request, supplierA, [{ line: 0, quantity: 7 }])).rejects.toMatchObject({
        response: { code: 'ORDER_EXCEEDS_AWARD' },
      });
      await order(request, supplierA, [{ line: 0, quantity: 6 }]);
      expect((await statusOf(request)).lines).toEqual([ORDERED]);
    });

    it('un producto que no está en la solicitud sigue sin línea', async () => {
      const request = await approvedWithoutQuotes([5]);
      const created = await order(request, supplierA, [
        { line: null, quantity: 50, itemId: await newItem() },
      ]);
      expect(await linkedTo(created.id)).toEqual([null]);
      expect(await statusOf(request)).toEqual({ request: APPROVED, lines: [OPEN] });
    });

    it('el detalle dice cuánto de cada línea ya está ordenado, lo mismo que cuenta el tope', async () => {
      const request = await newRequest([10, 2]);
      await approveQuoted(request);
      const ordered = async () => {
        const { lines } = await run(() => queries.getRequestDetail(request.id));
        return request.lines.map(({ id: lineId }) => {
          const line = lines.find((row) => row.id === lineId) as { orderedQuantity?: string };
          return line.orderedQuantity;
        });
      };
      expect(await ordered()).toEqual(['0.00', '0.00']);

      const { id: orderId } = await manual(request, 4, supplierA);
      await award(request, supplierB, 6);
      await order(request, supplierB, [{ line: 0, quantity: 5.5 }]);
      expect(await ordered()).toEqual(['9.50', '0.00']);

      await cancel(orderId);
      expect(await ordered()).toEqual(['5.50', '0.00']);
    });

    it('dos órdenes a la vez no superan lo solicitado', async () => {
      const request = await approvedWithoutQuotes([5]);
      const results = await holdWhile(
        dataSource,
        tenant.schemaName,
        (manager) =>
          manager.findOneOrFail(PurchaseRequest, {
            where: { id: request.id },
            lock: { mode: 'pessimistic_write' },
          }),
        [() => manual(request, 3, supplierA), () => manual(request, 3, supplierB)],
      );
      expect(results).toEqual([
        expect.objectContaining({ status: 'fulfilled' }),
        { status: 'rejected', reason: expect.objectContaining(exceeds) },
      ]);
    });

    it('aprobar y recibir mueven la solicitud, «Por recibir» y lo pendiente de compra', async () => {
      const itemId = await newItem({ reorderPoint: '50', targetStock: '60' } as never);
      const pending = async () => Number((await suggestion(itemId))!.pendingPurchase);
      const request = await approvedWithoutQuotes([5], { itemIds: [itemId] });
      expect(await pending()).toBe(5);

      const { id: orderId } = await manual(request, 5);
      expect([await awaiting(request), await pending()]).toEqual([false, 5]);

      await run(() => purchasing.approvePurchaseOrder(orderId, approver));
      expect([await awaiting(request), await pending()]).toEqual([true, 5]);

      await receive(orderId, [2]);
      expect(await statusOf(request)).toEqual({
        request: CONVERTED_TO_PO,
        lines: [PARTIALLY_RECEIVED],
      });
      expect([await awaiting(request), await pending()]).toEqual([true, 3]);

      await receive(orderId, [3]);
      expect(await statusOf(request)).toEqual({ request: CONVERTED_TO_PO, lines: [RECEIVED] });
      expect([await awaiting(request), await pending()]).toEqual([false, 0]);
    });

    it('«Por recibir» cuenta en el indicador y en la lista solo la que falta por recibir', async () => {
      const indicator = async () => (await run(() => queries.getRequestSummary())).pendingReceipt;
      const before = await indicator();
      const ordered = async () => {
        const request = await approvedWithoutQuotes([5]);
        const { id: orderId } = await manual(request, 5);
        await run(() => purchasing.approvePurchaseOrder(orderId, approver));
        return { request, orderId };
      };
      const received = await ordered();
      const waiting = await ordered();

      await receive(received.orderId, [5]);

      expect(await indicator()).toBe(before + 1);
      expect([await awaiting(received.request), await awaiting(waiting.request)]).toEqual([
        false,
        true,
      ]);
    });

    it('ordenada en parte, lo pendiente de compra no se cuenta dos veces', async () => {
      const itemId = await newItem({ reorderPoint: '50', targetStock: '60' } as never);
      const request = await approvedWithoutQuotes([5], { itemIds: [itemId] });
      await manual(request, 3);
      expect((await suggestion(itemId))!.pendingPurchase).toBe('5.00');
    });

    it('cerrada con saldo, lo no recibido no se vuelve a ordenar', async () => {
      const other = await newItem();
      const request = await approvedWithoutQuotes([5, 2], { itemIds: [await newItem(), other] });
      const { id: orderId } = await order(request, supplierA, [
        { line: 0, quantity: 5 },
        { line: null, quantity: 1, itemId: other },
      ]);
      await run(() => purchasing.approvePurchaseOrder(orderId, approver));
      await receive(orderId, [0, 1]);
      await close(orderId, 'El proveedor no enviará más');
      expect(await statusOf(request)).toEqual({ request: APPROVED, lines: [CANCELLED, OPEN] });
      await expect(manual(request, 1)).rejects.toMatchObject(exceeds);
    });

    it('una orden antigua sin línea no cuenta en el tope ni cambia la solicitud', async () => {
      const request = await approvedWithoutQuotes([5]);
      const legacy = await manual(request, 5);
      await sql(
        `UPDATE purchase_order_lines SET purchase_request_line_id = NULL WHERE purchase_order_id = $1`,
        [legacy.id],
      );
      await sql(`UPDATE purchase_request_lines SET line_status = 'OPEN' WHERE id = $1`, [
        request.lines[0]!.id,
      ]);
      await sql(`UPDATE purchase_requests SET status = 'APPROVED' WHERE id = $1`, [request.id]);

      await run(() => purchasing.approvePurchaseOrder(legacy.id, approver));
      await receive(legacy.id, [5]);
      expect(await statusOf(request)).toEqual({ request: APPROVED, lines: [OPEN] });
      await manual(request, 5);
      expect(await statusOf(request)).toEqual({ request: CONVERTED_TO_PO, lines: [ORDERED] });
    });
  });

  describe('cancelar la solicitud (C7)', () => {
    async function partiallyOrdered() {
      const request = await newRequest([5, 3]);
      await approveQuoted(request);
      await award(request, supplierA, 5);
      return request;
    }

    it('responde 409 con una orden viva y se permite cuando ya no la hay', async () => {
      const request = await partiallyOrdered();
      const live = await order(request, supplierA, [{ line: 0, quantity: 5 }]);

      const attempt = cancelRequest(request);
      await expect(attempt).rejects.toBeInstanceOf(ConflictException);
      await expect(attempt).rejects.toMatchObject({
        response: {
          code: 'REQUEST_HAS_LIVE_ORDERS',
          message:
            'La solicitud tiene órdenes de compra sin terminar. Cancélalas o ciérralas antes de cancelar la solicitud.',
        },
      });
      expect((await statusOf(request)).request).toBe(PurchaseRequestStatus.APPROVED);

      await cancel(live.id);
      await cancelRequest(request);
      expect(await statusOf(request)).toEqual({
        request: PurchaseRequestStatus.CANCELLED,
        lines: [PurchaseRequestLineStatus.CANCELLED, PurchaseRequestLineStatus.CANCELLED],
      });
    });

    it('una orden ya recibida no impide cancelar lo que falta por ordenar', async () => {
      const request = await partiallyOrdered();
      const { id: orderId } = await order(request, supplierA, [{ line: 0, quantity: 5 }]);
      await receive(orderId, [5]);

      await cancelRequest(request);

      expect(await statusOf(request)).toEqual({
        request: PurchaseRequestStatus.CANCELLED,
        lines: [PurchaseRequestLineStatus.RECEIVED, PurchaseRequestLineStatus.CANCELLED],
      });
    });

    it('cancelar mientras se crea la orden se rechaza', async () => {
      const request = await partiallyOrdered();

      const results = await holdWhile(
        dataSource,
        tenant.schemaName,
        (manager) =>
          manager.findOneOrFail(PurchaseRequest, {
            where: { id: request.id },
            lock: { mode: 'pessimistic_write' },
          }),
        [() => order(request, supplierA, [{ line: 0, quantity: 5 }]), () => cancelRequest(request)],
      );

      expect(results).toEqual([
        expect.objectContaining({ status: 'fulfilled' }),
        { status: 'rejected', reason: expect.any(ConflictException) },
      ]);
    });
  });

  describe('cerrar una orden con saldo (C6)', () => {
    it('exige motivo, y el saldo deja de contar en la reposición y en la solicitud', async () => {
      const itemId = await newItem({ reorderPoint: '20', targetStock: '30' } as never);
      const other = await newItem();
      const request = await newRequest([10, 4], { itemIds: [itemId, other] });
      await approveQuoted(request);
      await award(request, supplierA, 10);
      await award(request, supplierA, 4, 1);
      const { id: orderId } = await order(request, supplierA, [
        { line: 0, quantity: 10 },
        { line: 1, quantity: 4 },
      ]);
      await receive(orderId, [8, 0]);
      expect(await suggestion(itemId)).toMatchObject({
        available: '8.00',
        pendingPurchase: '2.00',
      });

      const silent = close(orderId);
      await expect(silent).rejects.toBeInstanceOf(BadRequestException);
      await expect(silent).rejects.toThrow(
        'Indica el motivo para cerrar la orden con cantidades sin recibir.',
      );

      expect(await close(orderId, 'El proveedor no enviará más')).toMatchObject({
        status: PurchaseOrderStatus.CLOSED,
        closedByUserId: requesterId,
        closeReason: 'El proveedor no enviará más',
      });
      expect(await suggestion(itemId)).toMatchObject({
        available: '8.00',
        pendingPurchase: '0.00',
      });
      expect(await statusOf(request)).toEqual({
        request: PurchaseRequestStatus.CONVERTED_TO_PO,
        lines: [PurchaseRequestLineStatus.RECEIVED, PurchaseRequestLineStatus.CANCELLED],
      });
      await expect(receive(orderId, [2])).rejects.toThrow('no admite recepción');
    });

    it('una orden completa se cierra sin motivo y una sin recepciones no se cierra', async () => {
      const request = await newRequest([5]);
      await approveQuoted(request);
      await award(request, supplierA, 5);
      const { id: orderId } = await order(request, supplierA, [{ line: 0, quantity: 5 }]);

      await expect(close(orderId, 'El proveedor no enviará nada')).rejects.toThrow(
        'Solo se puede cerrar una orden de compra con mercancía recibida.',
      );
      await receive(orderId, [5]);
      expect((await close(orderId)).status).toBe(PurchaseOrderStatus.CLOSED);
    });

    it('la solicitud dice si alguna orden se cerró con cantidades sin recibir', async () => {
      const ordered = async (received: number) => {
        const request = await newRequest([10]);
        await approveQuoted(request);
        await award(request, supplierA, 10);
        const { id: orderId } = await order(request, supplierA, [{ line: 0, quantity: 10 }]);
        await receive(orderId, [received]);
        return { request, orderId };
      };
      const seen = async ({ request }: { request: Request }) => {
        const { data } = await run(() => queries.listRequests({ limit: 100 }));
        const detail = await run(() => queries.getRequestDetail(request.id));
        return [data.find((row) => row.id === request.id)!, detail.request].map(
          ({ fulfillmentStatus, closedWithShortage }) => [fulfillmentStatus, closedWithShortage],
        );
      };
      const short = await ordered(6);
      const complete = await ordered(10);
      const { PARTIALLY_RECEIVED, RECEIVED } = PurchaseRequestFulfillmentStatus;

      expect(await seen(short)).toEqual(Array(2).fill([PARTIALLY_RECEIVED, false]));
      await close(short.orderId, 'El proveedor no enviará más');
      // Una orden completa también admite motivo: no es lo que las distingue.
      await close(complete.orderId, 'Fin de temporada');
      expect(await seen(short)).toEqual(Array(2).fill([RECEIVED, true]));
      expect(await seen(complete)).toEqual(Array(2).fill([RECEIVED, false]));
    });
  });

  describe('reposición (C2 y C3)', () => {
    const roll = () =>
      newItem({
        unitOfMeasure: 'METER',
        purchaseUnitOfMeasure: 'ROLL',
        purchaseToBaseUomFactor: '1000',
        reorderPoint: '5000',
        targetStock: '10200',
      } as never);

    it('sugiere en unidad de compra hacia arriba, y pedir lo sugerido cubre el objetivo', async () => {
      const itemId = await roll();
      const suggested = await suggestion(itemId);
      expect(suggested).toMatchObject({
        unitOfMeasure: 'METER',
        purchaseUnitOfMeasure: 'ROLL',
        suggestedPurchaseQty: '11.00',
        suggestedQty: '11000.00',
        pendingPurchase: '0.00',
      });

      const request = await newRequest([11], { itemIds: [itemId], unit: 'ROLL' });
      expect(await suggestion(itemId)).toBeUndefined();
      await approveQuoted(request);
      await award(request, supplierA, 11);
      const { id: orderId } = await order(request, supplierA, [{ line: 0, quantity: 11 }]);
      await receive(orderId, [11]);
      const [{ stock }] = (await sql<{ stock: string }>(
        `SELECT SUM(quantity_on_hand)::text AS stock FROM stock_balances WHERE item_id = $1`,
        [itemId],
      )) as [{ stock: string }];
      expect(Number(stock)).toBe(11_000);
    });

    it('cuenta una sola vez lo adjudicado, lo ordenado, lo pendiente de aprobar y lo recibido', async () => {
      const itemId = await newItem({
        unitOfMeasure: 'METER',
        purchaseUnitOfMeasure: 'ROLL',
        purchaseToBaseUomFactor: '1000',
        reorderPoint: '50000',
        targetStock: '60000',
      } as never);
      const pending = async () => (await suggestion(itemId))!.pendingPurchase;
      const request = await newRequest([10], { itemIds: [itemId], unit: 'ROLL' });
      expect(await pending()).toBe('10000.00');
      await approveQuoted(request);
      await award(request, supplierA, 10);
      expect(await pending()).toBe('10000.00');

      const first = await order(
        request,
        supplierA,
        [{ line: 0, quantity: 6 }],
        PurchaseOrderStatus.PENDING_APPROVAL,
      );
      expect(await pending()).toBe('10000.00');
      const second = await order(request, supplierA, [{ line: 0, quantity: 4 }]);
      expect(await pending()).toBe('10000.00');

      await receive(second.id, [1]);
      expect(await suggestion(itemId)).toMatchObject({
        available: '1000.00',
        pendingPurchase: '9000.00',
      });
      await cancel(first.id);
      expect(await suggestion(itemId)).toMatchObject({
        available: '1000.00',
        pendingPurchase: '3000.00',
      });
    });

    it('aplica el mínimo y el múltiplo en la unidad de compra', async () => {
      const itemId = await roll();
      const constrain = async (minimum: number | null, multiple: number | null) => {
        await sql(
          `UPDATE inventory_items SET minimum_order_qty = $2, order_multiple = $3 WHERE id = $1`,
          [itemId, minimum, multiple],
        );
        const row = (await suggestion(itemId))!;
        return [row.suggestedPurchaseQty, row.suggestedQty];
      };

      expect(await constrain(20, null)).toEqual(['20.00', '20000.00']);
      expect(await constrain(null, 8)).toEqual(['16.00', '16000.00']);
      expect(await constrain(20, 8)).toEqual(['24.00', '24000.00']);
      expect(await constrain(5, 1)).toEqual(['11.00', '11000.00']);
    });

    it.each([
      ['sin conversión', {}, 1, '3.00'],
      [
        'con conversión',
        { unitOfMeasure: 'METER', purchaseUnitOfMeasure: 'ROLL', purchaseToBaseUomFactor: '1000' },
        1000,
        '3000.00',
      ],
    ])(
      'sin stock objetivo repone hasta el punto de reorden, %s',
      async (_label, units, factor, suggestedQty) => {
        const itemId = await newItem({
          ...units,
          averageCost: '10',
          reorderPoint: String(5 * factor),
        } as never);
        await inSchema((qr) =>
          qr.manager.insert(StockBalance, {
            tenantId,
            itemId,
            locationId: warehouse,
            condition: StockBalanceCondition.NEW,
            quantityOnHand: String(2 * factor),
          }),
        );
        const read = async () =>
          (await run(() => replenishment.listSuggestions(false, true))).find(
            (row) => row.itemId === itemId,
          );
        const expected = {
          available: (2 * factor).toFixed(2),
          suggestedQty,
          suggestedPurchaseQty: '3.00',
          estimatedLineValue: (30 * factor).toFixed(2),
        };
        expect(await read()).toMatchObject(expected);

        // Un objetivo menor que el punto de reorden tampoco lo alcanza.
        await sql(`UPDATE inventory_items SET target_stock = $2 WHERE id = $1`, [
          itemId,
          3 * factor,
        ]);
        expect(await read()).toMatchObject(expected);
      },
    );

    it('una línea pedida en la unidad base se cuenta en la unidad base', async () => {
      const itemId = await roll();
      await newRequest([200], { itemIds: [itemId], unit: 'METER' });
      expect(await suggestion(itemId)).toMatchObject({ pendingPurchase: '200.00' });
    });

    it('sin factor de conversión no propone cantidad de compra', async () => {
      const itemId = await roll();
      await sql(`UPDATE inventory_items SET purchase_to_base_uom_factor = NULL WHERE id = $1`, [
        itemId,
      ]);
      expect(await suggestion(itemId)).toMatchObject({
        purchaseUnitOfMeasure: 'ROLL',
        suggestedPurchaseQty: null,
        suggestedQty: '10200.00',
      });
    });
  });

  describe('faltantes y dañados al recibir (C12, RF-CMP-10)', () => {
    const approvedOrder = async (quantity: number) => {
      const request = await newRequest([quantity]);
      await approveQuoted(request);
      await award(request, supplierA, quantity);
      const created = await order(request, supplierA, [{ line: 0, quantity }]);
      return { request, orderId: created.id, itemId: request.lines[0]!.itemId };
    };
    const recorded = (orderId: string) =>
      sql(
        `SELECT l.quantity_received AS received, l.quantity_shortage AS shortage,
                l.quantity_damaged AS damaged, l.lot_id IS NOT NULL AS lot, r.status
           FROM goods_receipt_lines l JOIN goods_receipts r ON r.id = l.goods_receipt_id
          WHERE r.purchase_order_id = $1 ORDER BY l.created_at`,
        [orderId],
      );

    it('guarda las novedades, mueve solo lo recibido y deja el saldo pendiente', async () => {
      const { request, orderId, itemId } = await approvedOrder(10);

      await receive(orderId, [{ received: 7, shortage: 2, damaged: 1 }]);

      expect(await recorded(orderId)).toEqual([
        { received: '7.00', shortage: '2.00', damaged: '1.00', lot: true, status: 'WITH_DAMAGES' },
      ]);
      expect(
        await sql(`SELECT quantity FROM stock_movement_lines WHERE item_id = $1`, [itemId]),
      ).toEqual([{ quantity: '7.00' }]);
      expect((await statusOf(request)).lines).toEqual([
        PurchaseRequestLineStatus.PARTIALLY_RECEIVED,
      ]);

      await receive(orderId, [3]);
      expect((await orderRow(orderId)).status).toBe(PurchaseOrderStatus.FULLY_RECEIVED);
    });

    it('el detalle de la orden suma por línea lo reportado en sus recepciones', async () => {
      const request = await newRequest([10, 4]);
      await approveQuoted(request);
      await award(request, supplierA, 10);
      await award(request, supplierA, 4, 1);
      const { id: orderId } = await order(request, supplierA, [
        { line: 0, quantity: 10 },
        { line: 1, quantity: 4 },
      ]);
      await receive(orderId, [{ received: 5, shortage: 2, damaged: 1 }]);
      await receive(orderId, [{ received: 2, shortage: 1.5 }]);

      const { lines } = await run(() => purchasing.getOrderById(orderId));
      expect(
        lines.map((line) => [line.itemId, line.shortageQuantity, line.damagedQuantity]).sort(),
      ).toEqual(
        [
          [request.lines[0]!.itemId, '3.50', '1.00'],
          [request.lines[1]!.itemId, '0.00', '0.00'],
        ].sort(),
      );
    });

    it('acepta 0 recibido con faltante o dañado: no mueve existencias ni avanza la orden', async () => {
      const { request, orderId, itemId } = await approvedOrder(10);

      const result = await receive(orderId, [{ received: 0, shortage: 10 }]);

      expect(result).toMatchObject({ movement: null, lines: [] });
      expect(await recorded(orderId)).toEqual([
        {
          received: '0.00',
          shortage: '10.00',
          damaged: '0.00',
          lot: false,
          status: 'WITH_SHORTAGES',
        },
      ]);
      expect(await sql(`SELECT id FROM stock_lots WHERE item_id = $1`, [itemId])).toEqual([]);
      expect((await orderRow(orderId)).status).toBe(PurchaseOrderStatus.APPROVED);
      expect((await statusOf(request)).lines).toEqual([PurchaseRequestLineStatus.ORDERED]);

      await cancel(orderId);
    });

    it('rechaza una línea sin recibido, faltante ni dañado', async () => {
      const { orderId } = await approvedOrder(10);
      await expect(receive(orderId, [{ received: 0 }])).rejects.toThrow(
        'debe reportar cantidad recibida, faltante o dañada',
      );
    });
  });

  describe('lo pendiente de compra es uno solo', () => {
    const orderedRequest = async (quantity: number, status: PurchaseOrderStatus) => {
      const request = await newRequest([10]);
      await approveQuoted(request);
      await award(request, supplierA, 10);
      await order(request, supplierA, [{ line: 0, quantity }], status);
      return request.lines[0]!.itemId;
    };

    it.each([
      {
        name: 'una orden por aprobar',
        pending: 10,
        open: () => orderedRequest(10, PurchaseOrderStatus.PENDING_APPROVAL),
      },
      {
        name: 'una solicitud en unidad de compra',
        pending: 2000,
        open: async () => {
          const itemId = await newItem({
            unitOfMeasure: 'METER',
            purchaseUnitOfMeasure: 'ROLL',
            purchaseToBaseUomFactor: '1000',
          } as never);
          await newRequest([2], { itemIds: [itemId], unit: 'ROLL' });
          return itemId;
        },
      },
      {
        name: 'una línea ordenada en parte',
        pending: 10,
        open: () => orderedRequest(6, PurchaseOrderStatus.APPROVED),
      },
    ])('$name: Reposición y el aviso de stock bajo coinciden', async ({ open, pending }) => {
      const itemId = await open();
      const at = async (reorderPoint: number) => {
        await sql(
          'UPDATE inventory_items SET reorder_point = $2, target_stock = $2 WHERE id = $1',
          [itemId, reorderPoint],
        );
        const row = await suggestion(itemId);
        const snapshots = await inSchema((qr) =>
          publisher.captureItemSnapshots(qr.manager, tenantId, [itemId]),
        );
        const { belowReorder, pending: alertPending } = snapshots.get(itemId)!;
        return {
          suggested: row ? Number(row.pendingPurchase) : null,
          alertPending,
          belowReorder,
        };
      };

      expect(await at(pending)).toEqual({
        suggested: null,
        alertPending: pending,
        belowReorder: false,
      });
      expect(await at(pending + 1)).toEqual({
        suggested: pending,
        alertPending: pending,
        belowReorder: true,
      });
    });
  });

  describe('cotizar y adjudicar en su momento (C14)', () => {
    it('ya ordenado, no se readjudica; repetir la misma adjudicación sigue sin efecto', async () => {
      const request = await newRequest([10]);
      await approveQuoted(request);
      await award(request, supplierA, 6);
      const { id: orderId } = await order(request, supplierA, [{ line: 0, quantity: 6 }]);

      const attempt = award(request, supplierA, 5);
      await expect(attempt).rejects.toBeInstanceOf(ConflictException);
      await expect(attempt).rejects.toMatchObject({
        response: { code: 'AWARD_ALREADY_ORDERED' },
      });
      await award(request, supplierA, 6);

      await cancel(orderId);
      await award(request, supplierA, 5);
    });

    it.each([
      PurchaseRfqInvitationStatus.DECLINED,
      PurchaseRfqInvitationStatus.EXPIRED,
      PurchaseRfqInvitationStatus.CANCELLED,
    ])('una invitación en %s no recibe oferta', async (status) => {
      const request = await newRequest([5]);
      const rfq = await run(() => rfqs.createFromRequest(request.id, {} as never, requester));
      const [invitation] = await run(() =>
        rfqs.invite(rfq.id, { partyRefIds: [supplierA] }, requester),
      );
      await run(() => rfqs.send(rfq.id, requester));
      await sql(`UPDATE purchase_rfq_invitations SET status = $2 WHERE id = $1`, [
        invitation!.id,
        status,
      ]);

      await expect(quote(request, supplierA, { rfqInvitationId: invitation!.id })).rejects.toThrow(
        'La invitación ya no admite una cotización.',
      );
      expect(
        await sql(`SELECT id FROM supplier_quotes WHERE purchase_request_id = $1`, [request.id]),
      ).toEqual([]);
    });
  });

  describe('proveedor bloqueado o sin rol', () => {
    const setProfile = (partyRefId: string, status: SupplierProfileStatus) =>
      inSchema((qr) =>
        qr.manager.insert(SupplierProfile, {
          tenantId,
          partyRefId,
          partyRoleId: randomUUID(),
          supplierCode: `PROV-${nextSequence()}`,
          status,
        }),
      );
    const correct = (request: Request, quoteId: string) =>
      run(() =>
        purchasing.updateSupplierQuote(
          request.id,
          quoteId,
          {
            quoteNumber: 'COT-CORREGIDA',
            currency: 'COP',
            lines: request.lines.map((line) => ({ purchaseRequestLineId: line.id, unitCost: 99 })),
          } as never,
          requester,
        ),
      );
    const amountOf = async (quoteId: string) =>
      (
        await sql<{ amount: string }>('SELECT amount FROM supplier_quotes WHERE id = $1', [quoteId])
      ).map((row) => row.amount);

    it.each([
      [SupplierProfileStatus.BLOCKED, 'El proveedor está bloqueado'],
      [SupplierProfileStatus.INACTIVE, 'El proveedor está inactivo'],
    ])('no corrige la cotización de una ficha en %s', async (status, message) => {
      const partyRefId = randomUUID();
      const request = await newRequest([2]);
      const saved = await quote(request, partyRefId);
      await setProfile(partyRefId, status);

      await expect(correct(request, saved.id)).rejects.toThrow(message);
      expect(await amountOf(saved.id)).toEqual(['20.00']);
    });

    it('no corrige la cotización de quien ya no tiene el rol de proveedor', async () => {
      const request = await newRequest([2]);
      const saved = await quote(request);
      await sql('UPDATE supplier_quotes SET party_ref_id = $2 WHERE id = $1', [
        saved.id,
        withoutSupplierRole,
      ]);

      await expect(correct(request, saved.id)).rejects.toThrow('rol de proveedor activo');
      expect(await amountOf(saved.id)).toEqual(['20.00']);
    });
  });

  describe('monto estimado (C13)', () => {
    const estimates = async (request: Request) => {
      const evaluate = jest.spyOn(PurchasingPolicyService.prototype, 'evaluateApproval');
      try {
        const { estimatedAmount } = await run(() => queries.getRequestDetail(request.id));
        await approve(request);
        return [estimatedAmount, ...evaluate.mock.calls.map(([input]) => input.estimatedAmount)];
      } finally {
        evaluate.mockRestore();
      }
    };

    it('sin adjudicar es la oferta más alta de un solo proveedor, también para aprobar', async () => {
      const request = await newRequest([10]);
      await quote(request, supplierA, { shippingCost: 20 });
      await quote(request, supplierB);

      expect(await estimates(request)).toEqual([120, 120, 120]);
    });

    it('adjudicada es lo adjudicado, aunque se reparta', async () => {
      const request = await newRequest([10]);
      const saved = await quote(request, supplierA, { shippingCost: 20 });
      await quote(request, supplierB, { shippingCost: 500 });
      await approve(request);
      await run(() =>
        purchasing.createLineAwards(
          request.id,
          {
            awards: [
              {
                purchaseRequestLineId: request.lines[0]!.id,
                supplierQuoteId: saved.id,
                awardedPartyRefId: supplierA,
                awardedQuantity: '6',
              },
            ],
          },
          requester,
        ),
      );
      expect((await run(() => queries.getRequestDetail(request.id))).estimatedAmount).toBe(60);

      await award(request, supplierB, 4);
      expect((await run(() => queries.getRequestDetail(request.id))).estimatedAmount).toBe(100);
    });
  });

  describe('bodega de la recepción (C14)', () => {
    it('exige que exista y esté activa', async () => {
      const request = await newRequest([5]);
      await approveQuoted(request);
      await award(request, supplierA, 5);
      const { id: orderId } = await order(request, supplierA, [{ line: 0, quantity: 5 }]);

      const missing = receive(orderId, [5], randomUUID());
      await expect(missing).rejects.toBeInstanceOf(NotFoundException);
      await expect(missing).rejects.toThrow('La bodega destino no existe.');

      const closed = receive(orderId, [5], closedWarehouse);
      await expect(closed).rejects.toBeInstanceOf(BadRequestException);
      await expect(closed).rejects.toThrow('La bodega destino no está activa.');
      expect((await orderRow(orderId)).status).toBe(PurchaseOrderStatus.APPROVED);
    });
  });

  describe('números con dos altas a la vez (C14)', () => {
    // Con la tabla retenida ninguna escribe todavía; al soltarla siguen las dos a la vez.
    const together = async (
      table: string,
      column: string,
      operations: Array<() => Promise<unknown>>,
    ) => {
      const before = await sql<{ number: string }>(`SELECT ${column} AS number FROM ${table}`);
      const results = await holdWhile(
        dataSource,
        tenant.schemaName,
        (manager) => manager.query(`LOCK TABLE ${table} IN EXCLUSIVE MODE`),
        operations,
      );
      expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
      const after = await sql<{ number: string }>(`SELECT ${column} AS number FROM ${table}`);
      const known = new Set(before.map((row) => row.number));
      return new Set(after.map((row) => row.number).filter((number) => !known.has(number))).size;
    };

    it('solicitudes', async () => {
      const itemIds = [await newItem()];
      const create = () => newRequest([1], { itemIds });
      expect(await together('purchase_requests', 'request_number', [create, create])).toBe(2);
    });

    it('rondas de cotización', async () => {
      const requests = [await newRequest([1]), await newRequest([1])];
      expect(
        await together(
          'purchase_rfqs',
          'rfq_number',
          requests.map(
            (request) => () =>
              run(() => rfqs.createFromRequest(request.id, {} as never, requester)),
          ),
        ),
      ).toBe(2);
    });

    it('recepciones, con su movimiento', async () => {
      const orderIds: string[] = [];
      for (let index = 0; index < 2; index += 1) {
        const request = await newRequest([5]);
        await approveQuoted(request);
        await award(request, supplierA, 5);
        orderIds.push((await order(request, supplierA, [{ line: 0, quantity: 5 }])).id);
      }
      expect(
        await together(
          'goods_receipts',
          'receipt_number',
          orderIds.map((orderId) => () => receive(orderId, [5])),
        ),
      ).toBe(2);
      expect(
        await sql(
          `SELECT movement_number FROM stock_movements GROUP BY movement_number HAVING COUNT(*) > 1`,
        ),
      ).toEqual([]);
    });
  });

  describe('proveedor con datos bloqueados', () => {
    const rejected = {
      status: 409,
      response: {
        code: 'PRIVACY_DATA_BLOCKED',
        message:
          'Los datos de este proveedor están bloqueados. No es posible iniciar compras nuevas con él.',
      },
    };
    /** Tercero real: la marca se lee contra Parties. */
    const newSupplier = () =>
      run(() =>
        inSchema(async ({ manager }) => {
          const { partyId } = await writer.ensurePartyWithRole(
            {
              partyType: PartyType.ORGANIZATION,
              documentType: DocumentTypeParty.NIT,
              documentNumber: String((documentNumber += 1)),
              displayName: 'Proveedor sintético',
            },
            PartyRoleType.SUPPLIER,
            { manager },
          );
          return partyId;
        }),
      );
    const block = (partyId: string, schema = tenant.schemaName) =>
      sql(
        `INSERT INTO "${schema}".party_privacy_marks (party_id, mark, event)
         VALUES ($1, 'DATOS_BLOQUEADOS', 'OPEN')`,
        [partyId],
      );
    const blockedSupplier = async () => {
      const partyId = await newSupplier();
      await block(partyId);
      return partyId;
    };
    const written = async (request: Request) => ({
      quotes: (
        await sql(`SELECT id FROM supplier_quotes WHERE purchase_request_id = $1`, [request.id])
      ).length,
      awards: (
        await sql(
          `SELECT id FROM purchase_request_line_awards WHERE purchase_request_line_id = ANY($1::uuid[])`,
          [request.lines.map((line) => line.id)],
        )
      ).length,
      orders: (
        await sql(`SELECT id FROM purchase_orders WHERE purchase_request_id = $1`, [request.id])
      ).length,
      status: (await statusOf(request)).request,
    });
    const newRound = async (request: Request) =>
      run(() => rfqs.createFromRequest(request.id, {} as never, requester));
    const invite = (rfqId: string, partyRefIds: string[]) =>
      run(() => rfqs.invite(rfqId, { partyRefIds }, requester));
    const invited = async (rfqId: string) =>
      (
        await sql<{ party: string }>(
          `SELECT party_ref_id AS party FROM purchase_rfq_invitations WHERE rfq_id = $1`,
          [rfqId],
        )
      ).map((row) => row.party);
    const buyAtCounter = (partyRefId: string, itemId: string, idempotencyKey: string) =>
      run(() =>
        counterPurchases.record(
          {
            partyRefId,
            invoiceNumber: `FAC-${idempotencyKey}`,
            destinationLocationId: warehouse,
            idempotencyKey,
            lines: [{ itemId, quantityReceived: 2, unitCost: 100 }],
          } as never,
          requester,
        ),
      );

    it('la compra en curso termina: cotiza, se adjudica, se ordena, se aprueba y se recibe', async () => {
      const supplier = await newSupplier();
      const declining = await newSupplier();
      const request = await newRequest([5]);
      const rfq = await newRound(request);
      const invitations = await invite(rfq.id, [supplier, declining]);
      const of = (party: string) => invitations.find((row) => row.partyRefId === party)!.id;
      await run(() => rfqs.send(rfq.id, requester));
      await block(supplier);
      await block(declining);

      // Reinvitar a quien ya está en la ronda no agrega nada.
      await expect(invite(rfq.id, [supplier])).resolves.toHaveLength(1);
      const offer = await quote(request, supplier, { rfqInvitationId: of(supplier) });
      await run(() =>
        purchasing.updateSupplierQuote(
          request.id,
          offer.id,
          {
            quoteNumber: 'COT-CORREGIDA',
            currency: 'COP',
            lines: [{ purchaseRequestLineId: request.lines[0]!.id, unitCost: 10 }],
          } as never,
          requester,
        ),
      );
      await run(() => rfqs.decline(rfq.id, of(declining), {} as never, requester));
      await approve(request);
      await run(() => rfqs.close(rfq.id, requester));
      await award(request, supplier, 5);

      const first = await order(request, supplier, [{ line: 0, quantity: 2 }]);
      await run(() => purchasing.cancelPurchaseOrder(first.id, { reason: 'Repetida' }, requester));
      const pending = await order(
        request,
        supplier,
        [{ line: 0, quantity: 5 }],
        PurchaseOrderStatus.PENDING_APPROVAL,
      );
      await run(() => purchasing.approvePurchaseOrder(pending.id, approver));
      await receive(pending.id, [3]);
      await close(pending.id, 'No llega el saldo');

      expect(await orderRow(pending.id)).toMatchObject({ party_ref_id: supplier });
      expect(await written(request)).toMatchObject({ quotes: 1, awards: 1, orders: 2 });
    });

    it('un lote de invitaciones con un bloqueado no invita a nadie', async () => {
      const blocked = await blockedSupplier();
      const request = await newRequest([5]);
      const rfq = await newRound(request);

      await expect(invite(rfq.id, [await newSupplier(), blocked])).rejects.toMatchObject(rejected);
      expect(await invited(rfq.id)).toEqual([]);
    });

    it('no registra una cotización sin invitación', async () => {
      const request = await newRequest([5]);
      const before = await written(request);

      await expect(quote(request, await blockedSupplier())).rejects.toMatchObject(rejected);
      expect(await written(request)).toEqual(before);
    });

    it('no adjudica sin cotización, salvo la adjudicación que ya existía', async () => {
      const supplier = await newSupplier();
      const previous = await newRequest([5]);
      await approve(previous);
      await award(previous, supplier, 5);
      await block(supplier);
      const request = await newRequest([5]);
      await approve(request);

      await expect(award(request, supplier, 5)).rejects.toMatchObject(rejected);
      expect(await written(request)).toMatchObject({ awards: 0 });
      await order(previous, supplier, [{ line: 0, quantity: 5 }]);
      expect(await written(previous)).toMatchObject({ orders: 1 });
    });

    it('no crea órdenes sin adjudicación suya: ni sola, ni en lote, ni con una línea libre', async () => {
      const supplier = await newSupplier();
      const request = await newRequest([5, 5]);
      await approve(request);
      await award(request, supplier, 5, 0);
      await block(supplier);
      const before = await written(request);
      const line = (index: number) => ({
        purchaseRequestLineId: request.lines[index]!.id,
        itemId: request.lines[index]!.itemId,
        quantity: 1,
        unitCost: 10,
      });

      // Línea sin adjudicar, sola y junto a una adjudicada.
      await expect(order(request, supplier, [{ line: 1, quantity: 1 }])).rejects.toMatchObject(
        rejected,
      );
      await expect(
        order(request, supplier, [
          { line: 0, quantity: 1 },
          { line: null, quantity: 1, itemId: await newItem() },
        ]),
      ).rejects.toMatchObject(rejected);
      await expect(
        run(async () =>
          purchasing.createPurchaseOrderFromRequest(
            {
              purchaseRequestId: request.id,
              orders: [
                { partyRefId: await newSupplier(), lines: [line(1)] },
                {
                  partyRefId: supplier,
                  lines: [{ ...line(0), purchaseRequestLineId: null, itemId: await newItem() }],
                },
              ],
            } as never,
            requester,
          ),
        ),
      ).rejects.toMatchObject(rejected);
      expect(await written(request)).toEqual(before);
    });

    const anonymized = {
      status: 409,
      response: {
        code: 'PRIVACY_TITULAR_ANONYMIZED',
        message:
          'Los datos de este proveedor fueron eliminados. No es posible iniciar compras nuevas con él.',
      },
    };
    /** Suprimido que conserva el rol de proveedor y no tiene ficha comercial. */
    const erasedSupplier = async () => {
      const partyId = await newSupplier();
      await sql(
        `UPDATE party SET anonymized_at = now(), anonymized_request_id = gen_random_uuid() WHERE id = $1`,
        [partyId],
      );
      return partyId;
    };

    it('a un suprimido no se le invita, cotiza, adjudica, ordena ni compra', async () => {
      const erased = await erasedSupplier();
      const request = await newRequest([5]);
      const rfq = await newRound(request);
      await expect(invite(rfq.id, [await newSupplier(), erased])).rejects.toMatchObject(anonymized);
      expect(await invited(rfq.id)).toEqual([]);

      const manual = await newRequest([5]);
      await expect(quote(manual, erased)).rejects.toMatchObject(anonymized);
      await approve(manual);
      const before = await written(manual);
      await expect(award(manual, erased, 5)).rejects.toMatchObject(anonymized);
      await expect(order(manual, erased, [{ line: 0, quantity: 1 }])).rejects.toMatchObject(
        anonymized,
      );
      expect(await written(manual)).toEqual(before);

      const itemId = await newItem();
      await expect(buyAtCounter(erased, itemId, `nueva-${nextSequence()}`)).rejects.toMatchObject(
        anonymized,
      );
      expect(await sql(`SELECT id FROM stock_balances WHERE item_id = $1`, [itemId])).toEqual([]);
    });

    it('con un bloqueado y un suprimido en el lote responde por el primero', async () => {
      const blocked = await blockedSupplier();
      const erased = await erasedSupplier();
      const rfq = await newRound(await newRequest([5]));

      await expect(invite(rfq.id, [blocked, erased])).rejects.toMatchObject(rejected);
      await expect(invite(rfq.id, [erased, blocked])).rejects.toMatchObject(anonymized);
    });

    it('no cotiza con la invitación de otro proveedor ni con la de otra solicitud', async () => {
      const supplier = await newSupplier();
      const request = await newRequest([5]);
      const elsewhere = await newRequest([5]);
      const rfq = await newRound(request);
      const [others] = await invite(rfq.id, [await newSupplier()]);
      await run(() => rfqs.send(rfq.id, requester));
      const otherRound = await newRound(elsewhere);
      const [own] = await invite(otherRound.id, [supplier]);
      await run(() => rfqs.send(otherRound.id, requester));
      await block(supplier);
      const before = await written(request);

      await expect(quote(request, supplier, { rfqInvitationId: others!.id })).rejects.toThrow(
        'La cotización no corresponde al proveedor invitado.',
      );
      await expect(quote(request, supplier, { rfqInvitationId: own!.id })).rejects.toThrow(
        'La cotización no corresponde a la solicitud de esta ronda.',
      );
      expect(await written(request)).toEqual(before);
    });

    it('la adjudicación que ya existía admite más cantidad', async () => {
      const supplier = await newSupplier();
      const request = await newRequest([5]);
      await approve(request);
      await award(request, supplier, 2);
      await block(supplier);

      await award(request, supplier, 5);

      expect(
        await sql(
          `SELECT awarded_quantity AS quantity FROM purchase_request_line_awards
            WHERE purchase_request_line_id = $1`,
          [request.lines[0]!.id],
        ),
      ).toEqual([{ quantity: '5.00' }]);
    });

    it('no compra de mostrador, y el reintento de una compra registrada responde igual', async () => {
      const supplier = await newSupplier();
      const itemId = await newItem();
      const registered = await buyAtCounter(supplier, itemId, `previa-${nextSequence()}`);
      await block(supplier);
      const stock = () =>
        sql(
          `SELECT (SELECT count(*) FROM stock_movements) AS movements,
                  (SELECT count(*) FROM stock_lots) AS lots,
                  (SELECT sum(quantity_on_hand) FROM stock_balances WHERE item_id = $1) AS stock`,
          [itemId],
        );
      const before = await stock();

      await expect(buyAtCounter(supplier, itemId, `nueva-${nextSequence()}`)).rejects.toMatchObject(
        rejected,
      );
      expect(await stock()).toEqual(before);
      const [{ key }] = (await sql<{ key: string }>(
        `SELECT idempotency_key AS key FROM stock_movements WHERE id = $1`,
        [registered.movement.id],
      )) as [{ key: string }];
      const replay = await buyAtCounter(supplier, itemId, key);
      expect(replay.movement.id).toBe(registered.movement.id);
      expect(await stock()).toEqual(before);
    });

    it('el bloqueo de otro tenant no cuenta', async () => {
      const other = ephemeralSchemaName('tenant_inv_other_');
      const otherId = randomUUID();
      await dataSource.query(
        `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
         VALUES ($1, 'Otra empresa sintética', $2, $3, 'ACTIVE', 'otra@example.invalid')`,
        [otherId, `inv-other-${otherId.slice(0, 8)}`, other],
      );
      await dataSource.query(`CREATE SCHEMA "${other}"`);
      try {
        const tenantDataSource = createTenantDataSource(
          dataSource,
          other,
          `inv-other-${otherId.slice(0, 8)}`,
        );
        await tenantDataSource.initialize();
        try {
          await applyTenantMigrationsInOrder(tenantDataSource);
        } finally {
          await tenantDataSource.destroy();
        }
        const supplier = await newSupplier();
        await sql(
          `INSERT INTO "${other}".party
           SELECT * FROM jsonb_populate_record(NULL::"${other}".party,
             (SELECT to_jsonb(p) FROM "${tenant.schemaName}".party p WHERE id = $1))`,
          [supplier],
        );
        await block(supplier, other);
        const inOther = await TenantContext.run(
          { tenantId: otherId, schemaName: other } as never,
          () => marksPort.filterPrivacyRestrictedRefs([supplier]),
        );
        const request = await newRequest([5]);

        await expect(quote(request, supplier)).resolves.toMatchObject({ partyRefId: supplier });
        expect([...inOther]).toEqual([supplier]);
      } finally {
        await dataSource.query(`DROP SCHEMA IF EXISTS "${other}" CASCADE`);
        await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [otherId]);
      }
    });
  });

  describe('proveedor sin rol activo', () => {
    const rejected = new BadRequestException(
      'El proveedor no existe o no tiene rol de proveedor activo.',
    );

    it('no se cotiza, ni se adjudica, ni se le ordena', async () => {
      const request = await newRequest([5]);
      await expect(quote(request, withoutSupplierRole)).rejects.toThrow(rejected);
      await approve(request);
      await expect(award(request, withoutSupplierRole, 5)).rejects.toThrow(rejected);
      await expect(
        order(request, withoutSupplierRole, [
          { line: null, quantity: 1, itemId: request.lines[0]!.itemId },
        ]),
      ).rejects.toThrow(rejected);
    });

    it('una orden a varios proveedores se rechaza completa', async () => {
      const request = await newRequest([5]);
      await approve(request);
      const lines = [{ itemId: request.lines[0]!.itemId, quantity: 1, unitCost: 10 }];
      await expect(
        run(() =>
          purchasing.createPurchaseOrderFromRequest(
            {
              purchaseRequestId: request.id,
              orders: [
                { partyRefId: supplierA, lines },
                { partyRefId: withoutSupplierRole, lines },
              ],
            } as never,
            requester,
          ),
        ),
      ).rejects.toThrow(rejected);
      expect(
        await sql(`SELECT id FROM purchase_orders WHERE purchase_request_id = $1`, [request.id]),
      ).toEqual([]);
    });
  });

  describe('producto que no existe', () => {
    const missing = new BadRequestException('Uno o más productos no existen en el inventario.');

    it('en una línea manual de la orden', async () => {
      const request = await newRequest([5]);
      await approve(request);
      await expect(
        order(request, supplierA, [{ line: null, quantity: 1, itemId: randomUUID() }]),
      ).rejects.toThrow(missing);
    });

    it('en una solicitud, al crearla o al editarla', async () => {
      await expect(newRequest([5], { itemIds: [randomUUID()] })).rejects.toThrow(missing);

      const request = await newRequest([5]);
      await expect(
        run(() =>
          purchasing.updatePurchaseRequest(
            request.id,
            {
              lines: [
                {
                  sourceKind: PurchaseRequestLineSourceKind.INVENTORY_ITEM,
                  inventoryItemId: randomUUID(),
                  quantityRequested: 1,
                  unitOfMeasure: 'UNIT',
                },
              ],
            } as never,
            requester,
          ),
        ),
      ).rejects.toThrow(missing);
      expect(
        await sql(`SELECT id FROM purchase_request_lines WHERE purchase_request_id = $1`, [
          request.id,
        ]),
      ).toHaveLength(1);
    });
  });

  describe('producto en uso', () => {
    const update = (itemId: string, input: Record<string, unknown>) =>
      run(() => items.update(itemId, input as never, requester));

    it('no se borra si solo está en una línea de solicitud (C11)', async () => {
      const request = await newRequest([5]);
      const itemId = request.lines[0]!.itemId;

      const attempt = run(() => items.delete(itemId, requester));
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toThrow(
        'No se puede eliminar el producto porque tiene stock, activos, movimientos, compras, salidas o conteos asociados.',
      );
      expect(await sql(`SELECT id FROM inventory_items WHERE id = $1`, [itemId])).toHaveLength(1);

      const unused = await newItem();
      await run(() => items.delete(unused, requester));
      expect(await sql(`SELECT id FROM inventory_items WHERE id = $1`, [unused])).toEqual([]);
    });

    it('no se borra si solo está en una salida o en un conteo', async () => {
      const [issued, counted] = [await newItem(), await newItem()];
      const [issue, count] = [randomUUID(), randomUUID()];
      await sql(
        `INSERT INTO stock_issues (id, tenant_id, type, source_location_id)
         VALUES ($1, $2, 'INTERNAL_CONSUMPTION', $3)`,
        [issue, tenantId, warehouse],
      );
      await sql(
        `INSERT INTO stock_issue_lines (tenant_id, issue_id, item_id, requested_qty)
         VALUES ($1, $2, $3, 1)`,
        [tenantId, issue, issued],
      );
      await sql(
        `INSERT INTO stock_counts (id, tenant_id, count_number, location_id, created_by_user_id)
         VALUES ($1, $2, 'CNT-SINTETICO', $3, $4)`,
        [count, tenantId, warehouse, requesterId],
      );
      await sql(
        `INSERT INTO stock_count_lines (tenant_id, count_id, item_id, expected_qty)
         VALUES ($1, $2, $3, 0)`,
        [tenantId, count, counted],
      );

      for (const itemId of [issued, counted]) {
        await expect(run(() => items.delete(itemId, requester))).rejects.toThrow(
          new BadRequestException(
            'No se puede eliminar el producto porque tiene stock, activos, movimientos, compras, salidas o conteos asociados.',
          ),
        );
      }
    });

    it('no cambia su unidad base con existencias; sin ellas, sí (C14)', async () => {
      const itemId = await newItem();
      await update(itemId, { unitOfMeasure: 'METER' });
      const request = await newRequest([5], { itemIds: [itemId], unit: 'METER' });
      await approveQuoted(request);
      await award(request, supplierA, 5);
      const { id: orderId } = await order(request, supplierA, [{ line: 0, quantity: 5 }]);
      await receive(orderId, [5]);

      const attempt = update(itemId, { unitOfMeasure: 'UNIT' });
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toThrow('no permite cambiar su Unidad de medida');
      expect(await update(itemId, { unitOfMeasure: 'METER', name: 'Cable' })).toMatchObject({
        unitOfMeasure: 'METER',
        name: 'Cable',
      });
    });
  });
});
