import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  dataSourceOptions,
  IpAssignment,
  Ipv4Network,
  NetworkPlanProfile,
  NetworkRouter,
  NetworkSetting,
  runInTenantSchema,
  ServiceProvisioning,
  TenantContext,
} from '@iwana/db';
import { ProvisioningInboxQueue, UserRole } from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../packages/database/test/ephemeral-schema';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { ExecutionOrdersService } from '../tasks/services/execution-orders.service';
import { ManualRouterProvisioningAdapter } from './adapters/manual-router-provisioning.adapter';
import { NetworkAuthorizationFacade } from './authorization/network-authorization.facade';
import { IpamService } from './ipam.service';
import { ServiceProvisioningService } from './service-provisioning.service';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
// La fixture registra una empresa ACTIVE: solo en `test` o en un clon iwana_it_*.
const { isDisposableIntegrationDatabase } =
  require('../../../../../packages/database/test/integration-tenant-guard') as {
    isDisposableIntegrationDatabase: (name: string | undefined) => boolean;
  };
if (dbAvailable && !isDisposableIntegrationDatabase(process.env['DB_NAME'])) {
  throw new Error('La bandeja de aprovisionamiento solo permite fixtures en test o iwana_it_*');
}

const tenantId = randomUUID();
const schemaName = ephemeralSchemaName('tenant_mod05_2a_inbox_');
const tenantSlug = `mod05-2a-inbox-${tenantId.slice(0, 8)}`;
const routerId = randomUUID();
const networkId = randomUUID();
const actorId = randomUUID();
const tenantContext = { tenantId, schemaName, tenantSlug };
const actor: JwtPayload = {
  sub: actorId,
  email: 'noc@example.test',
  role: UserRole.NOC,
  tenantId,
  schemaName,
  jti: 'mod05-2a-inbox-jti',
  type: 'tenant',
};

type ProvisioningStatus = 'RESERVED' | 'CERTIFIED' | 'ACTIVE' | 'FAILED' | 'RELEASED';
type OrderState = 'IN_PROGRESS' | 'CLOSED' | 'CANCELLED';

interface Fixture {
  /** Estado de la orden de ejecución; define en qué colas existentes puede caer. */
  order: OrderState;
  /** Sin `service`, la orden no tiene servicio técnico. */
  service?: {
    status: ProvisioningStatus;
    activated: boolean;
    commercial: 'NOT_APPLICABLE' | 'PENDING' | 'DONE' | 'BLOCKED';
    detail?: string | null;
    failureReason?: string | null;
    updatedAt: string;
  };
}

describeWithDb('Bandeja de aprovisionamiento, cola COMMERCIAL_PENDING — PostgreSQL real', () => {
  let dataSource: DataSource;
  let service: ServiceProvisioningService;
  let orderCounter = 0;

  const run = <T>(operation: () => Promise<T>) => TenantContext.run(tenantContext, operation);

  /** Inserta orden de ejecución real y, si se pide, su servicio técnico; devuelve el id de la orden. */
  async function seed(fixture: Fixture): Promise<string> {
    const orderId = randomUUID();
    orderCounter += 1;
    const number = `OTE-INBOX-${String(orderCounter).padStart(4, '0')}`;
    const status =
      fixture.order === 'IN_PROGRESS'
        ? 'IN_PROGRESS'
        : fixture.order === 'CLOSED'
          ? 'COMPLETED'
          : 'CANCELLED';
    await run(() =>
      runInTenantSchema(dataSource, schemaName, async (qr) => {
        await qr.query(
          `INSERT INTO execution_orders
             (id, tenant_id, execution_order_number, origin_context, customer_display_label,
              work_type, work_summary, status, result, closed_at)
           VALUES ($1, $2, $3, 'SINTETICO', 'Suscriptor de prueba', 'INSTALLATION',
                   'Instalación sintética', $4::execution_order_status,
                   $5::execution_order_result, $6)`,
          [
            orderId,
            tenantId,
            number,
            status,
            fixture.order === 'CLOSED' ? 'EXECUTED' : null,
            fixture.order === 'CLOSED' ? new Date('2026-12-01T12:00:00.000Z') : null,
          ],
        );
        const sp = fixture.service;
        if (!sp) return;
        const certified = sp.status === 'CERTIFIED';
        await qr.query(
          `INSERT INTO service_provisionings (
             id, tenant_id, subscriber_id, execution_order_id, execution_order_number,
             router_id, ipv4_network_id, control_method, control_params, status,
             reserved_by, reserved_at, certified_by, certified_at, certification_evidence_id,
             activated_at, failure_reason, commercial_activation_status,
             commercial_activation_detail, created_at, updated_at, version
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7, 'PCQ_ADDRESS_LIST',
             '{"method":"PCQ_ADDRESS_LIST","addressList":"subscribers"}'::jsonb, $8,
             $9, NOW(), $10, $11, $12, $13, $14, $15, $16, $17, $17, 1
           )`,
          [
            randomUUID(),
            tenantId,
            randomUUID(),
            orderId,
            number,
            routerId,
            networkId,
            sp.status,
            actorId,
            certified ? actorId : null,
            certified ? new Date() : null,
            certified ? randomUUID() : null,
            sp.activated ? new Date('2026-12-02T12:00:00.000Z') : null,
            sp.failureReason ?? null,
            sp.commercial,
            sp.detail ?? null,
            new Date(sp.updatedAt),
          ],
        );
      }),
    );
    return orderId;
  }

  const inbox = async (queue: ProvisioningInboxQueue, page = 1, limit = 20) =>
    run(() => service.listInbox({ queue, page, limit }, actor));
  const ids = async (queue: ProvisioningInboxQueue) =>
    (await inbox(queue)).data.map((row) => row.executionOrderId);

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        AuditLog,
        NetworkRouter,
        Ipv4Network,
        NetworkPlanProfile,
        NetworkSetting,
        ServiceProvisioning,
        IpAssignment,
      ],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 4, min: 1 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [tenantId, 'MOD05 2A bandeja', tenantSlug, schemaName, 'inbox@example.invalid'],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, `inbox-${schemaName}`);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    await run(() =>
      runInTenantSchema(dataSource, schemaName, async (qr) => {
        await qr.query(
          `INSERT INTO network_routers
             (id, tenant_id, name, management_host, supported_control_methods, created_by)
           VALUES ($1, $2, 'Router bandeja', 'router.example.invalid', ARRAY['PCQ_ADDRESS_LIST'], $3)`,
          [routerId, tenantId, actorId],
        );
        await qr.query(
          `INSERT INTO ipv4_networks
             (id, tenant_id, router_id, name, cidr, gateway, assignable_from, assignable_to,
              default_control_method, created_by)
           VALUES ($1, $2, $3, 'Red bandeja', '10.45.0.0/24', '10.45.0.1', '10.45.0.10',
                   '10.45.0.250', 'PCQ_ADDRESS_LIST', $4)`,
          [networkId, tenantId, routerId, actorId],
        );
      }),
    );

    // Lectura real de órdenes: así el orden de la página lo prueba el SQL de producción, no un doble.
    const executionOrders = new ExecutionOrdersService(dataSource);
    service = new ServiceProvisioningService(
      dataSource,
      { logWithin: jest.fn() } as never,
      new IpamService(dataSource),
      executionOrders as never,
      { assertWritableReferences: jest.fn(), getForSubscriber: jest.fn() } as never,
      { getFirstInstalledAtCustomer: jest.fn().mockResolvedValue(null) } as never,
      { findByIds: jest.fn().mockResolvedValue([]) } as never,
      new NetworkAuthorizationFacade({
        authorizeTenantWide: jest.fn().mockResolvedValue(true),
      } as never),
      new ManualRouterProvisioningAdapter(),
      { emitAsync: jest.fn().mockResolvedValue([]) } as never,
    );
  }, 180_000);

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await run(() =>
      runInTenantSchema(dataSource, schemaName, async (qr) => {
        await qr.query('DELETE FROM service_provisionings WHERE tenant_id = $1', [tenantId]);
        await qr.query('DELETE FROM execution_orders WHERE tenant_id = $1', [tenantId]);
      }),
    );
  });

  const activeAt = (commercial: 'PENDING' | 'DONE' | 'BLOCKED', detail: string | null = null) => ({
    status: 'ACTIVE' as const,
    activated: true,
    commercial,
    detail,
    updatedAt: '2026-12-10T10:00:00.000Z',
  });

  it('entran el activado PENDING y el BLOCKED por contacto o datos fiscales, con su causa', async () => {
    const pending = await seed({ order: 'CLOSED', service: activeAt('PENDING') });
    const contact = await seed({
      order: 'CLOSED',
      service: activeAt('BLOCKED', 'CONTACT_REQUIRED'),
    });
    const fiscal = await seed({
      order: 'CLOSED',
      service: activeAt('BLOCKED', 'FISCAL_INCOMPLETE'),
    });

    const { data, meta } = await inbox('COMMERCIAL_PENDING');

    expect(new Set(data.map((row) => row.executionOrderId))).toEqual(
      new Set([pending, contact, fiscal]),
    );
    expect(meta.total).toBe(3);
    const byOrder = new Map(data.map((row) => [row.executionOrderId, row]));
    expect(byOrder.get(pending)).toMatchObject({
      queue: 'COMMERCIAL_PENDING',
      provisioningStatus: 'ACTIVE',
      commercialActivation: { status: 'PENDING', detail: null },
    });
    expect(byOrder.get(contact)?.commercialActivation).toEqual({
      status: 'BLOCKED',
      detail: 'CONTACT_REQUIRED',
    });
    expect(byOrder.get(fiscal)?.commercialActivation).toEqual({
      status: 'BLOCKED',
      detail: 'FISCAL_INCOMPLETE',
    });
  });

  it('quedan fuera DONE, RELEASED, BLOCKED por otra causa, no aplica y el no activado', async () => {
    const inside = await seed({ order: 'CLOSED', service: activeAt('PENDING') });
    await seed({ order: 'CLOSED', service: activeAt('DONE') });
    await seed({ order: 'CLOSED', service: activeAt('BLOCKED', 'NO_EXPEDIENTE') });
    await seed({ order: 'CLOSED', service: activeAt('BLOCKED', 'CONTRACT_UNSIGNED') });
    await seed({ order: 'CLOSED', service: { ...activeAt('PENDING'), status: 'RELEASED' } });
    await seed({
      order: 'CLOSED',
      service: { ...activeAt('PENDING'), activated: false, status: 'CERTIFIED' },
    });
    await seed({
      order: 'CLOSED',
      service: { ...activeAt('PENDING'), activated: false, status: 'RESERVED' },
    });
    await seed({
      order: 'CLOSED',
      service: {
        status: 'ACTIVE',
        activated: true,
        commercial: 'NOT_APPLICABLE',
        updatedAt: '2026-12-10T10:00:00.000Z',
      },
    });
    await seed({ order: 'CLOSED' });

    const { data, meta } = await inbox('COMMERCIAL_PENDING');

    expect(data.map((row) => row.executionOrderId)).toEqual([inside]);
    expect(meta.total).toBe(1);
  });

  /** Cuatro servicios en orden de inserción contrario al esperado; el empate lo fija el id. */
  async function seedOrderedFour() {
    const oldest = await seed({
      order: 'CLOSED',
      service: { ...activeAt('PENDING'), updatedAt: '2026-12-10T08:00:00.000Z' },
    });
    const tieA = await seed({
      order: 'CLOSED',
      service: { ...activeAt('PENDING'), updatedAt: '2026-12-10T12:00:00.000Z' },
    });
    const tieB = await seed({
      order: 'CLOSED',
      service: { ...activeAt('PENDING'), updatedAt: '2026-12-10T12:00:00.000Z' },
    });
    const middle = await seed({
      order: 'CLOSED',
      service: { ...activeAt('PENDING'), updatedAt: '2026-12-10T10:00:00.000Z' },
    });
    // El id del servicio es aleatorio: el orden de empate se lee de la base, no del id de la orden.
    const tied = await run(() =>
      runInTenantSchema(dataSource, schemaName, (qr) =>
        qr.query(
          `SELECT execution_order_id::text AS order_id FROM service_provisionings
            WHERE tenant_id = $1 AND execution_order_id = ANY($2::uuid[])
            ORDER BY id DESC`,
          [tenantId, [tieA, tieB]],
        ),
      ),
    );
    const [tieFirst, tieSecond] = (tied as Array<{ order_id: string }>).map((row) => row.order_id);
    return [tieFirst!, tieSecond!, middle, oldest];
  }

  it('pagina sin repetir ni perder filas y con el total correcto', async () => {
    const expected = await seedOrderedFour();

    const pageOne = await inbox('COMMERCIAL_PENDING', 1, 2);
    const pageTwo = await inbox('COMMERCIAL_PENDING', 2, 2);

    expect(pageOne.meta.total).toBe(4);
    // Las páginas se cortan por `updatedAt` descendente y `id`: cada una trae las filas que le tocan.
    expect(new Set(pageOne.data.map((row) => row.executionOrderId))).toEqual(
      new Set(expected.slice(0, 2)),
    );
    expect(new Set(pageTwo.data.map((row) => row.executionOrderId))).toEqual(
      new Set(expected.slice(2)),
    );
  });

  it('muestra las filas de la página por actualización descendente y id', async () => {
    const expected = await seedOrderedFour();

    expect(await ids('COMMERCIAL_PENDING')).toEqual(expected);
    expect((await inbox('COMMERCIAL_PENDING', 1, 2)).data.map((r) => r.executionOrderId)).toEqual(
      expected.slice(0, 2),
    );
  });

  it('las tres colas existentes no cambian de contenido con filas de activación comercial presentes', async () => {
    const inExecution = await seed({ order: 'IN_PROGRESS' });
    const inExecutionReserved = await seed({
      order: 'IN_PROGRESS',
      service: {
        status: 'RESERVED',
        activated: false,
        commercial: 'NOT_APPLICABLE',
        updatedAt: '2026-12-10T09:00:00.000Z',
      },
    });
    const closedWithout = await seed({ order: 'CLOSED' });
    const failed = await seed({
      order: 'CLOSED',
      service: {
        status: 'FAILED',
        activated: false,
        commercial: 'NOT_APPLICABLE',
        failureReason: 'CLOSED_WITHOUT_CERTIFICATION',
        updatedAt: '2026-12-10T09:30:00.000Z',
      },
    });
    const baseline = {
      IN_EXECUTION: new Set(await ids('IN_EXECUTION')),
      FAILED: new Set(await ids('FAILED')),
      CLOSED_UNPROVISIONED: new Set(await ids('CLOSED_UNPROVISIONED')),
    };
    expect(baseline.IN_EXECUTION).toEqual(new Set([inExecution, inExecutionReserved]));
    expect(baseline.FAILED).toEqual(new Set([failed]));
    expect(baseline.CLOSED_UNPROVISIONED).toEqual(new Set([closedWithout, failed]));

    const pending = await seed({ order: 'CLOSED', service: activeAt('PENDING') });
    const blocked = await seed({
      order: 'CLOSED',
      service: activeAt('BLOCKED', 'FISCAL_INCOMPLETE'),
    });
    await seed({ order: 'CLOSED', service: activeAt('DONE') });
    // Servicio liberado con su orden cancelada: la cola de activación comercial no lo toma.
    await seed({ order: 'CANCELLED', service: { ...activeAt('PENDING'), status: 'RELEASED' } });

    for (const queue of ['IN_EXECUTION', 'FAILED', 'CLOSED_UNPROVISIONED'] as const) {
      expect(new Set(await ids(queue))).toEqual(baseline[queue]);
    }
    expect(new Set(await ids('COMMERCIAL_PENDING'))).toEqual(new Set([pending, blocked]));
  });

  it('las filas de las colas existentes reflejan su activación comercial sin alterar su causa', async () => {
    const failed = await seed({
      order: 'CLOSED',
      service: {
        status: 'FAILED',
        activated: false,
        commercial: 'BLOCKED',
        detail: 'CONTRACT_UNSIGNED',
        failureReason: 'CLOSED_WITHOUT_CERTIFICATION',
        updatedAt: '2026-12-10T09:30:00.000Z',
      },
    });
    const withoutService = await seed({ order: 'CLOSED' });

    const failedRows = (await inbox('FAILED')).data;
    const closedRows = (await inbox('CLOSED_UNPROVISIONED')).data;

    expect(failedRows.map((row) => row.executionOrderId)).toEqual([failed]);
    expect(failedRows[0]?.commercialActivation).toEqual({
      status: 'BLOCKED',
      detail: 'CONTRACT_UNSIGNED',
    });
    expect(closedRows.find((row) => row.executionOrderId === withoutService)).toMatchObject({
      serviceProvisioningId: null,
      commercialActivation: null,
    });
  });
});
