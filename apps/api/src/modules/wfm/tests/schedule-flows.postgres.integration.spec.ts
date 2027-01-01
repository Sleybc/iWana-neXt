import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  dataSourceOptions,
  ExecutionOrder,
  ExecutionOrderAuditIntent,
  ExecutionOrderIdempotencyRecord,
  ExecutionOrderOutboxEvent,
  ExecutionOrderStatusTransition,
  ExecutionOrderTemplate,
  ExecutionOrderTemplateRequirement,
  ExecutionOrderTemplateVersion,
  NonRealizationCause,
  OrganizationBusinessHoursException,
  OrganizationCompanyBusinessHours,
  resolveMigrationDbCredentials,
  runInTenantSchema,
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
  ExecutionOrderStatus,
  RESCHEDULE_VISIT_ERROR_CODE,
  ScheduleEventStatus,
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
import { ExecutionOrderReliabilityService } from '../../tasks/services/execution-order-reliability.service';
import { ExecutionOrderTemplatesService } from '../../tasks/services/execution-order-templates.service';
import { ExecutionOrdersService } from '../../tasks/services/execution-orders.service';
import { UsersService } from '../../users/users.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import {
  DEFAULT_NON_REALIZATION_CAUSES,
  NonRealizationCausesService,
} from '../services/non-realization-causes.service';
import { FieldServiceWorkAdapter } from '../ports/field-service-work.adapter';
import { WfmInstallationVisitReadAdapter } from '../ports/wfm-installation-visit-read.adapter';
import { SiteBusinessHoursReadAdapter } from '../../organization/ports/site-business-hours-read.adapter';
import { OperatingWindowResolverService } from '../services/operating-window-resolver.service';
import { ScheduleRecommendationsService } from '../services/schedule-recommendations.service';
import { ScheduleConflictService } from '../services/schedule-conflict.service';
import { ScheduleEventAssignmentService } from '../services/schedule-event-assignment.service';
import { ScheduleEventsService } from '../services/schedule-events.service';
import { VisitRequestsService } from '../services/visit-requests.service';
import { WorkOrdersService } from '../services/work-orders.service';
import { permissionsFor } from '../../access-control/tests/role-permissions';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;
const schemaName = ephemeralSchemaName('tenant_wfm_flow_');
const tenantId = randomUUID();
const otherSchemaName = ephemeralSchemaName('tenant_wfm_flow_other_');
/** Rondas de las pruebas de carrera: la ventana es de milisegundos y una sola podría pasar por suerte. */
const ROUNDS = 4;

const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;

/**
 * Reagendar, asignar desde la orden, editar y cancelar, con orden vinculada, sobre PostgreSQL real
 * (encargo del coordinador 2026-12-17): estados, rechazos de la orden sin cambios, repetición,
 * historial, personas no elegibles en los cinco caminos y cruces con cancelar sin interbloqueo.
 */
describeWithDb('WFM — reagendar, asignar y editar con orden vinculada (PostgreSQL real)', () => {
  let dataSource: DataSource;
  let visitRequests: VisitRequestsService;
  let ticketVisits: FieldServiceWorkAdapter;
  let scheduleEvents: ScheduleEventsService;
  let operatingWindows: OperatingWindowResolverService;
  let executionOrders: ExecutionOrdersService;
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
    TenantContext.run({ tenantId, schemaName, tenantSlug: 'wfm-flow-it' }, operation);

  const insertVisitRequest = async (originRef: string | null = null) => {
    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO ${q('visit_requests')}
        (id, tenant_id, status, origin_context, origin_label, work_type, priority, title, address,
         municipality, expediente_id, requested_by_user_id, origin_ref)
       VALUES ($1, $2, $3, $4, 'Oportunidad sintética', $5, $6, 'Soporte sintético',
               'Dirección sintética', 'Soacha', $7, $8, $9)`,
      [
        id,
        tenantId,
        VisitRequestStatus.READY_TO_SCHEDULE,
        WorkOrderSourceContext.CRM,
        WfmWorkType.SUPPORT,
        WorkOrderPriority.NORMAL,
        expedienteId,
        actor.sub,
        originRef,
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

  let dayCounter = 0;
  /** Un día distinto por prueba: ninguna comparte hueco con otra. */
  const nextDay = () => {
    dayCounter += 1;
    return `2098-${String(1 + Math.floor((dayCounter - 1) / 28)).padStart(2, '0')}-${String(1 + ((dayCounter - 1) % 28)).padStart(2, '0')}`;
  };
  const range = (day: string, hour: number) => ({
    scheduledStartAt: `${day}T${String(hour).padStart(2, '0')}:00:00.000Z`,
    scheduledEndAt: `${day}T${String(hour + 1).padStart(2, '0')}:00:00.000Z`,
  });

  /** Persona en el esquema del tenant (o en otro esquema, para probar «otra empresa»). */
  const insertPerson = async (
    status: UserStatus = UserStatus.ACTIVE,
    role: UserRole = UserRole.TECHNICIAN,
    inSchema: string = schemaName,
  ) => {
    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO ${quote(inSchema)}.users
        (id, email, email_hmac, password_hash, role, status, tenant_id, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NULL)`,
      [
        id,
        `p-${id.slice(0, 8)}@example.invalid`,
        id.replaceAll('-', '').padEnd(64, '0'),
        'x'.repeat(60),
        role,
        status,
        tenantId,
      ],
    );
    return id;
  };

  const eventRow = async (id: string) =>
    (
      (await dataSource.query(`SELECT * FROM ${q('schedule_events')} WHERE id = $1`, [
        id,
      ])) as Array<Record<string, unknown>>
    )[0]!;
  const orderOf = async (eventId: string) =>
    (
      (await dataSource.query(
        `SELECT * FROM ${q('execution_orders')} WHERE schedule_event_id = $1`,
        [eventId],
      )) as Array<Record<string, unknown>>
    )[0]!;
  const orderById = async (orderId: unknown) =>
    (
      (await dataSource.query(`SELECT * FROM ${q('execution_orders')} WHERE id = $1`, [
        orderId,
      ])) as Array<Record<string, unknown>>
    )[0]!;
  const logsOf = async (eventId: string) =>
    (await dataSource.query(
      `SELECT * FROM ${q('schedule_reschedule_logs')} WHERE schedule_event_id = $1 ORDER BY created_at DESC, id DESC`,
      [eventId],
    )) as Array<Record<string, unknown>>;
  const iso = (value: unknown) => (value as Date).toISOString();

  /** Visita nueva con su orden vinculada. */
  const newEvent = async (person: string, day: string, hour: number, type = WfmWorkType.SUPPORT) =>
    (
      await inTenant(() =>
        scheduleEvents.create(
          { type, title: 'Visita sintética', ...range(day, hour), assignedUserId: person },
          actor,
          [...permissionsFor(actor)],
        ),
      )
    ).id;

  const rescheduleBody = async (
    eventId: string,
    day: string,
    hour: number,
    extra: Record<string, unknown> = {},
  ) => ({
    ...range(day, hour),
    reason: 'Cambio sintético',
    expectedUpdatedAt: await updatedAtOf(eventId),
    ...extra,
  });
  const doReschedule = async (eventId: string, body: Record<string, unknown>) =>
    inTenant(() => scheduleEvents.reschedule(eventId, body as never, actor));

  /** Captura el rechazo y devuelve su respuesta `{ code, message, details? }`. */
  const rejectionOf = async (operation: () => Promise<unknown>) => {
    const error = (await operation().then(
      () => null,
      (e: unknown) => e,
    )) as { getResponse?: () => unknown; driverError?: { code?: string } } | null;
    if (error === null) throw new Error('Se esperaba un rechazo y la operación se guardó.');
    return (error.getResponse?.() ?? { error }) as {
      code?: string;
      message?: string;
      details?: Record<string, unknown>;
    };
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
      // Las de `@iwana/db`, como en la API: una entidad sin registrar allí debe fallar también aquí.
      entities: [
        ...Object.values(dataSourceOptions.entities ?? {}),
        AuditLog,
        ConsentRecord,
        ContactAttempt,
        CoverageCheck,
        ExecutionOrder,
        ExecutionOrderAuditIntent,
        ExecutionOrderIdempotencyRecord,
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
       VALUES ($1, 'WFM flujos sintético', $2, $3, 'ACTIVE', 'wfm-flow@example.invalid')`,
      [tenantId, `wfm-flow-${tenantId.slice(0, 8)}`, schemaName],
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
      [expedienteId, tenantId, actor.sub],
    );

    // Otra empresa: su propio esquema, con una persona que en este tenant no existe.
    await dataSource.query(`CREATE SCHEMA ${quote(otherSchemaName)}`);
    await dataSource.query(
      `CREATE TABLE ${quote(otherSchemaName)}.users (LIKE ${q('users')} INCLUDING DEFAULTS)`,
    );

    const tenantSettings = { getTimezone: async () => 'America/Bogota' } as never;
    const none = undefined as never;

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
    operatingWindows = windows;
    const conflicts = new ScheduleConflictService(dataSource);
    const workOrders = new WorkOrdersService(dataSource);
    const assignment = new ScheduleEventAssignmentService(
      conflicts,
      windows,
      tenantSettings,
      audit,
      users,
    );
    executionOrders = new ExecutionOrdersService(
      dataSource,
      undefined,
      undefined,
      undefined,
      new ExecutionOrderReliabilityService({
        getOrThrow: () => 'flows-integration-secret',
      } as never),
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
    // Estas pruebas usan oportunidades mínimas; la regla de CRM se prueba en el pool y en CRM.
    const installationRules = { assertCanScheduleInstallation: async () => undefined } as never;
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
      installationRules,
      executionOrders,
    );
    ticketVisits = new FieldServiceWorkAdapter(audit, executionOrders);
    scheduleEvents = new ScheduleEventsService(
      dataSource,
      tenantSettings,
      windows,
      conflicts,
      workOrders,
      none,
      audit,
      executionOrders,
      users,
      installationRules,
    );
  }, 180_000);

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS ${quote(schemaName)} CASCADE`);
      await dataSource.query(`DROP SCHEMA IF EXISTS ${quote(otherSchemaName)} CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  const E = RESCHEDULE_VISIT_ERROR_CODE;

  describe('causas de no realización', () => {
    it('lecturas simultáneas con el catálogo vacío siembran una sola vez y todas lo ven completo', async () => {
      const causes = new NonRealizationCausesService(dataSource);
      const expected = DEFAULT_NON_REALIZATION_CAUSES.map((cause) => cause.code).sort();

      for (let round = 0; round < ROUNDS; round += 1) {
        await dataSource.query(`DELETE FROM ${q('non_realization_causes')}`);
        const lists = await Promise.all(
          Array.from({ length: 5 }, () => inTenant(() => causes.listActive())),
        );
        for (const list of lists) {
          expect(list.map((cause) => cause.code).sort()).toEqual(expected);
        }
      }

      const evidence = (await inTenant(() => causes.listActive())).filter(
        (cause) => cause.requiresEvidence,
      );
      expect(evidence.map((cause) => cause.code)).toEqual([
        'ACCESO_DENEGADO',
        'CLIENTE_AUSENTE',
        'DIRECCION_INCORRECTA',
      ]);
    });
  });

  describe('reagendar con PostgreSQL real', () => {
    it('con orden vinculada, horario y técnico cambian juntos', async () => {
      const day = nextDay();
      const [from, to] = [await insertPerson(), await insertPerson()];
      const eventId = await newEvent(from, day, 9);

      await doReschedule(eventId, await rescheduleBody(eventId, day, 14, { assignedUserId: to }));

      const event = await eventRow(eventId);
      const order = await orderOf(eventId);
      expect(event['assigned_user_id']).toBe(to);
      expect(iso(event['scheduled_start_at'])).toBe(range(day, 14).scheduledStartAt);
      expect(order['assigned_technician_id']).toBe(to);
      expect(iso(order['planned_window_start_at'])).toBe(range(day, 14).scheduledStartAt);
      expect(iso(order['planned_window_end_at'])).toBe(range(day, 14).scheduledEndAt);
      // Reagendar conserva el estado: la visita nueva nace en borrador y sigue ahí.
      expect(event['status']).toBe(ScheduleEventStatus.DRAFT);
    });

    it.each([
      [ExecutionOrderStatus.IN_PROGRESS, E.EXECUTION_ORDER_IN_EXECUTION],
      [ExecutionOrderStatus.COMPLETED, E.TERMINAL_EXECUTION_ORDER],
      ['ANULADA', E.EXECUTION_ORDER_ANNULLED],
    ])(
      'si la orden %s rechaza, no cambia nada y llega su código',
      async (orderState, expectedCode) => {
        const day = nextDay();
        const [from, to] = [await insertPerson(), await insertPerson()];
        const eventId = await newEvent(from, day, 9);
        await dataSource.query(
          orderState === 'ANULADA'
            ? `UPDATE ${q('execution_orders')} SET status = 'CANCELLED', is_annulled = true WHERE schedule_event_id = $1`
            : `UPDATE ${q('execution_orders')} SET status = '${orderState}' WHERE schedule_event_id = $1`,
          [eventId],
        );
        const [eventBefore, orderBefore, logsBefore] = [
          await eventRow(eventId),
          await orderOf(eventId),
          (await logsOf(eventId)).length,
        ];

        const body = await rescheduleBody(eventId, day, 14, { assignedUserId: to });
        expect((await rejectionOf(() => doReschedule(eventId, body))).code).toBe(expectedCode);

        expect(await eventRow(eventId)).toEqual(eventBefore);
        expect(await orderOf(eventId)).toEqual(orderBefore);
        expect((await logsOf(eventId)).length).toBe(logsBefore);
      },
    );

    it.each([
      ScheduleEventStatus.EXPIRED,
      ScheduleEventStatus.EN_ROUTE,
      ScheduleEventStatus.IN_PROGRESS,
    ])('una visita %s se rechaza con su estado', async (status) => {
      const day = nextDay();
      const eventId = await newEvent(await insertPerson(), day, 9);
      await dataSource.query(`UPDATE ${q('schedule_events')} SET status = $2 WHERE id = $1`, [
        eventId,
        status,
      ]);

      const rejection = await rejectionOf(async () =>
        doReschedule(eventId, await rescheduleBody(eventId, day, 14)),
      );

      expect(rejection).toMatchObject({
        code: E.SCHEDULE_EVENT_NOT_RESCHEDULABLE,
        details: { status },
      });
      expect((await logsOf(eventId)).length).toBe(0);
    });

    it('la heredada RESCHEDULED pasa a SCHEDULED y la orden la sigue', async () => {
      const day = nextDay();
      const eventId = await newEvent(await insertPerson(), day, 9);
      await dataSource.query(
        `UPDATE ${q('schedule_events')} SET status = 'RESCHEDULED' WHERE id = $1`,
        [eventId],
      );

      await doReschedule(eventId, await rescheduleBody(eventId, day, 14));

      expect((await eventRow(eventId))['status']).toBe(ScheduleEventStatus.SCHEDULED);
      expect(iso((await orderOf(eventId))['planned_window_start_at'])).toBe(
        range(day, 14).scheduledStartAt,
      );
    });

    it('la repetición exacta deja un solo registro y devuelve lo mismo', async () => {
      const day = nextDay();
      const eventId = await newEvent(await insertPerson(), day, 9);
      const body = await rescheduleBody(eventId, day, 14);

      const first = await doReschedule(eventId, body);
      const second = await doReschedule(eventId, body);

      expect((await logsOf(eventId)).length).toBe(1);
      expect(second.updatedAt.toISOString()).toBe(first.updatedAt.toISOString());
      expect(second.scheduledStartAt.toISOString()).toBe(first.scheduledStartAt.toISOString());
    });

    it('un expectedUpdatedAt viejo rechaza y devuelve la visita vigente', async () => {
      const day = nextDay();
      const person = await insertPerson();
      const eventId = await newEvent(person, day, 9);
      const stale = await rescheduleBody(eventId, day, 14);
      await inTenant(() => scheduleEvents.update(eventId, { title: 'Otro título' }, actor));
      const current = await eventRow(eventId);

      const rejection = await rejectionOf(() => doReschedule(eventId, stale));

      expect(rejection.code).toBe(E.SCHEDULE_EVENT_CHANGED);
      expect(rejection.details).toMatchObject({
        assignedUserId: person,
        status: ScheduleEventStatus.DRAFT,
        updatedAt: iso(current['updated_at']),
      });
    });

    it('tras reagendar, la franja nueva bloquea a la persona y la anterior queda libre', async () => {
      const day = nextDay();
      const person = await insertPerson();
      const eventId = await newEvent(person, day, 9);
      await doReschedule(eventId, await rescheduleBody(eventId, day, 14));

      await expect(newEvent(person, day, 14)).rejects.toThrow(/ya tiene un evento activo/u);
      await expect(newEvent(person, day, 9)).resolves.toBeDefined();
    });

    it('el historial trae el responsable anterior y el nuevo, de lo más reciente a lo más antiguo', async () => {
      const day = nextDay();
      const [first, second] = [await insertPerson(), await insertPerson()];
      const eventId = await newEvent(first, day, 9);
      await doReschedule(
        eventId,
        await rescheduleBody(eventId, day, 12, { assignedUserId: second }),
      );
      await doReschedule(eventId, await rescheduleBody(eventId, day, 15, { reason: 'Otra vez' }));

      const history = await inTenant(() =>
        scheduleEvents.listReschedules(eventId, actor, [AccessPermissionKey.WFM_DISPATCH_READ]),
      );

      expect(history).toHaveLength(2);
      expect(history[0]).toMatchObject({
        reason: 'Otra vez',
        fromAssignedUserId: second,
        toAssignedUserId: second,
      });
      expect(history[1]).toMatchObject({
        fromAssignedUserId: first,
        toAssignedUserId: second,
        changedBy: actor.sub,
      });
    });
  });

  describe('asignar desde la orden con PostgreSQL real', () => {
    const assign = (
      orderId: string,
      assigneeId: string,
      context?: { idempotencyKey: string; correlationId: string },
    ) =>
      inTenant(() =>
        executionOrders.assign(orderId, { assigneeType: 'TECHNICIAN', assigneeId }, actor, context),
      );

    it('mueve la visita en la misma transacción', async () => {
      const day = nextDay();
      const [from, to] = [await insertPerson(), await insertPerson()];
      const eventId = await newEvent(from, day, 9);
      const order = await orderOf(eventId);

      await assign(order['id'] as string, to);

      expect((await eventRow(eventId))['assigned_user_id']).toBe(to);
      expect((await orderOf(eventId))['assigned_technician_id']).toBe(to);
    });

    it('un choque revierte las dos y no filtra la otra visita', async () => {
      const day = nextDay();
      const [from, busy] = [await insertPerson(), await insertPerson()];
      const eventId = await newEvent(from, day, 9);
      await newEvent(busy, day, 9);
      const order = await orderOf(eventId);
      const [eventBefore, orderBefore] = [await eventRow(eventId), order];

      const rejection = await rejectionOf(() => assign(order['id'] as string, busy));

      expect(rejection.code).toBe(E.SCHEDULE_EVENT_CONFLICT);
      expect(rejection.details).toBeUndefined();
      expect(await eventRow(eventId)).toEqual(eventBefore);
      expect(await orderOf(eventId)).toEqual(orderBefore);
    });

    it('una orden sin visita se asigna sin tocar agenda', async () => {
      const day = nextDay();
      const [from, to] = [await insertPerson(), await insertPerson()];
      const eventId = await newEvent(from, day, 9);
      const order = await orderOf(eventId);
      await dataSource.query(
        `UPDATE ${q('execution_orders')} SET schedule_event_id = NULL WHERE id = $1`,
        [order['id']],
      );

      await assign(order['id'] as string, to);

      expect((await eventRow(eventId))['assigned_user_id']).toBe(from);
      const reloaded = (await dataSource.query(
        `SELECT assigned_technician_id FROM ${q('execution_orders')} WHERE id = $1`,
        [order['id']],
      )) as Array<Record<string, unknown>>;
      expect(reloaded[0]!['assigned_technician_id']).toBe(to);
    });

    it.each([ScheduleEventStatus.COMPLETED, ScheduleEventStatus.EXPIRED])(
      'una visita %s no se mueve ni se reactiva, y la orden sí cambia',
      async (status) => {
        const day = nextDay();
        const [from, to] = [await insertPerson(), await insertPerson()];
        const eventId = await newEvent(from, day, 9);
        await dataSource.query(`UPDATE ${q('schedule_events')} SET status = $2 WHERE id = $1`, [
          eventId,
          status,
        ]);
        const order = await orderOf(eventId);

        await assign(order['id'] as string, to);

        const event = await eventRow(eventId);
        expect(event['assigned_user_id']).toBe(from);
        expect(event['status']).toBe(status);
        expect((await orderOf(eventId))['assigned_technician_id']).toBe(to);
      },
    );

    it('la misma persona no falla por un cruce previo', async () => {
      const day = nextDay();
      const person = await insertPerson();
      const eventId = await newEvent(person, day, 9);
      const order = await orderOf(eventId);
      // Cruce heredado: otra visita de la misma persona a la misma hora, insertada por debajo de las reglas.
      await dataSource.query(
        `INSERT INTO ${q('schedule_events')}
          (id, tenant_id, type, status, title, scheduled_start_at, scheduled_end_at, assigned_user_id, created_by)
         VALUES ($1, $2, 'SUPPORT', 'SCHEDULED', 'Cruce heredado', $3, $4, $5, $5)`,
        [
          randomUUID(),
          tenantId,
          range(day, 9).scheduledStartAt,
          range(day, 9).scheduledEndAt,
          person,
        ],
      );

      await expect(assign(order['id'] as string, person)).resolves.toBeDefined();
    });

    it('repetir con la misma llave de idempotencia aplica una sola vez', async () => {
      const day = nextDay();
      const [from, to] = [await insertPerson(), await insertPerson()];
      const eventId = await newEvent(from, day, 9);
      const order = await orderOf(eventId);
      const context = { idempotencyKey: `llave-${randomUUID()}`, correlationId: randomUUID() };

      const first = await assign(order['id'] as string, to, context);
      const second = await assign(order['id'] as string, to, context);

      expect(second.version).toBe(first.version);
      expect((await orderOf(eventId))['version']).toBe(first.version);
      expect((await eventRow(eventId))['assigned_user_id']).toBe(to);
    });
  });

  describe('editar el evento (PATCH) con orden vinculada', () => {
    it('propaga horario y persona a la orden en la misma transacción', async () => {
      const day = nextDay();
      const [from, to] = [await insertPerson(), await insertPerson()];
      const eventId = await newEvent(from, day, 9);

      await inTenant(() =>
        scheduleEvents.update(eventId, { assignedUserId: to, ...range(day, 14) }, actor),
      );

      const order = await orderOf(eventId);
      expect(order['assigned_technician_id']).toBe(to);
      expect(iso(order['planned_window_start_at'])).toBe(range(day, 14).scheduledStartAt);
    });

    it('editar solo la hora no devuelve la orden al técnico de la visita ni lo valida', async () => {
      const day = nextDay();
      const [t1, t2] = [await insertPerson(), await insertPerson()];
      const eventId = await newEvent(t1, day, 9);
      const order = await orderOf(eventId);
      // La orden pasó a T2 (la visita sigue con T1, vencida/cerrada para el movimiento) y T1 quedó inactivo.
      await dataSource.query(
        `UPDATE ${q('execution_orders')} SET assigned_technician_id = $2 WHERE id = $1`,
        [order['id'], t2],
      );
      await dataSource.query(`UPDATE ${q('users')} SET status = 'INACTIVE' WHERE id = $1`, [t1]);

      await inTenant(() => scheduleEvents.update(eventId, range(day, 14), actor));

      const after = await orderOf(eventId);
      expect(after['assigned_technician_id']).toBe(t2);
      expect(iso(after['planned_window_start_at'])).toBe(range(day, 14).scheduledStartAt);
      expect((await eventRow(eventId))['assigned_user_id']).toBe(t1);
    });

    it('si la orden rechaza, la visita no cambia', async () => {
      const day = nextDay();
      const [from, to] = [await insertPerson(), await insertPerson()];
      const eventId = await newEvent(from, day, 9);
      await dataSource.query(
        `UPDATE ${q('execution_orders')} SET status = 'IN_PROGRESS' WHERE schedule_event_id = $1`,
        [eventId],
      );
      const before = await eventRow(eventId);

      const rejection = await rejectionOf(() =>
        inTenant(() =>
          scheduleEvents.update(eventId, { assignedUserId: to, ...range(day, 14) }, actor),
        ),
      );

      expect(rejection.code).toBe(E.EXECUTION_ORDER_IN_EXECUTION);
      expect(await eventRow(eventId)).toEqual(before);
    });

    it('cambiar de sede una visita con orden se rechaza sin tocar nada; reenviar la misma no es cambio', async () => {
      const day = nextDay();
      const eventId = await newEvent(await insertPerson(), day, 9);
      const siteId = randomUUID();
      await dataSource.query(
        `UPDATE ${q('schedule_events')} SET organization_site_id = $2 WHERE id = $1`,
        [eventId, siteId],
      );
      const before = await eventRow(eventId);

      for (const next of [randomUUID(), null]) {
        const rejection = await rejectionOf(() =>
          inTenant(() => scheduleEvents.update(eventId, { organizationSiteId: next }, actor)),
        );
        expect(rejection.code).toBe(E.EXECUTION_ORDER_SITE_MISMATCH);
        expect(await eventRow(eventId)).toEqual(before);
      }
      await expect(
        inTenant(() => scheduleEvents.update(eventId, { organizationSiteId: siteId }, actor)),
      ).resolves.toBeDefined();
    });
  });

  describe('visita con sede y su horario', () => {
    const ownHours = randomUUID();
    const withoutHours = randomUUID();
    // Lunes: la sede abre de 08:00 a 10:00 y la empresa, desde su alta, de 07:00 a 18:00.
    const [monday, tuesday, wednesday] = ['2099-01-05', '2099-01-06', '2099-01-07'];
    const [companyClosure, siteClosure] = ['2099-01-12', '2099-01-19'];
    /** 08:00 en Bogotá: cabe en los dos horarios. */
    const INSIDE = 13;
    /** 15:00 en Bogotá: cabe en el de la empresa y no en el de la sede. */
    const OUTSIDE = 20;

    beforeAll(async () => {
      await dataSource.query(
        `INSERT INTO ${q('organization_site_business_hours')}
          (tenant_id, site_id, weekday, is_open, opens_at, closes_at)
         VALUES ($1, $2, 'MONDAY', true, '08:00', '10:00'), ($1, $2, 'TUESDAY', false, NULL, NULL)`,
        [tenantId, ownHours],
      );
      await dataSource.query(
        `INSERT INTO ${q('organization_business_hours_exceptions')}
          (tenant_id, organization_site_id, exception_date, name)
         VALUES ($1, NULL, $2, 'Cierre de empresa'), ($1, $3, $4, 'Cierre de sede')`,
        [tenantId, companyClosure, ownHours, siteClosure],
      );
    });

    const resolveFor = (organizationSiteId: string, dateLocal: string) =>
      inTenant(() =>
        operatingWindows.resolve({
          tenantId,
          organizationSiteId,
          dateLocal,
          timezone: 'America/Bogota',
        }),
      );
    const install = async (organizationSiteId: string, day: string, utcHour: number) => {
      const assignedUserId = await insertPerson();
      return inTenant(() =>
        scheduleEvents.create(
          {
            type: WfmWorkType.INSTALLATION,
            title: 'Visita sintética',
            ...range(day, utcHour),
            assignedUserId,
            organizationSiteId,
          },
          actor,
          [...permissionsFor(actor)],
        ),
      );
    };
    const closed = { status: 'CLOSED', startTime: null, endTime: null };

    it('con horario propio rige el de la sede, también el día cerrado y el que le falta', async () => {
      expect(await resolveFor(ownHours, monday)).toEqual({
        status: 'OPEN',
        source: 'SITE_HOURS',
        startTime: '08:00:00',
        endTime: '10:00:00',
        reason: null,
      });
      for (const day of [tuesday, wednesday]) {
        expect(await resolveFor(ownHours, day)).toMatchObject({ ...closed, source: 'SITE_HOURS' });
      }
    });

    it('sin horario propio rige el de la empresa', async () => {
      expect(await resolveFor(withoutHours, tuesday)).toEqual({
        status: 'OPEN',
        source: 'COMPANY_HOURS',
        startTime: '07:00:00',
        endTime: '18:00:00',
        reason: null,
      });
      expect((await install(withoutHours, monday, OUTSIDE)).organizationSiteId).toBe(withoutHours);
    });

    it('un cierre manda sobre los dos horarios', async () => {
      for (const site of [ownHours, withoutHours]) {
        expect(await resolveFor(site, companyClosure)).toMatchObject({
          ...closed,
          source: 'HOLIDAY_BLACKOUT',
          reason: 'Cierre de empresa',
        });
      }
      expect(await resolveFor(ownHours, siteClosure)).toMatchObject({
        ...closed,
        source: 'HOLIDAY_BLACKOUT',
        reason: 'Cierre de sede',
      });
      expect((await resolveFor(withoutHours, siteClosure)).source).toBe('COMPANY_HOURS');
    });

    it('crear, agendar solicitud, reagendar y asignar desde la orden aplican el horario de la sede', async () => {
      expect((await install(ownHours, monday, INSIDE)).organizationSiteId).toBe(ownHours);
      const outside = /horario operativo configurado/u;
      expect((await rejectionOf(() => install(ownHours, monday, OUTSIDE))).message).toMatch(
        outside,
      );

      const requestId = await insertVisitRequest();
      await dataSource.query(`UPDATE ${q('visit_requests')} SET work_type = $2 WHERE id = $1`, [
        requestId,
        WfmWorkType.INSTALLATION,
      ]);
      const schedule = async (hour: number) => {
        const assignedUserId = await insertPerson();
        return inTenant(() =>
          visitRequests.scheduleVisitRequest(
            requestId,
            { assignedUserId, organizationSiteId: ownHours, ...range(monday, hour) },
            actor,
            permissions,
          ),
        );
      };
      expect((await rejectionOf(() => schedule(OUTSIDE))).message).toMatch(outside);
      await expect(schedule(INSIDE)).resolves.toBeDefined();

      const eventId = await newEvent(
        await insertPerson(),
        monday,
        OUTSIDE,
        WfmWorkType.INSTALLATION,
      );
      await dataSource.query(
        `UPDATE ${q('schedule_events')} SET organization_site_id = $2 WHERE id = $1`,
        [eventId, ownHours],
      );
      const order = await orderOf(eventId);
      const assigneeId = await insertPerson();
      const assign = () =>
        inTenant(() =>
          executionOrders.assign(
            order['id'] as string,
            { assigneeType: 'TECHNICIAN', assigneeId },
            actor,
          ),
        );
      expect((await rejectionOf(assign)).code).toBe(E.INSTALLATION_OUTSIDE_WINDOW);
      const moveTo = async (hour: number) =>
        doReschedule(eventId, await rescheduleBody(eventId, monday, hour));
      expect(await rejectionOf(() => moveTo(OUTSIDE + 1))).toMatchObject({
        code: E.INSTALLATION_OUTSIDE_WINDOW,
        details: { window: { startTime: '08:00:00', endTime: '10:00:00' } },
      });
      await expect(moveTo(INSIDE)).resolves.toBeDefined();
      await expect(assign()).resolves.toBeDefined();
    });

    it('las horas recomendadas caben en el horario de la sede', async () => {
      const recommendations = new ScheduleRecommendationsService(
        dataSource,
        { getTimezone: async () => 'America/Bogota' } as never,
        operatingWindows,
      );
      const candidate = await insertPerson();
      const startsFor = async (organizationSiteId: string) =>
        (
          await inTenant(() =>
            recommendations.recommend({
              workType: WfmWorkType.INSTALLATION,
              durationMinutes: 60,
              windowStartAt: `${monday}T05:00:00.000Z`,
              windowEndAt: `${wednesday}T05:00:00.000Z`,
              candidateUserIds: [candidate],
              organizationSiteId,
              maxResults: 20,
            }),
          )
        ).map((result) => new Date(result.scheduledStartAt).toISOString());

      const ofSite = await startsFor(ownHours);
      expect(ofSite.length).toBeGreaterThan(0);
      expect(
        ofSite.every((start) => start >= `${monday}T13:00` && start <= `${monday}T14:00:00.000Z`),
      ).toBe(true);
      expect((await startsFor(withoutHours)).some((start) => !ofSite.includes(start))).toBe(true);
    });
  });

  describe('persona no elegible en los cinco caminos (M1)', () => {
    const NOT_ELIGIBLE = E.SCHEDULE_ASSIGNEE_NOT_ELIGIBLE;

    /** Inactiva, inexistente y de otra empresa. */
    const badPeople = async () => ({
      inactiva: await insertPerson(UserStatus.INACTIVE),
      inexistente: randomUUID(),
      'otra empresa': await insertPerson(UserStatus.ACTIVE, UserRole.TECHNICIAN, otherSchemaName),
    });

    it.each(['inactiva', 'inexistente', 'otra empresa'] as const)(
      'crear, editar, agendar solicitud, reagendar y asignar rechazan a la persona %s',
      async (kind) => {
        const day = nextDay();
        const bad = (await badPeople())[kind];
        const good = await insertPerson();
        const eventId = await newEvent(good, day, 9);
        const order = await orderOf(eventId);
        const requestId = await insertVisitRequest();
        const before = [await eventRow(eventId), await orderOf(eventId)];

        const results = [
          await rejectionOf(() => newEvent(bad, day, 11)),
          await rejectionOf(() =>
            inTenant(() => scheduleEvents.update(eventId, { assignedUserId: bad }, actor)),
          ),
          await rejectionOf(() =>
            inTenant(() =>
              visitRequests.scheduleVisitRequest(
                requestId,
                { assignedUserId: bad, ...range(day, 13) },
                actor,
                permissions,
              ),
            ),
          ),
          await rejectionOf(async () =>
            doReschedule(eventId, await rescheduleBody(eventId, day, 15, { assignedUserId: bad })),
          ),
          await rejectionOf(() =>
            inTenant(() =>
              executionOrders.assign(
                order['id'] as string,
                { assigneeType: 'TECHNICIAN', assigneeId: bad },
                actor,
              ),
            ),
          ),
        ];

        for (const result of results) {
          expect(result.code).toBe(NOT_ELIGIBLE);
          expect(result.message).toMatch(/persona activa/u);
        }
        expect(await eventRow(eventId)).toEqual(before[0]);
        expect(await orderOf(eventId)).toEqual(before[1]);
      },
    );

    describe('asignar desde la orden valida a la persona aunque no haya visita activa', () => {
      const bareAssign = (orderId: string, assigneeId: string) =>
        inTenant(() =>
          executionOrders.assign(orderId, { assigneeType: 'TECHNICIAN', assigneeId }, actor),
        );
      const situations: Array<[string, (eventId: string, orderId: string) => Promise<void>]> = [
        [
          'sin visita',
          async (_eventId, orderId) => {
            await dataSource.query(
              `UPDATE ${q('execution_orders')} SET schedule_event_id = NULL WHERE id = $1`,
              [orderId],
            );
          },
        ],
        [
          'con visita cerrada',
          async (eventId) => {
            await dataSource.query(
              `UPDATE ${q('schedule_events')} SET status = 'COMPLETED' WHERE id = $1`,
              [eventId],
            );
          },
        ],
        [
          'con visita vencida',
          async (eventId) => {
            await dataSource.query(
              `UPDATE ${q('schedule_events')} SET status = 'EXPIRED' WHERE id = $1`,
              [eventId],
            );
          },
        ],
        [
          'con visita borrada',
          async (eventId) => {
            await dataSource.query(
              `UPDATE ${q('schedule_events')} SET deleted_at = now() WHERE id = $1`,
              [eventId],
            );
          },
        ],
      ];

      it.each(
        situations.flatMap(([name, prepare]) =>
          (['inactiva', 'inexistente', 'otra empresa'] as const).map(
            (kind) => [name, kind, prepare] as const,
          ),
        ),
      )('orden %s: rechaza a la persona %s y no cambia nada', async (_name, kind, prepare) => {
        const day = nextDay();
        const good = await insertPerson();
        const eventId = await newEvent(good, day, 9);
        const order = await orderOf(eventId);
        await prepare(eventId, order['id'] as string);
        const bad = (await badPeople())[kind];
        const before = [await eventRow(eventId), await orderById(order['id'])];

        const result = await rejectionOf(() => bareAssign(order['id'] as string, bad));

        expect(result.code).toBe(NOT_ELIGIBLE);
        expect(await eventRow(eventId)).toEqual(before[0]);
        expect(await orderById(order['id'])).toEqual(before[1]);
      });

      it('pasar la orden de una persona inactiva a otra activa funciona, con o sin visita', async () => {
        const day = nextDay();
        const [leaving, next] = [await insertPerson(), await insertPerson()];
        const eventId = await newEvent(leaving, day, 9);
        const order = await orderOf(eventId);
        await dataSource.query(
          `UPDATE ${q('execution_orders')} SET schedule_event_id = NULL WHERE id = $1`,
          [order['id']],
        );
        await dataSource.query(`UPDATE ${q('users')} SET status = 'INACTIVE' WHERE id = $1`, [
          leaving,
        ]);

        await bareAssign(order['id'] as string, next);

        expect((await orderById(order['id']))['assigned_technician_id']).toBe(next);
      });

      it('reenviar al mismo técnico no se valida: sigue igual aunque haya quedado inactivo', async () => {
        const day = nextDay();
        const person = await insertPerson();
        const eventId = await newEvent(person, day, 9);
        const order = await orderOf(eventId);
        await dataSource.query(
          `UPDATE ${q('execution_orders')} SET schedule_event_id = NULL WHERE id = $1`,
          [order['id']],
        );
        await dataSource.query(`UPDATE ${q('users')} SET status = 'INACTIVE' WHERE id = $1`, [
          person,
        ]);

        await expect(bareAssign(order['id'] as string, person)).resolves.toBeDefined();
      });
    });

    it('una visita cuya persona quedó inactiva se puede cancelar, mover a pendientes y pasar a otra persona', async () => {
      const day = nextDay();
      const [leaving, next] = [await insertPerson(), await insertPerson()];
      // Tres visitas: reagendar, editar y asignar; la cuarta, mover a pendientes; la quinta, cancelar.
      const ids = [
        await newEvent(leaving, day, 8),
        await newEvent(leaving, day, 9),
        await newEvent(leaving, day, 10),
        await newEvent(leaving, day, 11),
      ];
      const requestId = await insertVisitRequest();
      const scheduled = await inTenant(() =>
        visitRequests.scheduleVisitRequest(
          requestId,
          { assignedUserId: leaving, ...range(day, 12) },
          actor,
          permissions,
        ),
      );
      await dataSource.query(`UPDATE ${q('users')} SET status = 'INACTIVE' WHERE id = $1`, [
        leaving,
      ]);

      await doReschedule(ids[0]!, await rescheduleBody(ids[0]!, day, 16, { assignedUserId: next }));
      await inTenant(() => scheduleEvents.update(ids[1]!, { assignedUserId: next }, actor));
      const order = await orderOf(ids[2]!);
      await inTenant(() =>
        executionOrders.assign(
          order['id'] as string,
          { assigneeType: 'TECHNICIAN', assigneeId: next },
          actor,
        ),
      );
      await inTenant(() => scheduleEvents.cancel(ids[3]!, actor));
      const requestRow = (await dataSource.query(
        `SELECT schedule_event_id FROM ${q('visit_requests')} WHERE id = $1`,
        [requestId],
      )) as Array<{ schedule_event_id: string }>;
      expect(scheduled).toBeDefined();
      await inTenant(() =>
        scheduleEvents.moveToPending(
          requestRow[0]!.schedule_event_id,
          { intent: 'REPROGRAM' },
          actor,
        ),
      );

      for (const id of ids.slice(0, 3)) {
        expect((await eventRow(id))['assigned_user_id']).toBe(next);
      }
      expect((await eventRow(ids[3]!))['status']).toBe(ScheduleEventStatus.CANCELLED);
    });

    it('editar campos ajenos a la persona no se rechaza por tenerla inactiva; reagendar dejándola sí', async () => {
      const day = nextDay();
      const leaving = await insertPerson();
      const eventId = await newEvent(leaving, day, 9);
      await dataSource.query(`UPDATE ${q('users')} SET status = 'INACTIVE' WHERE id = $1`, [
        leaving,
      ]);

      await expect(
        inTenant(() => scheduleEvents.update(eventId, { title: 'Solo el título' }, actor)),
      ).resolves.toBeDefined();
      const rejection = await rejectionOf(async () =>
        doReschedule(eventId, await rescheduleBody(eventId, day, 14)),
      );
      expect(rejection.code).toBe(NOT_ELIGIBLE);
    });
  });

  describe('cancelar la visita y revisar su causa con la orden avanzada', () => {
    /** Visita nacida de una solicitud, con su orden de trabajo de agenda y su orden de ejecución. */
    const scheduledFromRequest = async (originRef: string | null = null) => {
      const requestId = await insertVisitRequest(originRef);
      const person = await insertPerson();
      const day = nextDay();
      await inTenant(() =>
        visitRequests.scheduleVisitRequest(
          requestId,
          { assignedUserId: person, ...range(day, 9) },
          actor,
          permissions,
        ),
      );
      const request = await requestRow(requestId);
      return { requestId, person, day, eventId: request['schedule_event_id'] as string };
    };
    const requestRow = async (id: string) =>
      (
        (await dataSource.query(`SELECT * FROM ${q('visit_requests')} WHERE id = $1`, [
          id,
        ])) as Array<Record<string, unknown>>
      )[0]!;
    const workOrderRow = async (id: unknown) =>
      (
        (await dataSource.query(`SELECT * FROM ${q('work_orders')} WHERE id = $1`, [id])) as Array<
          Record<string, unknown>
        >
      )[0];
    /** Espera a que otra sesión quede bloqueada; Postgres solo muestra el inicio de la consulta. */
    const untilWaitingFor = async (fragment: string) => {
      for (let tries = 0; tries < 100; tries += 1) {
        const [waiting] = (await dataSource.query(
          `SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE $1`,
          [`%${fragment}%`],
        )) as Array<{ n: number }>;
        if (waiting!.n > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error(`Ninguna sesión quedó esperando ${fragment}.`);
    };
    const snapshot = async (requestId: string, eventId: string) => {
      const event = await eventRow(eventId);
      return {
        event,
        order: await orderOf(eventId),
        workOrder: await workOrderRow(event['work_order_id']),
        request: await requestRow(requestId),
      };
    };

    it.each([
      ['schedule_events', 'EN_ROUTE', 'EXECUTION_ORDER_IN_EXECUTION'],
      ['schedule_events', 'IN_PROGRESS', 'EXECUTION_ORDER_IN_EXECUTION'],
      ['execution_orders', 'IN_PROGRESS', 'EXECUTION_ORDER_IN_EXECUTION'],
      ['execution_orders', 'BLOCKED', 'EXECUTION_ORDER_IN_EXECUTION'],
      ['execution_orders', 'COMPLETED', 'TERMINAL_EXECUTION_ORDER'],
    ])('con %s en %s, cancelar responde %s y no cambia nada', async (table, status, code) => {
      const { requestId, eventId } = await scheduledFromRequest();
      await dataSource.query(
        `UPDATE ${q(table)} SET status = $2
          WHERE ${table === 'schedule_events' ? 'id' : 'schedule_event_id'} = $1`,
        [eventId, status],
      );
      const before = await snapshot(requestId, eventId);
      expect(before.workOrder).toBeDefined();

      const rejection = await rejectionOf(() =>
        inTenant(() => scheduleEvents.cancel(eventId, actor)),
      );

      expect(rejection.code).toBe(code);
      expect(rejection.message).not.toMatch(/\bOT\b|[A-Z]{3,}/);
      expect(await snapshot(requestId, eventId)).toEqual(before);
    });

    it.each([
      ['RESCHEDULE', VisitRequestStatus.REQUIRES_RESCHEDULE],
      ['CLOSE_CASE', VisitRequestStatus.CANCELLED],
    ] as const)(
      'tras un cierre «No ejecutada», la decisión %s se aplica y la orden queda como se cerró',
      async (decision, requestStatus) => {
        const { requestId, eventId } = await scheduledFromRequest();
        // Como lo deja el cierre en campo y su proyección en la agenda.
        await dataSource.query(
          `UPDATE ${q('execution_orders')} SET status = 'NOT_EXECUTED' WHERE schedule_event_id = $1`,
          [eventId],
        );
        await dataSource.query(
          `UPDATE ${q('schedule_events')} SET status = 'CANCELLED' WHERE id = $1`,
          [eventId],
        );
        await dataSource.query(
          `UPDATE ${q('visit_requests')} SET status = 'REQUIRES_RESCHEDULE' WHERE id = $1`,
          [requestId],
        );
        const orderBefore = await orderOf(eventId);
        const [cause] = await inTenant(() =>
          new NonRealizationCausesService(dataSource).listActive(),
        );

        await inTenant(() =>
          scheduleEvents.reviewNonRealizationCause(
            eventId,
            { nonRealizationCauseId: cause!.id, decision },
            actor,
          ),
        );

        expect(await orderOf(eventId)).toEqual(orderBefore);
        expect(await requestRow(requestId)).toMatchObject({
          status: requestStatus,
          schedule_event_id: null,
          execution_order_id: null,
        });
        expect((await eventRow(eventId))['reviewed_cause_id']).toBe(cause!.id);
      },
    );

    describe('mover a pendientes para cambiar la cita (ADR-076 D7)', () => {
      const toPending = (eventId: string) =>
        inTenant(() => scheduleEvents.moveToPending(eventId, { intent: 'REPROGRAM' }, actor));
      const scheduleAgain = (requestId: string, person: string, day: string, hour: number) =>
        inTenant(() =>
          visitRequests.scheduleVisitRequest(
            requestId,
            { assignedUserId: person, ...range(day, hour) },
            actor,
            permissions,
          ),
        );
      const ordersOfRequest = async (requestId: string) =>
        (await dataSource.query(
          `SELECT * FROM ${q('execution_orders')} WHERE visit_request_id = $1`,
          [requestId],
        )) as Array<Record<string, unknown>>;

      const visitAudits = async (eventId: string) =>
        (await dataSource.query(
          `SELECT action, new_value FROM ${q('audit_logs')}
            WHERE entity_type = 'ScheduleEvent' AND entity_id = $1 ORDER BY created_at`,
          [eventId],
        )) as Array<Record<string, unknown>>;
      /** La visita en pendientes y todo lo suyo quedan cerrados, con asiento de la visita. */
      const expectParkedClosed = async (requestId: string, eventId: string, status: string) => {
        const after = await snapshot(requestId, eventId);
        expect(after.request['status']).toBe(status);
        expect(after.event['status']).toBe(ScheduleEventStatus.CANCELLED);
        expect(after.event['deleted_at']).not.toBeNull();
        expect(after.order['status']).toBe(ExecutionOrderStatus.CANCELLED);
        expect(after.workOrder!['status']).toBe('CANCELLED');
        expect((await visitAudits(eventId)).at(-1)).toMatchObject({
          action: 'UPDATE',
          new_value: { status: 'CANCELLED', fields: ['status'] },
        });
      };

      it.each([
        ['con', () => randomUUID() as string | null],
        ['sin', () => null],
      ])(
        '%s referencia de origen: al agendar otra vez conserva la misma cita y la misma orden',
        async (_name, originRef) => {
          const { requestId, eventId } = await scheduledFromRequest(originRef());
          const before = await snapshot(requestId, eventId);
          const [next, day] = [await insertPerson(), nextDay()];

          await toPending(eventId);
          await scheduleAgain(requestId, next, day, 14);

          const after = await snapshot(requestId, eventId);
          expect(await ordersOfRequest(requestId)).toHaveLength(1);
          expect(after.request).toMatchObject({
            status: VisitRequestStatus.SCHEDULED,
            schedule_event_id: eventId,
            execution_order_id: before.order['id'],
            work_order_id: before.event['work_order_id'],
          });
          expect(after.event).toMatchObject({
            status: ScheduleEventStatus.SCHEDULED,
            deleted_at: null,
            assigned_user_id: next,
            execution_order_id: before.order['id'],
          });
          expect(after.workOrder!['assigned_user_id']).toBe(next);
          expect(iso(after.event['scheduled_start_at'])).toBe(range(day, 14).scheduledStartAt);
          expect(after.order).toMatchObject({
            id: before.order['id'],
            status: ExecutionOrderStatus.ASSIGNED,
            assigned_technician_id: next,
          });
          expect(iso(after.order['planned_window_start_at'])).toBe(range(day, 14).scheduledStartAt);
          expect(await logsOf(eventId)).toHaveLength(1);
          // Asiento de la visita al reactivarla: nombres de campos, sin direcciones.
          const audited = (await visitAudits(eventId)).at(-1)!;
          expect(audited['action']).toBe('UPDATE');
          expect((audited['new_value'] as { fields: string[] }).fields).toEqual(
            expect.arrayContaining(['scheduledStartAt', 'scheduledEndAt', 'assignedUserId']),
          );
          expect(JSON.stringify(audited)).not.toContain('Dirección');
        },
      );

      it('en pendientes la cita sale de la agenda y libera el hueco; la orden queda igual', async () => {
        const { requestId, eventId, person, day } = await scheduledFromRequest(randomUUID());
        const before = await snapshot(requestId, eventId);

        await toPending(eventId);

        const parked = await snapshot(requestId, eventId);
        expect(parked.event).toMatchObject({
          status: ScheduleEventStatus.SCHEDULED,
          deleted_at: expect.any(Date),
        });
        expect(parked.request).toMatchObject({
          status: VisitRequestStatus.READY_TO_SCHEDULE,
          schedule_event_id: eventId,
          execution_order_id: before.order['id'],
          work_order_id: before.event['work_order_id'],
          scheduled_at: null,
        });
        expect(parked.order).toEqual(before.order);
        expect(parked.workOrder).toEqual(before.workOrder);
        await expect(newEvent(person, day, 9)).resolves.toBeDefined();
      });

      it('reasignar la orden en pendientes lleva consigo la cita retirada y su work order', async () => {
        const { requestId, eventId, day } = await scheduledFromRequest();
        await toPending(eventId);
        const next = await insertPerson();
        // Un cruce en el horario anterior no impide reasignar: la cita no ocupa la agenda.
        await newEvent(next, day, 9);

        await inTenant(async () =>
          executionOrders.assign(
            (await orderOf(eventId))['id'] as string,
            { assigneeType: 'TECHNICIAN', assigneeId: next },
            actor,
          ),
        );

        const after = await snapshot(requestId, eventId);
        expect(after.order['assigned_technician_id']).toBe(next);
        expect(after.event).toMatchObject({
          assigned_user_id: next,
          status: ScheduleEventStatus.SCHEDULED,
          deleted_at: expect.any(Date),
        });
        expect(after.workOrder!['assigned_user_id']).toBe(next);
        expect(after.request['status']).toBe(VisitRequestStatus.READY_TO_SCHEDULE);
      });

      it('una solicitud nueva del mismo expediente con otra referencia choca con la visita en pendientes', async () => {
        const otherExpediente = randomUUID();
        const { requestId, eventId, person } = await scheduledFromRequest();
        for (const [table, id] of [
          ['schedule_events', eventId],
          ['visit_requests', requestId],
        ]) {
          await dataSource.query(`UPDATE ${q(table!)} SET expediente_id = $2 WHERE id = $1`, [
            id,
            otherExpediente,
          ]);
        }
        const create = () =>
          inTenant(() =>
            visitRequests.createVisitRequest(
              {
                originContext: WorkOrderSourceContext.CRM,
                originRef: `OP-${randomUUID()}`,
                expedienteId: otherExpediente,
                workType: WfmWorkType.SUPPORT,
                title: 'Solicitud sintética',
              } as never,
              actor,
              [...permissions, AccessPermissionKey.WFM_SCHEDULE_MANAGE],
            ),
          );
        await toPending(eventId);

        expect(await rejectionOf(create)).toMatchObject({
          error: 'DUPLICATE_ACTIVE_WORK',
          activeVisitRequestId: requestId,
          activeScheduleEventId: eventId,
        });

        // La misma visita se puede agendar, y con la solicitud cancelada ya no bloquea.
        await scheduleAgain(requestId, person, nextDay(), 10);
        await toPending(eventId);
        await inTenant(() =>
          visitRequests.cancelVisitRequest(
            requestId,
            { cancelReason: 'Motivo sintético' },
            actor,
            permissions,
          ),
        );
        await expect(create()).resolves.toBeDefined();
      });

      it('con la solicitud ya cancelada no se mueve la visita a pendientes ni cambia nada', async () => {
        const { requestId, eventId } = await scheduledFromRequest();
        await dataSource.query(
          `UPDATE ${q('visit_requests')} SET status = 'CANCELLED' WHERE id = $1`,
          [requestId],
        );
        const before = await snapshot(requestId, eventId);

        expect((await rejectionOf(() => toPending(eventId))).code).toBe('VISIT_REQUEST_CLOSED');
        expect(await snapshot(requestId, eventId)).toEqual(before);
      });

      it('para CRM la instalación sigue vigente mientras está en pendientes', async () => {
        const { eventId } = await scheduledFromRequest(expedienteId);
        // El tipo se cambia aquí para no depender de la franja de instalaciones.
        for (const [table, column, type] of [
          ['schedule_events', 'id', 'type'],
          ['execution_orders', 'schedule_event_id', 'work_type'],
        ]) {
          await dataSource.query(
            `UPDATE ${q(table!)} SET ${type} = 'INSTALLATION' WHERE ${column} = $1`,
            [eventId],
          );
        }
        const crmVisits = new WfmInstallationVisitReadAdapter(dataSource, executionOrders);

        await toPending(eventId);

        await expect(
          inTenant(() => crmVisits.getInstallationVisitProgress(expedienteId)),
        ).resolves.toEqual({ state: 'ACTIVE', lastOutcome: null });
      });

      it('la dirección corregida en pendientes llega a la cita y a la orden', async () => {
        const { requestId, eventId, person } = await scheduledFromRequest();
        await toPending(eventId);
        await dataSource.query(
          `UPDATE ${q('visit_requests')} SET address = 'Dirección sintética corregida' WHERE id = $1`,
          [requestId],
        );
        await dataSource.query(
          `UPDATE ${q('schedule_events')} SET description = 'Instrucción anterior' WHERE id = $1`,
          [eventId],
        );
        await dataSource.query(
          `UPDATE ${q('execution_orders')} SET work_instructions = 'Instrucción anterior'
            WHERE schedule_event_id = $1`,
          [eventId],
        );

        await scheduleAgain(requestId, person, nextDay(), 10);

        const after = await snapshot(requestId, eventId);
        expect(after.event['address']).toBe('Dirección sintética corregida');
        expect(after.order).toMatchObject({
          service_address: 'Dirección sintética corregida',
          work_summary: 'Soporte sintético',
          // La descripción se borró en pendientes: la orden no conserva la instrucción anterior.
          work_instructions: null,
        });
      });

      it('agendar otra vez en otra sede se rechaza y no cambia nada', async () => {
        const { requestId, eventId, person } = await scheduledFromRequest();
        await toPending(eventId);
        await dataSource.query(
          `UPDATE ${q('execution_orders')} SET organization_site_id = $2 WHERE schedule_event_id = $1`,
          [eventId, randomUUID()],
        );
        await dataSource.query(
          `UPDATE ${q('schedule_events')} SET organization_site_id = $2 WHERE id = $1`,
          [eventId, randomUUID()],
        );
        const before = await snapshot(requestId, eventId);

        const rejection = await rejectionOf(() => scheduleAgain(requestId, person, nextDay(), 10));

        expect(rejection.code).toBe(E.EXECUTION_ORDER_SITE_MISMATCH);
        expect(await snapshot(requestId, eventId)).toEqual(before);
      });

      it.each(['IN_PROGRESS', 'BLOCKED'])(
        'con la orden en %s no se puede mover a pendientes ni agendar otra vez',
        async (status) => {
          const setOrder = (eventId: string, value: string) =>
            dataSource.query(
              `UPDATE ${q('execution_orders')} SET status = $2 WHERE schedule_event_id = $1`,
              [eventId, value],
            );
          const { requestId, eventId, person } = await scheduledFromRequest();
          await setOrder(eventId, status);
          const before = await snapshot(requestId, eventId);
          expect((await rejectionOf(() => toPending(eventId))).code).toBe(
            'EXECUTION_ORDER_IN_EXECUTION',
          );
          expect(await snapshot(requestId, eventId)).toEqual(before);

          // Y si el técnico la inicia cuando ya estaba en pendientes.
          await setOrder(eventId, 'ASSIGNED');
          await toPending(eventId);
          await setOrder(eventId, status);
          const parked = await snapshot(requestId, eventId);
          const again = await rejectionOf(() => scheduleAgain(requestId, person, nextDay(), 10));
          expect(again.code).toBe('EXECUTION_ORDER_IN_EXECUTION');
          expect(await snapshot(requestId, eventId)).toEqual(parked);
        },
      );

      it.each([
        [
          'cancelar',
          VisitRequestStatus.CANCELLED,
          (id: string) =>
            visitRequests.cancelVisitRequest(
              id,
              { cancelReason: 'Motivo sintético' },
              actor,
              permissions,
            ),
        ],
        [
          'rechazar',
          VisitRequestStatus.REJECTED,
          (id: string) =>
            visitRequests.rejectVisitRequest(
              id,
              { rejectReason: 'Motivo sintético' },
              actor,
              permissions,
            ),
        ],
      ])(
        '%s la solicitud en pendientes cierra también su cita y sus órdenes',
        async (_n, status, close) => {
          const { requestId, eventId } = await scheduledFromRequest(randomUUID());
          await toPending(eventId);

          await inTenant(() => close(requestId));

          await expectParkedClosed(requestId, eventId, status);
        },
      );

      it('cerrar el caso por límite de intentos cierra también la cita en pendientes y sus órdenes', async () => {
        const { requestId, eventId, person } = await scheduledFromRequest();
        await toPending(eventId);
        await dataSource.query(`UPDATE ${q('visit_requests')} SET retry_count = 3 WHERE id = $1`, [
          requestId,
        ]);

        await inTenant(() =>
          visitRequests.scheduleVisitRequest(
            requestId,
            {
              assignedUserId: person,
              ...range(nextDay(), 10),
              attemptDecision: 'CLOSE_CASE',
              closeReason: 'Motivo sintético',
            },
            actor,
            permissions,
          ),
        );

        await expectParkedClosed(requestId, eventId, VisitRequestStatus.CANCELLED);
      });

      describe('resolver el ticket con la visita en pendientes', () => {
        const parkedOfTicket = async () => {
          const ticketId = randomUUID();
          // Una solicitud anterior del mismo ticket, ya cerrada, no oculta la vigente.
          const previous = await insertVisitRequest();
          await dataSource.query(
            `UPDATE ${q('visit_requests')}
                SET ticket_id = $2, status = 'CANCELLED', created_at = now() - interval '1 day'
              WHERE id = $1`,
            [previous, ticketId],
          );
          const visit = await scheduledFromRequest();
          await toPending(visit.eventId);
          await dataSource.query(`UPDATE ${q('visit_requests')} SET ticket_id = $2 WHERE id = $1`, [
            visit.requestId,
            ticketId,
          ]);
          return { ...visit, ticketId };
        };
        const resolveTicket = (ticketId: string) =>
          inTenant(() =>
            runInTenantSchema(dataSource, schemaName, (qr) =>
              ticketVisits.cancelActiveForTicket(
                qr.manager,
                tenantId,
                ticketId,
                'Ticket resuelto por canal remoto',
                actor.sub,
              ),
            ),
          );

        it('cancela la cita, la work order y la orden junto con la solicitud', async () => {
          const { requestId, eventId, ticketId } = await parkedOfTicket();

          await expect(resolveTicket(ticketId)).resolves.toEqual({
            cancelled: true,
            visitRequestId: requestId,
          });

          await expectParkedClosed(requestId, eventId, VisitRequestStatus.CANCELLED);
        });

        it('con la orden en curso se rechaza y no cambia nada', async () => {
          const { requestId, eventId, ticketId } = await parkedOfTicket();
          await dataSource.query(
            `UPDATE ${q('execution_orders')} SET status = 'IN_PROGRESS' WHERE schedule_event_id = $1`,
            [eventId],
          );
          const before = await snapshot(requestId, eventId);

          expect((await rejectionOf(() => resolveTicket(ticketId))).code).toBe(
            'EXECUTION_ORDER_IN_EXECUTION',
          );
          expect(await snapshot(requestId, eventId)).toEqual(before);
        });
      });

      describe('con la orden cerrada mientras la cita está en pendientes', () => {
        it.each([
          ['anulada', "status = 'CANCELLED', is_annulled = TRUE"],
          ['cancelada', "status = 'CANCELLED'"],
          ['no ejecutada', "status = 'NOT_EXECUTED'"],
        ])(
          'orden %s: agendar cierra la cita anterior y crea cita y orden nuevas',
          async (_name, change) => {
            const { requestId, eventId, person } = await scheduledFromRequest(randomUUID());
            await toPending(eventId);
            await dataSource.query(
              `UPDATE ${q('execution_orders')} SET ${change} WHERE schedule_event_id = $1`,
              [eventId],
            );
            const old = await snapshot(requestId, eventId);

            await scheduleAgain(requestId, person, nextDay(), 10);

            const request = await requestRow(requestId);
            expect(request['status']).toBe(VisitRequestStatus.SCHEDULED);
            expect(request['schedule_event_id']).not.toBe(eventId);
            const fresh = await snapshot(requestId, request['schedule_event_id'] as string);
            expect(fresh.event).toMatchObject({ status: 'SCHEDULED', deleted_at: null });
            expect(fresh.order).toMatchObject({
              id: request['execution_order_id'],
              status: 'ASSIGNED',
            });
            expect(fresh.order['id']).not.toBe(old.order['id']);
            const closed = await snapshot(requestId, eventId);
            expect(closed.event['status']).toBe(ScheduleEventStatus.CANCELLED);
            expect(closed.event['deleted_at']).not.toBeNull();
            expect(closed.order).toEqual(old.order);
            expect(closed.workOrder!['status']).toBe('CANCELLED');
          },
        );

        it('orden ya ejecutada: agendar se rechaza hasta que la proyección cierre la solicitud', async () => {
          const { requestId, eventId, person } = await scheduledFromRequest();
          await toPending(eventId);
          await dataSource.query(
            `UPDATE ${q('execution_orders')} SET status = 'COMPLETED' WHERE schedule_event_id = $1`,
            [eventId],
          );
          const before = await snapshot(requestId, eventId);

          const rejection = await rejectionOf(() =>
            scheduleAgain(requestId, person, nextDay(), 10),
          );

          expect(rejection.code).toBe('TERMINAL_EXECUTION_ORDER');
          expect(await snapshot(requestId, eventId)).toEqual(before);
        });
      });

      it.each(['subscriberId', 'expedienteId', 'ticketId', 'contractId'] as const)(
        'en pendientes no se puede cambiar %s; reenviar el mismo valor y corregir lo demás sí',
        async (field) => {
          const { requestId, eventId } = await scheduledFromRequest();
          const manage = [...permissions, AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE];
          const update = (input: Record<string, unknown>) =>
            inTenant(() =>
              visitRequests.updateVisitRequestContext(requestId, input as never, actor, manage),
            );
          await toPending(eventId);
          const before = await snapshot(requestId, eventId);

          const rejection = await rejectionOf(() => update({ [field]: randomUUID() }));

          expect(rejection.code).toBe('VISIT_REQUEST_REFERENCES_LOCKED');
          expect(await snapshot(requestId, eventId)).toEqual(before);
          await expect(
            update({ expedienteId, address: 'Dirección sintética corregida' }),
          ).resolves.toBeDefined();
        },
      );

      it('cancelar la solicitud a la vez que la proyección del inicio no se interbloquea', async () => {
        const { requestId, eventId } = await scheduledFromRequest();
        await toPending(eventId);
        // Los mismos dos pasos y en el mismo orden que el worker: visita y luego solicitud.
        const projection = dataSource.createQueryRunner();
        await projection.connect();
        try {
          await projection.startTransaction();
          await projection.query(
            `UPDATE ${q('schedule_events')} SET status = 'IN_PROGRESS', deleted_at = NULL WHERE id = $1`,
            [eventId],
          );
          const cancelling = rejectionOf(() =>
            inTenant(() =>
              visitRequests.cancelVisitRequest(
                requestId,
                { cancelReason: 'Motivo sintético' },
                actor,
                permissions,
              ),
            ),
          );
          await untilWaitingFor('schedule_events');
          await projection.query(
            `UPDATE ${q('visit_requests')} SET status = 'IN_EXECUTION' WHERE id = $1`,
            [requestId],
          );
          await projection.commitTransaction();

          expect((await cancelling).code).toBe('VISIT_REQUEST_NOT_PENDING');
        } finally {
          if (projection.isTransactionActive) await projection.rollbackTransaction();
          await projection.release();
        }
        expect((await eventRow(eventId))['status']).toBe(ScheduleEventStatus.IN_PROGRESS);
      });
    });

    it('reagendar, editar y asignar a otra persona llevan consigo la work order abierta', async () => {
      const { eventId, day } = await scheduledFromRequest();
      const assigneeOfWorkOrder = async () =>
        (await workOrderRow((await eventRow(eventId))['work_order_id']))!['assigned_user_id'];
      const [first, second, third] = [
        await insertPerson(),
        await insertPerson(),
        await insertPerson(),
      ];

      await doReschedule(
        eventId,
        await rescheduleBody(eventId, day, 14, { assignedUserId: first }),
      );
      expect(await assigneeOfWorkOrder()).toBe(first);
      await inTenant(() => scheduleEvents.update(eventId, { assignedUserId: second }, actor));
      expect(await assigneeOfWorkOrder()).toBe(second);
      await inTenant(async () =>
        executionOrders.assign(
          (await orderOf(eventId))['id'] as string,
          { assigneeType: 'TECHNICIAN', assigneeId: third },
          actor,
        ),
      );
      expect(await assigneeOfWorkOrder()).toBe(third);
    });

    it('cancelar no pisa el cierre de una orden de agenda ya terminada', async () => {
      const { requestId, eventId } = await scheduledFromRequest();
      const { event } = await snapshot(requestId, eventId);
      await dataSource.query(
        `UPDATE ${q('work_orders')}
            SET status = 'DONE', closed_by = $2, closed_at = '2026-01-01T10:00:00Z' WHERE id = $1`,
        [event['work_order_id'], randomUUID()],
      );
      const closed = await workOrderRow(event['work_order_id']);

      await inTenant(() => scheduleEvents.cancel(eventId, actor));

      expect((await eventRow(eventId))['status']).toBe(ScheduleEventStatus.CANCELLED);
      expect(await workOrderRow(event['work_order_id'])).toEqual(closed);
    });

    it('cancelar una visita vencida se rechaza y no cambia nada (ADR-077 D7)', async () => {
      const { requestId, eventId } = await scheduledFromRequest();
      await dataSource.query(
        `UPDATE ${q('schedule_events')} SET status = 'EXPIRED' WHERE id = $1`,
        [eventId],
      );
      const before = await snapshot(requestId, eventId);

      const rejection = await rejectionOf(() =>
        inTenant(() => scheduleEvents.cancel(eventId, actor)),
      );

      expect(rejection.code).toBe('SCHEDULE_EVENT_EXPIRED');
      expect(await snapshot(requestId, eventId)).toEqual(before);
    });

    it('un cierre en campo sin confirmar no queda pisado por un intento fallido simultáneo', async () => {
      const { eventId } = await scheduledFromRequest();
      const field = dataSource.createQueryRunner();
      await field.connect();
      try {
        await field.startTransaction();
        await field.query(
          `UPDATE ${q('execution_orders')}
              SET status = 'COMPLETED', version = version + 1 WHERE schedule_event_id = $1`,
          [eventId],
        );
        const attempt = rejectionOf(() =>
          inTenant(() =>
            scheduleEvents.moveToPending(
              eventId,
              { intent: 'FAILED_ATTEMPT', failureCause: 'OPERATIONAL' },
              actor,
            ),
          ),
        );
        // Confirma el cierre cuando el intento ya espera la fila de la orden.
        await untilWaitingFor('"ExecutionOrder"');
        await field.commitTransaction();

        expect((await attempt).code).toBe('TERMINAL_EXECUTION_ORDER');
      } finally {
        if (field.isTransactionActive) await field.rollbackTransaction();
        await field.release();
      }
      expect((await orderOf(eventId))['status']).toBe('COMPLETED');
      expect((await eventRow(eventId))['status']).toBe(ScheduleEventStatus.SCHEDULED);
    });
  });

  describe('cancelar cruzado con reagendar, editar y asignar (orden de bloqueos visita → orden)', () => {
    const noDeadlock = (results: PromiseSettledResult<unknown>[]) => {
      for (const result of results) {
        if (result.status === 'rejected') {
          const reason = result.reason as { driverError?: { code?: string }; message?: string };
          expect({ code: reason.driverError?.code, message: reason.message }).not.toMatchObject({
            code: '40P01',
          });
        }
      }
    };

    it.each(['reagendar', 'editar', 'asignar'] as const)(
      'cancelar a la vez que %s termina sin interbloqueo',
      async (other) => {
        for (let round = 0; round < ROUNDS; round += 1) {
          const day = nextDay();
          const [person, target] = [await insertPerson(), await insertPerson()];
          const eventId = await newEvent(person, day, 9);
          const order = await orderOf(eventId);
          const operations: Array<() => Promise<unknown>> = [
            () => inTenant(() => scheduleEvents.cancel(eventId, actor)),
            other === 'reagendar'
              ? async () =>
                  doReschedule(
                    eventId,
                    await rescheduleBody(eventId, day, 15, { assignedUserId: target }),
                  )
              : other === 'editar'
                ? () =>
                    inTenant(() =>
                      scheduleEvents.update(
                        eventId,
                        { assignedUserId: target, ...range(day, 15) },
                        actor,
                      ),
                    )
                : () =>
                    inTenant(() =>
                      executionOrders.assign(
                        order['id'] as string,
                        { assigneeType: 'TECHNICIAN', assigneeId: target },
                        actor,
                      ),
                    ),
          ];
          noDeadlock(await Promise.allSettled(operations.map((run) => run())));
        }
      },
    );
  });
});
