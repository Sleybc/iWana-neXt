import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { resolveMigrationDbCredentials, ScheduleEvent, TenantContext } from '@iwana/db';
import { AccessPermissionKey, ScheduleEventStatus, WfmWorkType } from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import type { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';
import { ScheduleEventsService } from '../services/schedule-events.service';
import { WfmDashboardService } from '../services/wfm-dashboard.service';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;
const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
const HOUR = 3_600_000;

/** La cifra «atrasadas» del tablero y la lista `overdue=true` salen del mismo predicado. */
describeWithDb('Filtro de visitas atrasadas contra el tablero (PostgreSQL real)', () => {
  let dataSource: DataSource;
  const tenant = { id: randomUUID(), schema: ephemeralSchemaName('tenant_wfm_overdue_') };
  const own = randomUUID();
  const other = randomUUID();
  const ids: Record<string, string> = {};

  async function insertEvent(input: {
    key: string;
    endsInHours: number;
    status?: ScheduleEventStatus;
    assignee?: string;
    deleted?: boolean;
    tenantId?: string;
  }): Promise<void> {
    const id = randomUUID();
    ids[input.key] = id;
    const end = new Date(Date.now() + input.endsInHours * HOUR);
    await dataSource.query(
      `INSERT INTO ${quote(tenant.schema)}.schedule_events
         (id, tenant_id, type, status, title, scheduled_start_at, scheduled_end_at,
          assigned_user_id, created_by, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9)`,
      [
        id,
        input.tenantId ?? tenant.id,
        WfmWorkType.SUPPORT,
        input.status ?? ScheduleEventStatus.SCHEDULED,
        `Evento sintético ${input.key}`,
        new Date(end.getTime() - HOUR),
        end,
        input.assignee ?? own,
        input.deleted ? new Date() : null,
      ],
    );
  }

  beforeAll(async () => {
    const databaseName = process.env['DB_NAME'] ?? 'iwana';
    if (!allowedDatabaseName.test(databaseName)) {
      throw new Error('Integración de atrasadas: DB_NAME debe ser test o iwana_it_*.');
    }
    const credentials = resolveMigrationDbCredentials();
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? '127.0.0.1',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5433', 10),
      username: credentials.username,
      password: credentials.password,
      database: databaseName,
      entities: [ScheduleEvent],
      synchronize: false,
      logging: false,
      extra: { max: 3, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'WFM atrasadas sintético', $2, $3, 'ACTIVE', 'wfm-overdue@example.invalid')`,
      [tenant.id, `wfm-overdue-${tenant.id.slice(0, 8)}`, tenant.schema],
    );
    await dataSource.query(`CREATE SCHEMA ${quote(tenant.schema)}`);
    const tenantDataSource = createTenantDataSource(
      dataSource,
      tenant.schema,
      `it-${tenant.schema}`,
    );
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    await insertEvent({ key: 'oldest', endsInHours: -72 });
    await insertEvent({ key: 'otherAssignee', endsInHours: -48, assignee: other });
    await insertEvent({
      key: 'draft',
      endsInHours: -24,
      status: ScheduleEventStatus.DRAFT,
    });
    await insertEvent({
      key: 'completed',
      endsInHours: -24,
      status: ScheduleEventStatus.COMPLETED,
    });
    await insertEvent({ key: 'deleted', endsInHours: -24, deleted: true });
    await insertEvent({ key: 'future', endsInHours: 24 });
    await insertEvent({ key: 'foreignTenant', endsInHours: -24, tenantId: randomUUID() });
  }, 180_000);

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS ${quote(tenant.schema)} CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenant.id]);
    } finally {
      await dataSource.destroy();
    }
  });

  const inTenant = <T>(work: () => Promise<T>) =>
    TenantContext.run(
      { tenantId: tenant.id, schemaName: tenant.schema, tenantSlug: 'it-overdue' },
      work,
    );

  async function listIds(query: Record<string, unknown>, permissions: string[]): Promise<string[]> {
    const unused = undefined as never;
    const service = new ScheduleEventsService(
      dataSource,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      undefined,
      unused,
      {} as never,
    );
    const page = await inTenant(() =>
      service.list(query as never, { sub: own } as JwtPayload, permissions),
    );
    return page.data.map((event) => event.id);
  }

  it('con wfm.dispatch.read lista las mismas que cuenta el tablero, la más antigua primero', async () => {
    const port = { getTimezone: async () => 'America/Bogota' } as WfmTenantSettingsReadPort;
    const dashboard = new WfmDashboardService(dataSource, port);

    const summary = await inTenant(() => dashboard.getSummary());
    const listed = await listIds({ overdue: 'true' }, [AccessPermissionKey.WFM_DISPATCH_READ]);

    expect(listed).toEqual([ids['oldest'], ids['otherAssignee'], ids['draft']]);
    expect(summary.overdueCount).toBe(listed.length);
  });

  it('sin wfm.dispatch.read solo lista las propias atrasadas', async () => {
    await expect(listIds({ overdue: 'true' }, [])).resolves.toEqual([ids['oldest'], ids['draft']]);
  });

  it('se combina con los demás filtros', async () => {
    const all = [AccessPermissionKey.WFM_DISPATCH_READ];

    await expect(listIds({ overdue: 'true', assignedUserId: other }, all)).resolves.toEqual([
      ids['otherAssignee'],
    ]);
    await expect(
      listIds({ overdue: 'true', status: ScheduleEventStatus.COMPLETED }, all),
    ).resolves.toEqual([]);
  });
});
