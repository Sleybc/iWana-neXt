import {
  AccessPermissionKey,
  ExecutionOrderStatus,
  WfmWorkType,
  type ExecutionOrderHistoryRetention,
  type ExecutionOrderLastBlock,
} from '@iwana/shared';
import {
  ExecutionOrder,
  ExecutionOrderStatusTransition,
  TenantContext,
  runInTenantSchema,
} from '@iwana/db';
import type { DataSource } from 'typeorm';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { ExtendExecutionOrderRetentionSchema } from '../dto/execution-orders.dto';
import { ExecutionOrdersController } from '../execution-orders.controller';
import { ExecutionOrdersService } from '../services/execution-orders.service';

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  runInTenantSchema: jest.fn(),
}));

const S = ExecutionOrderStatus;
const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const EVENT_ID = '22222222-2222-4222-8222-222222222222';
const TECHNICIAN_ID = '33333333-3333-4333-8333-333333333333';
const NEW_TECHNICIAN_ID = '44444444-4444-4444-8444-444444444444';
const SUPERVISOR_ID = '55555555-5555-4555-8555-555555555555';
const STARTED_AT = new Date('2026-08-28T09:00:00.000Z');
const NOTE = 'Nota sintética del bloqueo';

const actor = { sub: SUPERVISOR_ID, tenantId: 'tenant-001', type: 'tenant' } as JwtPayload;
const context = {
  idempotencyKey: 'command-rules-0001',
  requireIdempotency: true,
  requireIfMatch: false,
  correlationId: '00000000-0000-4000-8000-000000000001',
};

const buildOrder = (overrides: Record<string, unknown> = {}) => ({
  id: ORDER_ID,
  tenantId: 'tenant-001',
  organizationSiteId: 'site-001',
  status: S.ASSIGNED,
  isAnnulled: false,
  version: 3,
  scheduleEventId: null as string | null,
  assignedTechnicianId: TECHNICIAN_ID,
  assignedCrewId: null,
  startedAt: null as Date | null,
  workType: WfmWorkType.SUPPORT,
  ...overrides,
});

/** Fila de la lectura del vencimiento: sin ampliar (`0`) y cada ampliación que cabe. */
const retentionRow = (months: number, day: string, available = true) => ({
  months,
  expiresAt: new Date(`${day}T10:00:00.000Z`),
  maxExpiresAt: new Date('2030-08-28T10:00:00.000Z'),
  available,
});
const RETENTION = [
  retentionRow(0, '2028-08-28'),
  retentionRow(6, '2029-02-28'),
  retentionRow(12, '2029-08-28'),
];

/** Estados, notas y efectos de los comandos de la consola (plan 2027-01-01, C2 y C4 a C9). */
describe('ExecutionOrdersService — reglas de los comandos de la consola', () => {
  const harness = (
    order: ReturnType<typeof buildOrder>,
    options: {
      relocked?: Record<string, unknown>;
      supervises?: boolean;
      replay?: boolean;
      retention?: ReturnType<typeof retentionRow>[];
      withoutAudit?: boolean;
    } = {},
  ) => {
    const calls: string[] = [];
    const seats: Array<Record<string, unknown>> = [];
    const outbox: Array<{ eventType: string; payload: Record<string, unknown> }> = [];
    const manager = {
      findOne: jest.fn(async (entity: unknown, query: { lock?: unknown }) => {
        if (entity !== ExecutionOrder) return null;
        if (!query.lock) return { ...order };
        calls.push('order');
        return { ...order, ...options.relocked };
      }),
      save: jest.fn(async (entity: unknown, payload: Record<string, unknown>) => {
        if (entity === ExecutionOrderStatusTransition) seats.push(payload);
        return payload;
      }),
      create: jest.fn((_entity: unknown, payload: unknown) => payload),
      query: jest.fn(async (sql: string, _params: unknown[]) => {
        if (sql.startsWith('UPDATE')) return [[], 1];
        calls.push('retention');
        return options.retention ?? [];
      }),
    };
    jest
      .mocked(runInTenantSchema)
      .mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));
    const reliability = {
      beginIdempotent: jest.fn().mockResolvedValue({
        intentId: 'intent-001',
        replay: options.replay ?? false,
        resourceRef: ORDER_ID,
        resourceVersion: order.version,
      }),
      completeIdempotency: jest.fn(),
      appendAuditIntent: jest.fn(),
      appendOutbox: jest.fn(async (_manager: unknown, event: (typeof outbox)[number]) => {
        outbox.push(event);
      }),
    };
    const assignment = {
      resolveTimezone: jest.fn(async () => null),
      reassignLinkedEventWithManager: jest.fn(async () => void calls.push('visit')),
      cancelLinkedEventWithManager: jest.fn(async () => void calls.push('visit')),
    };
    const audit = { logWithin: jest.fn() };
    const service = new ExecutionOrdersService(
      {} as DataSource,
      undefined,
      undefined,
      undefined,
      reliability as never,
      undefined,
      undefined,
      undefined,
      { canSuperviseExecutionOrder: jest.fn(async () => options.supervises ?? true) } as never,
      undefined,
      undefined,
      undefined,
      assignment as never,
      undefined,
      undefined,
      options.withoutAudit ? undefined : (audit as never),
    );
    return { service, seats, outbox, calls, assignment, reliability, manager, audit };
  };

  beforeEach(() => {
    jest
      .spyOn(TenantContext, 'getOrThrow')
      .mockReturnValue({ tenantId: 'tenant-001', schemaName: 'tenant_001' } as never);
  });
  afterEach(() => jest.restoreAllMocks());

  const commands = {
    assign: (service: ExecutionOrdersService) =>
      service.assign(
        ORDER_ID,
        { assigneeType: 'TECHNICIAN', assigneeId: NEW_TECHNICIAN_ID, reason: 'Motivo sintético' },
        actor,
        context,
      ),
    start: (service: ExecutionOrdersService) => service.start(ORDER_ID, {}, actor, context),
    block: (service: ExecutionOrdersService) =>
      service.block(ORDER_ID, { reasonCode: 'SITE_ACCESS' }, actor, context),
    unblock: (service: ExecutionOrdersService) =>
      service.unblock(ORDER_ID, { resolutionCode: 'ACCESS_RESTORED' }, actor, context),
    unblockSupervised: (service: ExecutionOrdersService) =>
      service.unblockSupervised(
        ORDER_ID,
        { resolutionCode: 'ACCESS_RESTORED', note: NOTE },
        actor,
        context,
      ),
  };
  const allowed: Record<keyof typeof commands, ExecutionOrderStatus[]> = {
    assign: [S.CREATED, S.ASSIGNED, S.EN_ROUTE, S.BLOCKED],
    start: [S.CREATED, S.ASSIGNED, S.EN_ROUTE],
    block: [S.IN_PROGRESS],
    unblock: [S.BLOCKED],
    unblockSupervised: [S.BLOCKED],
  };
  const open = [S.CREATED, S.ASSIGNED, S.EN_ROUTE, S.IN_PROGRESS, S.BLOCKED];
  const names = Object.keys(commands) as Array<keyof typeof commands>;

  it.each(names.flatMap((name) => Object.values(S).map((status) => [name, status] as const)))(
    '%s en %s',
    async (name, status) => {
      const { service, seats, outbox } = harness(buildOrder({ status }));
      const command = commands[name](service);

      if (allowed[name].includes(status)) {
        await expect(command).resolves.toMatchObject({ version: 4 });
        expect(seats).toHaveLength(1);
        return;
      }
      await expect(command).rejects.toMatchObject({
        status: 409,
        response: {
          code: open.includes(status)
            ? 'EXECUTION_ORDER_STATUS_NOT_ALLOWED'
            : 'TERMINAL_EXECUTION_ORDER',
        },
      });
      expect(seats).toEqual([]);
      expect(outbox).toEqual([]);
    },
  );

  describe('asignar: sede y rastro', () => {
    it('quien supervisa otra sede recibe 404 antes de gastar la clave de idempotencia', async () => {
      const { service, seats, outbox, calls, reliability, audit } = harness(buildOrder(), {
        supervises: false,
      });
      await expect(commands.assign(service)).rejects.toMatchObject({ status: 404 });
      expect(reliability.beginIdempotent).not.toHaveBeenCalled();
      expect([seats, outbox, calls]).toEqual([[], [], []]);
      expect(audit.logWithin).not.toHaveBeenCalled();
    });

    it('audita el técnico anterior y el nuevo en la misma transacción, solo con identificadores', async () => {
      const { service, audit, manager } = harness(buildOrder());
      await commands.assign(service);
      expect(audit.logWithin.mock.calls).toEqual([
        [
          {
            tenantId: 'tenant-001',
            schemaName: 'tenant_001',
            userId: SUPERVISOR_ID,
            action: 'UPDATE',
            entityType: 'ExecutionOrders',
            entityId: ORDER_ID,
            oldValue: { assignedTechnicianId: TECHNICIAN_ID },
            newValue: { assignedTechnicianId: NEW_TECHNICIAN_ID },
          },
          manager,
        ],
      ]);
    });

    it('repetir el mismo comando no deja otra entrada', async () => {
      const { service, audit } = harness(buildOrder(), { replay: true });
      await commands.assign(service);
      expect(audit.logWithin).not.toHaveBeenCalled();
    });
  });

  describe('reasignar una bloqueada (C5)', () => {
    const blocked = () => buildOrder({ status: S.BLOCKED, startedAt: STARTED_AT });

    it('la deja bloqueada, con su hora de inicio, y guarda el motivo', async () => {
      const { service, seats } = harness(blocked());
      await expect(commands.assign(service)).resolves.toMatchObject({
        status: S.BLOCKED,
        startedAt: STARTED_AT,
        assignedTechnicianId: NEW_TECHNICIAN_ID,
      });
      expect(seats).toEqual([
        expect.objectContaining({
          fromStatus: S.BLOCKED,
          toStatus: S.BLOCKED,
          reason: 'Motivo sintético',
        }),
      ]);
    });

    it.each([undefined, null, '   '])(
      'sin motivo (%p) se rechaza y no cambia nada',
      async (reason) => {
        const { service, seats, assignment } = harness(blocked());
        await expect(
          service.assign(
            ORDER_ID,
            { assigneeType: 'TECHNICIAN', assigneeId: NEW_TECHNICIAN_ID, ...{ reason } } as never,
            actor,
            context,
          ),
        ).rejects.toMatchObject({ status: 400, response: { code: 'REASSIGN_REASON_REQUIRED' } });
        expect(seats).toEqual([]);
        expect(assignment.reassignLinkedEventWithManager).not.toHaveBeenCalled();
      },
    );

    it('si se bloquea mientras se espera la visita, también exige el motivo', async () => {
      const { service } = harness(buildOrder({ scheduleEventId: EVENT_ID }), {
        relocked: { status: S.BLOCKED },
      });
      await expect(
        service.assign(
          ORDER_ID,
          { assigneeType: 'TECHNICIAN', assigneeId: NEW_TECHNICIAN_ID },
          actor,
          context,
        ),
      ).rejects.toMatchObject({ response: { code: 'REASSIGN_REASON_REQUIRED' } });
    });
  });

  describe('nota del bloqueo (C7)', () => {
    it.each([
      [
        'block',
        S.IN_PROGRESS,
        (s: ExecutionOrdersService) =>
          s.block(ORDER_ID, { reasonCode: 'OTHER', note: `  ${NOTE} ` }, actor, context),
        'OTHER',
      ],
      ['unblockSupervised', S.BLOCKED, commands.unblockSupervised, 'ACCESS_RESTORED'],
    ] as const)('%s la guarda en su columna y no la emite', async (_name, status, run, reason) => {
      const { service, seats, outbox, reliability } = harness(buildOrder({ status }));
      await run(service);
      expect(seats).toEqual([expect.objectContaining({ reason, note: NOTE })]);
      expect(outbox).toHaveLength(1);
      expect(JSON.stringify(outbox)).not.toContain(NOTE);
      expect(
        JSON.stringify(reliability.appendAuditIntent.mock.calls.map((c) => c[1])),
      ).not.toContain(NOTE);
    });
  });

  describe('desbloqueo por supervisión (C4)', () => {
    it('sin supervisar la sede responde 404 y no abre la idempotencia', async () => {
      const { service, seats, reliability } = harness(buildOrder({ status: S.BLOCKED }), {
        supervises: false,
      });
      await expect(commands.unblockSupervised(service)).rejects.toMatchObject({ status: 404 });
      expect(seats).toEqual([]);
      expect(reliability.beginIdempotent).not.toHaveBeenCalled();
    });

    it('la repetición devuelve la orden sin escribir otra vez', async () => {
      const { service, seats, outbox } = harness(buildOrder({ status: S.IN_PROGRESS }), {
        replay: true,
      });
      await expect(commands.unblockSupervised(service)).resolves.toMatchObject({ version: 3 });
      expect([...seats, ...outbox]).toEqual([]);
    });
  });

  describe('ampliar el plazo del historial', () => {
    const closed = (overrides: Record<string, unknown> = {}) =>
      buildOrder({ status: S.COMPLETED, retentionExtensionMonths: 6, ...overrides });
    const extend = (service: ExecutionOrdersService, months: 6 | 12 = 6, ifMatch?: string) =>
      service.extendRetention(ORDER_ID, { months, reason: 'WARRANTY' }, actor, {
        ...context,
        ...(ifMatch ? { ifMatch } : {}),
      });
    const updates = (manager: ReturnType<typeof harness>['manager']) =>
      manager.query.mock.calls.filter(([sql]) => sql.startsWith('UPDATE'));

    it('escribe solo meses, versión y autor, y audita código, meses y fechas', async () => {
      const { service, manager, audit, seats, outbox, calls } = harness(closed(), {
        retention: RETENTION,
      });
      await expect(extend(service)).resolves.toEqual({
        id: ORDER_ID,
        status: S.COMPLETED,
        version: 4,
      });
      // La comprobación va después del bloqueo de la orden y no toca la visita.
      expect(calls).toEqual(['order', 'retention']);
      expect(updates(manager)).toHaveLength(1);
      const [sql, params] = updates(manager)[0]!;
      expect(sql.replace(/\s+/gu, ' ')).toBe(
        'UPDATE execution_orders SET retention_extension_months = $3, version = $4, updated_by_user_id = $5 WHERE id = $1 AND tenant_id = $2',
      );
      expect(params).toEqual([ORDER_ID, 'tenant-001', 12, 4, SUPERVISOR_ID]);
      expect(manager.save).not.toHaveBeenCalled();
      expect([...seats, ...outbox]).toEqual([]);
      expect(audit.logWithin.mock.calls).toEqual([
        [
          {
            tenantId: 'tenant-001',
            schemaName: 'tenant_001',
            userId: SUPERVISOR_ID,
            action: 'UPDATE',
            entityType: 'ExecutionOrders',
            entityId: ORDER_ID,
            oldValue: { historyExpiresAt: '2028-08-28T10:00:00.000Z' },
            newValue: {
              historyExpiresAt: '2029-02-28T10:00:00.000Z',
              months: 6,
              reasonCode: 'WARRANTY',
            },
          },
          manager,
        ],
      ]);
    });

    it.each([
      ['abierta o sin cierre calculable', [], 6, 'EXECUTION_ORDER_STATUS_NOT_ALLOWED'],
      [
        'con el historial borrado o vencido',
        RETENTION.map((row) => ({ ...row, available: false })),
        6,
        'EXECUTION_ORDER_HISTORY_PURGED',
      ],
      [
        'sin margen para 12 meses',
        RETENTION.slice(0, 2),
        12,
        'EXECUTION_ORDER_RETENTION_LIMIT_REACHED',
      ],
    ] as const)('una orden %s responde 409 sin cambios', async (_name, retention, months, code) => {
      const { service, manager, audit } = harness(closed(), { retention: [...retention] });
      await expect(extend(service, months)).rejects.toMatchObject({
        status: 409,
        response: { code },
      });
      expect(updates(manager)).toEqual([]);
      expect(audit.logWithin).not.toHaveBeenCalled();
    });

    it('sin supervisar la sede responde 404 antes de gastar la clave de idempotencia', async () => {
      const { service, calls, reliability } = harness(closed(), {
        supervises: false,
        retention: RETENTION,
      });
      await expect(extend(service)).rejects.toMatchObject({ status: 404 });
      expect(reliability.beginIdempotent).not.toHaveBeenCalled();
      expect(calls).toEqual([]);
    });

    it('compara la versión con la de la fila bloqueada', async () => {
      const { service, manager } = harness(closed(), {
        relocked: { version: 4 },
        retention: RETENTION,
      });
      await expect(extend(service, 6, '3')).rejects.toMatchObject({
        status: 409,
        response: { code: 'VERSION_CONFLICT' },
      });
      expect(updates(manager)).toEqual([]);
    });

    it('la repetición no vuelve a sumar meses ni deja otra entrada', async () => {
      const { service, manager, audit } = harness(closed(), {
        replay: true,
        retention: RETENTION,
      });
      await expect(extend(service)).resolves.toMatchObject({ version: 3 });
      expect(updates(manager)).toEqual([]);
      expect(audit.logWithin).not.toHaveBeenCalled();
    });

    it('sin el servicio de auditoría no amplía', async () => {
      const { service, manager } = harness(closed(), { withoutAudit: true, retention: RETENTION });
      await expect(extend(service)).rejects.toMatchObject({ status: 503 });
      expect(updates(manager)).toEqual([]);
    });

    it('si la auditoría falla, el comando falla y no completa la idempotencia', async () => {
      const { service, audit, reliability } = harness(closed(), { retention: RETENTION });
      audit.logWithin.mockRejectedValue(new Error('auditoría caída'));
      await expect(extend(service)).rejects.toThrow('auditoría caída');
      expect(reliability.completeIdempotency).not.toHaveBeenCalled();
    });

    it('el detalle publica las fechas y lo que cabe; en una orden abierta ni consulta', async () => {
      const { service, manager } = harness(closed(), { retention: RETENTION });
      await expect(service.getHistoryRetention(closed() as never)).resolves.toEqual({
        expiresAt: '2028-08-28T10:00:00.000Z',
        maxExpiresAt: '2030-08-28T10:00:00.000Z',
        available: true,
        options: [
          { months: 6, expiresAt: '2029-02-28T10:00:00.000Z' },
          { months: 12, expiresAt: '2029-08-28T10:00:00.000Z' },
        ],
      });
      manager.query.mockClear();
      await expect(service.getHistoryRetention(buildOrder() as never)).resolves.toBeNull();
      expect(manager.query).not.toHaveBeenCalled();
    });

    describe('acción EXTEND_RETENTION', () => {
      const available = {
        expiresAt: '2028-08-28T10:00:00.000Z',
        maxExpiresAt: '2030-08-28T10:00:00.000Z',
        available: true,
        options: [{ months: 6 as const, expiresAt: '2029-02-28T10:00:00.000Z' }],
      };
      const offered = (
        status: ExecutionOrderStatus,
        retention: typeof available | null,
        options: { supervisesSite?: boolean; permissions?: AccessPermissionKey[] } = {},
      ) =>
        harness(closed())
          .service.computeAllowedActions(
            closed({ status }) as never,
            actor,
            new Set<string>(
              options.permissions ?? [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE],
            ),
            false,
            {
              supervisesSite: options.supervisesSite ?? true,
              canReturnToScheduling: false,
            },
            retention,
          )
          .includes('EXTEND_RETENTION');

      it.each(Object.values(S))('en %s', (status) => {
        expect(offered(status, available)).toBe(!open.includes(status));
      });

      it('no se ofrece sin permiso, sin la sede, sin margen ni sin vencimiento', () => {
        expect(offered(S.COMPLETED, available, { supervisesSite: false })).toBe(false);
        expect(
          offered(S.COMPLETED, available, {
            permissions: [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE],
          }),
        ).toBe(false);
        expect(offered(S.COMPLETED, { ...available, options: [] })).toBe(false);
        expect(offered(S.COMPLETED, null)).toBe(false);
      });
    });

    it.each([
      { months: 6 },
      { reason: 'WARRANTY' },
      { months: 7, reason: 'WARRANTY' },
      { months: '6', reason: 'WARRANTY' },
      { months: 6, reason: 'OTHER' },
      { months: 6, reason: 'WARRANTY', note: 'Texto sintético' },
    ])('el cuerpo %j no es válido', (body) => {
      expect(ExtendExecutionOrderRetentionSchema.safeParse(body).success).toBe(false);
    });

    it.each(['CLAIM_IN_PROGRESS', 'WARRANTY', 'INTERNAL_REVIEW', 'AUTHORITY_REQUEST'])(
      'acepta 6 y 12 meses con el motivo %s',
      (reason) => {
        for (const months of [6, 12]) {
          expect(ExtendExecutionOrderRetentionSchema.safeParse({ months, reason }).success).toBe(
            true,
          );
        }
      },
    );
  });

  describe('anular con visita (C2)', () => {
    const annul = (service: ExecutionOrdersService) =>
      service.annul(ORDER_ID, { reason: 'Motivo sintético' }, actor, context);

    it('bloquea la visita antes que la orden y conserva el vínculo', async () => {
      const { service, calls, assignment } = harness(buildOrder({ scheduleEventId: EVENT_ID }));
      await expect(annul(service)).resolves.toMatchObject({
        status: S.CANCELLED,
        isAnnulled: true,
        scheduleEventId: EVENT_ID,
      });
      expect(calls).toEqual(['visit', 'order']);
      expect(assignment.cancelLinkedEventWithManager).toHaveBeenCalledWith(
        expect.anything(),
        'tenant-001',
        { scheduleEventId: EVENT_ID, executionOrderId: ORDER_ID },
        actor,
      );
    });

    it('sin visita no llama a la agenda', async () => {
      const { service, assignment } = harness(buildOrder());
      await annul(service);
      expect(assignment.cancelLinkedEventWithManager).not.toHaveBeenCalled();
    });

    it.each([
      ['cambió de visita', { scheduleEventId: null }, 'VERSION_CONFLICT'],
      ['se cerró', { status: S.COMPLETED }, 'TERMINAL_EXECUTION_ORDER'],
    ])('si la orden %s mientras se esperaba el bloqueo, 409', async (_name, relocked, code) => {
      const { service, seats } = harness(buildOrder({ scheduleEventId: EVENT_ID }), { relocked });
      await expect(annul(service)).rejects.toMatchObject({ status: 409, response: { code } });
      expect(seats).toEqual([]);
    });

    it('con visita y sin el puerto de agenda falla antes de escribir', async () => {
      const { service, seats } = harness(buildOrder({ scheduleEventId: EVENT_ID }));
      (service as unknown as { eventAssignment: undefined }).eventAssignment = undefined;
      await expect(annul(service)).rejects.toMatchObject({ status: 503 });
      expect(seats).toEqual([]);
    });
  });
});

describe('ExecutionOrdersController — recibos y último bloqueo', () => {
  const order = {
    ...buildOrder({ status: S.BLOCKED }),
    serviceAddress: 'Dirección sintética',
    closeNotes: 'Motivo sintético',
    executionOrderNumber: 'OTE-20260828-001',
    createdAt: STARTED_AT,
    updatedAt: STARTED_AT,
  };

  it.each(['assign', 'annul', 'block', 'unblock', 'unblockSupervised', 'extendRetention'] as const)(
    '%s devuelve solo id, estado y versión (C9)',
    async (name) => {
      const controller = new ExecutionOrdersController(
        { [name]: jest.fn().mockResolvedValue(order) } as never,
        {} as never,
      );
      const call = controller[name].bind(controller) as unknown as (
        ...args: unknown[]
      ) => Promise<unknown>;
      await expect(call(ORDER_ID, {}, actor, '3', 'key', undefined)).resolves.toEqual({
        id: ORDER_ID,
        status: S.BLOCKED,
        version: 3,
      });
    },
  );

  const detail = async (
    permissions: string[],
    lastBlock: ExecutionOrderLastBlock | null,
    names: Map<string, string>,
    historyRetention: ExecutionOrderHistoryRetention | null = null,
  ) => {
    const service = {
      getById: jest.fn().mockResolvedValue(order),
      getCompletion: jest.fn().mockResolvedValue({ progress: 0 }),
      getSyncState: jest.fn().mockResolvedValue('IN_SYNC'),
      getLastBlock: jest.fn().mockResolvedValue(lastBlock),
      getHistoryRetention: jest.fn().mockResolvedValue(historyRetention),
      getSupervisionContext: jest
        .fn()
        .mockResolvedValue({ supervisesSite: true, canReturnToScheduling: false }),
      computeAllowedActions: jest.fn().mockReturnValue([]),
    };
    const users = {
      findDisplayLabelsByIds: jest
        .fn()
        .mockResolvedValue(new Map([[TECHNICIAN_ID, 'tecnico@example.invalid']])),
      findDisplayNamesByIds: jest.fn().mockResolvedValue(names),
    };
    const controller = new ExecutionOrdersController(
      service as never,
      {} as never,
      undefined,
      users as never,
    );
    return { body: await controller.getById(ORDER_ID, actor, permissions), service, users };
  };

  it('quien bloqueó y quien desbloqueó salen con su nombre o solo con su id, nunca con el correo', async () => {
    const { body, users } = await detail(
      [],
      {
        reasonCode: 'OTHER',
        note: NOTE,
        blockedAt: STARTED_AT.toISOString(),
        blockedBy: { id: TECHNICIAN_ID },
        resolution: {
          resolutionCode: 'CONDITIONS_OK',
          note: null,
          resolvedAt: STARTED_AT.toISOString(),
          resolvedBy: { id: SUPERVISOR_ID },
        },
      },
      new Map([[TECHNICIAN_ID, 'Persona sintética']]),
    );
    expect(users.findDisplayLabelsByIds).toHaveBeenCalledWith([TECHNICIAN_ID]);
    expect(users.findDisplayNamesByIds).toHaveBeenCalledTimes(1);
    expect(users.findDisplayNamesByIds).toHaveBeenCalledWith([TECHNICIAN_ID, SUPERVISOR_ID]);
    expect(body.assignee).toMatchObject({ displayLabel: 'tecnico@example.invalid' });
    expect(body.lastBlock).toMatchObject({
      note: NOTE,
      blockedBy: { id: TECHNICIAN_ID, displayLabel: 'Persona sintética' },
    });
    expect(body.lastBlock?.resolution?.resolvedBy).toEqual({ id: SUPERVISOR_ID });
  });

  it('solo consulta la sede con permiso de supervisión, una vez', async () => {
    const without = await detail([], null, new Map());
    expect(without.body.lastBlock).toBeNull();
    expect(without.service.getSupervisionContext).not.toHaveBeenCalled();

    const supervise = [AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE];
    const { service } = await detail(supervise, null, new Map());
    expect(service.getSupervisionContext).toHaveBeenCalledTimes(1);
    expect(service.computeAllowedActions).toHaveBeenCalledWith(
      order,
      actor,
      new Set(supervise),
      false,
      { supervisesSite: true, canReturnToScheduling: false },
      null,
    );
  });

  it('publica el vencimiento del historial, lo usa en las acciones y lo omite si no aplica', async () => {
    const retention: ExecutionOrderHistoryRetention = {
      expiresAt: '2028-08-28T10:00:00.000Z',
      maxExpiresAt: '2030-08-28T10:00:00.000Z',
      available: false,
      options: [],
    };
    const { body, service } = await detail([], null, new Map(), retention);
    expect(body.historyRetention).toEqual(retention);
    expect(service.computeAllowedActions.mock.calls[0]?.[5]).toEqual(retention);
    expect((await detail([], null, new Map())).body).not.toHaveProperty('historyRetention');
  });
});
