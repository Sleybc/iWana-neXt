import { randomUUID } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  resolveMigrationDbCredentials,
  ScheduleEvent,
  TenantContext,
  VisitRequest,
} from '@iwana/db';
import {
  AccessPermissionKey,
  ScheduleEventStatus,
  VisitRequestStatus,
  WfmWorkType,
  WorkOrderPriority,
  WorkOrderSourceContext,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import type { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';
import { ScheduleEventsService } from '../services/schedule-events.service';
import { VisitRequestsService } from '../services/visit-requests.service';
import { WfmDashboardService } from '../services/wfm-dashboard.service';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;
const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;

// 15:00 en Bogotá del 2026-12-15 (20:00Z). El día de Bogotá va de 05:00Z a 05:00Z.
const NOW = new Date('2026-12-15T20:00:00.000Z');

const S = ScheduleEventStatus;

/** [estado, inicio, fin]; `deleted` y `foreign` marcan filas que no deben contar. */
type Row = [ScheduleEventStatus, string, string, ('deleted' | 'foreign')?];

const ROWS: Row[] = [
  // Vencidas de días anteriores: una terminó 1 ms antes de la medianoche de Bogotá.
  [S.SCHEDULED, '2026-12-15T04:00:00.000Z', '2026-12-15T04:59:59.999Z'],
  [S.RESCHEDULED, '2026-12-10T14:00:00.000Z', '2026-12-10T15:00:00.000Z'],
  // Empezó ayer y terminó justo a la medianoche de Bogotá: vencida de hoy, no es «de hoy».
  [S.IN_PROGRESS, '2026-12-15T04:00:00.000Z', '2026-12-15T05:00:00.000Z'],
  // De hoy y ya vencidas.
  [S.RESCHEDULED, '2026-12-15T13:00:00.000Z', '2026-12-15T14:00:00.000Z'],
  [S.EN_ROUTE, '2026-12-15T15:00:00.000Z', '2026-12-15T16:00:00.000Z'],
  // De hoy, sin vencer. La última empieza a las 23:00 de Bogotá, ya el 16 en UTC.
  [S.DRAFT, '2026-12-15T21:00:00.000Z', '2026-12-15T22:00:00.000Z'],
  [S.IN_PROGRESS, '2026-12-15T19:00:00.000Z', '2026-12-15T21:00:00.000Z'],
  [S.SCHEDULED, '2026-12-16T04:00:00.000Z', '2026-12-16T05:00:00.000Z'],
  // Mañana (16) desde la medianoche de Bogotá hasta 1 ms antes de la siguiente.
  [S.SCHEDULED, '2026-12-16T05:00:00.000Z', '2026-12-16T06:00:00.000Z'],
  [S.RESCHEDULED, '2026-12-17T04:59:59.999Z', '2026-12-17T06:00:00.000Z'],
  // Hoy+7 (22) al final del día; después del rango, el 23. Los días 17 a 21 quedan vacíos.
  [S.EN_ROUTE, '2026-12-23T04:59:59.999Z', '2026-12-23T06:00:00.000Z'],
  [S.SCHEDULED, '2026-12-23T05:00:00.000Z', '2026-12-23T06:00:00.000Z'],
  // Finalizadas, borradas y de otra empresa: hoy, vencidas y mañana.
  ...[S.COMPLETED, S.CANCELLED, S.NO_SHOW, S.EXPIRED].flatMap((status): Row[] => [
    [status, '2026-12-15T13:00:00.000Z', '2026-12-15T14:00:00.000Z'],
    [status, '2026-12-16T13:00:00.000Z', '2026-12-16T14:00:00.000Z'],
  ]),
  ...(['deleted', 'foreign'] as const).flatMap((mark): Row[] => [
    [S.EN_ROUTE, '2026-12-15T13:00:00.000Z', '2026-12-15T14:00:00.000Z', mark],
    [S.SCHEDULED, '2026-12-01T13:00:00.000Z', '2026-12-01T14:00:00.000Z', mark],
    [S.SCHEDULED, '2026-12-16T13:00:00.000Z', '2026-12-16T14:00:00.000Z', mark],
  ]),
];

/** Desgloses del resumen de agenda contra PostgreSQL real, en la zona de la empresa. */
describeWithDb('Resumen de agenda: desgloses (PostgreSQL real)', () => {
  let dataSource: DataSource;
  const tenant = { id: randomUUID(), schema: ephemeralSchemaName('tenant_wfm_breakdown_') };
  const foreignTenantId = randomUUID();
  const actorId = randomUUID();

  async function createTenant(): Promise<void> {
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [
        tenant.id,
        'WFM resumen hoy sintético',
        `wfm-today-${tenant.id.slice(0, 8)}`,
        tenant.schema,
        'wfm-today@example.invalid',
      ],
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
  }

  beforeAll(async () => {
    const databaseName = process.env['DB_NAME'] ?? 'iwana';
    if (!allowedDatabaseName.test(databaseName)) {
      throw new Error('Integración resumen de agenda: DB_NAME debe ser test o iwana_it_*.');
    }
    const credentials = resolveMigrationDbCredentials();
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? '127.0.0.1',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5433', 10),
      username: credentials.username,
      password: credentials.password,
      database: databaseName,
      entities: [ScheduleEvent, VisitRequest],
      synchronize: false,
      logging: false,
      extra: { max: 3, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await createTenant();

    for (const [status, start, end, mark] of ROWS) {
      await dataSource.query(
        `INSERT INTO ${quote(tenant.schema)}.schedule_events
           (id, tenant_id, type, status, title, scheduled_start_at, scheduled_end_at,
            assigned_user_id, created_by, deleted_at)
         VALUES ($1, $2, $3, $4, 'Evento sintético', $5, $6, $7, $7, $8)`,
        [
          randomUUID(),
          mark === 'foreign' ? foreignTenantId : tenant.id,
          WfmWorkType.SUPPORT,
          status,
          start,
          end,
          actorId,
          mark === 'deleted' ? NOW : null,
        ],
      );
    }
  });

  afterAll(async () => {
    jest.useRealTimers();
    if (!dataSource?.isInitialized) return;
    try {
      try {
        await dataSource.query(`DROP SCHEMA IF EXISTS ${quote(tenant.schema)} CASCADE`);
      } finally {
        await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenant.id]);
      }
    } finally {
      await dataSource.destroy();
    }
  });

  async function summaryAt(now: Date) {
    const port = { getTimezone: async () => 'America/Bogota' } as WfmTenantSettingsReadPort;
    const service = new WfmDashboardService(dataSource, port);
    // Solo `Date` se simula: el pool de Postgres sigue con temporizadores reales.
    jest.useFakeTimers({
      now,
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'requestIdleCallback',
        'cancelIdleCallback',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
    try {
      return await TenantContext.run(
        {
          tenantId: tenant.id,
          schemaName: tenant.schema,
          tenantSlug: `it-${tenant.id.slice(0, 8)}`,
        },
        () => service.getSummary(),
      );
    } finally {
      jest.useRealTimers();
    }
  }

  it('reparte las visitas de hoy por avance y la suma es todayCount', async () => {
    const summary = await summaryAt(NOW);

    expect(summary.todayBreakdown).toEqual({ notStarted: 3, enRoute: 1, inProgress: 1 });
    expect(summary.todayCount).toBe(5);
  });

  it('cuenta «Para hoy» como la lista que abre, también si la visita empezó ayer', async () => {
    // 23:00 de ayer a 01:00 de hoy en Bogotá. En las filas base ya hay una que termina a las 00:00.
    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO ${quote(tenant.schema)}.schedule_events
         (id, tenant_id, type, status, title, scheduled_start_at, scheduled_end_at,
          assigned_user_id, created_by)
       VALUES ($1, $2, $3, $4, 'Evento sintético', $5, $6, $7, $7)`,
      [
        id,
        tenant.id,
        WfmWorkType.SUPPORT,
        S.IN_PROGRESS,
        '2026-12-15T04:00:00.000Z',
        '2026-12-15T06:00:00.000Z',
        actorId,
      ],
    );
    try {
      const none = {} as never;
      const events = new ScheduleEventsService(
        dataSource,
        none,
        none,
        none,
        none,
        none,
        none,
        undefined,
        none,
        {} as never,
      );
      const openStatuses = [S.DRAFT, S.SCHEDULED, S.RESCHEDULED, S.EN_ROUTE, S.IN_PROGRESS];
      let listed = 0;
      for (const status of openStatuses) {
        const page = await TenantContext.run(
          { tenantId: tenant.id, schemaName: tenant.schema, tenantSlug: 'wfm-today-it' },
          () =>
            events.list(
              // Los límites del día que pide la agenda para `view=list&fromDate=hoy`.
              { from: '2026-12-15T05:00:00.000Z', to: '2026-12-16T04:59:59.999Z', status },
              { sub: actorId } as never,
              [AccessPermissionKey.WFM_DISPATCH_READ],
            ),
        );
        listed += page.meta.total;
      }

      const summary = await summaryAt(NOW);

      expect(summary.todayCount).toBe(6);
      expect(listed).toBe(summary.todayCount);
      expect(summary.todayBreakdown).toEqual({ notStarted: 3, enRoute: 1, inProgress: 2 });
    } finally {
      await dataSource.query(`DELETE FROM ${quote(tenant.schema)}.schedule_events WHERE id = $1`, [
        id,
      ]);
    }
  });

  it('separa las vencidas de hoy de las anteriores en la medianoche de la empresa', async () => {
    const summary = await summaryAt(NOW);

    expect(summary.overdueBreakdown).toEqual({ today: 3, previousDays: 2 });
    expect(summary.overdueCount).toBe(5);
  });

  it('si la bandeja falla, responde pendingInbox en null y conserva el resto', async () => {
    const table = `${quote(tenant.schema)}.visit_requests`;
    await dataSource.query(`ALTER TABLE ${table} RENAME TO visit_requests_off`);
    try {
      const summary = await summaryAt(NOW);

      expect(summary.pendingInbox).toBeNull();
      expect(summary.todayCount).toBe(5);
      expect(summary.alerts.length).toBeGreaterThan(0);
    } finally {
      await dataSource.query(
        `ALTER TABLE ${quote(tenant.schema)}.visit_requests_off RENAME TO visit_requests`,
      );
    }
  });

  it('scope=open lista, página a página, las mismas solicitudes que cuenta totalOpen', async () => {
    const events = (await dataSource.query(
      `SELECT id FROM ${quote(tenant.schema)}.schedule_events
        WHERE tenant_id = $1 AND status = $2 AND deleted_at IS NULL LIMIT 1`,
      [tenant.id, S.SCHEDULED],
    )) as Array<{ id: string }>;
    const insert = async (
      status: VisitRequestStatus,
      mark?: 'deleted' | 'foreign',
      scheduleEventId: string | null = null,
      originContext = WorkOrderSourceContext.MANUAL,
    ) =>
      dataSource.query(
        `INSERT INTO ${quote(tenant.schema)}.visit_requests
           (id, tenant_id, status, origin_context, origin_label, work_type, priority, title,
            requested_by_user_id, schedule_event_id, deleted_at)
         VALUES ($1, $2, $3, $4, 'Origen sintético', $5, $6, 'Solicitud sintética', $7, $8, $9)`,
        [
          randomUUID(),
          mark === 'foreign' ? foreignTenantId : tenant.id,
          status,
          originContext,
          WfmWorkType.SUPPORT,
          WorkOrderPriority.NORMAL,
          actorId,
          scheduleEventId,
          mark === 'deleted' ? NOW : null,
        ],
      );
    for (const status of Object.values(VisitRequestStatus)) {
      await insert(status);
    }
    await insert(VisitRequestStatus.PENDING, undefined, events[0]!.id);
    await insert(VisitRequestStatus.PENDING, 'deleted');
    await insert(VisitRequestStatus.PENDING, 'foreign');

    const none = {} as never;
    const names = { findDisplayNamesByIds: async () => new Map() } as never;
    const visitRequests = new VisitRequestsService(
      dataSource,
      none,
      none,
      none,
      none,
      names,
      none,
      none,
      none,
      none,
      none,
      {} as never,
    );
    const list = (
      page: number,
      status?: VisitRequestStatus,
      permissions = [AccessPermissionKey.WFM_DISPATCH_READ],
      originContext?: WorkOrderSourceContext,
    ) =>
      TenantContext.run(
        { tenantId: tenant.id, schemaName: tenant.schema, tenantSlug: 'wfm-open-it' },
        () =>
          visitRequests.listVisitRequests(
            {
              scope: 'open',
              page,
              limit: 3,
              ...(status ? { status } : {}),
              ...(originContext ? { originContext } : {}),
            },
            permissions,
          ),
      );

    const first = await list(1);
    const second = await list(2);
    const totalOpen = (await summaryAt(NOW)).pendingInbox!.totalOpen;

    expect(totalOpen).toBe(4);
    expect(first.meta).toMatchObject({ total: totalOpen, totalPages: 2 });
    expect(new Set([...first.items, ...second.items].map((item) => item.id)).size).toBe(totalOpen);
    expect((await list(1, VisitRequestStatus.PENDING)).meta.total).toBe(2);
    expect((await list(1, VisitRequestStatus.SCHEDULED)).meta.total).toBe(0);

    // Sin `wfm.dispatch.read`: de las 5 abiertas solo se ve la de origen CRM.
    await insert(VisitRequestStatus.PENDING, undefined, null, WorkOrderSourceContext.CRM);
    await insert(VisitRequestStatus.SCHEDULED, undefined, null, WorkOrderSourceContext.CRM);
    const sales = await list(1, undefined, []);
    expect(sales.meta.total).toBe(1);
    expect(sales.items.map((item) => item.originContext)).toEqual([WorkOrderSourceContext.CRM]);
    await expect(list(1, undefined, [], WorkOrderSourceContext.MANUAL)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('devuelve 7 días civiles en orden, con ceros y sin lo que cae fuera del rango', async () => {
    const summary = await summaryAt(NOW);

    expect(summary.upcomingByDay).toEqual([
      { date: '2026-12-16', count: 2 },
      { date: '2026-12-17', count: 0 },
      { date: '2026-12-18', count: 0 },
      { date: '2026-12-19', count: 0 },
      { date: '2026-12-20', count: 0 },
      { date: '2026-12-21', count: 0 },
      { date: '2026-12-22', count: 1 },
    ]);
  });
});
