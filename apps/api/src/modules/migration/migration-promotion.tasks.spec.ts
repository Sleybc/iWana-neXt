import { MigrationPromotionService } from './migration-promotion.service';

/**
 * Ola D, tarea 7 (plan 2026-11-28): la actividad leída por API llega al historial del ticket y
 * cada tarea cerrada del ticket promueve una orden de trabajo histórica enlazada. El camino
 * completo contra PostgreSQL lo cubre la integración de la ola.
 */
const ACTOR = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROMOTER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ANA = '11111111-1111-4111-8111-111111111111';
const LUIS = '22222222-2222-4222-8222-222222222222';
const SUBSCRIBER = '44444444-4444-4444-8444-444444444444';
const BATCH = '55555555-5555-4555-8555-555555555555';
const TENANT = '66666666-6666-4666-8666-666666666666';
const SCHEMA = 'tenant_prueba';
const tenant = { tenantId: TENANT, schemaName: SCHEMA, tenantSlug: 'prueba' };

/** Usuarios de UISP: 7 → Ana, 8 → Luis; 404 sin equivalencia. */
const mappingRows = [
  { kind: 'USUARIO', external_value: '7', action: 'EQUIVALE', target_ref: ANA },
  { kind: 'USUARIO', external_value: '8', action: 'EQUIVALE', target_ref: LUIS },
];

const linkActivity = (jobId: number, userId: number, createdAt: string) => ({
  id: 900 + jobId,
  userId,
  type: 'assignment_job',
  createdAt,
  jobAssignment: { assignedJobId: jobId, type: 'add' },
});

function row(entity: string, externalId: string, raw: unknown, derived: Record<string, unknown>) {
  return {
    id: `${entity}-${externalId}`,
    entity,
    external_id: externalId,
    status: 'VALIDO' as 'VALIDO' | 'RECHAZADO',
    rejection_reason: null,
    payload: { source: { fileIndex: 0 }, raw, derived },
  };
}

const task = (jobId: number, extra: Record<string, unknown> = {}) =>
  row(
    'TAREA',
    `uisp:job:${jobId}`,
    { id: String(jobId) },
    {
      clientExternalId: 'uisp:client:1',
      jobId: String(jobId),
      ticketExternalId: 'uisp:ticket:1',
      closed: true,
      status: 2,
      startedAt: '2023-04-01T09:00:00.000Z',
      closedAt: '2023-04-01T11:00:00.000Z',
      assignedUserId: '7',
      ...extra,
    },
  );

function build(
  options: { created?: boolean; stagedRows?: Array<Record<string, unknown>>; batch?: object } = {},
) {
  const batch = options.batch ?? {
    status: 'PROMOVIDO',
    purged_at: null,
    created_by: ACTOR,
    promoted_by: PROMOTER,
  };
  const qr = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    manager: { marker: 'manager' },
    query: jest.fn(async (sql: string, _params?: unknown[]) => {
      if (sql.includes('FROM migration_batches')) return [batch];
      if (sql.includes('FROM migration_mappings')) return mappingRows;
      if (sql.includes('FROM migration_staging_records')) return options.stagedRows ?? [];
      return [];
    }),
  };
  const crypto = { decryptPayload: (value: string) => JSON.parse(value) };
  const users = {
    existingUserIds: jest.fn(
      async (_ctx: unknown, ids: string[]) =>
        new Set(ids.filter((id) => id === ANA || id === LUIS)),
    ),
  };
  const crm = {
    findSubscribers: jest
      .fn()
      .mockResolvedValue(
        new Map([['uisp:client:1', { id: SUBSCRIBER, anonymized: false, deleted: false }]]),
      ),
  };
  const support = {
    findTickets: jest.fn().mockResolvedValue(new Map()),
    createImportedTicket: jest.fn().mockResolvedValue({ ticketId: 'ticket-1', commentIds: [] }),
    linkImportedWorkOrder: jest.fn().mockResolvedValue({ linked: true }),
    refreshImportedAuthors: jest
      .fn()
      .mockResolvedValue({ tickets: 0, comments: 0, respected: 0, events: 0, changes: [] }),
  };
  const billing = {
    refreshImportedPaymentAuthors: jest
      .fn()
      .mockResolvedValue({ payments: 0, respected: 0, changes: [] }),
  };
  let sequence = 0;
  const workOrders = {
    createImportedWorkOrder: jest.fn(async (_manager: unknown, _input: unknown) => ({
      workOrderId: `wo-${++sequence}`,
      created: options.created ?? true,
    })),
    refreshImportedAssignee: jest.fn().mockResolvedValue(false),
  };
  const audit = { logWithin: jest.fn().mockResolvedValue(undefined) };
  const service = new MigrationPromotionService(
    { createQueryRunner: () => qr } as never,
    {} as never,
    {} as never,
    crypto as never,
    {} as never,
    {} as never,
    crm as never,
    billing as never,
    support as never,
    {} as never,
    audit as never,
    users as never,
    workOrders as never,
  );
  return { service, qr, support, workOrders, audit };
}

type Internals = {
  loadMappings: (tenant: unknown) => Promise<unknown>;
  userResolver: (
    qr: unknown,
    tenantId: string,
    mappings: unknown,
  ) => Promise<(n: string) => string | null>;
  promoteTitular: (...args: unknown[]) => Promise<void>;
};

async function promote(
  built: ReturnType<typeof build>,
  rows: ReturnType<typeof row>[],
  resolver: 'mapped' | 'none' = 'mapped',
) {
  const internals = built.service as unknown as Internals;
  const mappings = await internals.loadMappings(tenant);
  const resolve =
    resolver === 'mapped' ? await internals.userResolver(built.qr, TENANT, mappings) : () => null;
  const group = {
    subscriber: row('SUSCRIPTOR', 'uisp:client:1', {}, {}),
    rows,
  };
  await internals.promoteTitular(
    built.qr,
    tenant,
    BATCH,
    ACTOR,
    group,
    mappings,
    new Map(),
    [],
    resolve,
  );
}

const metasOf = (qr: ReturnType<typeof build>['qr'], rowId: string) =>
  qr.query.mock.calls
    .filter(
      ([sql, params]) =>
        String(sql).includes('promotion_meta = $3') && (params as unknown[])[0] === rowId,
    )
    .map(([, params]) => JSON.parse(String((params as unknown[])[2])) as Record<string, unknown>);

describe('MigrationPromotionService — actividad del ticket leída por API (ola D)', () => {
  it('une derived.apiActivity al historial importado del ticket', async () => {
    const built = build();
    const ticket = row(
      'TICKET',
      'uisp:ticket:1',
      { public: true, activity: [] },
      {
        clientExternalId: 'uisp:client:1',
        apiActivity: [
          {
            id: 5,
            userId: 7,
            type: 'status_change',
            createdAt: '2023-03-02T00:00:00Z',
            statusChange: { previousStatus: 0, status: 3 },
          },
        ],
      },
    );
    await promote(built, [ticket]);
    const [, input] = built.support.createImportedTicket.mock.calls[0]!;
    expect(input.history).toEqual([
      expect.objectContaining({
        type: 'CLOSED',
        occurredAt: '2023-03-02T00:00:00.000Z',
        actorUserId: ANA,
      }),
    ]);
  });
});

describe('MigrationPromotionService — tareas como órdenes de trabajo (ola D)', () => {
  const ticketWithLinks = (links: unknown[] = []) =>
    row(
      'TICKET',
      'uisp:ticket:1',
      { public: true, activity: links },
      { clientExternalId: 'uisp:client:1' },
    );

  it('crea la orden con el técnico por equivalencia, la enlaza con la fecha y autor de assignment_job y marca la tarea', async () => {
    const built = build();
    const job = task(10);
    await promote(built, [ticketWithLinks([linkActivity(10, 8, '2023-04-01T08:00:00Z')]), job]);

    expect(built.workOrders.createImportedWorkOrder).toHaveBeenCalledTimes(1);
    expect(built.workOrders.createImportedWorkOrder).toHaveBeenCalledWith(built.qr.manager, {
      tenantId: TENANT,
      batchId: BATCH,
      externalId: 'uisp:job:10',
      closedAt: new Date('2023-04-01T11:00:00.000Z'),
      createdAt: new Date('2023-04-01T09:00:00.000Z'),
      assignedUserId: ANA,
      promotedBy: ACTOR,
    });
    expect(built.support.linkImportedWorkOrder).toHaveBeenCalledWith(built.qr.manager, {
      tenantId: TENANT,
      batchId: BATCH,
      ticketId: 'ticket-1',
      workOrderId: 'wo-1',
      occurredAt: new Date('2023-04-01T08:00:00.000Z'),
      actorUserId: LUIS,
    });
    expect(metasOf(built.qr, job.id)).toEqual([{ importedBy: ACTOR }]);
  });

  it('sin assignment_job usa la fecha de cierre y el técnico', async () => {
    const built = build();
    await promote(built, [ticketWithLinks(), task(10)]);
    expect(built.support.linkImportedWorkOrder).toHaveBeenCalledWith(
      built.qr.manager,
      expect.objectContaining({
        occurredAt: new Date('2023-04-01T11:00:00.000Z'),
        actorUserId: ANA,
      }),
    );
  });

  it('sin equivalencia del técnico la orden queda a nombre de quien promueve', async () => {
    const built = build();
    await promote(built, [ticketWithLinks(), task(10, { assignedUserId: '404' })]);
    expect(built.workOrders.createImportedWorkOrder).toHaveBeenCalledWith(
      built.qr.manager,
      expect.objectContaining({ assignedUserId: ACTOR }),
    );
    expect(built.support.linkImportedWorkOrder).toHaveBeenCalledWith(
      built.qr.manager,
      expect.objectContaining({ actorUserId: ACTOR }),
    );
  });

  it('tres tareas del mismo ticket crean tres órdenes y tres enlaces; las abiertas no se tocan', async () => {
    const built = build();
    const open = { ...task(13), status: 'RECHAZADO' as 'VALIDO' | 'RECHAZADO' };
    await promote(built, [ticketWithLinks(), task(10), task(11), task(12), open]);
    expect(built.workOrders.createImportedWorkOrder).toHaveBeenCalledTimes(3);
    expect(built.support.linkImportedWorkOrder).toHaveBeenCalledTimes(3);
    expect(metasOf(built.qr, open.id)).toEqual([]);
  });

  it('una tarea de un ticket que no se promovió se rechaza sin crear orden', async () => {
    const built = build();
    const orphan = task(20, { ticketExternalId: 'uisp:ticket:99' });
    await promote(built, [ticketWithLinks(), orphan]);
    expect(built.workOrders.createImportedWorkOrder).not.toHaveBeenCalled();
    const rejection = built.qr.query.mock.calls.find(
      ([sql, params]) =>
        String(sql).includes("SET status = 'RECHAZADO'") && (params as unknown[])[0] === orphan.id,
    );
    expect(rejection?.[1]).toEqual([orphan.id, 'DATOS_INVALIDOS']);
  });

  it('idempotente: una orden ya existente se enlaza de nuevo sin duplicar y queda como existente', async () => {
    const built = build({ created: false });
    const job = task(10);
    await promote(built, [ticketWithLinks(), job]);
    expect(built.support.linkImportedWorkOrder).toHaveBeenCalledTimes(1);
    expect(metasOf(built.qr, job.id)).toEqual([{ existing: true, importedBy: ACTOR }]);
  });

  it('la orden y el enlace corren dentro de la transacción del titular (mismo manager)', async () => {
    const built = build();
    await promote(built, [ticketWithLinks(), task(10)]);
    expect(built.workOrders.createImportedWorkOrder.mock.calls[0]![0]).toBe(built.qr.manager);
    expect(built.support.linkImportedWorkOrder.mock.calls[0]![0]).toBe(built.qr.manager);
  });
});

describe('MigrationPromotionService — «Actualizar autores» con tareas (CA-D7)', () => {
  const scope = { tenantId: TENANT, schemaName: SCHEMA };
  const promotedTask = (jobId: number, assignedUserId: string, extra = {}) => ({
    id: `TAREA-${jobId}`,
    entity: 'TAREA',
    external_id: `uisp:job:${jobId}`,
    status: 'PROMOVIDO',
    rejection_reason: null,
    promoted_id: `wo-${jobId}`,
    imported_by: ACTOR,
    payload_encrypted: JSON.stringify({
      source: { fileIndex: 0 },
      raw: { id: String(jobId), assignedUserId: Number(assignedUserId) },
      derived: { jobId: String(jobId), assignedUserId },
    }),
    ...extra,
  });

  it('incluye TAREA en los registros atribuidos', async () => {
    const built = build({ stagedRows: [] });
    await built.service.refreshAuthors(scope, BATCH, ACTOR);
    const select = built.qr.query.mock.calls.find(
      ([sql]) =>
        String(sql).includes('FROM migration_staging_records') && String(sql).includes("'PAGO'"),
    );
    expect(String(select![0])).toContain("'TAREA'");
  });

  it('reasigna la orden si aún está a nombre de quien importó y ya hay equivalencia; audita sin PII', async () => {
    const built = build({ stagedRows: [promotedTask(10, '7')] });
    built.workOrders.refreshImportedAssignee.mockImplementation(
      async (_m: unknown, input: { fromUserId: string }) => input.fromUserId === PROMOTER,
    );
    await built.service.refreshAuthors(scope, BATCH, ACTOR);

    const calls = built.workOrders.refreshImportedAssignee.mock.calls as unknown as Array<
      [unknown, Record<string, string>]
    >;
    expect(calls.map(([, input]) => input.fromUserId)).toEqual([ACTOR, PROMOTER]);
    expect(calls[0]![0]).toBe(built.qr.manager);
    expect(calls[0]![1]).toMatchObject({
      tenantId: TENANT,
      batchId: BATCH,
      externalId: 'uisp:job:10',
      toUserId: ANA,
    });
    const entries = built.audit.logWithin.mock.calls.map(([entry]) => entry);
    expect(entries).toContainEqual(
      expect.objectContaining({
        entityType: 'WorkOrder',
        entityId: 'wo-10',
        oldValue: { assigned_user_id: PROMOTER },
        newValue: { assigned_user_id: ANA, origen: 'ACTUALIZAR_AUTORES', batchId: BATCH },
      }),
    );
    expect(entries[entries.length - 1].newValue).toMatchObject({
      action: 'ACTUALIZAR_AUTORES',
      ordenes: 1,
    });
  });

  it('sin equivalencia vigente del técnico no toca la orden', async () => {
    const built = build({ stagedRows: [promotedTask(11, '404')] });
    await built.service.refreshAuthors(scope, BATCH, ACTOR);
    expect(built.workOrders.refreshImportedAssignee).not.toHaveBeenCalled();
  });

  it('si la orden ya no está a nombre de quien importó se respeta (sin auditoría de fila)', async () => {
    const built = build({ stagedRows: [promotedTask(10, '7')] });
    await built.service.refreshAuthors(scope, BATCH, ACTOR);
    const entries = built.audit.logWithin.mock.calls.map(([entry]) => entry);
    expect(entries.some((entry) => entry.entityType === 'WorkOrder')).toBe(false);
    expect(entries[entries.length - 1].newValue).toMatchObject({ ordenes: 0 });
  });

  it('la actividad por API de un ticket se une a su historial al re-atribuir', async () => {
    const built = build({
      stagedRows: [
        {
          id: 'TICKET-1',
          entity: 'TICKET',
          external_id: 'uisp:ticket:1',
          status: 'PROMOVIDO',
          rejection_reason: null,
          promoted_id: 'ticket-1',
          imported_by: ACTOR,
          payload_encrypted: JSON.stringify({
            source: { fileIndex: 0 },
            raw: { public: true, activity: [] },
            derived: {
              apiActivity: [
                {
                  id: 5,
                  userId: 7,
                  type: 'status_change',
                  createdAt: '2023-03-02T00:00:00Z',
                  statusChange: { previousStatus: 0, status: 3 },
                },
              ],
            },
          }),
        },
      ],
    });
    await built.service.refreshAuthors(scope, BATCH, ACTOR);
    const [, tickets] = built.support.refreshImportedAuthors.mock.calls[0]!;
    expect(tickets[0].history).toHaveLength(1);
    expect(tickets[0].history[0]).toMatchObject({ type: 'CLOSED', actorUserId: ANA });
  });
});
