import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  AuditLog,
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
  ScheduleEvent,
  ScheduleRescheduleLog,
  TenantContext,
  User,
  VisitRequest,
  WfmSiteBusinessHours,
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
import { OperatingWindowResolverService } from '../services/operating-window-resolver.service';
import { ScheduleConflictService } from '../services/schedule-conflict.service';
import { ScheduleEventAssignmentService } from '../services/schedule-event-assignment.service';
import { ScheduleEventsService } from '../services/schedule-events.service';
import { VisitRequestsService } from '../services/visit-requests.service';
import { WorkOrdersService } from '../services/work-orders.service';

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
  let scheduleEvents: ScheduleEventsService;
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
      entities: [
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
        WfmSiteBusinessHours,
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
    const windows = new OperatingWindowResolverService(dataSource);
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
      users,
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
    const scheduledFromRequest = async () => {
      const requestId = await insertVisitRequest();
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
      return { requestId, eventId: request['schedule_event_id'] as string };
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
