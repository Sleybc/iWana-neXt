import { randomUUID } from 'node:crypto';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  AssetLifecycleEvent,
  AssetLoanAssignment,
  GoodsReceipt,
  GoodsReceiptLine,
  InventoryCategory,
  InventoryItem,
  InventoryWriteOff,
  MobileUnitAbsence,
  MobileUnitMember,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseRequest,
  PurchaseRequestLine,
  PurchaseRequestLineAward,
  SerializedAsset,
  StockBalance,
  StockCount,
  StockCountLine,
  StockIssue,
  StockIssueLine,
  StockIssueLineSerial,
  StockLocation,
  StockLot,
  StockMovement,
  StockMovementLine,
  StockMovementTax,
  TenantContext,
  dataSourceOptions,
  runInTenantSchema,
} from '@iwana/db';
import { UserRole } from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../../packages/database/test/ephemeral-schema';
import { createAppWithGlobalPipes } from '../../../../common/testing/create-app-with-global-pipes';
import { AccessControlService } from '../../../access-control/access-control.service';
import { EffectivePermissionsService } from '../../../access-control/services/effective-permissions.service';
import { AuditInterceptor } from '../../../audit/audit.interceptor';
import { AuditService } from '../../../audit/audit.service';
import { JwtAuthGuard } from '../../../auth/guards/jwt-auth.guard';
import { UnitPeopleAdapter } from '../../../users/ports/unit-people.adapter';
import { InventoryController } from '../../inventory.controller';
import { MobileUnitChangesController } from '../../mobile-unit-changes.controller';
import { MobileUnitsController } from '../../mobile-units.controller';
import { MyUnitController } from '../../my-unit.controller';
import { AssetLifecycleService } from '../../services/asset-lifecycle.service';
import { AssetLoanService } from '../../services/asset-loan.service';
import { CounterPurchaseService } from '../../services/counter-purchase.service';
import { CustomerSiteLocationResolver } from '../../services/customer-site-location.resolver';
import { CycleCountService } from '../../services/cycle-count.service';
import { ExecutorCustodyService } from '../../services/executor-custody.service';
import { GoodsReceiptService } from '../../services/goods-receipt.service';
import { InventoryCategoryService } from '../../services/inventory-category.service';
import { InventoryCostingService } from '../../services/inventory-costing.service';
import { InventoryDashboardService } from '../../services/inventory-dashboard.service';
import { InventoryDomainEventPublisher } from '../../services/inventory-domain-event-publisher.service';
import { InventoryItemService } from '../../services/inventory-item.service';
import { MobileUnitConfirmationService } from '../../services/mobile-unit-confirmation.service';
import { MobileUnitAbsenceService } from '../../services/mobile-unit-absence.service';
import { MobileUnitHandoverService } from '../../services/mobile-unit-handover.service';
import { MobileUnitRecordService } from '../../services/mobile-unit-record.service';
import { MobileUnitService } from '../../services/mobile-unit.service';
import { MyUnitService } from '../../services/my-unit.service';
import { PurchasingService } from '../../services/purchasing.service';
import { ReplenishmentService } from '../../services/replenishment.service';
import { SerializedAssetService } from '../../services/serialized-asset.service';
import { SerializedGroupValidator } from '../../services/serialized-group.validator';
import { StockBalanceService } from '../../services/stock-balance.service';
import { StockIssuePickingService } from '../../services/stock-issue-picking.service';
import { StockIssueService } from '../../services/stock-issue.service';
import { StockLedgerService } from '../../services/stock-ledger.service';
import { StockLocationService } from '../../services/stock-location.service';
import { StockMovementQueryService } from '../../services/stock-movement-query.service';
import { StockOverviewService } from '../../services/stock-overview.service';
import { WriteOffRespondersService } from '../../services/write-off-responders.service';
import { WriteOffService } from '../../services/write-off.service';

/**
 * Inventario por HTTP con unidades móviles y PostgreSQL real, en un schema con todas las
 * migraciones: guards, permisos de las plantillas, auditoría automática y servicios son los de
 * producción; solo se simula la sesión. Personas y correos son sintéticos.
 */
export function createMobileUnitsHarness(name: string) {
  const tenantId = randomUUID();
  const tenant = {
    tenantId,
    schemaName: ephemeralSchemaName(`tenant_${name}_`),
    slug: `${name.replaceAll('_', '-')}-${tenantId.slice(0, 8)}`,
  };
  const dataSource = new DataSource({
    ...dataSourceOptions,
    entities: [
      ...(dataSourceOptions.entities as []),
      AssetLifecycleEvent,
      AssetLoanAssignment,
      GoodsReceipt,
      GoodsReceiptLine,
      InventoryCategory,
      InventoryItem,
      InventoryWriteOff,
      MobileUnitAbsence,
      MobileUnitMember,
      PurchaseOrder,
      PurchaseOrderLine,
      PurchaseRequest,
      PurchaseRequestLine,
      PurchaseRequestLineAward,
      SerializedAsset,
      StockBalance,
      StockCount,
      StockCountLine,
      StockIssue,
      StockIssueLine,
      StockIssueLineSerial,
      StockLocation,
      StockLot,
      StockMovement,
      StockMovementLine,
      StockMovementTax,
    ],
  });
  let app: INestApplication | undefined;
  let session: { sub: string; type: string; role: UserRole; jti: string };
  let sequence = 0;
  const nextSequence = () => (sequence += 1);

  const inSchema = <T>(fn: Parameters<typeof runInTenantSchema<T>>[2]) =>
    runInTenantSchema(dataSource, tenant.schemaName, fn);
  const inTenant = <T>(fn: () => Promise<T>) => TenantContext.run(tenant as never, fn);
  const sql = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    (await inSchema((qr) => qr.query(text, params))) as T[];
  const one = async (text: string, params: unknown[]) =>
    (await sql<{ id: string }>(text, params))[0]!.id;

  const effective = new EffectivePermissionsService(dataSource, {
    get: async () => null,
    set: async () => null,
  } as never);
  const access = new AccessControlService(
    dataSource,
    {} as never,
    {} as never,
    effective,
    {} as never,
  );

  /** Usuario con la plantilla real de su categoría. */
  async function user(role: UserRole, lastName = `P${nextSequence()}`): Promise<string> {
    const marker = randomUUID();
    const id = await one(
      `INSERT INTO users (tenant_id, email, email_hmac, password_hash, role, status, first_name, last_name)
       VALUES ($1, $2, $3, 'x', $4, 'ACTIVE', 'Sintético', $5) RETURNING id`,
      [tenantId, `${marker}@example.invalid`, marker, role, lastName],
    );
    await inSchema((qr) => access.assignStandardTemplateWithin(qr.manager, tenantId, id, role));
    return id;
  }

  /**
   * Cambia de categoría (por defecto, a Administrador) sin salir de su unidad: así alguien llega a
   * ser juez y parte (D11).
   */
  async function promote(id: string, role: UserRole = UserRole.ADMIN) {
    await sql(`UPDATE users SET role = $2 WHERE id = $1`, [id, role]);
    await inSchema((qr) => access.assignStandardTemplateWithin(qr.manager, tenantId, id, role));
    return as(id, role);
  }

  async function item(trackingMode: string, category = 'CONSUMABLES'): Promise<string> {
    const n = nextSequence();
    const categoryId = await one(
      `INSERT INTO inventory_categories (tenant_id, code, code_prefix, name)
       VALUES ($1, $2, $3, $2) RETURNING id`,
      [tenantId, `CAT-${n}`, String(100 + n)],
    );
    return one(
      `INSERT INTO inventory_items
         (tenant_id, sku, name, category, category_id, tracking_mode, unit_of_measure, status)
       VALUES ($1, $2, $2, $3, $4, $5, 'UNIT', 'ACTIVE') RETURNING id`,
      [tenantId, `SKU-${n}`, category, categoryId, trackingMode],
    );
  }

  const balance = (itemId: string, locationId: string, quantity: number) =>
    sql(
      `INSERT INTO stock_balances
         (tenant_id, item_id, location_id, condition, quantity_on_hand, quantity_reserved)
       VALUES ($1, $2, $3, 'NEW', $4, 0)`,
      [tenantId, itemId, locationId, quantity],
    );

  async function asset(locationId: string, status = 'AVAILABLE'): Promise<string> {
    const itemId = await item('SERIALIZED');
    await balance(itemId, locationId, 1);
    const serial = `PLACA-${sequence}`;
    return one(
      `INSERT INTO serialized_assets
         (tenant_id, inventory_item_id, serial_number, normalized_serial_number, current_status, current_location_id, condition)
       VALUES ($1, $2, $3, $3, $4, $5, 'NEW') RETURNING id`,
      [tenantId, itemId, serial, status, locationId],
    );
  }

  const as = (sub: string, role: UserRole, type = 'tenant') => {
    const jti = randomUUID();
    const call = (method: 'get' | 'post' | 'patch') => (path: string, body?: object) => {
      session = { sub, role, type, jti };
      return request(app!.getHttpServer())[method](`/api/v1/inventory/${path}`).send(body);
    };
    return { jti, get: call('get'), post: call('post'), patch: call('patch') };
  };

  const harness = {
    tenantId,
    tenant,
    dataSource,
    /** Disponibles después de `start`. */
    admin: '',
    warehouse: '',
    services: undefined as unknown as ReturnType<typeof buildServices>,
    nextSequence,
    inSchema,
    inTenant,
    sql,
    one,
    user,
    promote,
    item,
    balance,
    asset,
    as,
    asAdmin: () => as(harness.admin, UserRole.ADMIN),
    createUnit: async (body: object = {}) =>
      (
        await harness
          .asAdmin()
          .post('mobile-units', {
            name: `Unidad ${nextSequence()}`,
            leadUserId: await user(UserRole.TECHNICIAN),
            ...body,
          })
          .expect(201)
      ).body,
    periods: (unitId: string) =>
      sql(
        `SELECT user_id, role, started_at, ended_at FROM mobile_unit_members
          WHERE location_id = $1 ORDER BY role DESC, user_id`,
        [unitId],
      ),

    async start(): Promise<void> {
      await dataSource.initialize();
      await dataSource.query(
        `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
         VALUES ($1, 'Unidades sintéticas', $2, $3, 'ACTIVE', 'unidades@example.invalid')`,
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

      const services = buildServices(dataSource);
      harness.services = services;
      const moduleRef = await Test.createTestingModule({
        controllers: [
          InventoryController,
          MobileUnitsController,
          MobileUnitChangesController,
          MyUnitController,
        ],
        providers: [
          ...services.http.map(([provide, useValue]) => ({ provide, useValue })),
          ...[
            InventoryItemService,
            InventoryCategoryService,
            ExecutorCustodyService,
            StockIssuePickingService,
            InventoryDashboardService,
            ReplenishmentService,
            StockOverviewService,
          ].map((provide) => ({ provide, useValue: {} })),
          { provide: EffectivePermissionsService, useValue: effective },
          {
            provide: APP_INTERCEPTOR,
            useValue: new AuditInterceptor(services.audit, {} as never, new Reflector()),
          },
        ],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue({
          canActivate: (context: ExecutionContext) => {
            context.switchToHttp().getRequest().user = {
              ...session,
              tenantId,
              schemaName: tenant.schemaName,
            };
            return true;
          },
        })
        .compile();
      const original = moduleRef.createNestApplication.bind(moduleRef);
      moduleRef.createNestApplication = ((...args: never[]) => {
        const created = original(...args);
        created.use((_req: unknown, _res: unknown, next: () => void) =>
          TenantContext.run(tenant as never, next),
        );
        return created;
      }) as never;
      app = await createAppWithGlobalPipes(moduleRef);

      harness.admin = await user(UserRole.ADMIN);
      harness.warehouse = await one(
        `INSERT INTO stock_locations (tenant_id, code, name, type, status)
         VALUES ($1, 'PRINCIPAL', 'Principal', 'MAIN_WAREHOUSE', 'ACTIVE') RETURNING id`,
        [tenantId],
      );
    },

    async stop(): Promise<void> {
      await app?.close();
      if (dataSource.isInitialized) {
        await dataSource.query(`DROP SCHEMA IF EXISTS "${tenant.schemaName}" CASCADE`);
        await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
        await dataSource.destroy();
      }
    },
  };
  return harness;
}

export const HARNESS_TIMEZONE = 'America/Bogota';

function buildServices(dataSource: DataSource) {
  const tenantSettings = { getSnapshot: async () => ({ timezone: HARNESS_TIMEZONE }) } as never;
  const lifecycle = new AssetLifecycleService(dataSource);
  const loans = new AssetLoanService(dataSource);
  const publisher = new InventoryDomainEventPublisher(new EventEmitter2());
  const movements = new StockMovementQueryService(dataSource, tenantSettings);
  const assets = new SerializedAssetService(dataSource, lifecycle, movements, {} as never, loans);
  const balances = new StockBalanceService(dataSource);
  const costing = new InventoryCostingService();
  const audit = new AuditService(dataSource, {} as never);
  const people = new UnitPeopleAdapter();
  const confirmations = new MobileUnitConfirmationService(people);
  const ledger = new StockLedgerService(
    dataSource,
    balances,
    assets,
    lifecycle,
    costing,
    loans,
    publisher,
    confirmations,
    new CustomerSiteLocationResolver(),
  );
  const locations = new StockLocationService(dataSource);
  const records = new MobileUnitRecordService(people);
  const responders = new WriteOffRespondersService(dataSource, people, tenantSettings);
  const units = new MobileUnitService(
    dataSource,
    people,
    locations,
    ledger,
    new SerializedGroupValidator(),
    publisher,
    confirmations,
    records,
    audit,
  );
  const handovers = new MobileUnitHandoverService(
    dataSource,
    people,
    units,
    confirmations,
    responders,
    audit,
  );
  const absences = new MobileUnitAbsenceService(
    dataSource,
    people,
    units,
    confirmations,
    handovers,
    responders,
    audit,
  );
  const purchases = new CounterPurchaseService(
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
  const receipts = new GoodsReceiptService(
    dataSource,
    // Solo se usa la lectura de la orden.
    { requirePurchaseOrder: PurchasingService.prototype.requirePurchaseOrder } as never,
    ledger,
    assets,
    costing,
    publisher,
  );
  const http: Array<[abstract new (...args: never[]) => unknown, unknown]> = [
    [MobileUnitService, units],
    [WriteOffRespondersService, responders],
    [MobileUnitHandoverService, handovers],
    [MobileUnitAbsenceService, absences],
    [
      MyUnitService,
      new MyUnitService(
        dataSource,
        units,
        confirmations,
        records,
        handovers,
        absences,
        responders,
        people,
        audit,
      ),
    ],
    [StockLocationService, locations],
    [WriteOffService, new WriteOffService(dataSource, ledger, publisher, responders)],
    [StockLedgerService, ledger],
    [StockBalanceService, balances],
    [SerializedAssetService, assets],
    [StockMovementQueryService, movements],
    [AssetLoanService, loans],
    [CycleCountService, new CycleCountService(dataSource, ledger, publisher)],
    [
      StockIssueService,
      new StockIssueService(
        dataSource,
        ledger,
        balances,
        publisher,
        new SerializedGroupValidator(),
      ),
    ],
    [CounterPurchaseService, purchases],
  ];
  return { audit, ledger, receipts, http };
}
