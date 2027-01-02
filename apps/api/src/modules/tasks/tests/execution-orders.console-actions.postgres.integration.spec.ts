/**
 * Acciones de la consola de órdenes sobre PostgreSQL real (plan 2027-01-01, reglas C1 a C9): anular
 * con visita, desbloquear por supervisión, reasignar una bloqueada y devolver a programación, con la
 * proyección del worker y el interceptor de auditoría reales. Esquema propio y desechable.
 *
 * Ejecutar: IWANA_DB_INTEGRATION_AVAILABLE=true DB_NAME=test pnpm --filter @iwana/api
 *   test:integration -- execution-orders.console-actions
 */
import { randomUUID } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Job, Queue } from 'bullmq';
import type { PoolClient } from 'pg';
import { from, lastValueFrom } from 'rxjs';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  dataSourceOptions,
  ExecutionOrder,
  ExecutionOrderAuditIntent,
  ExecutionOrderIdempotencyRecord,
  ExecutionOrderItemUsage,
  ExecutionOrderItemUsageReversal,
  ExecutionOrderOutboxEvent,
  ExecutionOrderStatusTransition,
  ExecutionOrderTemplate,
  ExecutionOrderTemplateRequirement,
  ExecutionOrderTemplateVersion,
  NonRealizationCause,
  OrganizationBusinessHoursException,
  OrganizationCompanyBusinessHours,
  resolveMigrationDbCredentials,
  ScheduleEvent,
  ScheduleRescheduleLog,
  TenantContext,
  User,
  VisitRequest,
  WorkOrder,
  WorkOrderTask,
} from '@iwana/db';
import {
  AccessPermissionKey,
  ExecutionOrderResult,
  ExecutionOrderStatus,
  ScheduleEventStatus,
  UserRole,
  UserStatus,
  VisitRequestStatus,
  WfmWorkType,
  WorkOrderPriority,
  WorkOrderSourceContext,
  type OperationalEventEnvelopeV1,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { ExecutionOrderEventsProcessor } from '../../../../../worker/src/processors/execution-order-events.processor';
import { AuditInterceptor } from '../../audit/audit.interceptor';
import { AuditService } from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { SalesAttribution } from '../../crm/attributions/entities/sales-attribution.entity';
import { ConsentRecord } from '../../crm/expedientes/entities/consent-record-v2.entity';
import { ContactAttempt } from '../../crm/expedientes/entities/contact-attempt.entity';
import { CoverageCheck } from '../../crm/expedientes/entities/coverage-check.entity';
import { ExpedienteRecord } from '../../crm/expedientes/entities/expediente-record.entity';
import { StatusChange } from '../../crm/expedientes/entities/status-change.entity';
import { ExpedienteService } from '../../crm/expedientes/expediente.service';
import { SiteBusinessHoursReadAdapter } from '../../organization/ports/site-business-hours-read.adapter';
import { UsersService } from '../../users/users.service';
import { NonRealizationCausesService } from '../../wfm/services/non-realization-causes.service';
import { OperatingWindowResolverService } from '../../wfm/services/operating-window-resolver.service';
import { ScheduleConflictService } from '../../wfm/services/schedule-conflict.service';
import { ScheduleEventAssignmentService } from '../../wfm/services/schedule-event-assignment.service';
import { ScheduleEventsService } from '../../wfm/services/schedule-events.service';
import { VisitRequestsService } from '../../wfm/services/visit-requests.service';
import { WorkOrdersService } from '../../wfm/services/work-orders.service';
import { ExecutionOrdersController } from '../execution-orders.controller';
import { ExecutionOrderReliabilityService } from '../services/execution-order-reliability.service';
import { ExecutionOrderTemplatesService } from '../services/execution-order-templates.service';
import { ExecutionOrdersService } from '../services/execution-orders.service';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;
const schemaName = ephemeralSchemaName('tenant_eo_actions_');
const tenantId = randomUUID();
const siteId = randomUUID();
/** La ventana de una carrera es de milisegundos: una sola ronda podría pasar por suerte. */
const ROUNDS = 4;
const NOTE = 'SINTETICO-nota-de-bloqueo';
const MOTIVE = 'SINTETICO-motivo-de-anulacion';
const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
const q = (table: string) => `${quote(schemaName)}.${quote(table)}`;

describeWithDb('Acciones de la consola de órdenes (PostgreSQL real)', () => {
  let dataSource: DataSource;
  let orders: ExecutionOrdersService;
  let controller: ExecutionOrdersController;
  let visitRequests: VisitRequestsService;
  let scheduleEvents: ScheduleEventsService;
  let worker: ExecutionOrderEventsProcessor;
  let auditService: AuditService;
  const expedienteId = randomUUID();

  const actorOf = (role: UserRole, sub: string = randomUUID()) =>
    ({ sub, role, type: 'tenant', tenantId, schemaName, jti: randomUUID() }) as JwtPayload;
  const supervisor = actorOf(UserRole.NOC);
  /** Misma clave de permiso, pero su alcance no incluye la sede de las órdenes. */
  const otherSiteSupervisor = actorOf(UserRole.NOC);
  const inTenant = <T>(operation: () => Promise<T>, tenant = tenantId) =>
    TenantContext.run({ tenantId: tenant, schemaName, tenantSlug: 'eo-actions-it' }, operation);
  const command = (version?: number, idempotencyKey: string = `k-${randomUUID()}`) => ({
    idempotencyKey,
    correlationId: randomUUID(),
    requireIdempotency: true,
    requireIfMatch: false,
    ...(version === undefined ? {} : { ifMatch: String(version) }),
  });

  const row = async (table: string, id: unknown) =>
    (
      (await dataSource.query(`SELECT * FROM ${q(table)} WHERE id = $1`, [id])) as Array<
        Record<string, unknown>
      >
    )[0]!;
  const rows = async (sql: string, params: unknown[]) =>
    (await dataSource.query(sql, params)) as Array<Record<string, unknown>>;
  const rejectionOf = async (operation: () => Promise<unknown>) => {
    const error = (await operation().then(
      () => null,
      (e: unknown) => e,
    )) as { getStatus?: () => number; getResponse?: () => unknown } | null;
    if (error === null) throw new Error('Se esperaba un rechazo y la operación se guardó.');
    if (!error.getStatus) throw error;
    return {
      status: error.getStatus(),
      code: (error.getResponse?.() as { code?: string } | undefined)?.code,
    };
  };

  const insertPerson = async (firstName: string | null = 'Técnico') => {
    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO ${q('users')}
        (id, email, email_hmac, password_hash, role, status, tenant_id, first_name, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL)`,
      [
        id,
        `p-${id.slice(0, 8)}@example.invalid`,
        id.replaceAll('-', '').padEnd(64, '0'),
        'x'.repeat(60),
        UserRole.TECHNICIAN,
        UserStatus.ACTIVE,
        tenantId,
        firstName,
      ],
    );
    return id;
  };

  let dayCounter = 0;
  const nextDay = () => {
    dayCounter += 1;
    return `2097-${String(1 + Math.floor((dayCounter - 1) / 28)).padStart(2, '0')}-${String(1 + ((dayCounter - 1) % 28)).padStart(2, '0')}`;
  };
  const schedule = async (requestId: string, person: string) => {
    const day = nextDay();
    await inTenant(() =>
      visitRequests.scheduleVisitRequest(
        requestId,
        {
          assignedUserId: person,
          scheduledStartAt: `${day}T09:00:00.000Z`,
          scheduledEndAt: `${day}T10:00:00.000Z`,
        },
        supervisor,
        [AccessPermissionKey.WFM_DISPATCH_READ],
      ),
    );
    return row('visit_requests', requestId);
  };

  /** Solicitud agendada con su visita, su work order y su orden de ejecución, en la sede supervisada. */
  const scheduled = async () => {
    const requestId = randomUUID();
    await dataSource.query(
      `INSERT INTO ${q('visit_requests')}
        (id, tenant_id, status, origin_context, origin_label, work_type, priority, title, address,
         municipality, expediente_id, requested_by_user_id, origin_ref)
       VALUES ($1, $2, $3, $4, 'Oportunidad sintética', $5, $6, 'Soporte sintético',
               'Dirección sintética', 'Soacha', $7, $8, $9)`,
      [
        requestId,
        tenantId,
        VisitRequestStatus.READY_TO_SCHEDULE,
        WorkOrderSourceContext.CRM,
        WfmWorkType.SUPPORT,
        WorkOrderPriority.NORMAL,
        expedienteId,
        supervisor.sub,
        randomUUID(),
      ],
    );
    const person = await insertPerson();
    const request = await schedule(requestId, person);
    const orderId = request['execution_order_id'] as string;
    await setOrder(orderId, `organization_site_id = '${siteId}'`);
    return {
      requestId,
      orderId,
      eventId: request['schedule_event_id'] as string,
      workOrderId: request['work_order_id'] as string,
      technician: actorOf(UserRole.TECHNICIAN, person),
    };
  };
  const setOrder = (orderId: string, set: string) =>
    dataSource.query(`UPDATE ${q('execution_orders')} SET ${set} WHERE id = $1`, [orderId]);

  /** Todo lo que un comando puede tocar: compararlo prueba que un rechazo no cambió nada. */
  const world = async (ids: { requestId: string; orderId: string; eventId: string }) => ({
    order: await row('execution_orders', ids.orderId),
    event: await row('schedule_events', ids.eventId),
    workOrder: await row(
      'work_orders',
      (await row('schedule_events', ids.eventId))['work_order_id'],
    ),
    request: await row('visit_requests', ids.requestId),
    transitions: await transitionsOf(ids.orderId),
    outbox: await outboxOf(ids.orderId),
  });
  const transitionsOf = (orderId: string) =>
    rows(
      `SELECT from_status, to_status, reason, note, changed_by
         FROM ${q('execution_order_status_transitions')}
        WHERE execution_order_id = $1 ORDER BY changed_at, created_at`,
      [orderId],
    );
  const outboxOf = (orderId: string) =>
    rows(
      `SELECT event_id, event_type, aggregate_version, payload, occurred_at, correlation_id
         FROM ${q('execution_order_outbox_events')}
        WHERE aggregate_id = $1 ORDER BY aggregate_version`,
      [orderId],
    );

  /** Entrega al worker real los eventos de la orden, en su orden; `types` limita cuáles. */
  const project = async (orderId: string, types?: string[]) => {
    for (const event of await outboxOf(orderId)) {
      if (types && !types.includes(event['event_type'] as string)) continue;
      const envelope = {
        eventId: event['event_id'],
        eventType: event['event_type'],
        tenantId,
        aggregateId: orderId,
        aggregateVersion: event['aggregate_version'],
        occurredAt: (event['occurred_at'] as Date).toISOString(),
        correlationId: event['correlation_id'],
        payload: event['payload'],
      } as unknown as OperationalEventEnvelopeV1;
      await worker.process({
        data: { tenantId, envelope },
        attemptsMade: 0,
        opts: {},
      } as unknown as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>);
    }
  };

  const start = (orderId: string, technician: JwtPayload, version?: number) =>
    inTenant(() => orders.start(orderId, {}, technician, command(version)));
  const block = (orderId: string, technician: JwtPayload, note: string | null = NOTE) =>
    inTenant(() => orders.block(orderId, { reasonCode: 'OTHER', note }, technician, command()));
  const annul = (orderId: string, actor = supervisor, context = command(), tenant = tenantId) =>
    inTenant(() => orders.annul(orderId, { reason: MOTIVE }, actor, context), tenant);
  const unblockSupervised = (
    orderId: string,
    actor = supervisor,
    context = command(),
    tenant = tenantId,
  ) =>
    inTenant(
      () =>
        orders.unblockSupervised(
          orderId,
          { resolutionCode: 'ACCESS_RESTORED', note: NOTE },
          actor,
          context,
        ),
      tenant,
    );
  const giveBack = (orderId: string, actor = supervisor, context = command(), tenant = tenantId) =>
    inTenant(
      () => orders.createFollowUp(orderId, { reasonCode: 'REVISIT_REQUIRED' }, actor, context),
      tenant,
    );
  const allowedActions = async (orderId: string, actor = supervisor) =>
    (
      await inTenant(() =>
        controller.getById(orderId, actor, [
          AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
          AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE,
        ]),
      )
    ).allowedActions;

  beforeAll(async () => {
    const databaseName = process.env['DB_NAME'] ?? 'iwana';
    if (!allowedDatabaseName.test(databaseName)) {
      throw new Error('Integración de órdenes: DB_NAME debe ser test o iwana_it_*.');
    }
    const connection = {
      host: process.env['DB_HOST'] ?? '127.0.0.1',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5433', 10),
      ...resolveMigrationDbCredentials(),
      database: databaseName,
    };
    dataSource = new DataSource({
      type: 'postgres',
      ...connection,
      entities: [
        ...Object.values(dataSourceOptions.entities ?? {}),
        AuditLog,
        ConsentRecord,
        ContactAttempt,
        CoverageCheck,
        ExecutionOrder,
        ExecutionOrderAuditIntent,
        ExecutionOrderIdempotencyRecord,
        ExecutionOrderItemUsage,
        ExecutionOrderItemUsageReversal,
        ExecutionOrderOutboxEvent,
        ExecutionOrderStatusTransition,
        ExecutionOrderTemplate,
        ExecutionOrderTemplateRequirement,
        ExecutionOrderTemplateVersion,
        ExpedienteRecord,
        NonRealizationCause,
        OrganizationBusinessHoursException,
        OrganizationCompanyBusinessHours,
        SalesAttribution,
        ScheduleEvent,
        ScheduleRescheduleLog,
        StatusChange,
        User,
        VisitRequest,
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
       VALUES ($1, 'Acciones de órdenes sintético', $2, $3, 'ACTIVE', 'eo-actions@example.invalid')`,
      [tenantId, `eo-actions-${tenantId.slice(0, 8)}`, schemaName],
    );
    await dataSource.query(`CREATE SCHEMA ${quote(schemaName)}`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, `it-${schemaName}`);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    await dataSource.query(
      `INSERT INTO ${q('expediente_records')} (id, tenant_id, full_name, created_by)
       VALUES ($1, $2, 'Cliente sintético', $3)`,
      [expedienteId, tenantId, supervisor.sub],
    );

    const none = undefined as never;
    const tenantSettings = { getTimezone: async () => 'America/Bogota' } as never;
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
    auditService = new AuditService(dataSource, {} as never);
    const windows = new OperatingWindowResolverService(
      dataSource,
      new SiteBusinessHoursReadAdapter(),
    );
    const conflicts = new ScheduleConflictService(dataSource);
    const workOrders = new WorkOrdersService(dataSource);
    orders = new ExecutionOrdersService(
      dataSource,
      undefined,
      undefined,
      undefined,
      new ExecutionOrderReliabilityService({ getOrThrow: () => 'actions-it-secret' } as never),
      new ExecutionOrderTemplatesService(dataSource),
      undefined,
      undefined,
      {
        canSuperviseExecutionOrder: async (
          _manager: unknown,
          input: { userId: string; organizationSiteId: string },
        ) => input.userId === supervisor.sub && input.organizationSiteId === siteId,
      } as never,
      undefined,
      undefined,
      undefined,
      new ScheduleEventAssignmentService(conflicts, windows, tenantSettings, auditService, users),
      undefined,
      undefined,
      auditService,
    );
    controller = new ExecutionOrdersController(orders, none, undefined, users);
    const installationRules = { assertCanScheduleInstallation: async () => undefined } as never;
    visitRequests = new VisitRequestsService(
      dataSource,
      tenantSettings,
      windows,
      conflicts,
      workOrders,
      Object.assign(Object.create(ExpedienteService.prototype) as ExpedienteService, {
        dataSource,
      }),
      users,
      none,
      auditService,
      none,
      none,
      installationRules,
      orders,
    );
    scheduleEvents = new ScheduleEventsService(
      dataSource,
      tenantSettings,
      windows,
      conflicts,
      workOrders,
      none,
      auditService,
      orders,
      users,
      installationRules,
    );
    const values: Record<string, unknown> = {
      DB_HOST: connection.host,
      DB_PORT: connection.port,
      DB_USER: connection.username,
      DB_PASSWORD: connection.password,
      DB_NAME: databaseName,
    };
    const queue = { add: async () => undefined } as unknown as Queue;
    worker = new ExecutionOrderEventsProcessor(
      {
        get: <T>(key: string, fallback?: T): T => (values[key] as T | undefined) ?? (fallback as T),
      } as unknown as ConfigService,
      queue,
      queue,
    );
  }, 180_000);

  afterAll(async () => {
    await worker?.['pool'].end();
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS ${quote(schemaName)} CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  describe('anular cancela la visita y libera la solicitud (C2, C3)', () => {
    const visitAudits = (eventId: string) =>
      rows(
        `SELECT action, old_value, new_value FROM ${q('audit_logs')}
          WHERE entity_type = 'ScheduleEvent' AND entity_id = $1 ORDER BY created_at`,
        [eventId],
      );
    const expectAnnulled = async (ids: Awaited<ReturnType<typeof scheduled>>) => {
      const after = await world(ids);
      expect(after.order).toMatchObject({
        status: 'CANCELLED',
        is_annulled: true,
        // Conserva el vínculo: «Visitas sin realizar» lo compara.
        schedule_event_id: ids.eventId,
      });
      expect(after.event).toMatchObject({ status: 'CANCELLED', updated_by: supervisor.sub });
      expect(after.event['deleted_at']).not.toBeNull();
      expect(after.workOrder['status']).toBe('CANCELLED');
      expect(after.request).toMatchObject({
        status: VisitRequestStatus.READY_TO_SCHEDULE,
        schedule_event_id: null,
        work_order_id: null,
        execution_order_id: null,
        scheduled_by_user_id: null,
        scheduled_at: null,
      });
    };

    it.each([
      ['asignada', ScheduleEventStatus.SCHEDULED, ExecutionOrderStatus.ASSIGNED],
      ['en ruta', ScheduleEventStatus.EN_ROUTE, ExecutionOrderStatus.EN_ROUTE],
      ['en progreso', ScheduleEventStatus.IN_PROGRESS, ExecutionOrderStatus.IN_PROGRESS],
      ['bloqueada', ScheduleEventStatus.IN_PROGRESS, ExecutionOrderStatus.BLOCKED],
    ])('orden %s: todo cambia junto', async (_name, eventStatus, orderStatus) => {
      const ids = await scheduled();
      await dataSource.query(`UPDATE ${q('schedule_events')} SET status = $2 WHERE id = $1`, [
        ids.eventId,
        eventStatus,
      ]);
      await setOrder(ids.orderId, `status = '${orderStatus}'`);

      await annul(ids.orderId);

      await expectAnnulled(ids);
      const audit = (await visitAudits(ids.eventId)).at(-1)!;
      expect(audit['action']).toBe('DELETE');
      // Sin dirección, cliente ni motivo.
      expect(JSON.stringify(audit)).not.toMatch(/sintétic|SINTETICO/iu);
    });

    it('la tarea vinculada no cambia', async () => {
      const ids = await scheduled();
      const taskId = randomUUID();
      await dataSource.query(
        `INSERT INTO ${q('operational_tasks')}
          (id, tenant_id, task_number, type, status, priority, title, origin_context,
           responsible_type, responsible_ref_id, recipient_type, execution_mode,
           scheduled_required, created_by_user_id)
         VALUES ($1, $2, 'TSK-IT-0001', 'INSTALLATION', 'SCHEDULED', 'NORMAL', 'Tarea sintética', 'MANUAL',
                 'USER', $3, 'SUBSCRIBER', 'FIELD_SERVICE', false, $4)`,
        [taskId, tenantId, supervisor.sub, supervisor.sub],
      );
      await setOrder(ids.orderId, `task_id = '${taskId}'`);
      const before = await row('operational_tasks', taskId);

      await annul(ids.orderId);
      await project(ids.orderId);

      expect(await row('operational_tasks', taskId)).toEqual(before);
    });

    it('la solicitud devuelta se agenda de nuevo y crea otra orden', async () => {
      const ids = await scheduled();
      await annul(ids.orderId);

      const again = await schedule(ids.requestId, ids.technician.sub);

      expect(again['status']).toBe(VisitRequestStatus.SCHEDULED);
      expect(again['execution_order_id']).not.toBe(ids.orderId);
      expect(again['schedule_event_id']).not.toBe(ids.eventId);
    });

    it('con la visita en pendientes la cancela con su asiento y libera la solicitud', async () => {
      const ids = await scheduled();
      await inTenant(() =>
        scheduleEvents.moveToPending(ids.eventId, { intent: 'REPROGRAM' }, supervisor),
      );

      await annul(ids.orderId);

      await expectAnnulled(ids);
      expect((await visitAudits(ids.eventId)).at(-1)).toMatchObject({
        action: 'UPDATE',
        new_value: { status: 'CANCELLED', fields: ['status'] },
      });
    });

    it('una visita vencida y su solicitud quedan igual, y luego se deciden en «Visitas sin realizar»', async () => {
      const ids = await scheduled();
      await dataSource.query(`UPDATE ${q('schedule_events')} SET status = $2 WHERE id = $1`, [
        ids.eventId,
        ScheduleEventStatus.EXPIRED,
      ]);
      const before = await world(ids);

      await annul(ids.orderId);

      const after = await world(ids);
      expect(after.order).toMatchObject({ status: 'CANCELLED', is_annulled: true });
      expect([after.event, after.request, after.workOrder]).toEqual([
        before.event,
        before.request,
        before.workOrder,
      ]);

      const [cause] = await inTenant(() =>
        new NonRealizationCausesService(dataSource).listActive(),
      );
      await inTenant(() =>
        scheduleEvents.reviewNonRealizationCause(
          ids.eventId,
          { nonRealizationCauseId: cause!.id, decision: 'RESCHEDULE' },
          supervisor,
        ),
      );
      expect(await row('visit_requests', ids.requestId)).toMatchObject({
        status: VisitRequestStatus.REQUIRES_RESCHEDULE,
        execution_order_id: null,
      });
      // La revisión no reescribe la orden anulada.
      expect(await row('execution_orders', ids.orderId)).toEqual(after.order);
    });

    it('una orden sin visita se anula sin tocar la agenda', async () => {
      const ids = await scheduled();
      await setOrder(ids.orderId, 'schedule_event_id = NULL');
      const before = await world(ids);

      await annul(ids.orderId);

      const after = await world(ids);
      expect(after.order['is_annulled']).toBe(true);
      expect([after.event, after.request]).toEqual([before.event, before.request]);
    });

    it('si la visita ya no apunta a la orden, 409 y no cambia nada', async () => {
      const ids = await scheduled();
      await dataSource.query(
        `UPDATE ${q('schedule_events')} SET execution_order_id = $2 WHERE id = $1`,
        [ids.eventId, randomUUID()],
      );
      const before = await world(ids);

      expect(await rejectionOf(() => annul(ids.orderId))).toEqual({
        status: 409,
        code: 'EXECUTION_ORDER_EVENT_MISMATCH',
      });
      expect(await world(ids)).toEqual(before);
    });

    it('un inicio y un bloqueo sin proyectar no reactivan la visita cancelada ni la solicitud devuelta', async () => {
      const ids = await scheduled();
      await start(ids.orderId, ids.technician);
      await block(ids.orderId, ids.technician);
      await annul(ids.orderId);
      const before = await world(ids);

      await project(ids.orderId);

      expect(await world(ids)).toEqual(before);
      await expectAnnulled(ids);
    });

    it('con la visita vencida, un inicio sin proyectar tampoco la reactiva', async () => {
      const ids = await scheduled();
      await dataSource.query(`UPDATE ${q('schedule_events')} SET status = $2 WHERE id = $1`, [
        ids.eventId,
        ScheduleEventStatus.EXPIRED,
      ]);
      await start(ids.orderId, ids.technician);
      await annul(ids.orderId);
      const before = await world(ids);

      await project(ids.orderId);

      expect(await world(ids)).toEqual(before);
    });

    it('anular e iniciar a la vez: gana uno y el otro recibe 409, sin interbloqueo', async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const ids = await scheduled();
        const version = (await row('execution_orders', ids.orderId))['version'] as number;
        const results = await Promise.allSettled([
          annul(ids.orderId, supervisor, command(version)),
          start(ids.orderId, ids.technician, version),
        ]);

        const failed = results.filter((r) => r.status === 'rejected');
        expect(failed).toHaveLength(1);
        expect((failed[0] as PromiseRejectedResult).reason).toMatchObject({ status: 409 });
        const { order, event } = await world(ids);
        if (results[0]!.status === 'fulfilled') await expectAnnulled(ids);
        else expect([order['status'], event['status']]).toEqual(['IN_PROGRESS', 'SCHEDULED']);
      }
    });

    it('con la visita vencida, anular mientras se proyecta el inicio no la deja en curso', async () => {
      const ids = await scheduled();
      await dataSource.query(`UPDATE ${q('schedule_events')} SET status = $2 WHERE id = $1`, [
        ids.eventId,
        ScheduleEventStatus.EXPIRED,
      ]);
      await start(ids.orderId, ids.technician);
      // La anulación llega justo cuando el worker acaba de leer la orden sin anular: con la visita
      // bloqueada tiene que esperarlo; sin bloquearla, confirmaría antes de que él escribiera.
      let annulment: Promise<unknown> | undefined;
      const connect = worker['pool'].connect.bind(worker['pool']) as () => Promise<PoolClient>;
      const spy = jest.spyOn(worker['pool'], 'connect').mockImplementation((async () => {
        const client = await connect();
        const query = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
        client.query = (async (...args: unknown[]) => {
          const result = await query(...args);
          if (!annulment && String(args[0]).includes('is_annulled')) {
            annulment = annul(ids.orderId);
            await Promise.race([annulment, new Promise((resolve) => setTimeout(resolve, 400))]);
          }
          return result;
        }) as never;
        const release = client.release.bind(client);
        client.release = (error?: Error | boolean) => {
          client.query = query as never;
          client.release = release;
          release(error);
        };
        return client;
      }) as never);
      try {
        await project(ids.orderId, ['ExecutionOrderStartedV1']);
      } finally {
        spy.mockRestore();
      }
      await annulment;

      const { order, event } = await world(ids);
      expect(annulment).toBeDefined();
      expect(order['is_annulled']).toBe(true);
      expect(event['status']).not.toBe(ScheduleEventStatus.IN_PROGRESS);
      expect(await row('visit_requests', ids.requestId)).not.toMatchObject({
        status: VisitRequestStatus.IN_EXECUTION,
      });
    });

    it('anular y proyectar el inicio a la vez no se interbloquean', async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const ids = await scheduled();
        await start(ids.orderId, ids.technician);
        await Promise.all([annul(ids.orderId), project(ids.orderId, ['ExecutionOrderStartedV1'])]);
        await expectAnnulled(ids);
      }
    });
  });

  describe('bloquear, desbloquear por supervisión y reasignar (C4, C5, C7)', () => {
    const blocked = async () => {
      const ids = await scheduled();
      await start(ids.orderId, ids.technician);
      await block(ids.orderId, ids.technician);
      return ids;
    };
    const lastBlock = async (orderId: string) =>
      (await inTenant(() => controller.getById(orderId, supervisor, []))).lastBlock;

    it('el detalle muestra el bloqueo y, al desbloquear, su solución', async () => {
      const ids = await blocked();
      expect(await lastBlock(ids.orderId)).toEqual({
        reasonCode: 'OTHER',
        note: NOTE,
        blockedAt: expect.any(String),
        blockedBy: { id: ids.technician.sub, displayLabel: 'Técnico' },
        resolution: null,
      });
      // Una cuenta sin nombre queda con su id: el correo no sale en el bloqueo.
      await dataSource.query(`UPDATE ${q('users')} SET first_name = NULL WHERE id = $1`, [
        ids.technician.sub,
      ]);
      expect((await lastBlock(ids.orderId))?.blockedBy).toEqual({ id: ids.technician.sub });

      await expect(unblockSupervised(ids.orderId)).resolves.toMatchObject({
        status: 'IN_PROGRESS',
      });

      expect(await lastBlock(ids.orderId)).toMatchObject({
        reasonCode: 'OTHER',
        resolution: {
          resolutionCode: 'ACCESS_RESTORED',
          note: NOTE,
          // El supervisor de la prueba no tiene fila en usuarios: queda solo su id.
          resolvedBy: { id: supervisor.sub },
        },
      });
    });

    it('muestra el último ciclo, no el primero, y una reasignación no cuenta como bloqueo', async () => {
      const ids = await blocked();
      await unblockSupervised(ids.orderId);
      await inTenant(() =>
        orders.block(ids.orderId, { reasonCode: 'SITE_ACCESS' }, ids.technician, command()),
      );
      await inTenant(async () =>
        orders.assign(
          ids.orderId,
          { assigneeType: 'TECHNICIAN', assigneeId: await insertPerson(), reason: MOTIVE },
          supervisor,
          command(),
        ),
      );

      expect(await lastBlock(ids.orderId)).toMatchObject({
        reasonCode: 'SITE_ACCESS',
        note: null,
        blockedBy: { id: ids.technician.sub },
        resolution: null,
      });
    });

    it('un bloqueo anterior a la lista cerrada no expone su texto ni a una persona anonimizada', async () => {
      const ids = await blocked();
      await dataSource.query(
        `UPDATE ${q('execution_order_status_transitions')}
            SET reason = 'SINTETICO-texto-heredado', note = NULL,
                changed_by = '00000000-0000-0000-0000-000000000000'
          WHERE execution_order_id = $1 AND to_status = 'BLOCKED'`,
        [ids.orderId],
      );
      expect(await lastBlock(ids.orderId)).toMatchObject({
        reasonCode: null,
        note: null,
        blockedBy: null,
      });
    });

    it('reasignar una bloqueada mueve la visita y la deja bloqueada, con su hora de inicio', async () => {
      const ids = await blocked();
      await project(ids.orderId);
      const before = await world(ids);
      const assigneeId = await insertPerson();
      const assign = (reason?: string) =>
        inTenant(() =>
          orders.assign(
            ids.orderId,
            { assigneeType: 'TECHNICIAN', assigneeId, ...(reason ? { reason } : {}) },
            supervisor,
            command(),
          ),
        );

      expect(await rejectionOf(() => assign())).toEqual({
        status: 400,
        code: 'REASSIGN_REASON_REQUIRED',
      });
      expect(await world(ids)).toEqual(before);

      await assign(MOTIVE);
      const after = await world(ids);
      expect(after.order).toMatchObject({
        status: 'BLOCKED',
        started_at: before.order['started_at'],
        assigned_technician_id: assigneeId,
      });
      expect(after.event['assigned_user_id']).toBe(assigneeId);
      expect(after.transitions.at(-1)).toMatchObject({
        from_status: 'BLOCKED',
        to_status: 'BLOCKED',
        reason: MOTIVE,
      });
    });

    it('la nota y el motivo solo quedan en la orden: ni eventos, ni intención de auditoría, ni asientos ajenos', async () => {
      const ids = await blocked();
      await unblockSupervised(ids.orderId);
      await annul(ids.orderId);

      for (const table of [
        'execution_order_outbox_events',
        'execution_order_idempotency_records',
        'execution_order_audit_intents',
        'audit_logs',
      ]) {
        const [found] = await rows(
          `SELECT count(*)::int AS n FROM ${q(table)} t WHERE t::text LIKE '%SINTETICO-%'`,
          [],
        );
        expect([table, found!['n']]).toEqual([table, 0]);
      }
    });
  });

  it('la auditoría HTTP real guarda el recibo, sin dirección, nota ni motivo (C7, C9)', async () => {
    const ids = await scheduled();
    const written = jest.spyOn(auditService, 'log');
    const interceptor = new AuditInterceptor(auditService, {} as never, new Reflector());
    const http = async (
      name: keyof ExecutionOrdersController,
      body: unknown,
      actor: JwtPayload,
    ) => {
      const version = (await row('execution_orders', ids.orderId))['version'];
      const context = {
        getType: () => 'http',
        getClass: () => ExecutionOrdersController,
        getHandler: () => ExecutionOrdersController.prototype[name],
        switchToHttp: () => ({
          getRequest: () => ({
            method: 'POST',
            user: actor,
            params: { id: ids.orderId },
            headers: {},
            body,
            socket: {},
          }),
        }),
      } as unknown as ExecutionContext;
      const handler = controller[name] as unknown as (...args: unknown[]) => Promise<unknown>;
      return inTenant(() =>
        lastValueFrom(
          interceptor.intercept(context, {
            handle: () =>
              from(
                handler.call(
                  controller,
                  ids.orderId,
                  body,
                  actor,
                  String(version),
                  `k-${randomUUID()}`,
                ),
              ),
          }),
        ),
      );
    };
    const note = { note: NOTE };
    const receiver = await insertPerson();

    await start(ids.orderId, ids.technician);
    const responses = [
      await http('block', { reasonCode: 'OTHER', ...note }, ids.technician),
      await http('unblock', { resolutionCode: 'OTHER', ...note }, ids.technician),
      await http('block', { reasonCode: 'OTHER', ...note }, ids.technician),
      await http(
        'assign',
        { assigneeType: 'TECHNICIAN', assigneeId: receiver, reason: MOTIVE },
        supervisor,
      ),
      await http('unblockSupervised', { resolutionCode: 'OTHER', ...note }, supervisor),
      await http('annul', { reason: MOTIVE }, supervisor),
    ];
    await Promise.all(written.mock.results.map((result) => result.value as Promise<void>));
    written.mockRestore();

    for (const response of responses) {
      expect(Object.keys(response as object).sort()).toEqual(['id', 'status', 'version']);
    }
    const logs = await rows(
      `SELECT * FROM ${q('audit_logs')} WHERE entity_id = $1 AND entity_type <> 'ScheduleEvent'`,
      [ids.orderId],
    );
    // Asignar añade la suya: el recibo no dice quién tenía la orden ni quién la recibe.
    expect(logs).toHaveLength(responses.length + 1);
    expect(logs.filter((log) => log['old_value'] !== null)).toEqual([
      expect.objectContaining({
        action: 'UPDATE',
        entity_type: 'ExecutionOrders',
        user_id: supervisor.sub,
        old_value: { assignedTechnicianId: ids.technician.sub },
        new_value: expect.objectContaining({ assignedTechnicianId: receiver }),
      }),
    ]);
    expect(JSON.stringify(logs)).not.toMatch(/sintétic|SINTETICO/iu);
  });

  describe('devolver a programación (C8)', () => {
    const closed = async (result = ExecutionOrderResult.EXECUTED_WITH_OBSERVATIONS) => {
      const ids = await scheduled();
      await start(ids.orderId, ids.technician);
      // El cierre real exige plantilla y evidencias; aquí importa lo que deja: estado y evento.
      const order = await row('execution_orders', ids.orderId);
      const version = (order['version'] as number) + 1;
      await setOrder(
        ids.orderId,
        `status = 'COMPLETED_WITH_OBSERVATIONS', result = '${result}', version = ${version}, closed_at = NOW()`,
      );
      await dataSource.query(
        `INSERT INTO ${q('execution_order_outbox_events')}
          (tenant_id, event_id, aggregate_id, aggregate_version, event_type, payload, correlation_id, occurred_at)
         VALUES ($1, $2, $3, $4, 'ExecutionOrderClosedV1', $5, $6, NOW())`,
        [
          tenantId,
          randomUUID(),
          ids.orderId,
          version,
          JSON.stringify({ executionOrderId: ids.orderId, result }),
          randomUUID(),
        ],
      );
      return ids;
    };

    it.each([
      ExecutionOrderResult.EXECUTED_WITH_OBSERVATIONS,
      ExecutionOrderResult.REQUIRES_FOLLOW_UP,
    ])('%s: de la orden cerrada a una visita y una orden nuevas', async (result) => {
      const ids = await closed(result);
      // Antes de proyectar el cierre la solicitud no está cerrada; el plazo del historial sí se amplía.
      expect(await allowedActions(ids.orderId)).toEqual(['EXTEND_RETENTION']);
      expect(await rejectionOf(() => giveBack(ids.orderId))).toEqual({
        status: 409,
        code: 'FOLLOW_UP_NOT_ALLOWED',
      });

      await project(ids.orderId);
      expect(await allowedActions(ids.orderId)).toEqual(['CREATE_FOLLOW_UP', 'EXTEND_RETENTION']);
      const receipt = await giveBack(ids.orderId);
      expect(receipt.status).toBe('ACCEPTED');
      // Con la devolución en curso ni se ofrece ni se repite.
      expect(await allowedActions(ids.orderId)).toEqual(['EXTEND_RETENTION']);
      expect(await rejectionOf(() => giveBack(ids.orderId))).toMatchObject({ status: 409 });

      await project(ids.orderId);
      expect(await row('visit_requests', ids.requestId)).toMatchObject({
        status: VisitRequestStatus.REQUIRES_RESCHEDULE,
      });
      expect(await allowedActions(ids.orderId)).toEqual(['EXTEND_RETENTION']);

      const again = await schedule(ids.requestId, ids.technician.sub);
      expect(again['status']).toBe(VisitRequestStatus.SCHEDULED);
      expect(again['execution_order_id']).not.toBe(ids.orderId);
      const fresh = await row('execution_orders', again['execution_order_id']);
      expect(fresh).toMatchObject({ status: 'ASSIGNED', visit_request_id: ids.requestId });

      // Ya reagendada: la solicitud apunta a la orden nueva y la vieja no la puede devolver.
      expect(await allowedActions(ids.orderId)).toEqual(['EXTEND_RETENTION']);
      expect(await rejectionOf(() => giveBack(ids.orderId))).toMatchObject({
        code: 'FOLLOW_UP_NOT_ALLOWED',
      });
    });

    it('dos devoluciones simultáneas: una sola pasa', async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const ids = await closed();
        await project(ids.orderId);
        const results = await Promise.allSettled([giveBack(ids.orderId), giveBack(ids.orderId)]);
        expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
        const events = (await outboxOf(ids.orderId)).filter(
          (event) => event['event_type'] === 'ExecutionOrderFollowUpRequiredV1',
        );
        expect(events).toHaveLength(1);
      }
    });

    it('la misma clave devuelve el mismo recibo', async () => {
      const ids = await closed();
      await project(ids.orderId);
      const context = command();
      const first = await giveBack(ids.orderId, supervisor, context);
      expect(await giveBack(ids.orderId, supervisor, context)).toEqual(first);
    });

    it('una orden despachada sin solicitud no se puede devolver', async () => {
      const ids = await closed();
      await project(ids.orderId);
      await dataSource.query(
        `UPDATE ${q('visit_requests')} SET execution_order_id = NULL WHERE id = $1`,
        [ids.requestId],
      );
      expect(await allowedActions(ids.orderId)).toEqual(['EXTEND_RETENTION']);
      expect(await rejectionOf(() => giveBack(ids.orderId))).toMatchObject({ status: 409 });
    });
  });

  describe('alcance, repetición y versión', () => {
    const prepare = {
      annul: async () => scheduled(),
      unblockSupervised: async () => {
        const ids = await scheduled();
        await start(ids.orderId, ids.technician);
        await block(ids.orderId, ids.technician);
        return ids;
      },
    };
    const run = { annul, unblockSupervised };
    const assign = async (
      orderId: string,
      actor = supervisor,
      context = command(),
      tenant = tenantId,
    ) => {
      const assigneeId = await insertPerson();
      return inTenant(
        () => orders.assign(orderId, { assigneeType: 'TECHNICIAN', assigneeId }, actor, context),
        tenant,
      );
    };

    it.each([
      ['annul', prepare.annul, annul],
      ['unblockSupervised', prepare.unblockSupervised, unblockSupervised],
      ['assign', scheduled, assign],
    ] as const)(
      '%s: otra sede, orden sin sede y otra empresa responden 404 y no cambian nada',
      async (_name, arrange, act) => {
        const ids = await arrange();
        const before = await world(ids);
        const notFound = { status: 404, code: undefined };

        expect(await rejectionOf(() => act(ids.orderId, otherSiteSupervisor))).toEqual(notFound);
        expect(
          await rejectionOf(() => act(ids.orderId, supervisor, command(), randomUUID())),
        ).toEqual(notFound);
        expect(await world(ids)).toEqual(before);

        await setOrder(ids.orderId, 'organization_site_id = NULL');
        expect(await rejectionOf(() => act(ids.orderId))).toEqual(notFound);
      },
    );

    it.each(['annul', 'unblockSupervised'] as const)(
      '%s: la misma clave aplica una sola vez y una versión vieja da 409',
      async (name) => {
        const ids = await prepare[name]();
        const version = (await row('execution_orders', ids.orderId))['version'] as number;
        expect(
          await rejectionOf(() => run[name](ids.orderId, supervisor, command(version - 1))),
        ).toEqual({ status: 409, code: 'VERSION_CONFLICT' });

        const context = command(version);
        const first = await run[name](ids.orderId, supervisor, context);
        const after = await world(ids);
        const second = await run[name](ids.orderId, supervisor, context);

        expect(second).toMatchObject({ status: first.status, version: first.version });
        expect(await world(ids)).toEqual(after);
      },
    );

    it('las acciones ofrecidas siguen la sede (C1)', async () => {
      const ids = await prepare.unblockSupervised();
      expect(await allowedActions(ids.orderId)).toEqual([
        'UNBLOCK_SUPERVISED',
        'REASSIGN',
        'ANNUL',
      ]);
      expect(await allowedActions(ids.orderId, otherSiteSupervisor)).toEqual([]);
      await setOrder(ids.orderId, 'organization_site_id = NULL');
      expect(await allowedActions(ids.orderId)).toEqual([]);
    });
  });
});
