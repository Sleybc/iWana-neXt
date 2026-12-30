import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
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
  TechnicianAvailability,
  TenantContext,
  User,
  VisitRequest,
  OrganizationSiteBusinessHour,
  WorkOrder,
  WorkOrderTask,
  runInTenantSchema,
} from '@iwana/db';
import {
  AccessPermissionKey,
  UserRole,
  UserStatus,
  VisitRequestStatus,
  WfmWorkType,
  WorkOrderPriority,
  WorkOrderSourceContext,
  ConsentStatus,
  ConsentType,
  ExpedienteStatus,
  TechnicalViabilityResult,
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
import { InstallationSchedulingReadAdapter } from '../../crm/expedientes/installation-scheduling-read.adapter';
import { ScheduleConflictService } from '../services/schedule-conflict.service';
import { ScheduleRecommendationsService } from '../services/schedule-recommendations.service';
import { ScheduleEventsService } from '../services/schedule-events.service';
import { VisitRequestsService } from '../services/visit-requests.service';
import { WorkOrdersService } from '../services/work-orders.service';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const allowedDatabaseName = /^(test|iwana_it_[a-z0-9_]+)$/u;
const schemaName = ephemeralSchemaName('tenant_wfm_pool_');
const tenantId = randomUUID();
const POOL_SIZE = 10;
const SIMULTANEOUS = 12;

const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;

/**
 * Agendar, ver el detalle CRM y editar o reprogramar un evento usan una sola conexión a la vez. Con dos, tantas
 * peticiones simultáneas como conexiones tiene el pool se esperan entre sí hasta agotar la espera.
 */
describeWithDb('WFM — una conexión por petición con el pool real (PostgreSQL real)', () => {
  let dataSource: DataSource;
  let visitRequests: VisitRequestsService;
  let scheduleEvents: ScheduleEventsService;
  let recommendations: ScheduleRecommendationsService;
  const people = Array.from({ length: SIMULTANEOUS }, () => randomUUID());
  // Las pruebas de conexiones usan una oportunidad mínima: la regla real se enciende solo abajo.
  const realRules = new InstallationSchedulingReadAdapter();
  let applyInstallationRules = false;
  const installationPort = {
    assertCanScheduleInstallation: async (
      ...args: Parameters<InstallationSchedulingReadAdapter['assertCanScheduleInstallation']>
    ) => {
      if (applyInstallationRules) await realRules.assertCanScheduleInstallation(...args);
    },
  };
  const inactivePerson = randomUUID();
  const deletedPerson = randomUUID();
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
    TenantContext.run({ tenantId, schemaName, tenantSlug: 'wfm-pool-it' }, operation);

  const insertVisitRequest = async (linkedExpedienteId: string | null = expedienteId) => {
    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO ${q('visit_requests')}
        (id, tenant_id, status, origin_context, origin_label, work_type, priority, title, address,
         municipality, expediente_id, requested_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'Instalación sintética', 'Dirección sintética',
               'Soacha', $8, $9)`,
      [
        id,
        tenantId,
        VisitRequestStatus.READY_TO_SCHEDULE,
        WorkOrderSourceContext.CRM,
        `Oportunidad ${expedienteId.slice(0, 8).toUpperCase()}`,
        WfmWorkType.INSTALLATION,
        WorkOrderPriority.NORMAL,
        linkedExpedienteId,
        actor.sub,
      ],
    );
    return id;
  };

  const schedule = (id: string, assignedUserId: string, day: number) =>
    inTenant(() =>
      visitRequests.scheduleVisitRequest(
        id,
        {
          assignedUserId,
          scheduledStartAt: `2099-10-${day}T15:00:00Z`,
          scheduledEndAt: `2099-10-${day}T16:00:00Z`,
        },
        actor,
        permissions,
      ),
    );

  const createEvent = async (type: WfmWorkType, assignedUserId: string, day: number) =>
    (
      await inTenant(() =>
        scheduleEvents.create(
          {
            type,
            title: 'Evento sintético',
            scheduledStartAt: `2099-10-${day}T15:00:00Z`,
            scheduledEndAt: `2099-10-${day}T16:00:00Z`,
            assignedUserId,
          },
          actor,
        ),
      )
    ).id;

  const editEvent = (id: string, day: number) =>
    inTenant(() =>
      scheduleEvents.update(
        id,
        {
          scheduledStartAt: `2099-10-${day}T15:30:00Z`,
          scheduledEndAt: `2099-10-${day}T16:30:00Z`,
        },
        actor,
      ),
    );

  const rescheduleEvent = async (id: string, day: number) => {
    const rows = (await dataSource.query(
      `SELECT updated_at FROM ${q('schedule_events')} WHERE id = $1`,
      [id],
    )) as Array<{ updated_at: Date }>;
    return inTenant(() =>
      scheduleEvents.reschedule(
        id,
        {
          scheduledStartAt: `2099-10-${day}T17:00:00Z`,
          scheduledEndAt: `2099-10-${day}T18:00:00Z`,
          reason: 'Cambio de cita sintético',
          expectedUpdatedAt: rows[0]!.updated_at.toISOString(),
        },
        actor,
      ),
    );
  };

  const ordersOf = async (ids: string[]) =>
    (await dataSource.query(
      `SELECT execution_order_number AS number, template_version_id AS template
         FROM ${q('execution_orders')} WHERE visit_request_id = ANY($1::uuid[])`,
      [ids],
    )) as Array<{ number: string; template: string | null }>;

  const countRows = async (table: string) =>
    (
      (await dataSource.query(`SELECT COUNT(*)::int AS total FROM ${q(table)}`)) as Array<{
        total: number;
      }>
    )[0]!.total;

  /** Máximo de conexiones tomadas a la vez mientras corre una única operación. */
  const maxConnections = async (operation: () => Promise<unknown>) => {
    const pool = (
      dataSource.driver as unknown as {
        master: NodeJS.EventEmitter & { totalCount: number; idleCount: number };
      }
    ).master;
    let max = 0;
    const onAcquire = () => {
      max = Math.max(max, pool.totalCount - pool.idleCount);
    };
    pool.on('acquire', onAcquire);
    try {
      await operation();
    } finally {
      pool.off('acquire', onAcquire);
    }
    return max;
  };

  beforeAll(async () => {
    const databaseName = process.env['DB_NAME'] ?? 'iwana';
    if (!allowedDatabaseName.test(databaseName)) {
      throw new Error('Integración WFM pool: DB_NAME debe ser test o iwana_it_*.');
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
        ExecutionOrderTemplate,
        ExecutionOrderTemplateRequirement,
        ExecutionOrderStatusTransition,
        ExecutionOrderTemplateVersion,
        ExpedienteRecord,
        OrganizationBusinessHoursException,
        OrganizationCompanyBusinessHours,
        SalesAttribution,
        ScheduleEvent,
        ScheduleRescheduleLog,
        TechnicianAvailability,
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
      extra: { max: POOL_SIZE, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'WFM pool sintético', $2, $3, 'ACTIVE', 'wfm-pool@example.invalid')`,
      [tenantId, `wfm-pool-${tenantId.slice(0, 8)}`, schemaName],
    );
    await dataSource.query(`CREATE SCHEMA ${quote(schemaName)}`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, `it-${schemaName}`);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    for (const [index, id] of [...people, inactivePerson, deletedPerson].entries()) {
      await dataSource.query(
        `INSERT INTO ${q('users')}
          (id, email, email_hmac, password_hash, role, status, tenant_id, deleted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          id,
          `persona-${index}@example.invalid`,
          String(index).padStart(64, '0'),
          'x'.repeat(60),
          UserRole.TECHNICIAN,
          id === inactivePerson ? UserStatus.INACTIVE : UserStatus.ACTIVE,
          tenantId,
          id === deletedPerson ? new Date() : null,
        ],
      );
    }
    await dataSource.query(
      `INSERT INTO ${q('expediente_records')} (id, tenant_id, full_name, created_by)
       VALUES ($1, $2, 'Cliente sintético', $3)`,
      [expedienteId, tenantId, actor.sub],
    );
    await dataSource.query(`DELETE FROM ${q('organization_company_business_hours')}`);
    await dataSource.query(
      `INSERT INTO ${q('organization_company_business_hours')}
        (tenant_id, weekday, opens_at, closes_at, is_open)
       SELECT $1, day, '00:00', '23:59', true
         FROM unnest(enum_range(NULL::${q('business_hours_weekday_enum')})) AS day`,
      [tenantId],
    );

    // Como con la caché de la empresa vencida: la zona horaria se lee de la base.
    const tenantSettings = {
      getTimezone: async () => {
        await dataSource.query('SELECT settings FROM public.tenants WHERE id = $1', [tenantId]);
        return 'America/Bogota';
      },
    } as never;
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
    // Solo se usan las lecturas de nombre, que no tocan las claves que exige el constructor.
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
    const executionOrders = new ExecutionOrdersService(
      dataSource,
      undefined,
      undefined,
      undefined,
      undefined,
      new ExecutionOrderTemplatesService(dataSource),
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
      installationPort,
      executionOrders,
    );
    recommendations = new ScheduleRecommendationsService(dataSource, tenantSettings, windows);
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
      installationPort,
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

  it(`agenda ${SIMULTANEOUS} solicitudes distintas a la vez con un pool de ${POOL_SIZE} y todas con plantilla`, async () => {
    const ids: string[] = [];
    for (let index = 0; index < SIMULTANEOUS; index += 1) ids.push(await insertVisitRequest());

    const results = await Promise.allSettled(
      ids.map((id, index) => schedule(id, people[index]!, 10)),
    );

    expect(results.filter((result) => result.status === 'rejected')).toEqual([]);
    const orders = await ordersOf(ids);
    expect(orders).toHaveLength(SIMULTANEOUS);
    expect(new Set(orders.map((order) => order.number)).size).toBe(SIMULTANEOUS);
    expect(orders.filter((order) => order.template === null)).toEqual([]);
  });

  it('agendar, ver el detalle CRM y editar o reprogramar un evento toman una sola conexión a la vez', async () => {
    const byId = await insertVisitRequest();
    const byCode = await insertVisitRequest(null);
    const detail = (id: string) =>
      inTenant(() => visitRequests.getVisitRequestById(id, permissions));

    expect(await maxConnections(() => schedule(byId, people[0]!, 11))).toBe(1);
    for (const id of [byId, byCode]) {
      expect(
        await maxConnections(async () =>
          expect((await detail(id)).customerDisplayName).toBe('Cliente sintético'),
        ),
      ).toBe(1);
    }

    for (const [type, day] of [
      [WfmWorkType.SUPPORT, 16],
      [WfmWorkType.INSTALLATION, 17],
    ] as const) {
      const eventId = await createEvent(type, people[0]!, day);
      expect(await maxConnections(() => editEvent(eventId, day))).toBe(1);
      expect(await maxConnections(() => rescheduleEvent(eventId, day))).toBe(1);
    }
  });

  it.each([
    ['editar', 18, (id: string, day: number) => editEvent(id, day)],
    ['reprogramar', 19, (id: string, day: number) => rescheduleEvent(id, day)],
  ])(
    `%s ${SIMULTANEOUS} instalaciones a la vez sin caché de zona horaria y un pool de ${POOL_SIZE}`,
    async (_action, day, run) => {
      const ids: string[] = [];
      for (const person of people) {
        ids.push(await createEvent(WfmWorkType.INSTALLATION, person, day));
      }

      const results = await Promise.allSettled(ids.map((id) => run(id, day)));

      expect(results.filter((result) => result.status === 'rejected')).toEqual([]);
      const moved = (await dataSource.query(
        `SELECT id FROM ${q('schedule_events')}
          WHERE id = ANY($1::uuid[]) AND scheduled_start_at <> $2`,
        [ids, `2099-10-${day}T15:00:00Z`],
      )) as unknown[];
      expect(moved).toHaveLength(SIMULTANEOUS);
    },
  );

  describe('cambiar solo la persona o la sede de un evento', () => {
    const closedSite = randomUUID();
    const update = (id: string, input: Parameters<ScheduleEventsService['update']>[1]) =>
      inTenant(() => scheduleEvents.update(id, input, actor));
    const rowOf = async (id: string) =>
      (
        (await dataSource.query(
          `SELECT assigned_user_id AS person, organization_site_id AS site,
                  (SELECT COUNT(*)::int FROM ${q('audit_logs')}
                    WHERE entity_id = e.id::text AND action = 'UPDATE') AS audits
             FROM ${q('schedule_events')} e WHERE id = $1`,
          [id],
        )) as Array<{ person: string; site: string | null; audits: number }>
      )[0]!;

    beforeAll(async () => {
      await dataSource.query(
        `INSERT INTO ${q('organization_site_business_hours')}
          (tenant_id, site_id, weekday, opens_at, closes_at, is_open)
         SELECT $1, $2, day, NULL, NULL, false
           FROM unnest(enum_range(NULL::${q('business_hours_weekday_enum')})) AS day`,
        [tenantId, closedSite],
      );
    });

    it('rechaza a una persona con otro evento a esa hora sin escribir ni auditar, y acepta a una libre', async () => {
      const id = await createEvent(WfmWorkType.SUPPORT, people[0]!, 20);
      await createEvent(WfmWorkType.SUPPORT, people[1]!, 20);

      await expect(update(id, { assignedUserId: people[1]! })).rejects.toThrow(
        'La persona asignada ya tiene un evento activo en ese rango horario',
      );
      expect(await rowOf(id)).toEqual({ person: people[0], site: null, audits: 0 });

      await update(id, { assignedUserId: people[2]! });
      expect(await rowOf(id)).toEqual({ person: people[2], site: null, audits: 1 });
    });

    it('rechaza llevar una instalación a una sede cerrada y permite quitarle la sede', async () => {
      const id = await createEvent(WfmWorkType.INSTALLATION, people[0]!, 21);
      // Con orden vinculada la sede ya no se cambia desde la agenda (H1); aquí se prueba la ventana
      // de la sede en una visita suelta.
      await dataSource.query(
        `UPDATE ${q('schedule_events')} SET execution_order_id = NULL WHERE id = $1`,
        [id],
      );

      await expect(update(id, { organizationSiteId: closedSite })).rejects.toThrow(
        'La instalación debe quedar dentro del horario operativo configurado.',
      );
      expect(await rowOf(id)).toEqual({ person: people[0], site: null, audits: 0 });

      await dataSource.query(
        `UPDATE ${q('schedule_events')} SET organization_site_id = $2 WHERE id = $1`,
        [id, closedSite],
      );
      await expect(update(id, { assignedUserId: people[1]! })).rejects.toThrow(
        /horario operativo/u,
      );
      // Reenviar la misma sede, en mayúsculas, no es un cambio: no valida.
      await update(id, { title: 'Otro título', organizationSiteId: closedSite.toUpperCase() });
      expect(await rowOf(id)).toEqual({ person: people[0], site: closedSite, audits: 1 });

      await update(id, { organizationSiteId: null });
      expect(await rowOf(id)).toEqual({ person: people[0], site: null, audits: 2 });
    });

    it('reasigna un evento ya empezado', async () => {
      const id = await createEvent(WfmWorkType.SUPPORT, people[0]!, 22);
      await dataSource.query(
        `UPDATE ${q('schedule_events')}
            SET scheduled_start_at = now() - interval '1 hour',
                scheduled_end_at = now() + interval '1 hour'
          WHERE id = $1`,
        [id],
      );

      await update(id, { assignedUserId: people[1]! });

      expect((await rowOf(id)).person).toBe(people[1]);
    });

    it(`reasigna ${SIMULTANEOUS} instalaciones a la vez sin caché de zona horaria y con una conexión por petición`, async () => {
      const ids: string[] = [];
      for (const person of people) {
        ids.push(await createEvent(WfmWorkType.INSTALLATION, person, 23));
      }
      // Personas activas de la empresa: pasar la visita a otra exige que sea agendable (M1).
      const nextPeople = people.map(() => randomUUID());
      for (const [index, id] of nextPeople.entries()) {
        await dataSource.query(
          `INSERT INTO ${q('users')}
            (id, email, email_hmac, password_hash, role, status, tenant_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            id,
            `destino-${index}@example.invalid`,
            `d${index}`.padStart(64, '0'),
            'x'.repeat(60),
            UserRole.TECHNICIAN,
            UserStatus.ACTIVE,
            tenantId,
          ],
        );
      }

      const results = await Promise.allSettled(
        ids.map((id, index) => update(id, { assignedUserId: nextPeople[index]! })),
      );

      expect(results.filter((result) => result.status === 'rejected')).toEqual([]);
      expect(await Promise.all(ids.map(async (id) => (await rowOf(id)).person))).toEqual(
        nextPeople,
      );
      expect(await maxConnections(() => update(ids[0]!, { assignedUserId: people[0]! }))).toBe(1);
    });
  });

  it('con el expediente en mayúsculas en originRef conserva el nombre en detalle, listado y OT', async () => {
    const id = await insertVisitRequest(null);
    // Sin código corto que resuelva por otra vía: el nombre solo puede salir de `originRef`.
    await dataSource.query(
      `UPDATE ${q('visit_requests')} SET origin_ref = $2, origin_label = 'Etiqueta de origen'
        WHERE id = $1`,
      [id, expedienteId.toUpperCase()],
    );

    const detail = await inTenant(() => visitRequests.getVisitRequestById(id, permissions));
    const list = await inTenant(() =>
      visitRequests.listVisitRequests({ page: 1, limit: 100 }, permissions),
    );
    await schedule(id, people[0]!, 15);

    const [order] = (await dataSource.query(
      `SELECT customer_display_label AS label FROM ${q('execution_orders')}
        WHERE visit_request_id = $1`,
      [id],
    )) as Array<{ label: string }>;
    expect({
      detalle: detail.customerDisplayName,
      listado: list.items.find((item) => item.id === id)?.customerDisplayName,
      ot: order?.label,
    }).toEqual({
      detalle: 'Cliente sintético',
      listado: 'Cliente sintético',
      ot: 'Cliente sintético',
    });
  });

  it('rechaza a una persona inactiva, eliminada o inexistente sin escribir nada', async () => {
    const id = await insertVisitRequest();
    const before = await countRows('schedule_events');

    for (const person of [inactivePerson, deletedPerson, randomUUID()]) {
      await expect(schedule(id, person, 13)).rejects.toThrow(/activa y agendable del tenant/u);
    }

    expect(await countRows('schedule_events')).toBe(before);
    expect(await ordersOf([id])).toEqual([]);
  });

  it('un fallo técnico al leer la plantilla no deja evento, OT ni solicitud agendada', async () => {
    const id = await insertVisitRequest();
    const tables = ['schedule_events', 'work_orders', 'execution_orders'];
    const before = await Promise.all(tables.map(countRows));
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const templates = q('execution_order_templates');

    await dataSource.query(`ALTER TABLE ${templates} RENAME TO execution_order_templates_off`);
    try {
      await expect(schedule(id, people[0]!, 14)).rejects.toThrow(/execution_order_templates/u);
      expect(String(logError.mock.calls[0]?.[0])).toContain('sqlstate=42P01');
    } finally {
      logError.mockRestore();
      await dataSource.query(
        `ALTER TABLE ${q('execution_order_templates_off')} RENAME TO execution_order_templates`,
      );
    }

    expect(await Promise.all(tables.map(countRows))).toEqual(before);
    const [row] = (await dataSource.query(
      `SELECT status, schedule_event_id, execution_order_id FROM ${q('visit_requests')} WHERE id = $1`,
      [id],
    )) as Array<Record<string, unknown>>;
    expect(row).toEqual({
      status: VisitRequestStatus.READY_TO_SCHEDULE,
      schedule_event_id: null,
      execution_order_id: null,
    });
    // La solicitud queda agendable: el bloqueo y la transacción se liberaron.
    await expect(schedule(id, people[0]!, 14)).resolves.toMatchObject({
      status: VisitRequestStatus.SCHEDULED,
    });
  });

  it('lee las coordenadas como número y recomienda agenda para una solicitud con coordenadas guardadas', async () => {
    const id = await insertVisitRequest();
    await dataSource.query(
      `UPDATE ${q('visit_requests')} SET latitude = 4.6097100, longitude = -74.0817500 WHERE id = $1`,
      [id],
    );

    const [stored] = await dataSource.query(
      `SELECT latitude, longitude FROM ${q('visit_requests')} WHERE id = $1`,
      [id],
    );
    // El driver devuelve numeric como texto: la entidad es quien lo convierte.
    expect(typeof stored.latitude).toBe('string');
    const request = await inTenant(() =>
      visitRequests.prepareVisitRequestRecommendation(
        id,
        {
          durationMinutes: 60,
          candidateUserIds: [people[0]!],
          windowStartAt: '2099-11-03T13:00:00Z',
          windowEndAt: '2099-11-03T22:00:00Z',
        },
        actor,
        permissions,
      ),
    );

    const result = await inTenant(() => recommendations.recommend(request));
    expect(result.length).toBeGreaterThan(0);
    expect(request).toMatchObject({ latitude: 4.60971, longitude: -74.08175 });
  });

  describe('etapa y requisitos para coordinar una instalación (MOD05 CA-10 y CA-11)', () => {
    beforeAll(() => {
      applyInstallationRules = true;
    });
    afterAll(() => {
      applyInstallationRules = false;
    });

    let day = 1;
    const window = () => {
      const date = new Date(Date.UTC(2098, 2, day++)).toISOString().slice(0, 10);
      return { scheduledStartAt: `${date}T15:00:00Z`, scheduledEndAt: `${date}T16:00:00Z` };
    };

    /** Oportunidad que cumple §2, con los cambios que pida cada caso. */
    const opportunity = async (overrides: Record<string, unknown> = {}, consent = true) => {
      const id = randomUUID();
      await inTenant(() =>
        runInTenantSchema(dataSource, schemaName, async (qr) => {
          await qr.manager.save(
            ExpedienteRecord,
            Object.assign(new ExpedienteRecord(), {
              id,
              tenantId,
              createdBy: actor.sub,
              source: 'INSTALLATION_RULES_INTEGRATION',
              status: ExpedienteStatus.LISTO_PARA_INSTALACION,
              statusChangedAt: new Date(),
              personType: 'NATURAL',
              customerSegment: 'RESIDENTIAL',
              fullName: 'Persona sintética',
              documentType: 'CC',
              documentNumberEncrypted: 'valor-sintetico',
              phonePrimaryEncrypted: 'valor-sintetico',
              address: 'Dirección sintética',
              municipality: 'Soacha',
              stratum: 3,
              interestedPlanId: randomUUID(),
              feasibility: TechnicalViabilityResult.VIABLE,
              ...overrides,
            }),
          );
          if (!consent) return;
          await qr.manager.save(
            ConsentRecord,
            Object.assign(new ConsentRecord(), {
              tenantId,
              expedienteId: id,
              consentType: ConsentType.TRATAMIENTO_DATOS,
              status: ConsentStatus.ACEPTADO,
              channel: 'WEB',
              obtainedAt: new Date(),
              legalTextVersion: 'v1',
              createdBy: actor.sub,
            }),
          );
        }),
      );
      return id;
    };

    const createInstallation = (link: Record<string, unknown>, type = WfmWorkType.INSTALLATION) =>
      inTenant(() =>
        scheduleEvents.create(
          {
            type,
            title: 'Visita sintética',
            ...window(),
            assignedUserId: people[0]!,
            ...link,
          } as never,
          actor,
        ),
      );
    const crmOrder = (expedienteId: string) => ({
      workOrder: {
        type: 'INSTALLATION',
        priority: WorkOrderPriority.NORMAL,
        sourceContext: WorkOrderSourceContext.CRM,
        sourceRef: expedienteId,
        summary: 'Orden sintética',
      },
    });
    const scheduleRequest = (id: string) =>
      inTenant(() =>
        visitRequests.scheduleVisitRequest(
          id,
          { assignedUserId: people[0]!, ...window() },
          actor,
          permissions,
        ),
      );
    const writes = async () => ({
      events: await countRows('schedule_events'),
      workOrders: await countRows('work_orders'),
      executionOrders: await countRows('execution_orders'),
    });
    const requestStatus = async (id: string) =>
      (await dataSource.query(`SELECT status FROM ${q('visit_requests')} WHERE id = $1`, [id]))[0]
        .status as string;

    it.each([
      [
        'etapa anterior',
        { status: ExpedienteStatus.PRECALIFICADO },
        'Para coordinar la visita, la oportunidad debe pasar a Listo para instalación.',
        [],
      ],
      [
        'un requisito faltante',
        { interestedPlanId: null },
        'Para coordinar la visita falta: plan de interés.',
        ['Interés del cliente: Plan de interés'],
      ],
      [
        'viabilidad «No viable»',
        { feasibility: TechnicalViabilityResult.NOT_VIABLE },
        'La viabilidad técnica es «No viable». Corrige la evaluación o descarta la oportunidad.',
        ['Viabilidad técnica: La viabilidad técnica es «No viable»'],
      ],
    ])(
      'CA-10: con %s rechaza y no deja visita, orden ni solicitud agendada',
      async (_label, overrides, message, missingFields) => {
        const id = await opportunity(overrides);
        const requestId = await insertVisitRequest(id);
        const before = await writes();
        const rejection = {
          response: { code: 'INSTALLATION_REQUIREMENTS_NOT_MET', message, missingFields },
          status: 400,
        };

        await expect(createInstallation({ expedienteId: id })).rejects.toMatchObject(rejection);
        await expect(createInstallation(crmOrder(id))).rejects.toMatchObject(rejection);
        await expect(scheduleRequest(requestId)).rejects.toMatchObject(rejection);
        const linked = await createInstallation({ expedienteId: await opportunity() });
        await expect(
          inTenant(() => scheduleEvents.update(linked.id, { expedienteId: id }, actor)),
        ).rejects.toMatchObject(rejection);

        const after = await writes();
        // Solo la visita válida (con su orden) creada para probar el cambio de oportunidad.
        expect(after).toEqual({
          ...before,
          events: before.events + 1,
          executionOrders: before.executionOrders + 1,
        });
        expect(await requestStatus(requestId)).toBe(VisitRequestStatus.READY_TO_SCHEDULE);
        await expect(
          dataSource.query(`SELECT expediente_id FROM ${q('schedule_events')} WHERE id = $1`, [
            linked.id,
          ]),
        ).resolves.toEqual([{ expediente_id: linked.expedienteId }]);
      },
    );

    const rejected = { response: { code: 'INSTALLATION_REQUIREMENTS_NOT_MET' } };

    it('CA-10: sin autorización propia rechaza aunque otra oportunidad la tenga', async () => {
      await opportunity();
      const id = await opportunity({}, false);

      await expect(createInstallation({ expedienteId: id })).rejects.toMatchObject({
        response: { missingFields: ['Autorizaciones: Autorización de tratamiento de datos'] },
      });
    });

    it('CA-10: el vínculo solo por el origen comercial de la solicitud también se juzga', async () => {
      const id = await opportunity({ interestedPlanId: null });
      const requestId = await insertVisitRequest(null);
      await dataSource.query(`UPDATE ${q('visit_requests')} SET origin_ref = $2 WHERE id = $1`, [
        requestId,
        id.toUpperCase(),
      ]);

      await expect(scheduleRequest(requestId)).rejects.toMatchObject(rejected);
      expect(await requestStatus(requestId)).toBe(VisitRequestStatus.READY_TO_SCHEDULE);
    });

    it.each([
      ['anulada', `is_annulled = true, status = 'CANCELLED'`],
      ['cancelada', `status = 'CANCELLED'`],
      ['no ejecutada', `status = 'NOT_EXECUTED'`],
    ])(
      'CA-10: con la orden anterior %s, reagendar sin requisitos no toca la visita ni su orden',
      async (_label, closeOrder) => {
        const id = await opportunity();
        const requestId = await insertVisitRequest(id);
        const eventId = (await scheduleRequest(requestId)).scheduleEventId!;
        await inTenant(() => scheduleEvents.moveToPending(eventId, { intent: 'REPROGRAM' }, actor));
        await dataSource.query(
          `UPDATE ${q('execution_orders')} SET ${closeOrder} WHERE visit_request_id = $1`,
          [requestId],
        );
        await dataSource.query(
          `UPDATE ${q('expediente_records')} SET interested_plan_id = NULL WHERE id = $1`,
          [id],
        );
        const snapshot = async () => ({
          counts: await writes(),
          rows: await Promise.all(
            [
              [`${q('visit_requests')} WHERE id = $1`, requestId],
              [`${q('schedule_events')} WHERE id = $1`, eventId],
              [`${q('execution_orders')} WHERE visit_request_id = $1`, requestId],
              [
                `${q('work_orders')} WHERE id IN
                   (SELECT work_order_id FROM ${q('schedule_events')} WHERE id = $1)`,
                eventId,
              ],
            ].map(([from, key]) => dataSource.query(`SELECT * FROM ${from}`, [key])),
          ),
        });
        const before = await snapshot();

        await expect(scheduleRequest(requestId)).rejects.toMatchObject(rejected);
        expect(await snapshot()).toEqual(before);
      },
    );

    it('CA-10: una oportunidad inexistente o borrada responde 404', async () => {
      const deleted = await opportunity({ deletedAt: new Date() });
      const linked = await createInstallation({ expedienteId: await opportunity() });
      for (const id of [randomUUID(), deleted]) {
        const requestId = await insertVisitRequest(id);
        for (const attempt of [
          () => createInstallation({ expedienteId: id }),
          () => scheduleRequest(requestId),
          () => inTenant(() => scheduleEvents.update(linked.id, { expedienteId: id }, actor)),
        ]) {
          await expect(attempt()).rejects.toMatchObject({ status: 404 });
        }
      }
    });

    it('CA-11: cliente activo, instalación agendada y otros tipos de trabajo siguen pasando', async () => {
      const active = await opportunity({
        status: ExpedienteStatus.CLIENTE_ACTIVO,
        interestedPlanId: null,
      });
      const scheduled = await opportunity({ status: ExpedienteStatus.INSTALACION_AGENDADA });
      const early = await opportunity({ status: ExpedienteStatus.PRECALIFICADO });

      await expect(createInstallation({ expedienteId: active })).resolves.toBeDefined();
      await expect(createInstallation({ expedienteId: scheduled })).resolves.toBeDefined();
      await expect(
        createInstallation({ expedienteId: early }, WfmWorkType.SUPPORT),
      ).resolves.toBeDefined();
    });

    it('CA-11: repetir, editar, mover, reprogramar y volver a agendar no vuelven a juzgar', async () => {
      const id = await opportunity();
      const requestId = await insertVisitRequest(id);
      const scheduled = await scheduleRequest(requestId);
      const eventId = scheduled.scheduleEventId!;
      // La oportunidad deja de cumplir después de tener la visita.
      await dataSource.query(
        `UPDATE ${q('expediente_records')} SET status = 'PRECALIFICADO', interested_plan_id = NULL
          WHERE id = $1`,
        [id],
      );

      await expect(scheduleRequest(requestId)).resolves.toMatchObject({
        scheduleEventId: eventId,
      });
      await expect(
        inTenant(() => scheduleEvents.update(eventId, { expedienteId: id, ...window() }, actor)),
      ).resolves.toBeDefined();
      await expect(rescheduleEvent(eventId, 20)).resolves.toBeDefined();
      await inTenant(() => scheduleEvents.moveToPending(eventId, { intent: 'REPROGRAM' }, actor));
      await expect(scheduleRequest(requestId)).resolves.toMatchObject({
        scheduleEventId: eventId,
      });
    });
  });
});
