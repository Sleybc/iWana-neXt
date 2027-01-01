import {
  AccessPermissionKey,
  ExecutionOrderStatus,
  WfmWorkType,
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

/** Estados, notas y efectos de los comandos de la consola (plan 2027-01-01, C2 y C4 a C9). */
describe('ExecutionOrdersService — reglas de los comandos de la consola', () => {
  const harness = (
    order: ReturnType<typeof buildOrder>,
    options: { relocked?: Record<string, unknown>; supervises?: boolean; replay?: boolean } = {},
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
      audit as never,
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

  it.each(['assign', 'annul', 'block', 'unblock', 'unblockSupervised'] as const)(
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
  ) => {
    const service = {
      getById: jest.fn().mockResolvedValue(order),
      getCompletion: jest.fn().mockResolvedValue({ progress: 0 }),
      getSyncState: jest.fn().mockResolvedValue('IN_SYNC'),
      getLastBlock: jest.fn().mockResolvedValue(lastBlock),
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
    );
  });
});
