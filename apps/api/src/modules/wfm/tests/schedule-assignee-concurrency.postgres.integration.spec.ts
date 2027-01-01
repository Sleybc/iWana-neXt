import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  ExecutionOrder,
  ExecutionOrderOutboxEvent,
  ExecutionOrderStatusTransition,
  ExecutionOrderTemplate,
  ExecutionOrderTemplateRequirement,
  ExecutionOrderTemplateVersion,
  OrganizationBusinessHoursException,
  OrganizationCompanyBusinessHours,
  resolveMigrationDbCredentials,
  ScheduleEvent,
  ScheduleRescheduleLog,
  TenantContext,
  User,
  VisitRequest,
  OrganizationSiteBusinessHour,
  WorkOrder,
  WorkOrderTask,
} from '@iwana/db';
import {
  AccessPermissionKey,
  UserRole,
  UserStatus,
  VisitRequestStatus,
  WfmWorkType,
  WorkOrderPriority,
  WorkOrderSourceContext,
} from '@iwana/shared';
import { AuditService } from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { SalesAttribution } from '../../crm/attributions/entities/sales-attribution.entity';
import { ConsentRecord } from '../../crm/expedientes/entities/consent-record-v2.entity';
import { ContactAttempt } from '../../crm/expedientes/entities/contact-attempt.entity';
import { CoverageCheck } from '../../crm/expedientes/entities/coverage-check.entity';
import { ExpedienteRecord } from '../../crm/expedientes/entities/expediente-record.entity';
import { StatusChange } from '../../crm/expedientes/entities/status-change.entity';
import { ExpedienteService } from '../../crm/expedientes/expediente.service';
import { ExecutionOrderTemplatesService } from '../../tasks/services/execution-order-templates.service';
import { ExecutionOrdersService } from '../../tasks/services/execution-orders.service';
import { UsersService } from '../../users/users.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { SiteBusinessHoursReadAdapter } from '../../organization/ports/site-business-hours-read.adapter';
import { OperatingWindowResolverService } from '../services/operating-window-resolver.service';
import { ScheduleConflictService } from '../services/schedule-conflict.service';
import { ScheduleEventAssignmentService } from '../services/schedule-event-assignment.service';
import { ScheduleEventsService } from '../services/schedule-events.service';
import { VisitRequestsService } from '../services/visit-requests.service';
import { WorkOrdersService } from '../services/work-orders.service';
import { permissionsFor } from '../../access-control/tests/role-permissions';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;
const schemaName = ephemeralSchemaName('tenant_wfm_lock_');
const tenantId = randomUUID();
/** Rondas por camino: la carrera es de milisegundos y una sola podría pasar por suerte. */
const ROUNDS = 6;

const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;

/**
 * Dos cambios a la vez hacia la misma persona y la misma hora no pueden guardarse los dos
 * (ampliación aprobada 2026-12-17, punto 2). Una prueba por cada camino que asigna una visita:
 * crear, editar, agendar una solicitud, reagendar y asignar desde la orden. En cada ronda las dos
 * visitas en competencia son distintas, así que el bloqueo de la propia fila no las serializa.
 */
describeWithDb('WFM — sin dobles reservas por concurrencia (PostgreSQL real)', () => {
  let dataSource: DataSource;
  let visitRequests: VisitRequestsService;
  let scheduleEvents: ScheduleEventsService;
  let executionOrders: ExecutionOrdersService;
  const people = Array.from({ length: ROUNDS }, () => randomUUID());
  const expedienteId = randomUUID();
  const actor = {
    sub: randomUUID(),
    role: UserRole.ADMIN,
    type: 'tenant',
    tenantId,
    schemaName,
    jti: randomUUID(),
  } as JwtPayload;
  const permissions = [AccessPermissionKey.WFM_DISPATCH_READ];
  const q = (table: string) => `${quote(schemaName)}.${quote(table)}`;
  const inTenant = <T>(operation: () => Promise<T>) =>
    TenantContext.run({ tenantId, schemaName, tenantSlug: 'wfm-lock-it' }, operation);

  const slot = (round: number, hour: number) => ({
    scheduledStartAt: `2099-11-${String(round + 1).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00Z`,
    scheduledEndAt: `2099-11-${String(round + 1).padStart(2, '0')}T${String(hour + 1).padStart(2, '0')}:00:00Z`,
  });

  const createEvent = async (assignedUserId: string, round: number, hour: number) =>
    (
      await inTenant(() =>
        scheduleEvents.create(
          {
            type: WfmWorkType.SUPPORT,
            title: 'Evento sintético',
            ...slot(round, hour),
            assignedUserId,
          },
          actor,
          [...permissionsFor(actor)],
        ),
      )
    ).id;

  const insertVisitRequest = async () => {
    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO ${q('visit_requests')}
        (id, tenant_id, status, origin_context, origin_label, work_type, priority, title, address,
         municipality, expediente_id, requested_by_user_id)
       VALUES ($1, $2, $3, $4, 'Oportunidad sintética', $5, $6, 'Soporte sintético',
               'Dirección sintética', 'Soacha', $7, $8)`,
      [
        id,
        tenantId,
        VisitRequestStatus.READY_TO_SCHEDULE,
        WorkOrderSourceContext.CRM,
        WfmWorkType.SUPPORT,
        WorkOrderPriority.NORMAL,
        expedienteId,
        actor.sub,
      ],
    );
    return id;
  };

  const updatedAtOf = async (eventId: string) =>
    (
      (await dataSource.query(
        `SELECT to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS value
           FROM ${q('schedule_events')} WHERE id = $1`,
        [eventId],
      )) as Array<{ value: string }>
    )[0]!.value;

  /** Pares de visitas activas de la persona que se cruzan: debe ser siempre 0. */
  const overlapsOf = async (userId: string) =>
    (
      (await dataSource.query(
        `SELECT COUNT(*)::int AS total
           FROM ${q('schedule_events')} a
           JOIN ${q('schedule_events')} b
             ON a.id < b.id AND a.assigned_user_id = b.assigned_user_id
            AND a.scheduled_start_at < b.scheduled_end_at AND b.scheduled_start_at < a.scheduled_end_at
          WHERE a.assigned_user_id = $1 AND a.deleted_at IS NULL AND b.deleted_at IS NULL
            AND a.status NOT IN ('COMPLETED', 'CANCELLED', 'NO_SHOW', 'EXPIRED')
            AND b.status NOT IN ('COMPLETED', 'CANCELLED', 'NO_SHOW', 'EXPIRED')`,
        [userId],
      )) as Array<{ total: number }>
    )[0]!.total;

  /** Lanza las dos a la vez; exactamente una debe guardarse y la persona no queda con un cruce. */
  const expectOneWins = async (target: string, operations: Array<() => Promise<unknown>>) => {
    const results = await Promise.allSettled(operations.map((run) => run()));
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await overlapsOf(target)).toBe(0);
  };

  beforeAll(async () => {
    const databaseName = process.env['DB_NAME'] ?? 'iwana';
    if (!allowedDatabaseName.test(databaseName)) {
      throw new Error('Integración WFM bloqueos: DB_NAME debe ser test o iwana_it_*.');
    }
    const credentials = resolveMigrationDbCredentials();
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? '127.0.0.1',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5433', 10),
      username: credentials.username,
      password: credentials.password,
      database: databaseName,
      entities: [
        AuditLog,
        ConsentRecord,
        ContactAttempt,
        CoverageCheck,
        ExecutionOrder,
        ExecutionOrderOutboxEvent,
        ExecutionOrderStatusTransition,
        ExecutionOrderTemplate,
        ExecutionOrderTemplateRequirement,
        ExecutionOrderTemplateVersion,
        ExpedienteRecord,
        OrganizationBusinessHoursException,
        OrganizationCompanyBusinessHours,
        SalesAttribution,
        ScheduleEvent,
        ScheduleRescheduleLog,
        StatusChange,
        User,
        VisitRequest,
        OrganizationSiteBusinessHour,
        WorkOrder,
        WorkOrderTask,
      ],
      migrations: [],
      synchronize: false,
      logging: false,
      extra: { max: 10, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'WFM bloqueos sintético', $2, $3, 'ACTIVE', 'wfm-lock@example.invalid')`,
      [tenantId, `wfm-lock-${tenantId.slice(0, 8)}`, schemaName],
    );
    await dataSource.query(`CREATE SCHEMA ${quote(schemaName)}`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, `it-${schemaName}`);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    for (const [index, id] of people.entries()) {
      await dataSource.query(
        `INSERT INTO ${q('users')}
          (id, email, email_hmac, password_hash, role, status, tenant_id, deleted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NULL)`,
        [
          id,
          `persona-${index}@example.invalid`,
          String(index).padStart(64, '0'),
          'x'.repeat(60),
          UserRole.TECHNICIAN,
          UserStatus.ACTIVE,
          tenantId,
        ],
      );
    }
    await dataSource.query(
      `INSERT INTO ${q('expediente_records')} (id, tenant_id, full_name, created_by)
       VALUES ($1, $2, 'Cliente sintético', $3)`,
      [expedienteId, tenantId, actor.sub],
    );

    const tenantSettings = { getTimezone: async () => 'America/Bogota' } as never;
    const none = undefined as never;
    // La elegibilidad de la persona la prueba su propia suite; aquí las visitas usan personas sintéticas.
    const eligible = {
      findAccountStateWithManager: async () => ({
        status: 'ACTIVE',
        role: 'TECHNICIAN',
        deletedAt: null,
      }),
    } as never;
    const users = new UsersService(
      dataSource,
      none,
      none,
      { getPrincipalAdminUserId: async () => null } as never,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
    );
    const expedientes = Object.assign(
      Object.create(ExpedienteService.prototype) as ExpedienteService,
      { dataSource },
    );
    const audit = new AuditService(dataSource, {} as never);
    const windows = new OperatingWindowResolverService(
      dataSource,
      new SiteBusinessHoursReadAdapter(),
    );
    const conflicts = new ScheduleConflictService(dataSource);
    const workOrders = new WorkOrdersService(dataSource);
    const assignment = new ScheduleEventAssignmentService(
      conflicts,
      windows,
      tenantSettings,
      audit,
      eligible,
    );
    executionOrders = new ExecutionOrdersService(
      dataSource,
      undefined,
      undefined,
      undefined,
      undefined,
      new ExecutionOrderTemplatesService(dataSource),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      assignment,
    );
    // Estas órdenes no llevan sede; el alcance por sede se prueba en execution-orders.console-actions.
    (executionOrders as unknown as { supervisesSite: unknown }).supervisesSite = async () => true;
    visitRequests = new VisitRequestsService(
      dataSource,
      tenantSettings,
      windows,
      conflicts,
      workOrders,
      expedientes,
      users,
      none,
      audit,
      none,
      none,
      {} as never,
      executionOrders,
    );
    scheduleEvents = new ScheduleEventsService(
      dataSource,
      tenantSettings,
      windows,
      conflicts,
      workOrders,
      none,
      audit,
      executionOrders,
      eligible,
      {} as never,
    );
  }, 180_000);

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS ${quote(schemaName)} CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  it('crear: dos visitas nuevas a la misma persona y hora', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const target = people[round]!;
      await expectOneWins(target, [
        () => createEvent(target, round, 10),
        () => createEvent(target, round, 10),
      ]);
    }
  });

  it('editar: dos visitas distintas pasan a la misma persona y hora', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const target = people[round]!;
      const first = await createEvent(randomUUID(), round, 8);
      const second = await createEvent(randomUUID(), round, 12);
      const edit = (id: string) => () =>
        inTenant(() =>
          scheduleEvents.update(id, { assignedUserId: target, ...slot(round, 15) }, actor),
        );
      await expectOneWins(target, [edit(first), edit(second)]);
    }
  });

  it('agendar una solicitud: dos solicitudes a la misma persona y hora', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const target = people[round]!;
      const ids = [await insertVisitRequest(), await insertVisitRequest()];
      const schedule = (id: string) => () =>
        inTenant(() =>
          visitRequests.scheduleVisitRequest(
            id,
            { assignedUserId: target, ...slot(round, 16) },
            actor,
            permissions,
          ),
        );
      await expectOneWins(target, ids.map(schedule));
    }
  });

  it('reagendar: dos visitas del mismo responsable se mueven a la misma hora', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const target = people[round]!;
      const first = await createEvent(target, round, 8);
      const second = await createEvent(target, round, 12);
      const reschedule = async (id: string) => {
        const expectedUpdatedAt = await updatedAtOf(id);
        return inTenant(() =>
          scheduleEvents.reschedule(
            id,
            { ...slot(round, 18), reason: 'Cambio sintético', expectedUpdatedAt },
            actor,
          ),
        );
      };
      await expectOneWins(target, [() => reschedule(first), () => reschedule(second)]);
    }
  });

  it('asignar desde la orden: dos órdenes con su visita pasan a la misma persona', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const target = people[round]!;
      const events = [
        await createEvent(randomUUID(), round, 20),
        await createEvent(randomUUID(), round, 20),
      ];
      const orders = (await dataSource.query(
        `SELECT eo.id FROM ${q('schedule_events')} se
           JOIN ${q('execution_orders')} eo ON eo.schedule_event_id = se.id
          WHERE se.id = ANY($1::uuid[])`,
        [events],
      )) as Array<{ id: string }>;
      expect(orders).toHaveLength(2);
      const assign = (id: string) => () =>
        inTenant(() =>
          executionOrders.assign(id, { assigneeType: 'TECHNICIAN', assigneeId: target }, actor),
        );
      await expectOneWins(
        target,
        orders.map((order) => assign(order.id)),
      );
      // Visita y orden terminan con la misma persona, en los dos casos.
      const pairs = (await dataSource.query(
        `SELECT se.assigned_user_id AS visit_user, eo.assigned_technician_id AS order_user
           FROM ${q('schedule_events')} se
           JOIN ${q('execution_orders')} eo ON eo.schedule_event_id = se.id
          WHERE se.id = ANY($1::uuid[])`,
        [events],
      )) as Array<{ visit_user: string; order_user: string }>;
      for (const pair of pairs) expect(pair.visit_user).toBe(pair.order_user);
    }
  });
});
