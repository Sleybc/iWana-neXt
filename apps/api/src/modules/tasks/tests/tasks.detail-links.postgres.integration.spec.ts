import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import {
  dataSourceOptions,
  ExecutionOrder,
  OperationalTask,
  runInTenantSchema,
  ScheduleEvent,
  SupportTicket,
  TaskAssignmentHistory,
  TaskTimelineEvent,
  TenantContext,
  User,
  VisitRequest,
} from '@iwana/db';
import {
  AccessPermissionKey as P,
  ExecutionOrderStatus,
  ScheduleEventStatus,
  TaskExecutionMode,
  TaskOriginContext,
  TaskPriority,
  TaskRecipientType,
  TaskResponsibleType,
  TaskStatus,
  TaskType,
  TicketRequesterType,
  TicketType,
  UserRole,
  UserStatus,
  VisitRequestStatus,
  WfmWorkType,
  WorkOrderPriority,
  WorkOrderSourceContext,
} from '@iwana/shared';
import { AssuranceTicketReferenceReadAdapter } from '../../assurance/ports/assurance-ticket-reference-read.adapter';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { UsersService } from '../../users/users.service';
import { WfmTaskVisitReadAdapter } from '../../wfm/ports/wfm-task-visit-read.adapter';
import { OperationalTaskTitularErasureParticipant } from '../privacy/operational-task-titular-erasure.participant';
import { TaskAssignmentService } from '../services/task-assignment.service';
import { TaskLinksService } from '../services/task-links.service';
import { TaskTimelineService } from '../services/task-timeline.service';
import { TasksService } from '../services/tasks.service';

jest.mock('otplib', () => ({
  TOTP: class {},
  NobleCryptoPlugin: class {},
  ScureBase32Plugin: class {},
}));

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const integrationTenantSlug = process.env['E2E_TENANT_SLUG'];
const describeWithDb = dbAvailable && integrationTenantSlug ? describe : describe.skip;

/** `GET /tasks/:id/links`, nombres de los historiales y motivo del bloqueo contra PostgreSQL. */
describeWithDb('Detalle de tarea contra PostgreSQL real', () => {
  let dataSource: DataSource;
  let tasks: TasksService;
  let links: TaskLinksService;
  let tenantId: string;
  let schemaName: string;
  const run = randomUUID().slice(0, 8);
  const me = randomUUID();
  const creator = randomUUID();
  const other = randomUUID();
  const created = {
    operational_tasks: [] as string[],
    task_timeline_events: [] as string[],
    visit_requests: [] as string[],
    schedule_events: [] as string[],
    execution_orders: [] as string[],
    support_tickets: [] as string[],
    users: [me, creator, other] as string[],
  };
  let sequence = 0;

  const NONE = new Set<string>();
  const DISPATCHER = new Set<string>([
    P.WFM_DISPATCH_READ,
    P.WFM_SCHEDULE_READ,
    P.WFM_VISIT_REQUESTS_READ,
    P.OPERATIONS_EXECUTION_ORDERS_READ,
    P.ASSURANCE_TICKETS_READ,
  ]);
  const TECHNICIAN = new Set<string>([
    P.WFM_SCHEDULE_READ,
    P.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
    P.ASSURANCE_TICKETS_READ_ASSIGNED,
  ]);

  const actor = (sub = me): JwtPayload => ({
    sub,
    email: 'detalle-tareas@example.test',
    role: UserRole.ADMIN,
    tenantId,
    schemaName,
    jti: randomUUID(),
    type: 'tenant',
  });
  const inTenant = <T>(work: () => Promise<T>) =>
    TenantContext.run({ tenantId, schemaName, tenantSlug: integrationTenantSlug! }, work);
  const sql = (query: string, params: unknown[]) =>
    runInTenantSchema(dataSource, schemaName, (qr) => qr.query(query, params));

  const insert = async <T extends object>(
    table: keyof typeof created,
    entity: new () => T,
    values: Partial<T> & { id?: string },
  ): Promise<string> => {
    const id = values.id ?? randomUUID();
    await runInTenantSchema(dataSource, schemaName, (qr) =>
      qr.manager.insert(entity, { tenantId, ...values, id } as never),
    );
    created[table].push(id);
    return id;
  };

  const task = (values: Partial<OperationalTask> = {}) =>
    insert('operational_tasks', OperationalTask, {
      taskNumber: `TD-${run}-${(sequence += 1)}`,
      type: TaskType.INTERNAL_OPERATION,
      status: TaskStatus.IN_PROGRESS,
      priority: TaskPriority.NORMAL,
      title: 'Prueba de detalle',
      originContext: TaskOriginContext.MANUAL,
      responsibleType: TaskResponsibleType.USER,
      responsibleRefId: me,
      recipientType: TaskRecipientType.INTERNAL_AREA,
      recipientRefId: 'operaciones',
      executionMode: TaskExecutionMode.FIELD_SERVICE,
      createdByUserId: creator,
      ...values,
    });

  const event = (values: Partial<ScheduleEvent> = {}) =>
    insert('schedule_events', ScheduleEvent, {
      type: WfmWorkType.INSTALLATION,
      status: ScheduleEventStatus.SCHEDULED,
      title: 'Cita de prueba',
      scheduledStartAt: new Date('2099-01-02T13:00:00Z'),
      scheduledEndAt: new Date('2099-01-02T14:00:00Z'),
      assignedUserId: me,
      createdBy: creator,
      ...values,
    });

  const visit = (taskId: string, values: Partial<VisitRequest> = {}) =>
    insert('visit_requests', VisitRequest, {
      status: VisitRequestStatus.SCHEDULED,
      originContext: WorkOrderSourceContext.TASKS,
      originRef: taskId,
      workType: WfmWorkType.INSTALLATION,
      priority: WorkOrderPriority.NORMAL,
      title: 'Solicitud de prueba',
      requestedByUserId: creator,
      ...values,
    });

  const order = (taskId: string, values: Partial<ExecutionOrder> = {}) =>
    insert('execution_orders', ExecutionOrder, {
      executionOrderNumber: `OTE-${run}-${(sequence += 1)}`,
      originContext: 'TASKS',
      taskId,
      customerDisplayLabel: 'Cliente de prueba',
      workType: WfmWorkType.INSTALLATION,
      workSummary: 'Trabajo de prueba',
      status: ExecutionOrderStatus.ASSIGNED,
      assignedTechnicianId: me,
      ...values,
    });

  const ticket = (values: Partial<SupportTicket> = {}) =>
    insert('support_tickets', SupportTicket, {
      ticketNumber: `TCK-${run}-${(sequence += 1)}`,
      type: Object.values(TicketType)[0]!,
      subject: 'Caso de prueba',
      requesterType: Object.values(TicketRequesterType)[0]!,
      assignedUserId: me,
      createdByUserId: creator,
      ...values,
    });

  const linksOf = (id: string, permissions: ReadonlySet<string>, sub = me) =>
    inTenant(async () =>
      links.resolve(await tasks.findReadableTask(id, actor(sub), 'ALL'), actor(sub), permissions),
    );

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        OperationalTask,
        TaskTimelineEvent,
        TaskAssignmentHistory,
        ExecutionOrder,
        ScheduleEvent,
        VisitRequest,
        SupportTicket,
        User,
      ],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 2, min: 1 },
    });
    await dataSource.initialize();
    const tenants = (await dataSource.query(
      'SELECT id, schema_name FROM public.tenants WHERE slug = $1 LIMIT 1',
      [integrationTenantSlug],
    )) as Array<{ id: string; schema_name: string }>;
    if (!tenants[0]) throw new Error('No existe el tenant indicado para la integración de tareas.');
    tenantId = tenants[0].id;
    schemaName = tenants[0].schema_name;

    const users = Object.assign(Object.create(UsersService.prototype) as UsersService, {
      dataSource,
    });
    tasks = new TasksService(dataSource, new TaskTimelineService(dataSource), users, {
      getOrThrow: () => 'integration-secret-'.padEnd(40, 'x'),
    } as unknown as ConfigService);
    links = new TaskLinksService(
      dataSource,
      new WfmTaskVisitReadAdapter(),
      new AssuranceTicketReferenceReadAdapter(),
    );

    for (const [id, firstName, lastName] of [
      [me, 'Ana', 'Torres'],
      [creator, null, null],
      [other, 'Luis', 'Rey'],
    ] as const) {
      await runInTenantSchema(dataSource, schemaName, (qr) =>
        qr.manager.insert(User, {
          id,
          tenantId,
          email: `${id}@example.test`,
          emailHash: id.replace(/-/g, '').repeat(2),
          passwordHash: 'x'.repeat(60),
          role: UserRole.SUPPORT,
          status: UserStatus.ACTIVE,
          firstName,
          lastName,
        }),
      );
    }
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    if (schemaName) {
      await sql('DELETE FROM task_timeline_events WHERE task_id = ANY($1::uuid[])', [
        created.operational_tasks,
      ]);
      await sql('DELETE FROM task_assignment_history WHERE task_id = ANY($1::uuid[])', [
        created.operational_tasks,
      ]);
      for (const [table, ids] of Object.entries(created)) {
        if (ids.length) await sql(`DELETE FROM ${table} WHERE id = ANY($1::uuid[])`, [ids]);
      }
    }
    await dataSource.destroy();
  });

  it('el técnico abre su cita y su orden; la cita y la orden ajenas quedan sin id', async () => {
    const own = await task({ ticketId: await ticket() });
    const ownEvent = await event();
    const requestId = await visit(own, { scheduleEventId: ownEvent });
    const ownOrder = await order(own, { scheduleEventId: ownEvent });
    await expect(linksOf(own, TECHNICIAN)).resolves.toMatchObject({
      visit: { state: 'FOUND', scheduleEventId: ownEvent, visitRequestId: null },
      executionOrder: { state: 'FOUND', id: ownOrder, total: null },
      supportTicket: { state: 'FOUND' },
    });
    await expect(linksOf(own, DISPATCHER)).resolves.toMatchObject({
      visit: { visitRequestId: requestId, scheduleEventId: ownEvent },
      executionOrder: { id: ownOrder, total: 1 },
    });

    const foreign = await task({ ticketId: await ticket({ assignedUserId: other }) });
    // De otra sede: el resumen no trae id ni sede.
    const site = randomUUID();
    const foreignEvent = await event({ assignedUserId: other, organizationSiteId: site });
    await visit(foreign, { scheduleEventId: foreignEvent, organizationSiteId: site });
    await order(foreign, { assignedTechnicianId: other });
    const result = await linksOf(foreign, TECHNICIAN);
    expect(result).toEqual({
      visit: {
        state: 'FOUND',
        requestStatus: 'SCHEDULED',
        appointmentStatus: 'SCHEDULED',
        scheduledStartAt: '2099-01-02T13:00:00.000Z',
        visitRequestId: null,
        scheduleEventId: null,
      },
      executionOrder: {
        state: 'FOUND',
        number: expect.any(String),
        status: 'ASSIGNED',
        id: null,
        total: null,
      },
      supportTicket: { state: 'HIDDEN' },
    });
  });

  it('orden en CREATED sin técnico: sin id; anulada: no sale ni cuenta', async () => {
    const id = await task();
    const first = await order(id, {
      status: ExecutionOrderStatus.CREATED,
      assignedTechnicianId: null,
    });
    await expect(linksOf(id, TECHNICIAN)).resolves.toMatchObject({
      executionOrder: { state: 'FOUND', id: null, status: 'CREATED' },
    });

    // Anular: la cita se cancela y se borra, y la solicitud vuelve a pendientes sin cita ni orden.
    const cancelled = await event({ status: ScheduleEventStatus.CANCELLED, deletedAt: new Date() });
    await visit(id, { status: VisitRequestStatus.READY_TO_SCHEDULE });
    await sql(
      `UPDATE execution_orders SET status = 'CANCELLED', is_annulled = true,
              schedule_event_id = $2 WHERE id = $1`,
      [first, cancelled],
    );
    await expect(linksOf(id, DISPATCHER)).resolves.toMatchObject({
      visit: {
        state: 'FOUND',
        requestStatus: 'READY_TO_SCHEDULE',
        appointmentStatus: null,
        scheduledStartAt: null,
      },
      executionOrder: { state: 'NONE' },
    });
  });

  it('reprogramada, devuelta, en pendientes, sin solicitud y retirada', async () => {
    const id = await task();
    const eventId = await event();
    const requestId = await visit(id, { scheduleEventId: eventId });
    await sql(
      `UPDATE schedule_events SET status = 'RESCHEDULED',
              scheduled_start_at = '2099-02-03T15:00:00Z',
              scheduled_end_at = '2099-02-03T16:00:00Z' WHERE id = $1`,
      [eventId],
    );
    await expect(linksOf(id, DISPATCHER)).resolves.toMatchObject({
      visit: { scheduledStartAt: '2099-02-03T15:00:00.000Z', scheduleEventId: eventId },
    });

    await sql(`UPDATE schedule_events SET status = 'SCHEDULED', deleted_at = now() WHERE id = $1`, [
      eventId,
    ]);
    await sql(`UPDATE visit_requests SET status = 'READY_TO_SCHEDULE' WHERE id = $1`, [requestId]);
    await expect(linksOf(id, DISPATCHER)).resolves.toMatchObject({
      visit: { state: 'FOUND', scheduledStartAt: null, scheduleEventId: null },
    });

    await sql(
      `UPDATE visit_requests SET status = 'REQUIRES_RESCHEDULE', schedule_event_id = NULL
        WHERE id = $1`,
      [requestId],
    );
    await expect(linksOf(id, DISPATCHER)).resolves.toMatchObject({
      visit: { requestStatus: 'REQUIRES_RESCHEDULE', scheduledStartAt: null },
    });

    await sql('UPDATE visit_requests SET deleted_at = now() WHERE id = $1', [requestId]);
    await expect(linksOf(id, DISPATCHER)).resolves.toMatchObject({ visit: { state: 'NONE' } });

    const direct = await task();
    const directEvent = await event();
    await order(direct, { scheduleEventId: directEvent });
    await expect(linksOf(direct, DISPATCHER)).resolves.toMatchObject({
      visit: {
        state: 'FOUND',
        requestStatus: null,
        appointmentStatus: 'SCHEDULED',
        scheduleEventId: directEvent,
        visitRequestId: null,
      },
    });
  });

  it('las referencias escritas en la tarea no abren la visita ni la orden de otros (C11-3)', async () => {
    const victim = await task({ responsibleRefId: other });
    const victimEvent = await event({ assignedUserId: other });
    await visit(victim, { scheduleEventId: victimEvent });
    const victimOrder = await order(victim, { assignedTechnicianId: other });

    const id = await task();
    await inTenant(() => tasks.linkScheduleEvent(id, { scheduleEventId: victimEvent }, actor()));
    await inTenant(() => tasks.linkWorkOrder(id, { workOrderId: victimOrder }, actor()));

    await expect(linksOf(id, DISPATCHER)).resolves.toMatchObject({
      visit: { state: 'NONE' },
      executionOrder: { state: 'NONE' },
    });
  });

  it('las filas de otro tenant no existen', async () => {
    const foreignTenant = randomUUID();
    const foreignTicket = await ticket({ tenantId: foreignTenant });
    const id = await task({ ticketId: foreignTicket });
    const eventId = await event({ tenantId: foreignTenant });
    await visit(id, { tenantId: foreignTenant, scheduleEventId: eventId });
    await order(id, { tenantId: foreignTenant });
    await expect(linksOf(id, DISPATCHER)).resolves.toEqual({
      visit: { state: 'NONE' },
      executionOrder: { state: 'NONE' },
      supportTicket: { state: 'HIDDEN' },
    });
  });

  it('caso inexistente o con referencia que no es un id: la misma respuesta (C11-7)', async () => {
    for (const ticketId of [randomUUID(), 'TCK-escrito-a-mano']) {
      const id = await task({ ticketId });
      for (const permissions of [DISPATCHER, TECHNICIAN]) {
        await expect(linksOf(id, permissions)).resolves.toMatchObject({
          supportTicket: { state: 'HIDDEN' },
        });
      }
    }
  });

  it('quien solo creó la tarea recibe HIDDEN', async () => {
    const id = await task({ responsibleRefId: other, createdByUserId: me });
    await visit(id);
    await order(id);
    await expect(linksOf(id, NONE)).resolves.toMatchObject({
      visit: { state: 'HIDDEN' },
      executionOrder: { state: 'HIDDEN' },
    });
  });

  it('nombres al leer, motivo en el historial y nada de él tras borrar al titular', async () => {
    const subscriberId = randomUUID();
    const id = await task({
      recipientType: TaskRecipientType.SUBSCRIBER,
      recipientRefId: subscriberId,
      responsibleRefId: creator,
    });
    const response = await inTenant(() =>
      tasks.transitionStatus(
        id,
        { status: TaskStatus.BLOCKED, notes: 'Motivo marcado' },
        actor(),
        'ALL',
      ),
    );
    // Responsable sin nombre ni apellido: `null`, nunca el correo.
    expect(response.responsibleLabel).toBeNull();

    const before = await inTenant(() => tasks.listTimeline(id, actor(), 'ALL'));
    expect(before).toEqual([
      expect.objectContaining({
        eventType: 'BLOCKED',
        actorLabel: 'Ana Torres',
        payload: { to: 'BLOCKED', notes: 'Motivo marcado' },
      }),
    ]);

    await sql(
      `INSERT INTO task_assignment_history
         (id, tenant_id, task_id, previous_responsible_type, previous_responsible_ref_id,
          new_responsible_type, new_responsible_ref_id, actor_user_id)
       VALUES (gen_random_uuid(), $1, $2, 'USER', $3, 'USER', $4, $5)`,
      [tenantId, id, other, creator, me],
    );
    await expect(
      inTenant(() => tasks.listAssignmentHistory(id, actor(), 'ALL')),
    ).resolves.toMatchObject([
      { actorLabel: 'Ana Torres', previousResponsibleLabel: 'Luis Rey', newResponsibleLabel: null },
    ]);
    await sql('UPDATE users SET deleted_at = now() WHERE id = $1', [me]);
    await expect(inTenant(() => tasks.listTimeline(id, actor(), 'ALL'))).resolves.toMatchObject([
      { actorLabel: null },
    ]);

    const participant = new OperationalTaskTitularErasureParticipant({} as ConfigService);
    const scope = {
      tenantId,
      expedienteIds: [],
      subscriberIds: [subscriberId],
      cryptoKeys: {
        hashKey: Buffer.alloc(32, 1),
        activeEncryptionKey: Buffer.alloc(32, 2),
        previousEncryptionKey: null,
      },
    } as never;
    await inTenant(() =>
      runInTenantSchema(dataSource, schemaName, async (qr) => {
        await participant.resolveScope(scope, qr);
        await participant.apply(scope, qr, 'apply');
      }),
    );

    const after = await inTenant(() => tasks.listTimeline(id, actor(), 'ALL'));
    expect(after.map((item) => item.payload)).toEqual([{}]);
    expect(JSON.stringify(after)).not.toContain('Motivo marcado');
  });

  it('con dos solicitudes sale la abierta, y la de otro origen no cuenta', async () => {
    const id = await task();
    const openEvent = await event();
    const open = await visit(id, { scheduleEventId: openEvent });
    // Posteriores a la abierta: la terminada y la de otro origen.
    await visit(id, {
      status: VisitRequestStatus.CLOSED,
      createdAt: new Date('2099-01-01T00:00:00Z'),
    });
    await visit(id, {
      originContext: WorkOrderSourceContext.CRM,
      createdAt: new Date('2099-01-02T00:00:00Z'),
    });
    await expect(linksOf(id, DISPATCHER)).resolves.toMatchObject({
      visit: { state: 'FOUND', visitRequestId: open, requestStatus: 'SCHEDULED' },
    });
  });

  it('no responsable con read_assigned: ve su orden y de las demás no sabe nada', async () => {
    const values = { responsibleRefId: other };
    const mine = await task(values);
    const mineOrder = await order(mine);
    await expect(linksOf(mine, TECHNICIAN)).resolves.toMatchObject({
      visit: { state: 'HIDDEN' },
      executionOrder: { state: 'FOUND', id: mineOrder, total: null },
    });
    const foreign = await task(values);
    await order(foreign, { assignedTechnicianId: other });
    for (const id of [foreign, await task(values)]) {
      await expect(linksOf(id, TECHNICIAN)).resolves.toMatchObject({
        executionOrder: { state: 'HIDDEN' },
      });
    }
  });

  it('resolver y bloquear a la vez no reabre la tarea', async () => {
    const id = await task();
    const first = dataSource.createQueryRunner();
    await first.connect();
    await first.startTransaction();
    let second: Promise<unknown>;
    try {
      await first.query(`SET LOCAL search_path TO "${schemaName}"`);
      await first.query(`UPDATE operational_tasks SET status = 'RESOLVED' WHERE id = $1`, [id]);
      // La segunda arranca con la primera sin confirmar: espera en la fila.
      second = inTenant(() =>
        tasks.transitionStatus(id, { status: TaskStatus.BLOCKED }, actor(), 'ALL'),
      ).then(
        () => 'aplicada',
        (error: unknown) => error,
      );
      await new Promise((resolve) => setTimeout(resolve, 500));
      await first.commitTransaction();
    } finally {
      if (first.isTransactionActive) await first.rollbackTransaction();
      await first.release();
    }
    await expect(second).resolves.toBeInstanceOf(BadRequestException);
    await expect(sql('SELECT status FROM operational_tasks WHERE id = $1', [id])).resolves.toEqual([
      { status: 'RESOLVED' },
    ]);
    await expect(inTenant(() => tasks.listTimeline(id, actor(), 'ALL'))).resolves.toEqual([]);
  });

  /**
   * Corre `operation` mientras otra transacción cambia la tarea sin confirmar, y confirma en el peor
   * momento: entre la lectura de la tarea y su guardado. Con la fila bloqueada no llega a guardar y
   * confirma el temporizador.
   */
  const racing = async (id: string, change: string, operation: () => Promise<unknown>) => {
    const first = dataSource.createQueryRunner();
    await first.connect();
    await first.startTransaction();
    let confirmation: Promise<void> | undefined;
    const confirm = () => (confirmation ??= first.commitTransaction());
    const original = EntityManager.prototype.save;
    const save = jest.spyOn(EntityManager.prototype, 'save').mockImplementationOnce(async function (
      this: EntityManager,
      ...args: unknown[]
    ) {
      await confirm();
      return (original as (...values: unknown[]) => Promise<unknown>).apply(this, args);
    } as never);
    try {
      await first.query(`SET LOCAL search_path TO "${schemaName}"`);
      await first.query(`UPDATE operational_tasks SET ${change} WHERE id = $1`, [id]);
      const second = inTenant(operation).then(
        () => 'aplicada',
        (error: unknown) => error,
      );
      await new Promise((resolve) => setTimeout(resolve, 500));
      await confirm();
      return await second;
    } finally {
      save.mockRestore();
      if (first.isTransactionActive) await first.rollbackTransaction();
      await first.release();
    }
  };

  it('el cierre de la orden no repone el título ni el destinatario viejos', async () => {
    const id = await task({ recipientLabel: 'Anterior' });
    const outcome = await racing(id, "title = 'Nuevo', recipient_label = NULL", () =>
      runInTenantSchema(dataSource, schemaName, (qr) =>
        tasks.applyExecutionOrderClosureWithManager(
          qr.manager,
          tenantId,
          id,
          { status: TaskStatus.RESOLVED, executionOrderId: randomUUID() },
          actor(),
        ),
      ),
    );
    expect(outcome).toBe('aplicada');
    await expect(
      sql('SELECT status, title, recipient_label FROM operational_tasks WHERE id = $1', [id]),
    ).resolves.toEqual([{ status: 'RESOLVED', title: 'Nuevo', recipient_label: null }]);
  });

  const assignments = () =>
    new TaskAssignmentService(dataSource, new TaskTimelineService(dataSource), {
      findOne: async () => ({ status: UserStatus.ACTIVE, role: UserRole.SUPPORT }),
      findDisplayNamesByIds: async () => new Map<string, string>(),
    } as unknown as UsersService);

  it.each<[string, boolean, (id: string) => Promise<unknown>]>([
    ['editar', false, (id) => tasks.update(id, { title: 'Otro título' }, actor())],
    [
      'reasignar',
      false,
      (id) =>
        assignments().assign(
          id,
          { responsibleType: TaskResponsibleType.USER, responsibleRefId: other },
          actor(),
        ),
    ],
    [
      'vincular la cita',
      true,
      (id) => tasks.linkScheduleEvent(id, { scheduleEventId: randomUUID() }, actor()),
    ],
    [
      'vincular la orden',
      true,
      (id) => tasks.linkWorkOrder(id, { workOrderId: randomUUID() }, actor()),
    ],
  ])('resolver y %s a la vez no reabre la tarea', async (_case, allowed, operation) => {
    const id = await task();
    const outcome = await racing(id, "status = 'RESOLVED'", () => operation(id));
    await expect(sql('SELECT status FROM operational_tasks WHERE id = $1', [id])).resolves.toEqual([
      { status: 'RESOLVED' },
    ]);
    if (allowed) expect(outcome).toBe('aplicada');
    else expect(outcome).toBeInstanceOf(BadRequestException);
  });
});
