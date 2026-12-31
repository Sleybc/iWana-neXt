/**
 * Quién ve los costos de inventario (PRD MOD12, adenda 2026-12-25), por HTTP y contra PostgreSQL
 * real: con el controlador, el `PermissionsGuard` y los servicios de verdad; solo se simulan los
 * permisos efectivos de cada petición.
 *
 * Ejecutar (la base debe ser desechable), desde apps/api:
 *   DB_NAME=test pnpm exec jest --config jest.integration.config.js --runInBand src/modules/inventory/tests/inventory-costs-access.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  AssetLifecycleEvent,
  AssetLoanAssignment,
  AuditLog,
  GoodsReceipt,
  InventoryCategory,
  InventoryItem,
  InventoryWriteOff,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseRequest,
  PurchaseRequestLine,
  PurchaseRequestLineAward,
  SerializedAsset,
  StockBalance,
  StockIssue,
  StockIssueLine,
  StockLocation,
  StockLot,
  StockMovement,
  StockMovementLine,
  TenantContext,
  dataSourceOptions,
  runInTenantSchema,
} from '@iwana/db';
import {
  AccessPermissionKey,
  InventoryItemCategory,
  InventoryItemStatus,
  InventoryTrackingMode,
  SerializedAssetStatus,
  StockAdjustmentReason,
  StockLocationStatus,
  StockLocationType,
  StockMovementOrigin,
  UserRole,
  WriteOffReason,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { EffectivePermissionsService } from '../../access-control/services/effective-permissions.service';
import { AuditQueryService } from '../../audit/audit-query.service';
import { AuditController } from '../../audit/audit.controller';
import { AuditInterceptor } from '../../audit/audit.interceptor';
import { AuditService } from '../../audit/audit.service';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { InventoryController } from '../inventory.controller';
import { InstallationConsumptionValuationReadAdapter } from '../ports/installation-consumption-valuation-read.adapter';
import { AssetLifecycleService } from '../services/asset-lifecycle.service';
import { AssetLoanService } from '../services/asset-loan.service';
import { CounterPurchaseService } from '../services/counter-purchase.service';
import { CycleCountService } from '../services/cycle-count.service';
import { ExecutorCustodyService } from '../services/executor-custody.service';
import { InventoryCategoryService } from '../services/inventory-category.service';
import { InventoryCostingService } from '../services/inventory-costing.service';
import { InventoryDashboardService } from '../services/inventory-dashboard.service';
import { InventoryDomainEventPublisher } from '../services/inventory-domain-event-publisher.service';
import { InventoryItemService } from '../services/inventory-item.service';
import { ReplenishmentService } from '../services/replenishment.service';
import { SerializedAssetService } from '../services/serialized-asset.service';
import { StockBalanceService } from '../services/stock-balance.service';
import { StockIssuePickingService } from '../services/stock-issue-picking.service';
import { StockIssueService } from '../services/stock-issue.service';
import { StockLedgerService } from '../services/stock-ledger.service';
import { StockLocationService } from '../services/stock-location.service';
import { StockMovementQueryService } from '../services/stock-movement-query.service';
import { StockOverviewService } from '../services/stock-overview.service';
import { WriteOffService } from '../services/write-off.service';
import { mobileUnitConfirmationsForTest } from './helpers/mobile-unit-confirmations.fixture';
import { writeOffRespondersForTest } from './helpers/write-off-responders.fixture';

const enabled = process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true';

const id = randomUUID();
const tenant = {
  tenantId: id,
  schemaName: ephemeralSchemaName('tenant_inv_costs_'),
  slug: `inv-costs-${id.slice(0, 8)}`,
};
const { tenantId } = tenant;
const warehouse = randomUUID();
const secondWarehouse = randomUUID();
const requester = randomUUID();
const approver = randomUUID();

const COST = 73.19;
const COST_TEXT = '73.19';
const COST_FIELDS = [
  'baseCost',
  'standardCost',
  'lastPurchaseCost',
  'averageCost',
  'unitCost',
  'estimatedTotalValue',
  'estimatedValue',
  'estimatedUnitCost',
  'estimatedLineValue',
];

const { INVENTORY_COSTS_READ: COSTS_READ } = AccessPermissionKey;
/** Todo lo de inventario menos ver costos; con compras, que no los abre. */
const WITHOUT_COSTS = [
  AccessPermissionKey.INVENTORY_STOCK_READ,
  AccessPermissionKey.INVENTORY_STOCK_MANAGE,
  AccessPermissionKey.INVENTORY_STOCK_ADJUST,
  AccessPermissionKey.INVENTORY_PURCHASING_READ,
];

/** Valores de todos los campos de costo del cuerpo, a cualquier profundidad. */
function costsIn(body: unknown): unknown[] {
  if (Array.isArray(body)) return body.flatMap(costsIn);
  if (body === null || typeof body !== 'object') return [];
  return Object.entries(body).flatMap(([key, value]) =>
    COST_FIELDS.includes(key) ? [value] : costsIn(value),
  );
}

(enabled ? describe : describe.skip)('acceso a los costos de inventario (DB real)', () => {
  let dataSource: DataSource;
  let app: INestApplication;
  let assetId: string;
  let stockedItem: string;
  let receiptMovement: string;
  const events = new EventEmitter2();
  let permissions: AccessPermissionKey[] = [];
  let actorId = requester;
  /** El interceptor no espera sus escrituras; la prueba sí. */
  const auditWrites: Array<Promise<void>> = [];
  let categories = 0;

  const inSchema = <T>(fn: Parameters<typeof runInTenantSchema<T>>[2]) =>
    runInTenantSchema(dataSource, tenant.schemaName, fn);
  const sql = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    (await inSchema((qr) => qr.query(text, params))) as T[];

  const call = (
    method: 'get' | 'post' | 'patch',
    path: string,
    canReadCosts: boolean,
    body?: Record<string, unknown>,
  ) => {
    permissions = canReadCosts ? [...WITHOUT_COSTS, COSTS_READ] : WITHOUT_COSTS;
    return request(app.getHttpServer())[method](`/inventory/${path}`).send(body);
  };

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        AssetLifecycleEvent,
        AssetLoanAssignment,
        AuditLog,
        GoodsReceipt,
        InventoryCategory,
        InventoryItem,
        InventoryWriteOff,
        PurchaseOrder,
        PurchaseOrderLine,
        PurchaseRequest,
        PurchaseRequestLine,
        PurchaseRequestLineAward,
        SerializedAsset,
        StockBalance,
        StockIssue,
        StockIssueLine,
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
       VALUES ($1, 'Costos sintéticos', $2, $3, 'ACTIVE', 'costos@example.invalid')`,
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

    const parties = {
      getSupplierSummary: async () => null,
      getSupplierSummariesBatch: async () => new Map(),
    } as never;
    const lifecycle = new AssetLifecycleService(dataSource);
    const loans = new AssetLoanService(dataSource);
    const publisher = new InventoryDomainEventPublisher(events);
    const movements = new StockMovementQueryService(dataSource, {
      getSnapshot: async () => ({ timezone: 'America/Bogota' }),
    } as never);
    const assets = new SerializedAssetService(dataSource, lifecycle, movements, parties, loans);
    const balances = new StockBalanceService(dataSource);
    const ledger = new StockLedgerService(
      dataSource,
      balances,
      assets,
      lifecycle,
      new InventoryCostingService(),
      loans,
      publisher,
      mobileUnitConfirmationsForTest(),
    );
    const categories = new InventoryCategoryService(dataSource, events);

    const moduleRef = await Test.createTestingModule({
      controllers: [InventoryController, AuditController],
      providers: [
        {
          provide: AuditQueryService,
          useValue: new AuditQueryService(
            dataSource,
            {
              resolveMany: async () => new Map(),
              systemActor: () => null,
              unknownActor: () => null,
            } as never,
            {} as never,
            {} as never,
          ),
        },
        {
          provide: InventoryItemService,
          useValue: new InventoryItemService(dataSource, events, parties, categories, {} as never),
        },
        { provide: InventoryCategoryService, useValue: categories },
        { provide: StockLocationService, useValue: {} },
        { provide: SerializedAssetService, useValue: assets },
        { provide: StockBalanceService, useValue: balances },
        { provide: ExecutorCustodyService, useValue: {} },
        { provide: StockLedgerService, useValue: ledger },
        { provide: StockMovementQueryService, useValue: movements },
        { provide: StockIssueService, useValue: {} },
        { provide: StockIssuePickingService, useValue: {} },
        { provide: CounterPurchaseService, useValue: {} },
        {
          provide: InventoryDashboardService,
          useValue: new InventoryDashboardService(dataSource),
        },
        { provide: ReplenishmentService, useValue: new ReplenishmentService(dataSource, parties) },
        { provide: CycleCountService, useValue: {} },
        { provide: AssetLoanService, useValue: loans },
        {
          provide: WriteOffService,
          useValue: new WriteOffService(dataSource, ledger, publisher, writeOffRespondersForTest()),
        },
        { provide: StockOverviewService, useValue: {} },
        {
          provide: EffectivePermissionsService,
          useValue: { getEffectivePermissionsForUser: async () => permissions },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context.switchToHttp().getRequest().user = {
            sub: actorId,
            type: 'tenant',
            role: UserRole.TECHNICIAN,
            tenantId,
            schemaName: tenant.schemaName,
          };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    const audit = new AuditService(dataSource, {} as never);
    app.useGlobalInterceptors(
      new AuditInterceptor(
        {
          log: (entry: Parameters<AuditService['log']>[0]) => {
            const write = audit.log(entry);
            auditWrites.push(write);
            return write;
          },
        } as never,
        {} as never,
        new Reflector(),
      ),
    );
    app.use((_req: unknown, _res: unknown, next: () => void) =>
      TenantContext.run(tenant as never, next),
    );
    await app.init();

    await inSchema((qr) =>
      qr.manager.insert(
        StockLocation,
        [
          [warehouse, 'PRINCIPAL'],
          [secondWarehouse, 'SEGUNDA'],
        ].map(([locationId, code]) => ({
          id: locationId,
          tenantId,
          code,
          name: code,
          type: StockLocationType.MAIN_WAREHOUSE,
          status: StockLocationStatus.ACTIVE,
        })) as never,
      ),
    );
    stockedItem = await newItem();
    ({ assetId, receiptMovement } = await receivedAsset());
  }, 300_000);

  beforeEach(() => {
    actorId = requester;
  });

  afterAll(async () => {
    await app?.close();
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${tenant.schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
      await dataSource.destroy();
    }
  });

  /** Producto con los cuatro costos y 20 unidades, por debajo de su punto de pedido. */
  async function newItem(trackingMode = InventoryTrackingMode.CONSUMABLE): Promise<string> {
    const [itemId, categoryId] = [randomUUID(), randomUUID()];
    await inSchema(async (qr) => {
      await qr.manager.insert(InventoryCategory, {
        id: categoryId,
        tenantId,
        code: `C-${itemId.slice(0, 8)}`,
        // Único por empresa: un prefijo al azar de tres caracteres choca de vez en cuando.
        codePrefix: String(100 + categories++),
        name: `Categoría ${itemId.slice(0, 8)}`,
      });
      await qr.manager.insert(InventoryItem, {
        id: itemId,
        tenantId,
        sku: `SKU-${itemId.slice(0, 8)}`,
        name: `Producto ${itemId.slice(0, 8)}`,
        category: InventoryItemCategory.CONSUMABLES,
        categoryId,
        trackingMode,
        unitOfMeasure: 'UNIT',
        status: InventoryItemStatus.ACTIVE,
        purchasable: true,
        baseCost: COST_TEXT,
        standardCost: COST_TEXT,
        lastPurchaseCost: COST_TEXT,
        averageCost: COST_TEXT,
        reorderPoint: '50',
        targetStock: '100',
      } as never);
      await qr.manager.insert(StockBalance, {
        tenantId,
        itemId,
        locationId: warehouse,
        quantityOnHand: '20',
        quantityReserved: '0',
        quantityAvailable: '20',
      } as never);
    });
    return itemId;
  }

  /** Equipo que entró por una orden: su ficha trae el costo de compra y su movimiento. */
  async function receivedAsset() {
    const itemId = await newItem(InventoryTrackingMode.SERIALIZED);
    const ids = { order: randomUUID(), receipt: randomUUID(), movement: randomUUID() };
    const asset = randomUUID();
    await inSchema(async (qr) => {
      await qr.manager.insert(PurchaseOrder, {
        id: ids.order,
        tenantId,
        orderNumber: 'OC-000001',
        partyRefId: randomUUID(),
      } as never);
      await qr.manager.insert(GoodsReceipt, {
        id: ids.receipt,
        tenantId,
        receiptNumber: 'REC-000001',
        purchaseOrderId: ids.order,
        receivedAt: new Date(),
      } as never);
      await qr.manager.insert(SerializedAsset, {
        id: asset,
        tenantId,
        inventoryItemId: itemId,
        serialNumber: 'SERIE-1',
        normalizedSerialNumber: 'SERIE-1',
        currentStatus: SerializedAssetStatus.AVAILABLE,
        currentLocationId: warehouse,
        purchaseOrderRef: 'OC-000001',
      } as never);
      await qr.manager.insert(StockMovement, {
        id: ids.movement,
        tenantId,
        movementNumber: 'MOV-900001',
        origin: StockMovementOrigin.PURCHASE_RECEIPT,
        originContext: 'inventory.goods-receipt',
        originRefId: ids.receipt,
        idempotencyKey: 'recepcion-1',
      } as never);
      await qr.manager.insert(StockMovementLine, {
        tenantId,
        movementId: ids.movement,
        itemId,
        serializedAssetId: asset,
        locationId: warehouse,
        quantity: '1',
        unitCost: COST_TEXT,
      } as never);
    });
    return { assetId: asset, receiptMovement: ids.movement };
  }

  describe('lecturas', () => {
    it.each<[string, () => string]>([
      ['listado de productos', () => 'items'],
      ['ficha del producto', () => `items/${stockedItem}`],
      ['selector de productos', () => 'items/catalog/options'],
      ['Kardex', () => 'movements'],
      ['detalle del movimiento', () => `movements/${receiptMovement}`],
      ['ficha del equipo', () => `assets/${assetId}`],
      ['tablero', () => 'dashboard'],
      ['reposición', () => 'replenishment/suggestions'],
    ])('%s: costos con la clave, null sin ella', async (_name, path) => {
      const allowed = await call('get', path(), true).expect(200);
      expect(costsIn(allowed.body).length).toBeGreaterThan(0);
      expect(costsIn(allowed.body).filter((cost) => cost === null)).toEqual([]);

      const denied = await call('get', path(), false).expect(200);
      expect(costsIn(denied.body)).toEqual(costsIn(allowed.body).map(() => null));
      expect(denied.text).not.toContain(COST_TEXT);
    });

    it.each<[string, () => string]>([
      ['existencias', () => 'balances'],
      ['equipos', () => 'assets'],
      ['equipos por vencer', () => 'assets/useful-life-alerts'],
      ['búsqueda de productos', () => 'items/search?q=Producto'],
      ['comodatos', () => 'loans'],
      ['bajas', () => 'write-offs'],
    ])('%s: no lleva costos', async (_name, path) => {
      const { body, text } = await call('get', path(), true).expect(200);
      expect(costsIn(body)).toEqual([]);
      expect(text).not.toContain(COST_TEXT);
    });

    it('ordenar o filtrar por costo se ignora: no cambia la respuesta', async () => {
      const plain = await call('get', 'items', false).expect(200);
      const probed = await call(
        'get',
        'items?sortBy=averageCost&sort=averageCost&sortDirection=desc&averageCost=1&minCost=1000&standardCost=1',
        false,
      ).expect(200);
      expect(probed.body).toEqual(plain.body);
    });
  });

  describe('crear y editar un producto', () => {
    const storedCosts = async (itemId: string) =>
      (
        await sql<Record<string, string>>(
          `SELECT base_cost, standard_cost, last_purchase_cost, average_cost
             FROM inventory_items WHERE id = $1`,
          [itemId],
        )
      ).map((row) => Object.values(row).map(Number))[0];
    const newProduct = async (extra: Record<string, unknown> = {}) => {
      const [row] = await sql<{ category_id: string }>(
        `SELECT category_id FROM inventory_items WHERE id = $1`,
        [stockedItem],
      );
      return {
        name: `Alta ${randomUUID().slice(0, 8)}`,
        categoryId: row!.category_id,
        trackingMode: InventoryTrackingMode.CONSUMABLE,
        unitOfMeasure: 'UNIT',
        ...extra,
      };
    };

    it.each(['baseCost', 'standardCost', 'lastPurchaseCost', 'averageCost'])(
      'sin la clave, enviar %s responde 403 y no guarda nada',
      async (field) => {
        const itemId = await newItem();
        const product = await newProduct({ [field]: 0 });
        for (const response of [
          await call('post', 'items', false, product),
          await call('patch', `items/${itemId}`, false, { name: 'Otro nombre', [field]: 5 }),
        ]) {
          expect(response.status).toBe(403);
          expect(response.body).toMatchObject({ code: 'INVENTORY_COSTS_FORBIDDEN' });
        }
        expect(await sql(`SELECT id FROM inventory_items WHERE name = $1`, [product.name])).toEqual(
          [],
        );
        expect(await sql(`SELECT id FROM inventory_items WHERE name = 'Otro nombre'`)).toEqual([]);
        expect(await storedCosts(itemId)).toEqual([COST, COST, COST, COST]);
      },
    );

    it('sin la clave y sin enviarlos: crea, y al editar conserva los valores', async () => {
      const created = await call('post', 'items', false, await newProduct()).expect(201);
      expect(costsIn(created.body)).toEqual([null, null, null, null]);
      expect(await storedCosts(created.body.id)).toEqual([0, 0, expect.any(Number), 0]);

      const itemId = await newItem();
      const edited = await call('patch', `items/${itemId}`, false, { name: 'Editado' }).expect(200);
      expect(edited.body.name).toBe('Editado');
      expect(costsIn(edited.body)).toEqual([null, null, null, null]);
      expect(await storedCosts(itemId)).toEqual([COST, COST, COST, COST]);
    });

    it('con la clave los guarda y los devuelve', async () => {
      const created = await call(
        'post',
        'items',
        true,
        await newProduct({ standardCost: 8.5 }),
      ).expect(201);
      expect(Number(created.body.standardCost)).toBe(8.5);
      const edited = await call('patch', `items/${created.body.id}`, true, {
        standardCost: 9.25,
      }).expect(200);
      expect(Number(edited.body.standardCost)).toBe(9.25);
    });
  });

  describe('operaciones: la respuesta oculta el costo; el movimiento, los eventos y el costeo no', () => {
    const operations: Array<[string, (itemId: string) => [string, Record<string, unknown>]]> = [
      [
        'ajuste',
        (itemId) => [
          'adjustments',
          {
            itemId,
            locationId: warehouse,
            quantityDelta: -2,
            reason: StockAdjustmentReason.CORRECTION,
            idempotencyKey: `ajuste-${itemId}`,
          },
        ],
      ],
      [
        'traslado',
        (itemId) => [
          'transfers',
          {
            itemId,
            sourceLocationId: warehouse,
            destinationLocationId: secondWarehouse,
            quantity: 2,
            handoffReference: 'ACTA-1',
          },
        ],
      ],
      [
        'venta',
        (itemId) => [
          'movements/sale',
          { itemId, locationId: warehouse, quantity: 2, commercialRefId: 'VENTA-1' },
        ],
      ],
      [
        'consumo interno',
        (itemId) => [
          'movements/internal-consumption',
          {
            itemId,
            locationId: warehouse,
            quantity: 2,
            costCenterRefId: 'CC-1',
            reason: 'Mantenimiento',
          },
        ],
      ],
      [
        'devolución',
        (itemId) => [
          'returns',
          {
            itemId,
            sourceLocationId: warehouse,
            destinationLocationId: secondWarehouse,
            quantity: 2,
          },
        ],
      ],
    ];

    /** Lo que queda en la base, los eventos emitidos y el costo del producto tras la operación. */
    async function traceOf(
      movementId: string,
      itemId: string,
      emitted: unknown[],
    ): Promise<unknown> {
      const [item] = await sql(
        `SELECT average_cost, last_purchase_cost FROM inventory_items WHERE id = $1`,
        [itemId],
      );
      const lines = await sql(
        `SELECT location_id, quantity, unit_cost FROM stock_movement_lines
          WHERE movement_id = $1 ORDER BY quantity`,
        [movementId],
      );
      const events = JSON.stringify(emitted)
        .replaceAll(movementId, 'MOVIMIENTO')
        .replaceAll(itemId, 'PRODUCTO')
        .replaceAll(`SKU-${itemId.slice(0, 8)}`, 'SKU');
      return { item, lines, events: JSON.parse(events) as unknown };
    }

    it.each(operations)('%s', async (_name, build) => {
      const emitted: unknown[] = [];
      const spy = jest.spyOn(events, 'emit').mockImplementation((name, payload) => {
        emitted.push([name, payload]);
        return true;
      });
      try {
        const traces: unknown[] = [];
        for (const canReadCosts of [true, false]) {
          emitted.length = 0;
          const itemId = await newItem();
          const [path, body] = build(itemId);
          const response = await call('post', path, canReadCosts, body).expect(201);

          const costs = costsIn(response.body.lines);
          expect(costs.length).toBeGreaterThan(0);
          for (const cost of costs) {
            if (canReadCosts) expect(Number(cost)).toBe(COST);
            else expect(cost).toBeNull();
          }
          traces.push(await traceOf(response.body.movement.id, itemId, emitted));
        }
        // La fecha y los identificadores propios de cada corrida no cuentan.
        const [withKey, withoutKey] = traces.map((trace) =>
          JSON.parse(
            JSON.stringify(trace)
              .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, 'FECHA')
              .replace(/MOV-\d+/g, 'NUMERO'),
          ),
        );
        expect(withoutKey).toEqual(withKey);
        expect(withoutKey.lines[0].unit_cost).toMatch(/^73\.19/);
      } finally {
        spy.mockRestore();
      }
    });

    it('aprobación de una baja', async () => {
      for (const canReadCosts of [true, false]) {
        const itemId = await newItem();
        actorId = requester;
        const { body: writeOff } = await call('post', 'write-offs', canReadCosts, {
          itemId,
          locationId: warehouse,
          quantity: 2,
          reason: WriteOffReason.DAMAGED,
        }).expect(201);
        actorId = approver;
        const { body } = await call(
          'post',
          `write-offs/${writeOff.id}/approve`,
          canReadCosts,
          {},
        ).expect(201);

        const costs = costsIn(body.movementResult.lines);
        expect(costs.length).toBeGreaterThan(0);
        expect(costs.map((cost) => (cost === null ? null : Number(cost)))).toEqual(
          costs.map(() => (canReadCosts ? COST : null)),
        );
        const stored = await sql<{ unit_cost: string }>(
          `SELECT unit_cost FROM stock_movement_lines WHERE movement_id = $1`,
          [body.movementResult.movement.id],
        );
        expect(stored.map((line) => Number(line.unit_cost))).toEqual(stored.map(() => COST));
      }
    });

    it('historial de auditoría: los registros de cada operación, con costos solo con la clave', async () => {
      const [{ now }] = (await sql<{ now: Date }>('SELECT now()')) as [{ now: Date }];
      for (const [, build] of operations) {
        const [path, body] = build(await newItem());
        await call('post', path, true, body).expect(201);
      }
      const itemId = await newItem();
      await call('patch', `items/${itemId}`, true, { name: 'Auditado', standardCost: 9.25 }).expect(
        200,
      );
      const { body: writeOff } = await call('post', 'write-offs', true, {
        itemId,
        locationId: warehouse,
        quantity: 2,
        reason: WriteOffReason.DAMAGED,
      }).expect(201);
      actorId = approver;
      await call('post', `write-offs/${writeOff.id}/approve`, true, {}).expect(201);
      await Promise.all(auditWrites);
      const stored = () => sql('SELECT id, old_value, new_value FROM audit_logs ORDER BY id');
      const before = await stored();

      const history = async (...extra: AccessPermissionKey[]) => {
        permissions = [...WITHOUT_COSTS, AccessPermissionKey.AUDIT_LOGS_READ, ...extra];
        const { body } = await request(app.getHttpServer())
          .get('/audit-logs')
          .query({ fromDate: now.toISOString(), limit: 100 })
          .expect(200);
        expect(body.data).toHaveLength(operations.length + 3);
        return body.data as Array<Record<string, unknown>>;
      };
      const allowed = await history(COSTS_READ);
      // Todas las operaciones llevan costo menos la solicitud de baja, que no mueve existencias.
      expect(allowed.filter((entry) => costsIn(entry).length > 0)).toHaveLength(
        operations.length + 2,
      );
      expect(JSON.stringify(allowed)).toContain(COST_TEXT);

      const denied = await history();
      expect(costsIn(denied)).toEqual([]);
      expect(JSON.stringify(denied)).not.toContain(COST_TEXT);
      const changes = (entries: typeof denied) =>
        entries.find((entry) => entry['action'] === 'UPDATE')?.['changedFields'];
      expect(changes(allowed)).toEqual(expect.arrayContaining(['name', 'standardCost']));
      expect(changes(denied)).toEqual(['name']);
      expect(await stored()).toEqual(before);
    });

    it('la valoración de instalaciones que usa facturación recibe el costo promedio', async () => {
      permissions = [];
      const valuations = new InstallationConsumptionValuationReadAdapter(dataSource, {} as never);
      const [valuation] = await TenantContext.run(tenant as never, () =>
        valuations.describeItems([stockedItem], 'RESIDENTIAL' as never),
      );
      expect(Number(valuation!.averageCost)).toBe(COST);
    });
  });
});
