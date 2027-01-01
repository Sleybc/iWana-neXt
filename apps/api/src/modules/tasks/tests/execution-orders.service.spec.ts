import { DataSource } from 'typeorm';
import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { ExecutionOrder, ExecutionOrderOutboxEvent, runInTenantSchema } from '@iwana/db';
import {
  AccessPermissionKey,
  ExecutionOrderItemAction,
  ExecutionOrderResult,
  ExecutionOrderStatus,
  InventoryDisposition,
  TaskStatus,
  UserRole,
  WfmWorkType,
} from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { ExecutionOrderInventoryService } from '../services/execution-order-inventory.service';
import { ExecutionOrdersService } from '../services/execution-orders.service';
import { ClosureGateEvaluatorService } from '../services/closure-gate-evaluator.service';
import { permissionsFor } from '../../access-control/tests/role-permissions';

jest.mock('../services/tasks.service', () => ({
  TasksService: class TasksService {},
}));

// requireActual conserva el resto de exports reales de @iwana/db: la cadena de
// imports del servicio consume entidades y enums (p. ej. MediaUsage vía
// UsersService) que un mock parcial deja undefined y rompe la carga del spec.
jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({
      tenantId: 'tenant-001',
      schemaName: 'tenant_001',
    }),
  },
  runInTenantSchema: jest.fn(),
  ExecutionOrder: class ExecutionOrder {},
  ExecutionOrderActivity: class ExecutionOrderActivity {},
  ExecutionOrderItemUsage: class ExecutionOrderItemUsage {},
  ExecutionOrderEvidence: class ExecutionOrderEvidence {},
}));

const CAUSE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

/** La causa es válida; sus rechazos se prueban en `execution-orders.close-not-executed.spec.ts`. */
const withValidCause = (target: ExecutionOrdersService): ExecutionOrdersService => {
  (target as unknown as { nonRealizationCauses: unknown }).nonRealizationCauses = {
    findActiveWithManager: async () => ({ requiresEvidence: false }),
  };
  return target;
};

describe('ExecutionOrdersService', () => {
  const actor: JwtPayload = {
    sub: 'support-001',
    email: 'support@example.test',
    role: UserRole.SUPPORT,
    tenantId: 'tenant-001',
    schemaName: 'tenant_001',
    jti: 'jti-001',
    type: 'tenant',
  };

  let service: ExecutionOrdersService;
  let inventoryService: jest.Mocked<ExecutionOrderInventoryService>;
  let mockRunInTenantSchema: jest.MockedFunction<typeof runInTenantSchema>;

  /** Payload de cada guardado de una entidad con el manager de la transacción de WFM. */
  const savedOf = (manager: { save: jest.Mock }, entity: unknown) =>
    manager.save.mock.calls.filter(([target]) => target === entity).map(([, row]) => row);

  beforeEach(() => {
    inventoryService = {
      consumeTechnicianCustody: jest.fn().mockResolvedValue({
        stockMovementId: 'mov-001',
        finalDisposition: InventoryDisposition.INSTALLED_AT_CUSTOMER,
      }),
      getItemCategoryReceipt: jest.fn().mockResolvedValue({
        itemId: 'item-001',
        categoryId: 'category-001',
        categoryCode: 'CPE',
      }),
    } as unknown as jest.Mocked<ExecutionOrderInventoryService>;

    service = withValidCause(new ExecutionOrdersService({} as DataSource, inventoryService));
    mockRunInTenantSchema = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;
    jest.clearAllMocks();
  });

  it('creates an execution order from scheduling context', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue(null),
      existsBy: jest.fn().mockResolvedValue(true),
      query: jest.fn().mockResolvedValue([]),
      createQueryBuilder: jest.fn().mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      }),
      create: jest.fn((_entity, payload) => payload),
      save: jest.fn().mockImplementation(async (_entity, payload) => ({
        id: 'eo-001',
        ...payload,
      })),
    };

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));

    const result = await service.createFromScheduling(
      {
        visitRequestId: '11111111-1111-4111-8111-111111111111',
        scheduleEventId: '22222222-2222-4222-8222-222222222222',
        assignedTechnicianId: '33333333-3333-4333-8333-333333333333',
        originContext: 'TASKS',
        originRefId: 'task-001',
        taskId: '44444444-4444-4444-8444-444444444444',
        ticketId: 'ticket-uuid',
        subscriberId: 'sub-uuid',
        customerDisplayLabel: 'Cliente Torre Norte',
        serviceAddress: 'Calle 1 # 2 - 3',
        municipality: 'Bogotá',
        sector: 'Centro',
        workType: WfmWorkType.INSTALLATION,
        workSummary: 'Instalar ONU y activar servicio',
        plannedWindowStartAt: '2026-06-24T14:00:00.000Z',
        plannedWindowEndAt: '2026-06-24T16:00:00.000Z',
      },
      actor,
    );

    expect(result.status).toBe(ExecutionOrderStatus.ASSIGNED);
    expect(result.scheduleEventId).toBe('22222222-2222-4222-8222-222222222222');
    expect(result.assignedTechnicianId).toBe('33333333-3333-4333-8333-333333333333');
    expect(result.taskId).toBe('44444444-4444-4444-8444-444444444444');
    expect(result.ticketId).toBe('ticket-uuid');
    expect(result.subscriberId).toBe('sub-uuid');
    // Aviso durable de la cita (spec MOD05 2026-12-21, R6): solo identificadores y tiempos.
    expect(savedOf(manager, ExecutionOrderOutboxEvent)).toEqual([
      expect.objectContaining({
        tenantId: 'tenant-001',
        aggregateId: 'eo-001',
        aggregateVersion: 1,
        eventType: 'VisitScheduledV1',
        publishedAt: null,
        payload: {
          eventId: '22222222-2222-4222-8222-222222222222',
          windowStartAt: '2026-06-24T14:00:00.000Z',
          windowEndAt: '2026-06-24T16:00:00.000Z',
        },
      }),
    ]);
  });

  it('una OT despachada sin cita no avisa una visita agendada (ADR-091 D5)', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue(null),
      query: jest.fn().mockResolvedValue([]),
      createQueryBuilder: jest.fn().mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      }),
      create: jest.fn((_entity, payload) => payload),
      save: jest.fn().mockImplementation(async (_entity, payload) => ({ id: 'eo-1', ...payload })),
    };

    await service.createFromSchedulingWithManager(
      manager as never,
      'tenant-001',
      {
        scheduleEventId: null,
        originContext: 'CRM',
        originRefId: '44444444-4444-4444-8444-444444444444',
        customerDisplayLabel: 'Cliente de prueba',
        workType: WfmWorkType.INSTALLATION,
        workSummary: 'Instalación',
        plannedWindowStartAt: null,
        plannedWindowEndAt: null,
      },
      actor,
    );

    expect(savedOf(manager, ExecutionOrder)).toHaveLength(1);
    expect(savedOf(manager, ExecutionOrderOutboxEvent)).toHaveLength(0);
  });

  describe('linkFromSchedulingWithManager', () => {
    const tenantId = 'tenant-001';
    const input = {
      executionOrderId: 'eo-dispatched',
      scheduleEventId: 'event-new',
      organizationSiteId: 'site-001',
      assignedTechnicianId: 'tech-001',
      workType: WfmWorkType.SUPPORT,
      plannedWindowStartAt: '2030-01-01T10:00:00.000Z',
      plannedWindowEndAt: '2030-01-01T11:00:00.000Z',
    };

    it('vincula una OT CREATED, la asigna y registra el cambio de estado', async () => {
      const order = {
        id: input.executionOrderId,
        tenantId,
        originContext: 'CRM',
        originRefId: 'ref-sintetica',
        scheduleEventId: null,
        organizationSiteId: input.organizationSiteId,
        assignedTechnicianId: null,
        assignedCrewId: null,
        plannedWindowStartAt: null as Date | null,
        plannedWindowEndAt: null as Date | null,
        workType: WfmWorkType.SUPPORT,
        status: ExecutionOrderStatus.CREATED,
        isAnnulled: false,
        version: 2,
        updatedByUserId: null as string | null,
      };
      const manager = {
        findOne: jest.fn().mockResolvedValue(order),
        create: jest.fn((_entity: unknown, payload: unknown) => ({ ...(payload as object) })),
        save: jest.fn().mockImplementation(async (_entity, payload) => payload),
      };

      const result = await service.linkFromSchedulingWithManager(
        manager as never,
        tenantId,
        input,
        actor,
      );

      expect(result).toEqual({
        id: input.executionOrderId,
        status: ExecutionOrderStatus.ASSIGNED,
        originContext: 'CRM',
        originRefId: 'ref-sintetica',
      });
      expect(manager.findOne).toHaveBeenCalledWith(expect.any(Function), {
        where: { id: input.executionOrderId, tenantId },
        lock: { mode: 'pessimistic_write' },
      });
      expect(order).toMatchObject({
        scheduleEventId: input.scheduleEventId,
        assignedTechnicianId: input.assignedTechnicianId,
        status: ExecutionOrderStatus.ASSIGNED,
        version: 3,
        updatedByUserId: actor.sub,
      });
      expect(order.plannedWindowStartAt).toEqual(new Date(input.plannedWindowStartAt));
      expect(order.plannedWindowEndAt).toEqual(new Date(input.plannedWindowEndAt));
      expect(manager.save).toHaveBeenCalledTimes(3);
      expect(manager.save.mock.calls[1]?.[1]).toMatchObject({
        fromStatus: ExecutionOrderStatus.CREATED,
        toStatus: ExecutionOrderStatus.ASSIGNED,
        changedBy: actor.sub,
      });
      expect(savedOf(manager, ExecutionOrderOutboxEvent)).toEqual([
        expect.objectContaining({
          tenantId,
          aggregateId: input.executionOrderId,
          aggregateVersion: 3,
          eventType: 'VisitScheduledV1',
          payload: {
            eventId: input.scheduleEventId,
            windowStartAt: input.plannedWindowStartAt,
            windowEndAt: input.plannedWindowEndAt,
          },
        }),
      ]);
    });

    it('rechaza una OT ya vinculada en vez de cambiar su evento en silencio', async () => {
      const manager = {
        query: jest.fn().mockResolvedValue([]),
        findOne: jest.fn().mockResolvedValue({
          id: input.executionOrderId,
          tenantId,
          scheduleEventId: 'event-old',
          status: ExecutionOrderStatus.ASSIGNED,
          isAnnulled: false,
        }),
        save: jest.fn(),
      };

      await expect(
        service.linkFromSchedulingWithManager(manager as never, tenantId, input, actor),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'EXECUTION_ORDER_ALREADY_SCHEDULED' }),
      });
      expect(manager.save).not.toHaveBeenCalled();
    });

    it.each([ExecutionOrderStatus.IN_PROGRESS, ExecutionOrderStatus.BLOCKED])(
      'rechaza vincular una OT en estado %s y conserva sus datos de agenda',
      async (status) => {
        const originalStart = new Date('2030-01-01T10:00:00.000Z');
        const originalEnd = new Date('2030-01-01T11:00:00.000Z');
        const order = {
          id: input.executionOrderId,
          tenantId,
          scheduleEventId: null,
          organizationSiteId: input.organizationSiteId,
          assignedTechnicianId: input.assignedTechnicianId,
          assignedCrewId: null,
          plannedWindowStartAt: originalStart,
          plannedWindowEndAt: originalEnd,
          workType: input.workType,
          status,
          isAnnulled: false,
          version: 4,
          updatedByUserId: null as string | null,
        };
        const manager = {
          findOne: jest.fn().mockResolvedValue(order),
          save: jest.fn().mockImplementation(async (_entity, payload) => payload),
        };

        await expect(
          service.linkFromSchedulingWithManager(manager as never, tenantId, input, actor),
        ).rejects.toMatchObject({
          response: expect.objectContaining({ code: 'EXECUTION_ORDER_IN_EXECUTION' }),
        });

        expect(order).toMatchObject({
          scheduleEventId: null,
          plannedWindowStartAt: originalStart,
          plannedWindowEndAt: originalEnd,
          status,
          version: 4,
        });
        expect(manager.save).not.toHaveBeenCalled();
      },
    );

    it.each([ExecutionOrderStatus.ASSIGNED, ExecutionOrderStatus.EN_ROUTE])(
      'permite vincular una OT antes del inicio en estado %s',
      async (status) => {
        const order = {
          id: input.executionOrderId,
          tenantId,
          originContext: 'MANUAL',
          scheduleEventId: null,
          organizationSiteId: input.organizationSiteId,
          assignedTechnicianId: input.assignedTechnicianId,
          assignedCrewId: null,
          plannedWindowStartAt: null as Date | null,
          plannedWindowEndAt: null as Date | null,
          workType: input.workType,
          status,
          isAnnulled: false,
          version: 2,
          updatedByUserId: null as string | null,
        };
        const manager = {
          findOne: jest.fn().mockResolvedValue(order),
          create: jest.fn((_entity: unknown, payload: unknown) => payload),
          save: jest.fn().mockImplementation(async (_entity, payload) => payload),
        };

        const result = await service.linkFromSchedulingWithManager(
          manager as never,
          tenantId,
          input,
          actor,
        );

        expect(result).toEqual({
          id: input.executionOrderId,
          status,
          originContext: 'MANUAL',
          originRefId: null,
        });
        expect(order.scheduleEventId).toBe(input.scheduleEventId);
        expect(savedOf(manager, ExecutionOrder)).toHaveLength(1);
        expect(savedOf(manager, ExecutionOrderOutboxEvent)).toHaveLength(1);
        expect(manager.save).toHaveBeenCalledTimes(2);
      },
    );

    it.each([
      ['terminal', ExecutionOrderStatus.CANCELLED, false],
      ['annulada', ExecutionOrderStatus.CANCELLED, true],
    ])('rechaza una OT %s', async (_label, status, isAnnulled) => {
      const manager = {
        findOne: jest.fn().mockResolvedValue({
          id: input.executionOrderId,
          tenantId,
          scheduleEventId: null,
          status,
          isAnnulled,
        }),
        save: jest.fn(),
      };

      await expect(
        service.linkFromSchedulingWithManager(manager as never, tenantId, input, actor),
      ).rejects.toThrow(ConflictException);
      expect(manager.save).not.toHaveBeenCalled();
    });
  });

  describe('rescheduleFromSchedulingWithManager', () => {
    const tenantId = 'tenant-001';
    it('propaga la ventana solo cuando el evento pertenece a la OT', async () => {
      const order = {
        id: 'eo-001',
        tenantId,
        scheduleEventId: 'event-001',
        plannedWindowStartAt: new Date('2030-01-01T10:00:00.000Z'),
        plannedWindowEndAt: new Date('2030-01-01T11:00:00.000Z'),
        status: ExecutionOrderStatus.ASSIGNED,
        isAnnulled: false,
        version: 4,
        updatedByUserId: null as string | null,
      };
      const manager = {
        findOne: jest.fn().mockResolvedValue(order),
        create: jest.fn((_entity: unknown, payload: unknown) => payload),
        save: jest.fn().mockImplementation(async (_entity, payload) => payload),
      };

      await service.rescheduleFromSchedulingWithManager(
        manager as never,
        tenantId,
        {
          executionOrderId: order.id,
          scheduleEventId: order.scheduleEventId,
          plannedWindowStartAt: '2030-01-02T10:00:00.000Z',
          plannedWindowEndAt: '2030-01-02T11:00:00.000Z',
        },
        actor,
      );

      expect(order.plannedWindowStartAt).toEqual(new Date('2030-01-02T10:00:00.000Z'));
      expect(order.plannedWindowEndAt).toEqual(new Date('2030-01-02T11:00:00.000Z'));
      expect(order.version).toBe(5);
      expect(order.updatedByUserId).toBe(actor.sub);
      expect(savedOf(manager, ExecutionOrderOutboxEvent)).toEqual([
        expect.objectContaining({
          tenantId,
          aggregateId: 'eo-001',
          aggregateVersion: 5,
          eventType: 'VisitWindowChangedV1',
          payload: {
            executionOrderId: 'eo-001',
            eventId: 'event-001',
            windowStartAt: '2030-01-02T10:00:00.000Z',
            windowEndAt: '2030-01-02T11:00:00.000Z',
          },
        }),
      ]);
      expect(savedOf(manager, ExecutionOrder)).toHaveLength(1);
      expect(manager.save).toHaveBeenCalledTimes(2);
    });

    it('rechaza explícitamente reagendar una OT sin schedule_event_id', async () => {
      const order = {
        id: 'eo-001',
        tenantId,
        scheduleEventId: null,
        plannedWindowStartAt: null,
        plannedWindowEndAt: null,
        status: ExecutionOrderStatus.CREATED,
        isAnnulled: false,
        version: 1,
      };
      const manager = {
        findOne: jest.fn().mockResolvedValue(order),
        save: jest.fn(),
      };

      await expect(
        service.rescheduleFromSchedulingWithManager(
          manager as never,
          tenantId,
          {
            executionOrderId: order.id,
            scheduleEventId: 'event-001',
            plannedWindowStartAt: '2030-01-02T10:00:00.000Z',
            plannedWindowEndAt: '2030-01-02T11:00:00.000Z',
          },
          actor,
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'EXECUTION_ORDER_EVENT_MISMATCH' }),
      });
      expect(manager.save).not.toHaveBeenCalled();
      expect(order.plannedWindowStartAt).toBeNull();
    });

    it.each([ExecutionOrderStatus.IN_PROGRESS, ExecutionOrderStatus.BLOCKED])(
      'rechaza reprogramar una OT %s y conserva su ventana',
      async (status) => {
        const originalStart = new Date('2030-01-01T10:00:00.000Z');
        const originalEnd = new Date('2030-01-01T11:00:00.000Z');
        const order = {
          id: 'eo-001',
          tenantId,
          scheduleEventId: 'event-001',
          plannedWindowStartAt: originalStart,
          plannedWindowEndAt: originalEnd,
          status,
          isAnnulled: false,
          version: 4,
          updatedByUserId: null as string | null,
        };
        const manager = {
          findOne: jest.fn().mockResolvedValue(order),
          save: jest.fn().mockImplementation(async (_entity, payload) => payload),
        };

        await expect(
          service.rescheduleFromSchedulingWithManager(
            manager as never,
            tenantId,
            {
              executionOrderId: order.id,
              scheduleEventId: order.scheduleEventId,
              plannedWindowStartAt: '2030-01-02T10:00:00.000Z',
              plannedWindowEndAt: '2030-01-02T11:00:00.000Z',
            },
            actor,
          ),
        ).rejects.toMatchObject({
          response: expect.objectContaining({ code: 'EXECUTION_ORDER_IN_EXECUTION' }),
        });

        expect(order).toMatchObject({
          plannedWindowStartAt: originalStart,
          plannedWindowEndAt: originalEnd,
          status,
          version: 4,
        });
        expect(manager.save).not.toHaveBeenCalled();
      },
    );
  });

  describe('rescheduleFromSchedulingWithManager: cambio de responsable y de sede', () => {
    const tenantId = 'tenant-001';
    const newTechnician = '33333333-3333-4333-8333-333333333333';
    const buildOrder = (overrides: Record<string, unknown> = {}) => ({
      id: 'eo-001',
      tenantId,
      scheduleEventId: 'event-001',
      plannedWindowStartAt: new Date('2030-01-01T10:00:00.000Z'),
      plannedWindowEndAt: new Date('2030-01-01T11:00:00.000Z'),
      status: ExecutionOrderStatus.ASSIGNED,
      isAnnulled: false,
      assignedTechnicianId: '22222222-2222-4222-8222-222222222222',
      assignedCrewId: null as string | null,
      organizationSiteId: 'site-old' as string | null,
      version: 4,
      updatedByUserId: null as string | null,
      ...overrides,
    });
    const input = {
      executionOrderId: 'eo-001',
      scheduleEventId: 'event-001',
      plannedWindowStartAt: '2030-01-02T10:00:00.000Z',
      plannedWindowEndAt: '2030-01-02T11:00:00.000Z',
    };
    const buildManager = (order: ReturnType<typeof buildOrder>) => ({
      findOne: jest.fn().mockResolvedValue(order),
      save: jest.fn().mockImplementation(async (_entity, payload) => payload),
      create: jest.fn().mockImplementation((_entity, payload) => payload),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      query: jest.fn().mockResolvedValue([]),
    });

    it('cambia de responsable y deja la orden asignada, con versión nueva', async () => {
      const order = buildOrder({ status: ExecutionOrderStatus.EN_ROUTE });
      const manager = buildManager(order);

      await service.rescheduleFromSchedulingWithManager(
        manager as never,
        tenantId,
        { ...input, assignedTechnicianId: newTechnician },
        actor,
      );

      expect(order.assignedTechnicianId).toBe(newTechnician);
      expect(order.status).toBe(ExecutionOrderStatus.ASSIGNED);
      expect(order.version).toBe(5);
    });

    it('no toca al responsable cuando la petición lo deja igual o no lo trae', async () => {
      const order = buildOrder();
      const manager = buildManager(order);

      await service.rescheduleFromSchedulingWithManager(
        manager as never,
        tenantId,
        { ...input, assignedTechnicianId: order.assignedTechnicianId },
        actor,
      );

      expect(order.assignedTechnicianId).toBe('22222222-2222-4222-8222-222222222222');
      expect(order.status).toBe(ExecutionOrderStatus.ASSIGNED);
    });

    it('reenviar el mismo técnico con otra mayúscula no es un cambio de responsable', async () => {
      const order = buildOrder({ assignedTechnicianId: 'ABCDEF00-0000-4000-8000-000000000000' });
      const manager = buildManager(order);

      await service.rescheduleFromSchedulingWithManager(
        manager as never,
        tenantId,
        { ...input, assignedTechnicianId: 'abcdef00-0000-4000-8000-000000000000' },
        actor,
      );

      expect(order.status).toBe(ExecutionOrderStatus.ASSIGNED);
      expect(order.assignedTechnicianId).toBe('ABCDEF00-0000-4000-8000-000000000000');
    });

    it('checkOnly comprueba con la fila bloqueada y no escribe ni emite', async () => {
      const order = buildOrder();
      const manager = buildManager(order);

      await expect(
        service.rescheduleFromSchedulingWithManager(
          manager as never,
          tenantId,
          { ...input, checkOnly: true },
          actor,
        ),
      ).resolves.toEqual({ id: 'eo-001', status: ExecutionOrderStatus.ASSIGNED });

      expect(manager.findOne.mock.calls[0][1]).toMatchObject({
        lock: { mode: 'pessimistic_write' },
      });
      expect(manager.save).not.toHaveBeenCalled();
      expect(order).toEqual(buildOrder());
    });

    it('rechaza cambiar de persona una orden asignada a una cuadrilla', async () => {
      const order = buildOrder({ assignedTechnicianId: null, assignedCrewId: 'crew-1' });
      const manager = buildManager(order);

      await expect(
        service.rescheduleFromSchedulingWithManager(
          manager as never,
          tenantId,
          { ...input, assignedTechnicianId: newTechnician },
          actor,
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'EXECUTION_ORDER_CREW_ASSIGNMENT_UNSUPPORTED',
        }),
      });
      expect(manager.save).not.toHaveBeenCalled();
      expect(order.assignedCrewId).toBe('crew-1');
    });
  });

  describe('cancelFromSchedulingWithManager', () => {
    const scheduleEventId = '22222222-2222-4222-8222-222222222222';
    const executionOrderId = 'eo-001';
    const reason = 'Cliente canceló la visita';
    const tenantId = 'tenant-001';

    it('cancela la OT y registra el motivo en closeNotes', async () => {
      const originalOrder = {
        id: executionOrderId,
        tenantId,
        scheduleEventId,
        status: ExecutionOrderStatus.ASSIGNED,
        version: 3,
        closeNotes: null,
        updatedByUserId: null,
        closedAt: null,
      };

      const manager = {
        findOne: jest.fn().mockResolvedValue(originalOrder),
        create: jest.fn((_entity: unknown, payload: unknown) => ({ ...(payload as object) })),
        save: jest
          .fn()
          .mockImplementation(async (_entity, payload) => ({ id: executionOrderId, ...payload })),
      };

      const result = await service.cancelFromSchedulingWithManager(
        manager as never,
        tenantId,
        executionOrderId,
        scheduleEventId,
        reason,
        actor,
      );

      expect(result).toEqual({ id: executionOrderId, status: ExecutionOrderStatus.CANCELLED });
      expect(manager.findOne).toHaveBeenCalledWith(expect.any(Function), {
        where: { id: executionOrderId, tenantId },
        lock: { mode: 'pessimistic_write' },
      });
      expect(manager.save).toHaveBeenCalled();
      const savedPayload = (manager.save as jest.Mock).mock.calls[0][1];
      expect(savedPayload.status).toBe(ExecutionOrderStatus.CANCELLED);
      expect(savedPayload.closeNotes).toBe(reason);
      expect(savedPayload.closedAt).toBeInstanceOf(Date);
      expect(savedPayload.updatedByUserId).toBe(actor.sub);
      expect(savedPayload.version).toBe(4);
      // MOD11 T2 (CA-13): la cancelación emite hecho de dominio en el outbox
      // de la misma transacción.
      const outboxCall = (manager.save as jest.Mock).mock.calls.find(
        (call) => call[1]?.eventType === 'ExecutionOrderCancelledV1',
      );
      expect(outboxCall?.[1]).toMatchObject({
        aggregateId: executionOrderId,
        tenantId,
        payload: { executionOrderId, reason },
      });
    });

    it('lanza NotFoundException si la OT no existe', async () => {
      const manager = {
        findOne: jest.fn().mockResolvedValue(null),
        save: jest.fn(),
      };

      await expect(
        service.cancelFromSchedulingWithManager(
          manager as never,
          tenantId,
          'nonexistent-id',
          scheduleEventId,
          reason,
          actor,
        ),
      ).rejects.toThrow('La orden de trabajo de la visita no existe.');
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('lanza ConflictException si el scheduleEventId no coincide', async () => {
      const manager = {
        findOne: jest.fn().mockResolvedValue({
          id: executionOrderId,
          tenantId,
          scheduleEventId: '99999999-9999-4999-8999-999999999999', // distinto
          status: ExecutionOrderStatus.ASSIGNED,
          version: 2,
        }),
        save: jest.fn(),
      };

      await expect(
        service.cancelFromSchedulingWithManager(
          manager as never,
          tenantId,
          executionOrderId,
          scheduleEventId,
          reason,
          actor,
        ),
      ).rejects.toMatchObject({
        message: 'La orden de trabajo ya no pertenece a esta visita.',
      });
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('rechaza explícitamente cancelar desde agenda una OT sin schedule_event_id', async () => {
      const manager = {
        findOne: jest.fn().mockResolvedValue({
          id: executionOrderId,
          tenantId,
          scheduleEventId: null,
          status: ExecutionOrderStatus.CREATED,
          version: 1,
        }),
        save: jest.fn(),
      };

      await expect(
        service.cancelFromSchedulingWithManager(
          manager as never,
          tenantId,
          executionOrderId,
          scheduleEventId,
          reason,
          actor,
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'EXECUTION_ORDER_EVENT_MISMATCH' }),
      });
      expect(manager.save).not.toHaveBeenCalled();
    });

    describe('opciones de la agenda', () => {
      const managerWith = (status: ExecutionOrderStatus) => ({
        findOne: jest.fn().mockResolvedValue({
          id: executionOrderId,
          tenantId,
          scheduleEventId,
          status,
          version: 2,
        }),
        create: jest.fn((_entity: unknown, payload: unknown) => ({ ...(payload as object) })),
        save: jest.fn().mockImplementation(async (_entity, payload) => ({ ...payload })),
      });
      const cancelWith = (
        manager: ReturnType<typeof managerWith>,
        options?: { rejectInExecution?: boolean; acceptAlreadyUnperformed?: boolean },
      ) =>
        service.cancelFromSchedulingWithManager(
          manager as never,
          tenantId,
          executionOrderId,
          scheduleEventId,
          reason,
          actor,
          options,
        );

      it.each([ExecutionOrderStatus.IN_PROGRESS, ExecutionOrderStatus.BLOCKED])(
        'rejectInExecution: con la orden %s bloquea la fila, rechaza y no escribe',
        async (status) => {
          const manager = managerWith(status);

          await expect(cancelWith(manager, { rejectInExecution: true })).rejects.toMatchObject({
            response: {
              code: 'EXECUTION_ORDER_IN_EXECUTION',
              message: 'La orden de trabajo ya está en curso y la visita no se puede cancelar.',
            },
          });
          expect(manager.findOne.mock.calls[0][1]).toMatchObject({
            lock: { mode: 'pessimistic_write' },
          });
          expect(manager.save).not.toHaveBeenCalled();
        },
      );

      it('sin opciones, una orden en curso se sigue cancelando (intento fallido y revisión)', async () => {
        await expect(cancelWith(managerWith(ExecutionOrderStatus.IN_PROGRESS))).resolves.toEqual({
          id: executionOrderId,
          status: ExecutionOrderStatus.CANCELLED,
        });
      });

      it.each([ExecutionOrderStatus.NOT_EXECUTED, ExecutionOrderStatus.CANCELLED])(
        'acceptAlreadyUnperformed: una orden %s se deja igual, sin asiento ni evento',
        async (status) => {
          const manager = managerWith(status);

          await expect(cancelWith(manager, { acceptAlreadyUnperformed: true })).resolves.toEqual({
            id: executionOrderId,
            status,
          });
          // La tolerancia se decide con la fila bloqueada, no con una lectura que puede quedar vieja.
          expect(manager.findOne.mock.calls[0][1]).toMatchObject({
            lock: { mode: 'pessimistic_write' },
          });
          expect(manager.save).not.toHaveBeenCalled();
        },
      );

      it.each([
        [ExecutionOrderStatus.COMPLETED, { acceptAlreadyUnperformed: true }],
        [ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS, { acceptAlreadyUnperformed: true }],
        [ExecutionOrderStatus.NOT_EXECUTED, { rejectInExecution: true }],
        [ExecutionOrderStatus.NOT_EXECUTED, undefined],
      ])('una orden %s con %j se rechaza por estar cerrada', async (status, options) => {
        const manager = managerWith(status);

        await expect(cancelWith(manager, options)).rejects.toMatchObject({
          response: {
            code: 'TERMINAL_EXECUTION_ORDER',
            message: 'La orden de trabajo ya está cerrada.',
          },
        });
        expect(manager.save).not.toHaveBeenCalled();
      });
    });

    it('no requiere runInTenantSchema — usa el manager transaccional directamente', async () => {
      const manager = {
        findOne: jest.fn().mockResolvedValue({
          id: executionOrderId,
          tenantId,
          scheduleEventId,
          status: ExecutionOrderStatus.ASSIGNED,
          version: 1,
        }),
        create: jest.fn((_entity: unknown, payload: unknown) => ({ ...(payload as object) })),
        save: jest.fn().mockImplementation(async (_entity, payload) => ({ ...payload })),
      };

      // Asegurar que mockRunInTenantSchema no fue llamado
      mockRunInTenantSchema.mockClear();

      await service.cancelFromSchedulingWithManager(
        manager as never,
        tenantId,
        executionOrderId,
        scheduleEventId,
        reason,
        actor,
      );

      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
    });
  });

  it('calcula progress como porcentaje desde requisitos satisfechos y total', async () => {
    const closureGateEvaluator = {
      evaluate: jest.fn().mockReturnValue({
        totalRequired: 5,
        satisfiedRequired: 2,
        missingRequirements: [],
        allEvaluations: [],
        passed: false,
      }),
    };
    service = new ExecutionOrdersService(
      {} as DataSource,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      closureGateEvaluator as never,
    );

    const queryBuilder = () => ({
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    });
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'eo-001',
        tenantId: 'tenant-001',
        templateRequirementsSnapshot: [
          { key: 'one', label: 'Uno', required: true, kind: 'FIELD', fieldType: 'TEXT' },
        ],
      }),
      createQueryBuilder: jest
        .fn()
        .mockReturnValueOnce(queryBuilder())
        .mockReturnValueOnce(queryBuilder())
        .mockReturnValueOnce(queryBuilder()),
    };
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));

    await expect(service.getCompletion('eo-001')).resolves.toEqual({
      progress: 40,
      completed: 2,
      total: 5,
      requirements: [],
    });
    expect(closureGateEvaluator.evaluate).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ activities: [], evidences: [], itemUsages: [] }),
    );
  });

  it('rechaza el cierre cuando la OT no tiene snapshot de plantilla', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'eo-001',
        tenantId: 'tenant-001',
        organizationSiteId: 'site-001',
        status: ExecutionOrderStatus.IN_PROGRESS,
        version: 1,
        templateRequirementsSnapshot: null,
      }),
    };
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));

    await expect(
      service.close(
        'eo-001',
        { result: ExecutionOrderResult.EXECUTED, summary: 'Cierre sin snapshot' },
        actor,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'CLOSURE_GATE_SNAPSHOT_MISSING',
        missingRequirements: ['Plantilla de cierre'],
      }),
    });
  });

  it('publica solo labels de producto en missingRequirements del cierre', async () => {
    const closureGateEvaluator = {
      evaluate: jest.fn().mockReturnValue({
        passed: false,
        totalRequired: 1,
        satisfiedRequired: 0,
        allEvaluations: [],
        missingRequirements: [
          {
            requirementId: 'actividad-instalacion',
            label: 'Instalación de fibra',
            kind: 'ACTIVITY',
            satisfied: false,
            reason: 'No se ha registrado la actividad "Instalación de fibra".',
          },
        ],
      }),
    };
    service = new ExecutionOrdersService(
      {} as DataSource,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      closureGateEvaluator as never,
    );

    const queryBuilder = () => ({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    });
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'eo-001',
        tenantId: 'tenant-001',
        organizationSiteId: 'site-001',
        status: ExecutionOrderStatus.IN_PROGRESS,
        version: 1,
        templateRequirementsSnapshot: [
          {
            key: 'actividad-instalacion',
            label: 'Instalación de fibra',
            required: true,
            kind: 'ACTIVITY',
            activityType: 'INSTALLATION',
          },
        ],
      }),
      createQueryBuilder: jest.fn().mockReturnValue(queryBuilder()),
    };
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));

    await expect(
      service.close(
        'eo-001',
        { result: ExecutionOrderResult.EXECUTED, summary: 'Cierre pendiente' },
        actor,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'CLOSURE_GATE_INCOMPLETE',
        missingRequirements: ['Instalación de fibra'],
      }),
    });
  });

  describe('MATERIAL closure context', () => {
    const materialSnapshot = [
      {
        key: 'material-ont',
        label: 'ONT requerida',
        required: true,
        kind: 'MATERIAL' as const,
        itemCategory: 'CPE',
      },
    ];

    const closeOrderWithCategory = async (categoryCode: string) => {
      inventoryService.getItemCategoryReceipt.mockResolvedValue({
        itemId: 'item-001',
        categoryId: 'category-001',
        categoryCode,
      });
      service = new ExecutionOrdersService(
        {} as DataSource,
        inventoryService,
        undefined,
        undefined,
        undefined,
        undefined,
        new ClosureGateEvaluatorService(),
      );

      const usage = {
        id: 'usage-001',
        itemId: 'item-001',
        tenantId: 'tenant-001',
        finalDisposition: InventoryDisposition.INTERNAL_CONSUMPTION,
      };
      const queryBuilder = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([usage])
          .mockResolvedValueOnce([usage]),
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 1 }),
      };
      const manager = {
        query: jest.fn().mockResolvedValue([]),
        findOne: jest.fn().mockResolvedValue({
          id: 'eo-001',
          tenantId: 'tenant-001',
          status: ExecutionOrderStatus.IN_PROGRESS,
          version: 1,
          result: null,
          startedAt: null,
          closedAt: null,
          closeNotes: null,
          taskId: null,
          ticketId: null,
          templateRequirementsSnapshot: materialSnapshot,
        }),
        // MOD11 T1 B1 (ADR-089 §D1): el cierre deja su asiento en el mismo
        // manager transaccional; el mock lo tolera como escritura adicional.
        save: jest.fn().mockImplementation(async (_entity, payload) => ({ ...payload })),
        createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );

      return service.close(
        'eo-001',
        { result: ExecutionOrderResult.EXECUTED, summary: 'Cierre material' },
        actor,
      );
    };

    it('satisface MATERIAL con la categoría canónica del recibo de Inventario', async () => {
      const result = await closeOrderWithCategory('CPE');

      expect(result.status).toBe(ExecutionOrderStatus.COMPLETED);
      expect(inventoryService.getItemCategoryReceipt).toHaveBeenCalledWith('item-001');
    });

    it('rechaza MATERIAL cuando el recibo real tiene otra categoría', async () => {
      await expect(closeOrderWithCategory('NETWORKING')).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'CLOSURE_GATE_INCOMPLETE' }),
      });
    });
  });

  it('rejects item usage for a CREW assignment before mutating the order', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'eo-001',
        tenantId: 'tenant-001',
        status: ExecutionOrderStatus.IN_PROGRESS,
        version: 1,
        assignedTechnicianId: null,
        assignedCrewId: 'crew-001',
        templateRequirementsSnapshot: null,
      }),
      save: jest.fn(),
      create: jest.fn((_entity, payload) => payload),
    };
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));

    await expect(
      service.registerItemUsage(
        'eo-001',
        {
          itemId: 'item-001',
          technicianCustodyId: 'crew-001',
          quantity: 1,
          action: ExecutionOrderItemAction.INSTALL,
          finalDisposition: InventoryDisposition.INSTALLED_AT_CUSTOMER,
        },
        actor,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'EXECUTION_ORDER_CREW_ASSIGNMENT_UNSUPPORTED' }),
    });
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('registers item usage from technician custody and records stock movement id', async () => {
    const techSub = actor.sub; // 'support-001'
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'eo-001',
        tenantId: 'tenant-001',
        status: ExecutionOrderStatus.IN_PROGRESS,
        version: 1,
        assignedTechnicianId: techSub, // custody must match assignment
        assignedCrewId: null,
        subscriberId: 'subscriber-001',
        startedAt: null,
        closedAt: null,
        result: null,
        closeNotes: null,
        updatedByUserId: null,
        taskId: null,
        ticketId: null,
        templateRequirementsSnapshot: null,
      }),
      save: jest.fn().mockImplementation(async (_entity, payload) => payload),
      create: jest.fn((_entity, payload) => payload),
      createQueryBuilder: jest.fn().mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 1 }),
      }),
    };

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));

    const result = await service.registerItemUsage(
      'eo-001',
      {
        itemId: 'item-001',
        technicianCustodyId: techSub, // matches assignedTechnicianId and actor.sub
        quantity: 1,
        serialNumber: 'SER-001',
        action: ExecutionOrderItemAction.INSTALL,
        finalDisposition: InventoryDisposition.INSTALLED_AT_CUSTOMER,
      },
      actor,
    );

    expect(inventoryService.consumeTechnicianCustody).not.toHaveBeenCalled();
    expect(result.itemId).toBe('item-001');
    expect(result.stockMovementId).toBeNull();
    expect(result.requirementKey).toBeNull();
    expect(result.rejectionReasonCode).toBeNull();
    expect(result.requestAttempts).toBe(1);
    expect(result.lastRequestedAt).toEqual(expect.any(Date));
  });

  it('persists requirementKey only when it matches a MATERIAL snapshot and catalog category', async () => {
    const requirementKey = 'material-ont';
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'eo-001',
        tenantId: 'tenant-001',
        status: ExecutionOrderStatus.IN_PROGRESS,
        version: 1,
        assignedTechnicianId: actor.sub,
        assignedCrewId: null,
        templateRequirementsSnapshot: [
          {
            key: requirementKey,
            label: 'ONT requerida',
            required: true,
            kind: 'MATERIAL',
            itemCategory: 'CPE',
          },
        ],
      }),
      save: jest.fn().mockImplementation(async (_entity, payload) => payload),
      create: jest.fn((_entity, payload) => payload),
      createQueryBuilder: jest.fn().mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 1 }),
      }),
    };
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));

    const result = await service.registerItemUsage(
      'eo-001',
      {
        itemId: 'item-001',
        requirementKey,
        technicianCustodyId: actor.sub,
        quantity: 1,
        action: ExecutionOrderItemAction.INSTALL,
        finalDisposition: InventoryDisposition.INSTALLED_AT_CUSTOMER,
      },
      actor,
    );

    expect(inventoryService.getItemCategoryReceipt).toHaveBeenCalledWith('item-001');
    expect(manager.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ itemId: 'item-001', requirementKey }),
    );
    expect(result.requirementKey).toBe(requirementKey);
  });

  it('rechaza una requirementKey cuyo ítem no coincide con la categoría del snapshot', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'eo-001',
        tenantId: 'tenant-001',
        status: ExecutionOrderStatus.IN_PROGRESS,
        version: 1,
        assignedTechnicianId: actor.sub,
        assignedCrewId: null,
        templateRequirementsSnapshot: [
          {
            key: 'material-ont',
            label: 'ONT requerida',
            required: true,
            kind: 'MATERIAL',
            itemCategory: 'CPE',
          },
        ],
      }),
      save: jest.fn(),
      create: jest.fn((_entity, payload) => payload),
      createQueryBuilder: jest.fn().mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 1 }),
      }),
    };
    inventoryService.getItemCategoryReceipt.mockResolvedValue({
      itemId: 'item-001',
      categoryId: 'category-network',
      categoryCode: 'NETWORKING',
    });
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));

    await expect(
      service.registerItemUsage(
        'eo-001',
        {
          itemId: 'item-001',
          requirementKey: 'material-ont',
          technicianCustodyId: actor.sub,
          quantity: 1,
          action: ExecutionOrderItemAction.INSTALL,
          finalDisposition: InventoryDisposition.INSTALLED_AT_CUSTOMER,
        },
        actor,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'MATERIAL_REQUIREMENT_CATEGORY_MISMATCH' }),
    });
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('rejects close without customer signature when installed at customer usage exists', async () => {
    const manager = {
      query: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue({
        id: 'eo-001',
        tenantId: 'tenant-001',
        taskId: null,
        ticketId: null,
        status: ExecutionOrderStatus.IN_PROGRESS,
        templateRequirementsSnapshot: [],
      }),
      createQueryBuilder: jest.fn().mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([
          {
            id: 'usage-001',
            executionOrderId: 'eo-001',
            tenantId: 'tenant-001',
            finalDisposition: InventoryDisposition.INSTALLED_AT_CUSTOMER,
          },
        ]),
      }),
      save: jest.fn().mockImplementation(async (_entity, payload) => payload),
      create: jest.fn((_entity, payload) => payload),
    };

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));

    await expect(
      service.close(
        'eo-001',
        {
          result: ExecutionOrderResult.EXECUTED,
          summary: 'Cierre sin firma',
          closeNotes: 'Cierre sin firma',
        },
        actor,
      ),
    ).rejects.toThrow('Debes registrar la evidencia de firma del cliente');
  });

  it.each([
    ['PHOTO', 'CUSTOMER_SIGNATURE', 'AVAILABLE', 'CUSTOMER_ACCEPTANCE_ARTIFACT_INVALID_TYPE'],
    ['SIGNATURE', 'OTHER_REQUIREMENT', 'AVAILABLE', 'CUSTOMER_ACCEPTANCE_ARTIFACT_INVALID_TYPE'],
    [
      'SIGNATURE',
      'CUSTOMER_SIGNATURE',
      'PENDING_ANALYSIS',
      'CUSTOMER_ACCEPTANCE_ARTIFACT_NOT_AVAILABLE',
    ],
  ])(
    'rejects customer acceptance artifact with type %s, requirement %s and asset status %s',
    async (evidenceType, requirementKey, assetStatus, code) => {
      const manager = {
        findOne: jest
          .fn()
          .mockResolvedValueOnce({
            id: 'eo-001',
            tenantId: 'tenant-001',
            taskId: null,
            ticketId: null,
            status: ExecutionOrderStatus.IN_PROGRESS,
            templateRequirementsSnapshot: [],
          })
          .mockResolvedValueOnce({
            executionOrderId: 'eo-001',
            tenantId: 'tenant-001',
            mediaAssetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            evidenceType,
            requirementKey,
            assetStatus,
          }),
        createQueryBuilder: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getMany: jest.fn().mockResolvedValue([]),
        }),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );

      await expect(
        service.close(
          'eo-001',
          {
            result: ExecutionOrderResult.NOT_EXECUTED,
            reasonCode: CAUSE_ID,
            summary: 'Cierre con artefacto inválido',
            customerAcceptance: {
              artifactId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              method: 'SIGNATURE',
            },
          },
          actor,
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code }),
      });
    },
  );

  it.each(['OTP', 'OTHER'] as const)(
    'rejects customer signature acceptance with non-canonical method %s',
    async (method) => {
      const manager = {
        findOne: jest
          .fn()
          .mockResolvedValueOnce({
            id: 'eo-001',
            tenantId: 'tenant-001',
            status: ExecutionOrderStatus.IN_PROGRESS,
            templateRequirementsSnapshot: [],
          })
          .mockResolvedValueOnce({
            executionOrderId: 'eo-001',
            tenantId: 'tenant-001',
            mediaAssetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            evidenceType: 'SIGNATURE',
            requirementKey: 'CUSTOMER_SIGNATURE',
            assetStatus: 'AVAILABLE',
          }),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );

      await expect(
        service.close(
          'eo-001',
          {
            result: ExecutionOrderResult.NOT_EXECUTED,
            reasonCode: CAUSE_ID,
            summary: 'Cierre con método no permitido',
            customerAcceptance: {
              artifactId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              method,
            },
          },
          actor,
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'CUSTOMER_ACCEPTANCE_METHOD_INVALID' }),
      });
    },
  );

  it('persists customer acceptance with canonical signature evidence fields', async () => {
    const manager = {
      findOne: jest
        .fn()
        .mockResolvedValueOnce({
          id: 'eo-001',
          tenantId: 'tenant-001',
          taskId: null,
          ticketId: null,
          status: ExecutionOrderStatus.IN_PROGRESS,
          templateRequirementsSnapshot: [],
        })
        .mockResolvedValueOnce({
          executionOrderId: 'eo-001',
          tenantId: 'tenant-001',
          mediaAssetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          evidenceType: 'SIGNATURE',
          requirementKey: 'CUSTOMER_SIGNATURE',
          assetStatus: 'AVAILABLE',
        })
        .mockResolvedValueOnce({
          id: 'eo-001',
          tenantId: 'tenant-001',
          taskId: null,
          ticketId: null,
          status: ExecutionOrderStatus.IN_PROGRESS,
          templateRequirementsSnapshot: [],
        }),
      createQueryBuilder: jest.fn().mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 1 }),
      }),
      save: jest.fn().mockImplementation(async (_entity, payload) => payload),
      create: jest.fn((_entity, payload) => payload),
    };
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));

    await service.close(
      'eo-001',
      {
        result: ExecutionOrderResult.NOT_EXECUTED,
        reasonCode: CAUSE_ID,
        summary: 'Cierre con firma',
        customerAcceptance: {
          artifactId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          method: 'SIGNATURE',
        },
      },
      actor,
    );

    expect(manager.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        evidenceType: 'SIGNATURE',
        requirementKey: 'CUSTOMER_SIGNATURE',
        notes: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      }),
    );
    expect(manager.create).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ evidenceType: 'CUSTOMER_SIGNATURE' }),
    );
  });

  it('notifies assurance when closing an order linked to a ticket', async () => {
    const assuranceNotifier = {
      notifyClosed: jest.fn().mockResolvedValue(undefined),
      notifyClosedWithManager: jest.fn().mockResolvedValue(undefined),
    };
    service = new ExecutionOrdersService(
      {} as DataSource,
      inventoryService,
      undefined,
      assuranceNotifier,
    );

    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'eo-001',
        tenantId: 'tenant-001',
        taskId: null,
        ticketId: 'ticket-uuid',
        status: ExecutionOrderStatus.IN_PROGRESS,
        templateRequirementsSnapshot: [],
      }),
      createQueryBuilder: jest.fn().mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      }),
      save: jest.fn().mockImplementation(async (_entity, payload) => payload),
      create: jest.fn((_entity, payload) => payload),
    };

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));

    await service.close(
      'eo-001',
      {
        result: ExecutionOrderResult.EXECUTED,
        summary: 'Cierre con ticket vinculado',
        closeNotes: 'Cierre con ticket vinculado',
      },
      actor,
    );

    expect(assuranceNotifier.notifyClosedWithManager).toHaveBeenCalledWith(
      manager,
      expect.objectContaining({
        ticketId: 'ticket-uuid',
        executionOrderId: 'eo-001',
        result: ExecutionOrderResult.EXECUTED,
        tenantId: 'tenant-001',
        actorUserId: actor.sub,
      }),
    );
  });

  // ADR-068 §2: el cierre proyecta el resultado sobre la tarea; quien ya fue autorizado a cerrar la
  // OT no necesita permiso sobre ella.
  describe('proyección del cierre sobre la tarea vinculada (ADR-068 §2)', () => {
    const TASK_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const closeNotExecuted = async (taskId: string, projected: object | null = {}) => {
      const tasksService = {
        applyExecutionOrderClosureWithManager: jest.fn().mockResolvedValue(projected),
      };
      service = withValidCause(
        new ExecutionOrdersService({} as DataSource, inventoryService, tasksService as never),
      );
      const manager = {
        findOne: jest.fn().mockResolvedValue({
          id: 'eo-001',
          tenantId: 'tenant-001',
          taskId,
          ticketId: null,
          status: ExecutionOrderStatus.IN_PROGRESS,
          templateRequirementsSnapshot: [],
        }),
        createQueryBuilder: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getMany: jest.fn().mockResolvedValue([]),
        }),
        save: jest.fn().mockImplementation(async (_entity, payload) => payload),
        create: jest.fn((_entity, payload) => payload),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );
      const closed = await service.close(
        'eo-001',
        {
          result: ExecutionOrderResult.NOT_EXECUTED,
          reasonCode: CAUSE_ID,
          summary: 'No se pudo ejecutar. Reprogramar.',
          closeNotes: 'No se pudo ejecutar. Reprogramar.',
        },
        actor,
      );
      return { tasksService, manager, closed };
    };

    it('la tarea recibe el estado del resultado y la OT que lo produce', async () => {
      const { tasksService, manager } = await closeNotExecuted(TASK_ID);
      expect(tasksService.applyExecutionOrderClosureWithManager).toHaveBeenCalledWith(
        manager,
        'tenant-001',
        TASK_ID,
        { status: TaskStatus.READY, executionOrderId: 'eo-001' },
        actor,
      );
    });

    it.each([
      ['no es un UUID', 'referencia libre sintética', 0],
      ['no corresponde a ninguna tarea', TASK_ID, 1],
    ])(
      'si la referencia %s, cierra y avisa con el id de la OT sin volcarla',
      async (_name, taskId, queries) => {
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        try {
          const { tasksService, closed } = await closeNotExecuted(taskId, null);
          expect(closed.status).toBe(ExecutionOrderStatus.NOT_EXECUTED);
          expect(tasksService.applyExecutionOrderClosureWithManager).toHaveBeenCalledTimes(queries);
          expect(warn).toHaveBeenCalledWith(expect.stringContaining('eo-001'));
          expect(warn.mock.calls.flat().join(' ')).not.toContain(taskId);
        } finally {
          warn.mockRestore();
        }
      },
    );
  });

  // ─── CA-00-01: BOLA (Broken Object Level Authorization) ────────────────

  describe('assertActorAccess (BOLA)', () => {
    it('deniega lectura a técnico no asignado', async () => {
      const techActor: JwtPayload = {
        sub: 'tech-002',
        email: 'other@example.test',
        role: UserRole.TECHNICIAN,
        tenantId: 'tenant-001',
        schemaName: 'tenant_001',
        jti: 'jti-002',
        type: 'tenant',
      };

      const manager = {
        findOne: jest.fn().mockResolvedValue({
          id: 'eo-001',
          tenantId: 'tenant-001',
          assignedTechnicianId: 'tech-001',
        }),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );

      // Un técnico no asignado debe recibir 404 (anti-enumeración)
      await expect(
        service.assertActorAccess('eo-001', techActor, permissionsFor(techActor), true),
      ).rejects.toThrow('OT de ejecución no encontrada');
    });

    it('deniega escritura a técnico no asignado', async () => {
      const techActor: JwtPayload = {
        sub: 'tech-002',
        email: 'other@example.test',
        role: UserRole.TECHNICIAN,
        tenantId: 'tenant-001',
        schemaName: 'tenant_001',
        jti: 'jti-002',
        type: 'tenant',
      };

      const manager = {
        findOne: jest.fn().mockResolvedValue({
          id: 'eo-001',
          tenantId: 'tenant-001',
          assignedTechnicianId: 'tech-001',
        }),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );

      await expect(
        service.assertActorAccess('eo-001', techActor, permissionsFor(techActor), true),
      ).rejects.toThrow('OT de ejecución no encontrada');
    });

    it('deniega lectura a supervisor de otro tenant con UUID conocido', async () => {
      // Tenant B intenta acceder a una OT de Tenant A
      const { TenantContext } = require('@iwana/db');
      (TenantContext.getOrThrow as jest.Mock).mockReturnValue({
        tenantId: 'tenant-002',
        schemaName: 'tenant_002',
      });

      const manager = {
        findOne: jest.fn().mockResolvedValue(null), // No existe en tenant-002
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );

      await expect(
        service.assertActorAccess('eo-001', actor, permissionsFor(actor), false),
      ).rejects.toThrow('OT de ejecución no encontrada');
    });

    it('permite lectura a supervisor del mismo tenant', async () => {
      const manager = {
        findOne: jest.fn().mockResolvedValue({
          id: 'eo-001',
          tenantId: 'tenant-001',
          assignedTechnicianId: 'tech-001',
        }),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );

      await expect(
        service.assertActorAccess('eo-001', actor, permissionsFor(actor), false),
      ).resolves.toBeUndefined();
    });

    it('deniega escritura a supervisor', async () => {
      const manager = {
        findOne: jest.fn().mockResolvedValue({
          id: 'eo-001',
          tenantId: 'tenant-001',
          assignedTechnicianId: 'tech-001',
        }),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );

      // Los supervisores pueden leer pero no escribir
      await expect(
        service.assertActorAccess('eo-001', actor, permissionsFor(actor), true),
      ).rejects.toThrow('OT de ejecución no encontrada');
    });

    it.each([UserRole.ADMIN, UserRole.NOC, UserRole.SUPPORT])(
      'deniega ejecución técnica a %s aunque esté asignado',
      async (role) => {
        const assignedSupervisor: JwtPayload = { ...actor, role };
        const manager = {
          findOne: jest.fn().mockResolvedValue({
            id: 'eo-001',
            tenantId: 'tenant-001',
            assignedTechnicianId: assignedSupervisor.sub,
          }),
        };
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
          fn({ manager } as never),
        );

        await expect(
          service.assertActorAccess(
            'eo-001',
            assignedSupervisor,
            permissionsFor(assignedSupervisor),
            true,
            true,
          ),
        ).rejects.toThrow('OT de ejecución no encontrada');
      },
    );

    it.each([UserRole.ADMIN, UserRole.NOC, UserRole.SUPPORT])(
      'permite lectura a %s sin convertirla en ejecución técnica',
      async (role) => {
        const supervisor: JwtPayload = { ...actor, role };
        const manager = {
          findOne: jest.fn().mockResolvedValue({
            id: 'eo-001',
            tenantId: 'tenant-001',
            assignedTechnicianId: 'tech-001',
          }),
        };
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
          fn({ manager } as never),
        );

        await expect(
          service.assertActorAccess('eo-001', supervisor, permissionsFor(supervisor), false, false),
        ).resolves.toBeUndefined();
      },
    );

    it('permite escritura de coordinación a un supervisor sin asignación técnica', async () => {
      const manager = {
        findOne: jest.fn().mockResolvedValue({
          id: 'eo-001',
          tenantId: 'tenant-001',
          assignedTechnicianId: 'tech-001',
        }),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );

      await expect(
        service.assertActorAccess('eo-001', actor, permissionsFor(actor), true, false),
      ).resolves.toBeUndefined();
    });

    it('permite escritura a técnico asignado', async () => {
      const techActor: JwtPayload = {
        sub: 'tech-001',
        email: 'tech@example.test',
        role: UserRole.TECHNICIAN,
        tenantId: 'tenant-001',
        schemaName: 'tenant_001',
        jti: 'jti-001',
        type: 'tenant',
      };

      const manager = {
        findOne: jest.fn().mockResolvedValue({
          id: 'eo-001',
          tenantId: 'tenant-001',
          assignedTechnicianId: 'tech-001',
        }),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );

      await expect(
        service.assertActorAccess('eo-001', techActor, permissionsFor(techActor), true),
      ).resolves.toBeUndefined();
    });

    it('devuelve 404 uniforme en lugar de 403 para evitar enumeración de UUID', async () => {
      const techActor: JwtPayload = {
        sub: 'tech-002',
        email: 'other@example.test',
        role: UserRole.TECHNICIAN,
        tenantId: 'tenant-001',
        schemaName: 'tenant_001',
        jti: 'jti-002',
        type: 'tenant',
      };

      const manager = {
        findOne: jest.fn().mockResolvedValue({
          id: 'eo-001',
          tenantId: 'tenant-001',
          assignedTechnicianId: 'tech-001',
        }),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );

      // Tanto para write como para read de un técnico no asignado, debe ser 404
      await expect(
        service.assertActorAccess('eo-001', techActor, permissionsFor(techActor), true),
      ).rejects.toThrow('OT de ejecución no encontrada');
      await expect(
        service.assertActorAccess('eo-001', techActor, permissionsFor(techActor), false),
      ).rejects.toThrow('OT de ejecución no encontrada');
    });
  });

  // ADR-120 ola 4 (D-3, SR4-04): la decisión sale de los permisos efectivos, no del rol.
  describe('assertActorAccess por permisos (D-3)', () => {
    const actorOf = (role: UserRole, sub: string): JwtPayload => ({
      sub,
      email: `${sub}@example.test`,
      role,
      tenantId: 'tenant-001',
      schemaName: 'tenant_001',
      jti: `jti-${sub}`,
      type: 'tenant',
    });
    const withOrder = (order: Record<string, unknown>) => {
      const manager = {
        findOne: jest.fn().mockResolvedValue({ id: 'eo-001', tenantId: 'tenant-001', ...order }),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );
    };
    const tech = actorOf(UserRole.TECHNICIAN, 'tech-001');
    const contractor = actorOf(UserRole.CONTRACTOR, 'con-001');
    const noc = actorOf(UserRole.NOC, 'noc-001');
    const notFound = 'OT de ejecución no encontrada';

    it('sin permisos efectivos responde 404 como una OT ajena', async () => {
      withOrder({ assignedTechnicianId: 'tech-001' });
      await expect(service.assertActorAccess('eo-001', tech, undefined, false)).rejects.toThrow(
        notFound,
      );
    });

    it('con `read_assigned` lee la bolsa sin asignar, salvo en CREATED', async () => {
      withOrder({ status: ExecutionOrderStatus.ASSIGNED });
      await expect(
        service.assertActorAccess('eo-001', tech, permissionsFor(tech), false),
      ).resolves.toBeUndefined();
      withOrder({ status: ExecutionOrderStatus.CREATED });
      await expect(
        service.assertActorAccess('eo-001', tech, permissionsFor(tech), false),
      ).rejects.toThrow(notFound);
    });

    it('la bolsa sin asignar la ejecuta el técnico de campo, no quien solo supervisa', async () => {
      withOrder({ status: ExecutionOrderStatus.ASSIGNED });
      await expect(
        service.assertActorAccess('eo-001', contractor, permissionsFor(contractor), true),
      ).resolves.toBeUndefined();
      await expect(
        service.assertActorAccess('eo-001', noc, permissionsFor(noc), true),
      ).rejects.toThrow(notFound);
    });

    it('quien tiene `read` coordina sin estar asignado', async () => {
      withOrder({ assignedTechnicianId: 'tech-009' });
      await expect(
        service.assertActorAccess('eo-001', noc, permissionsFor(noc), false),
      ).resolves.toBeUndefined();
    });

    describe('start (ejecución técnica) por combinación de permisos, con la OT asignada al actor', () => {
      const K = AccessPermissionKey;
      const startWith = (...keys: AccessPermissionKey[]) => {
        withOrder({ assignedTechnicianId: tech.sub, status: ExecutionOrderStatus.ASSIGNED });
        return service.assertActorAccess('eo-001', tech, new Set<string>(keys), true);
      };

      it('404 con solo execute', async () => {
        await expect(startWith(K.OPERATIONS_EXECUTION_ORDERS_EXECUTE)).rejects.toThrow(notFound);
      });

      it('404 con read_assigned + execute + supervise', async () => {
        await expect(
          startWith(
            K.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
            K.OPERATIONS_EXECUTION_ORDERS_EXECUTE,
            K.OPERATIONS_EXECUTION_ORDERS_SUPERVISE,
          ),
        ).rejects.toThrow(notFound);
      });

      it('404 con read + execute', async () => {
        await expect(
          startWith(K.OPERATIONS_EXECUTION_ORDERS_READ, K.OPERATIONS_EXECUTION_ORDERS_EXECUTE),
        ).rejects.toThrow(notFound);
      });

      it('200 con read_assigned + execute', async () => {
        await expect(
          startWith(
            K.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
            K.OPERATIONS_EXECUTION_ORDERS_EXECUTE,
          ),
        ).resolves.toBeUndefined();
      });
    });

    it('D-4: SUPPORT con su plantilla no recibe REVERSE_ITEM_USAGE, CREATE_FOLLOW_UP, ASSIGN ni REASSIGN; NOC sí', () => {
      const support = actorOf(UserRole.SUPPORT, 'sup-001');
      const offered = (who: JwtPayload, status: ExecutionOrderStatus) =>
        service.computeAllowedActions(
          { id: 'eo-001', status, isAnnulled: false } as never,
          who,
          permissionsFor(who),
          true,
          { supervisesSite: true, canReturnToScheduling: true },
        );
      for (const status of [
        ExecutionOrderStatus.CREATED,
        ExecutionOrderStatus.ASSIGNED,
        ExecutionOrderStatus.IN_PROGRESS,
        ExecutionOrderStatus.BLOCKED,
        ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS,
      ]) {
        const forSupport = offered(support, status);
        for (const action of [
          'REVERSE_ITEM_USAGE',
          'CREATE_FOLLOW_UP',
          'ASSIGN',
          'REASSIGN',
          'ANNUL',
          'UNBLOCK_SUPERVISED',
        ]) {
          expect(forSupport).not.toContain(action);
        }
      }
      expect(offered(noc, ExecutionOrderStatus.CREATED)).toEqual(
        expect.arrayContaining(['REVERSE_ITEM_USAGE', 'ASSIGN']),
      );
      expect(offered(noc, ExecutionOrderStatus.ASSIGNED)).toEqual(
        expect.arrayContaining(['REASSIGN', 'ANNUL']),
      );
    });

    it('una OT asignada a una cuadrilla queda fuera del alcance de ejecución', async () => {
      withOrder({ assignedCrewId: 'crew-001', status: ExecutionOrderStatus.ASSIGNED });
      await expect(
        service.assertActorAccess('eo-001', tech, permissionsFor(tech), true),
      ).rejects.toThrow(notFound);
    });
  });

  // ─── CA-00-03: Terminal Immutability ────────────────────────────────────

  describe('inmutabilidad de estados terminales', () => {
    const terminalStates = [
      ExecutionOrderStatus.COMPLETED,
      ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS,
      ExecutionOrderStatus.NOT_EXECUTED,
      ExecutionOrderStatus.CANCELLED,
    ];

    terminalStates.forEach((status) => {
      it(`rechaza registro de actividad sobre estado ${status}`, async () => {
        const manager = {
          findOne: jest.fn().mockResolvedValue({
            id: 'eo-001',
            tenantId: 'tenant-001',
            status,
          }),
        };
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
          fn({ manager } as never),
        );

        await expect(
          service.registerFieldWork(
            'eo-001',
            {
              activityType: 'INSTALLATION',
              description: 'Intento post-cierre',
            },
            actor,
          ),
        ).rejects.toThrow('La OT está en un estado terminal.');
      });

      it(`rechaza consumo de material sobre estado ${status}`, async () => {
        const manager = {
          findOne: jest.fn().mockResolvedValue({
            id: 'eo-001',
            tenantId: 'tenant-001',
            status,
          }),
        };
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
          fn({ manager } as never),
        );

        await expect(
          service.registerItemUsage(
            'eo-001',
            {
              itemId: 'item-001',
              technicianCustodyId: 'cust-001',
              quantity: 1,
              action: ExecutionOrderItemAction.INSTALL,
              finalDisposition: InventoryDisposition.INSTALLED_AT_CUSTOMER,
            },
            actor,
          ),
        ).rejects.toThrow('La OT está en un estado terminal.');
      });

      it(`rechaza cierre sobre estado ${status}`, async () => {
        const manager = {
          findOne: jest.fn().mockResolvedValue({
            id: 'eo-001',
            tenantId: 'tenant-001',
            status,
          }),
        };
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
          fn({ manager } as never),
        );

        await expect(
          service.close(
            'eo-001',
            {
              result: ExecutionOrderResult.EXECUTED,
              summary: 'Segundo cierre',
              closeNotes: 'Segundo cierre',
            },
            actor,
          ),
        ).rejects.toThrow('La OT está en un estado terminal.');
      });

      it(`rechaza reasignación sobre estado ${status}`, async () => {
        const manager = {
          findOne: jest.fn().mockResolvedValue({
            id: 'eo-001',
            tenantId: 'tenant-001',
            organizationSiteId: 'site-001',
            status,
          }),
        };
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
          fn({ manager } as never),
        );

        (
          service as unknown as { organizationOperationalAccessPort: unknown }
        ).organizationOperationalAccessPort = { canSuperviseExecutionOrder: async () => true };

        await expect(
          service.assign(
            'eo-001',
            {
              assigneeType: 'TECHNICIAN',
              assigneeId: 'tech-003',
            },
            actor,
          ),
        ).rejects.toThrow('La OT está en un estado terminal.');
      });

      it(`rechaza bloqueo sobre estado ${status}`, async () => {
        const manager = {
          findOne: jest.fn().mockResolvedValue({
            id: 'eo-001',
            tenantId: 'tenant-001',
            status,
          }),
        };
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
          fn({ manager } as never),
        );

        await expect(
          service.block('eo-001', { reasonCode: 'MATERIAL_MISSING' }, actor),
        ).rejects.toThrow('La OT está en un estado terminal.');
      });
    });

    it('rechaza inicio sobre estado terminal', async () => {
      const manager = {
        findOne: jest.fn().mockResolvedValue({
          id: 'eo-001',
          tenantId: 'tenant-001',
          status: ExecutionOrderStatus.COMPLETED,
        }),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );

      await expect(service.start('eo-001', { note: 'Reinicio' }, actor)).rejects.toThrow(
        'La OT está en un estado terminal.',
      );
    });

    it('cierra correctamente una OT en progreso (no terminal)', async () => {
      const manager = {
        findOne: jest.fn().mockResolvedValue({
          id: 'eo-001',
          tenantId: 'tenant-001',
          taskId: null,
          ticketId: null,
          status: ExecutionOrderStatus.IN_PROGRESS,
          templateRequirementsSnapshot: [],
        }),
        createQueryBuilder: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getMany: jest.fn().mockResolvedValue([]),
        }),
        save: jest.fn().mockImplementation(async (_entity, payload) => payload),
        create: jest.fn((_entity, payload) => payload),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );

      await expect(
        service.close(
          'eo-001',
          {
            result: ExecutionOrderResult.EXECUTED,
            summary: 'Cierre normal',
            closeNotes: 'Cierre normal',
          },
          actor,
        ),
      ).resolves.toBeDefined();
    });
  });

  // ─── CA-00-04: Concurrent Close & Idempotency ──────────────────────────

  describe('cierre concurrente e idempotencia', () => {
    it('dos cierres concurrentes producen exactamente un resultado terminal', async () => {
      // Simula una carrera: ambas transacciones leen la OT en IN_PROGRESS
      const order = {
        id: 'eo-001',
        tenantId: 'tenant-001',
        status: ExecutionOrderStatus.IN_PROGRESS,
        version: 1,
        taskId: null,
        ticketId: null,
        result: null,
        startedAt: null,
        closedAt: null,
        closeNotes: null,
        updatedByUserId: null,
        templateRequirementsSnapshot: [],
      };

      // Primera transacción: éxito (actualiza versión 1 → 2)
      const manager1 = {
        findOne: jest.fn().mockResolvedValue({ ...order }),
        createQueryBuilder: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getMany: jest.fn().mockResolvedValue([]),
          update: jest.fn().mockReturnThis(),
          set: jest.fn().mockReturnThis(),
          execute: jest.fn().mockResolvedValue({ affected: 1 }),
        }),
        save: jest.fn().mockImplementation(async (_entity, payload) => payload),
        create: jest.fn((_entity, payload) => payload),
      };

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager: manager1 } as never),
      );

      await service.close(
        'eo-001',
        {
          result: ExecutionOrderResult.EXECUTED,
          summary: 'Primer cierre',
          closeNotes: 'Primer cierre',
        },
        actor,
      );

      // Segunda transacción: aún ve IN_PROGRESS (versión 1), pero actualización falla
      const manager2 = {
        findOne: jest.fn().mockResolvedValue({ ...order }),
        createQueryBuilder: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getMany: jest.fn().mockResolvedValue([]),
          update: jest.fn().mockReturnThis(),
          set: jest.fn().mockReturnThis(),
          execute: jest.fn().mockResolvedValue({ affected: 0 }), // Carrera: versión ya cambió
        }),
        save: jest.fn().mockImplementation(async (_entity, payload) => payload),
        create: jest.fn((_entity, payload) => payload),
      };

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager: manager2 } as never),
      );

      await expect(
        service.close(
          'eo-001',
          {
            result: ExecutionOrderResult.EXECUTED,
            summary: 'Segundo cierre concurrente',
            closeNotes: 'Segundo cierre concurrente',
          },
          actor,
        ),
      ).rejects.toThrow('La OT fue modificada por otro actor.');
    });

    it('rechaza cierre sin idempotency-key ni if-match', async () => {
      const manager = {
        findOne: jest.fn().mockResolvedValue({
          id: 'eo-001',
          tenantId: 'tenant-001',
          status: ExecutionOrderStatus.IN_PROGRESS,
        }),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );

      // El controlador envía requireIdempotency: true por defecto
      await expect(
        service.close(
          'eo-001',
          {
            result: ExecutionOrderResult.EXECUTED,
            summary: 'Sin idempotency',
            closeNotes: 'Sin idempotency',
          },
          actor,
          {
            requireIdempotency: true,
            correlationId: '00000000-0000-4000-8000-000000000001',
          },
        ),
      ).rejects.toThrow('Idempotency-Key es obligatorio.');
    });

    it('rechaza cierre con idempotency-key pero sin if-match', async () => {
      const manager = {
        findOne: jest.fn().mockResolvedValue({
          id: 'eo-001',
          tenantId: 'tenant-001',
          status: ExecutionOrderStatus.IN_PROGRESS,
        }),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );

      await expect(
        service.close(
          'eo-001',
          {
            result: ExecutionOrderResult.EXECUTED,
            summary: 'Con idempotency-key sin if-match',
            closeNotes: 'Con idempotency-key sin if-match',
          },
          actor,
          {
            requireIdempotency: true,
            idempotencyKey: 'close-key-00000001',
            correlationId: '00000000-0000-4000-8000-000000000001',
          },
        ),
      ).rejects.toThrow('If-Match es obligatorio.');
    });

    it('rechaza if-match con versión desactualizada explícitamente', async () => {
      const manager = {
        findOne: jest.fn().mockResolvedValue({
          id: 'eo-001',
          tenantId: 'tenant-001',
          status: ExecutionOrderStatus.IN_PROGRESS,
          version: 3,
        }),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );

      await expect(
        service.close(
          'eo-001',
          {
            result: ExecutionOrderResult.EXECUTED,
            summary: 'Versión desactualizada',
            closeNotes: 'Versión desactualizada',
          },
          actor,
          {
            idempotencyKey: 'close-key-00000002',
            ifMatch: '1', // La OT está en version 3
            correlationId: '00000000-0000-4000-8000-000000000001',
          },
        ),
      ).rejects.toThrow('La OT fue modificada por otro actor.');
    });
  });

  // ─── OBS-02: Generación de números consecutivos de OT ──────────────────

  describe('generación de número de OT', () => {
    const buildSchedulingInput = () => ({
      visitRequestId: '11111111-1111-4111-8111-111111111111',
      scheduleEventId: '22222222-2222-4222-8222-222222222222',
      assignedTechnicianId: '33333333-3333-4333-8333-333333333333',
      originContext: 'TASKS' as const,
      originRefId: 'task-001',
      taskId: 'task-uuid',
      ticketId: 'ticket-uuid',
      subscriberId: 'sub-uuid',
      customerDisplayLabel: 'Cliente Torre Norte',
      serviceAddress: 'Calle 1 # 2 - 3',
      municipality: 'Bogotá',
      sector: 'Centro',
      workType: WfmWorkType.INSTALLATION,
      workSummary: 'Instalar ONU y activar servicio',
      plannedWindowStartAt: '2026-06-24T14:00:00.000Z',
      plannedWindowEndAt: '2026-06-24T16:00:00.000Z',
    });

    it('genera números consecutivos para dos OTs creadas en secuencia', async () => {
      // Simulamos que no hay OTs previas para el tenant
      const makeManager = () => ({
        findOne: jest.fn().mockResolvedValue(null),
        query: jest.fn().mockResolvedValue([]),
        createQueryBuilder: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getOne: jest.fn().mockResolvedValue(null), // Sin OT previa → seq 001
          getMany: jest.fn().mockResolvedValue([]),
        }),
        create: jest.fn((_entity, payload) => payload),
        save: jest.fn().mockImplementation(async (_entity, payload) => ({
          id: 'eo-001',
          ...payload,
        })),
      });

      // Primera OT: sin registros previos → OTE-YYYYMMDD-001
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({ manager: makeManager() } as never),
      );

      const ot1 = await service.createFromScheduling(buildSchedulingInput(), actor);

      // Verificar que el número termina en 001
      expect(ot1.executionOrderNumber).toMatch(/^OTE-\d{8}-001$/);
      const prefix = ot1.executionOrderNumber.replace(/-001$/, '');

      // Segunda OT: simulamos que ya existe la primera
      const manager2 = makeManager();
      // MOD11 E1: la guarda de origen consume la primera llamada a
      // createQueryBuilder (sin duplicada activa) y la numeración la segunda
      // (devuelve la OT anterior). Un único mock para ambas confundiría la
      // guarda con un duplicado.
      const originQb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
        getMany: jest.fn().mockResolvedValue([]),
      };
      // El getOne para la consulta de numeración debe devolver la OT anterior
      (manager2.createQueryBuilder as jest.Mock).mockReturnValueOnce(originQb).mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue({ executionOrderNumber: ot1.executionOrderNumber }),
        getMany: jest.fn().mockResolvedValue([]),
      });

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({ manager: manager2 } as never),
      );

      // Segundo evento de agenda distinto (otra unidad de origen): dos OTs
      // para el MISMO origen activo se rechazan por DUPLICATE_ACTIVE_WORK (E1).
      const ot2 = await service.createFromScheduling(
        {
          ...buildSchedulingInput(),
          scheduleEventId: '33333333-3333-4333-8333-333333333333',
          originRefId: 'task-002',
        },
        actor,
      );

      // Verificar que el segundo número es consecutivo (002)
      expect(ot2.executionOrderNumber).toBe(`${prefix}-002`);

      // Verificar que son diferentes
      expect(ot1.executionOrderNumber).not.toBe(ot2.executionOrderNumber);
    });

    it('genera números independientes por tenant (tenant-scoped)', async () => {
      const { TenantContext } = require('@iwana/db');

      // ── Tenant A (tenant-001): sin OTs previas → 001 ──
      (TenantContext.getOrThrow as jest.Mock).mockReturnValue({
        tenantId: 'tenant-001',
        schemaName: 'tenant_001',
      });

      const managerA = {
        findOne: jest.fn().mockResolvedValue(null),
        query: jest.fn().mockResolvedValue([]),
        createQueryBuilder: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getOne: jest.fn().mockResolvedValue(null),
          getMany: jest.fn().mockResolvedValue([]),
        }),
        create: jest.fn((_entity, payload) => payload),
        save: jest.fn().mockImplementation(async (_entity, payload) => ({
          id: 'eo-tenant-a',
          ...payload,
        })),
      };

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({ manager: managerA } as never),
      );

      const otTenantA = await service.createFromScheduling(buildSchedulingInput(), actor);
      expect(otTenantA.executionOrderNumber).toMatch(/^OTE-\d{8}-001$/);

      // ── Tenant B (tenant-002): sin OTs previas → 001 (independiente) ──
      (TenantContext.getOrThrow as jest.Mock).mockReturnValue({
        tenantId: 'tenant-002',
        schemaName: 'tenant_002',
      });

      const managerB = {
        findOne: jest.fn().mockResolvedValue(null),
        query: jest.fn().mockResolvedValue([]),
        createQueryBuilder: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getOne: jest.fn().mockResolvedValue(null), // Sin OTs en tenant B
          getMany: jest.fn().mockResolvedValue([]),
        }),
        create: jest.fn((_entity, payload) => payload),
        save: jest.fn().mockImplementation(async (_entity, payload) => ({
          id: 'eo-tenant-b',
          ...payload,
        })),
      };

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({ manager: managerB } as never),
      );

      const otTenantB = await service.createFromScheduling(buildSchedulingInput(), actor);

      // Ambos tenants comienzan desde 001
      expect(otTenantB.executionOrderNumber).toMatch(/^OTE-\d{8}-001$/);

      // Los números son idénticos pero pertenecen a tenants diferentes
      expect(otTenantA.executionOrderNumber).toBe(otTenantB.executionOrderNumber);
    });

    it('reintenta una transacción nueva si el consecutivo colisiona con 23505', async () => {
      const manager = {
        findOne: jest.fn().mockResolvedValue(null),
        query: jest.fn().mockResolvedValue([]),
        createQueryBuilder: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getOne: jest.fn().mockResolvedValue(null),
        }),
        create: jest.fn((_entity, payload) => payload),
        save: jest
          .fn()
          .mockRejectedValueOnce({
            driverError: {
              code: '23505',
              constraint: 'uq_execution_orders_tenant_number',
            },
          })
          .mockImplementation(async (_entity, payload) => ({ id: 'eo-retried', ...payload })),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as never),
      );

      const result = await service.createFromScheduling(buildSchedulingInput(), actor);

      expect(result.id).toBe('eo-retried');
      expect(mockRunInTenantSchema).toHaveBeenCalledTimes(2);
    });

    describe('plantilla activa', () => {
      const setup = (getActiveVersionForWorkType: jest.Mock) => {
        const manager = {
          findOne: jest.fn().mockResolvedValue(null),
          query: jest.fn().mockResolvedValue([]),
          createQueryBuilder: jest.fn().mockReturnValue({
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            getOne: jest.fn().mockResolvedValue(null),
          }),
          create: jest.fn((_entity, payload) => payload),
          save: jest.fn(async (_entity, payload) => ({ id: 'eo-001', ...payload })),
        };
        mockRunInTenantSchema.mockReset();
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) =>
          fn({ manager } as never),
        );
        const withTemplates = new ExecutionOrdersService(
          {} as DataSource,
          inventoryService,
          undefined,
          undefined,
          undefined,
          { getActiveVersionForWorkType } as never,
        );
        return { manager, withTemplates };
      };

      it('un error técnico se registra sin datos, se propaga sin reintento y no guarda la OT', async () => {
        // 23505 ajeno al consecutivo: ni siquiera así se confunde con una colisión de número.
        const failure = Object.assign(new Error('detalle sensible'), {
          driverError: { code: '23505', constraint: 'otra_restriccion' },
        });
        const { manager, withTemplates } = setup(jest.fn().mockRejectedValue(failure));
        const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation();

        try {
          await expect(
            withTemplates.createFromScheduling(buildSchedulingInput(), actor),
          ).rejects.toBe(failure);
          expect(logError).toHaveBeenCalledTimes(1);
          const line = String(logError.mock.calls[0]?.[0]);
          expect(line).toContain('sqlstate=23505');
          expect(line).not.toContain('detalle sensible');
          expect(line).not.toContain('Cliente Torre Norte');
        } finally {
          logError.mockRestore();
        }
        expect(manager.save).not.toHaveBeenCalled();
        expect(mockRunInTenantSchema).toHaveBeenCalledTimes(1);
      });

      it('sin plantilla activa crea la OT sin plantilla y la lee con la transacción abierta', async () => {
        const getActiveVersionForWorkType = jest.fn().mockResolvedValue(null);
        const { manager, withTemplates } = setup(getActiveVersionForWorkType);

        const order = await withTemplates.createFromScheduling(buildSchedulingInput(), actor);

        expect(order.templateVersionId).toBeNull();
        expect(order.templateRequirementsSnapshot).toBeNull();
        expect(savedOf(manager, ExecutionOrder)).toHaveLength(1);
        expect(manager.save).toHaveBeenCalledTimes(2);
        expect(getActiveVersionForWorkType).toHaveBeenCalledWith(manager, WfmWorkType.INSTALLATION);
      });
    });
  });
});

describe('ExecutionOrdersService — redrive y seguimiento', () => {
  const actor: JwtPayload = {
    sub: 'support-001',
    email: 'support@example.test',
    role: UserRole.SUPPORT,
    tenantId: 'tenant-001',
    schemaName: 'tenant_001',
    jti: 'jti-support',
    type: 'tenant',
  };
  const context = {
    idempotencyKey: 'operation-key-0001',
    requireIdempotency: true,
    requireIfMatch: false,
    correlationId: '00000000-0000-4000-8000-000000000001',
  };

  let mockRunInTenantSchema: jest.MockedFunction<typeof runInTenantSchema>;

  beforeEach(() => {
    mockRunInTenantSchema = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;
    const { TenantContext } = require('@iwana/db') as {
      TenantContext: { getOrThrow: jest.Mock };
    };
    TenantContext.getOrThrow.mockReturnValue({ tenantId: 'tenant-001', schemaName: 'tenant_001' });
    jest.clearAllMocks();
  });

  it('reencola un evento DLQ conservando eventId/correlationId y limpia el marcador terminal', async () => {
    const event = {
      id: 'outbox-row-001',
      eventId: '11111111-1111-4111-8111-111111111111',
      tenantId: 'tenant-001',
      aggregateId: 'eo-001',
      aggregateVersion: 4,
      eventType: 'ExecutionOrderClosedV1',
      payload: { executionOrderId: 'eo-001' },
      correlationId: '22222222-2222-4222-8222-222222222222',
      lastError: 'consumer failed',
    };
    const order = {
      id: 'eo-001',
      tenantId: 'tenant-001',
      organizationSiteId: 'site-001',
      ticketId: 'ticket-001',
    };
    const updateExecute = jest.fn().mockResolvedValue({ affected: 1 });
    const manager = {
      findOne: jest.fn().mockResolvedValueOnce(event).mockResolvedValueOnce(order),
      createQueryBuilder: jest.fn().mockReturnValue({
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: updateExecute,
      }),
    };
    const reliability = {
      beginIdempotent: jest.fn().mockResolvedValue({
        intentId: 'intent-redrive-001',
        replay: false,
        resourceRef: null,
        resultStatus: 'PENDING',
        resourceVersion: null,
      }),
      completeIdempotency: jest.fn().mockResolvedValue(undefined),
      appendAuditIntent: jest.fn().mockResolvedValue(undefined),
    };
    const organizationAccess = { canSuperviseExecutionOrder: jest.fn().mockResolvedValue(true) };
    const service = new ExecutionOrdersService(
      {} as DataSource,
      undefined,
      undefined,
      undefined,
      reliability as never,
      undefined,
      undefined,
      undefined,
      organizationAccess as never,
    );
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));

    await expect(
      service.redriveEvent(
        event.eventId,
        { causeCode: 'DELIVERY_TIMEOUT', ticketId: 'ticket-001' },
        actor,
        context,
      ),
    ).resolves.toEqual({
      eventId: event.eventId,
      correlationId: event.correlationId,
      status: 'QUEUED',
    });

    expect(reliability.beginIdempotent).toHaveBeenCalledWith(
      manager,
      'tenant-001',
      'execution_event.redrive',
      context.idempotencyKey,
      expect.objectContaining({
        payload: expect.objectContaining({
          eventId: event.eventId,
          eventType: event.eventType,
          causeCode: 'DELIVERY_TIMEOUT',
          ticketId: 'ticket-001',
        }),
      }),
    );
    expect(updateExecute).toHaveBeenCalledTimes(2);
    expect(reliability.appendAuditIntent).toHaveBeenCalledWith(
      manager,
      expect.objectContaining({
        operation: 'execution_event.redrive',
        resourceRef: event.eventId,
        correlationId: context.correlationId,
      }),
    );
  });

  it('redrive repetido con la misma clave devuelve replay sin reencolar ni auditar otra vez', async () => {
    const event = {
      id: 'outbox-row-002',
      eventId: '33333333-3333-4333-8333-333333333333',
      tenantId: 'tenant-001',
      aggregateId: 'eo-002',
      aggregateVersion: 5,
      eventType: 'ExecutionOrderClosedV1',
      payload: { executionOrderId: 'eo-002' },
      correlationId: '44444444-4444-4444-8444-444444444444',
      lastError: 'consumer failed',
    };
    const manager = {
      findOne: jest.fn().mockResolvedValueOnce(event).mockResolvedValueOnce({
        id: 'eo-002',
        tenantId: 'tenant-001',
        organizationSiteId: 'site-001',
        ticketId: 'ticket-001',
      }),
    };
    const reliability = {
      beginIdempotent: jest.fn().mockResolvedValue({
        intentId: 'intent-redrive-002',
        replay: true,
        resourceRef: event.eventId,
        resultStatus: 'COMPLETED',
        resourceVersion: event.aggregateVersion,
      }),
      completeIdempotency: jest.fn(),
      appendAuditIntent: jest.fn(),
    };
    const service = new ExecutionOrdersService(
      {} as DataSource,
      undefined,
      undefined,
      undefined,
      reliability as never,
      undefined,
      undefined,
      undefined,
      { canSuperviseExecutionOrder: jest.fn().mockResolvedValue(true) } as never,
    );
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));

    await expect(
      service.redriveEvent(
        event.eventId,
        { causeCode: 'DELIVERY_TIMEOUT', ticketId: 'ticket-001' },
        actor,
        context,
      ),
    ).resolves.toEqual({
      eventId: event.eventId,
      correlationId: event.correlationId,
      status: 'QUEUED',
    });
    expect(reliability.completeIdempotency).not.toHaveBeenCalled();
    expect(reliability.appendAuditIntent).not.toHaveBeenCalled();
  });

  it('rechaza redrive de un evento que no está en DLQ', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'outbox-row-003',
        eventId: '55555555-5555-4555-8555-555555555555',
        tenantId: 'tenant-001',
        aggregateId: 'eo-003',
        aggregateVersion: 2,
        eventType: 'ExecutionOrderClosedV1',
        payload: { executionOrderId: 'eo-003' },
        correlationId: '66666666-6666-4666-8666-666666666666',
        lastError: null,
      }),
    };
    const reliability = {
      beginIdempotent: jest.fn().mockResolvedValue({
        intentId: 'intent-redrive-003',
        replay: false,
        resourceRef: null,
        resultStatus: 'PENDING',
        resourceVersion: null,
      }),
    };
    const service = new ExecutionOrdersService(
      {} as DataSource,
      undefined,
      undefined,
      undefined,
      reliability as never,
      undefined,
      undefined,
      undefined,
      { canSuperviseExecutionOrder: jest.fn().mockResolvedValue(true) } as never,
    );
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));

    await expect(
      service.redriveEvent(
        '55555555-5555-4555-8555-555555555555',
        { causeCode: 'DELIVERY_TIMEOUT', ticketId: 'ticket-001' },
        actor,
        context,
      ),
    ).rejects.toMatchObject({ response: { code: 'EVENT_NOT_IN_DLQ' } });
  });

  it('crea un seguimiento idempotente y publica ExecutionOrderFollowUpRequiredV1', async () => {
    const order = {
      id: 'eo-001',
      tenantId: 'tenant-001',
      status: ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS,
      version: 3,
      organizationSiteId: 'site-001',
    };
    const savedPayloads: unknown[] = [];
    const manager = {
      findOne: jest.fn().mockResolvedValue(order),
      query: jest.fn().mockResolvedValue([{ pending: false }]),
      save: jest.fn().mockImplementation(async (_entity, payload) => {
        savedPayloads.push(payload);
        return payload;
      }),
    };
    const reliability = {
      beginIdempotent: jest.fn().mockResolvedValue({
        intentId: 'intent-followup-001',
        replay: false,
        resourceRef: null,
        resultStatus: 'PENDING',
        resourceVersion: null,
      }),
      completeIdempotency: jest.fn().mockResolvedValue(undefined),
      appendAuditIntent: jest.fn().mockResolvedValue(undefined),
      appendOutbox: jest.fn().mockResolvedValue(undefined),
    };
    const service = new ExecutionOrdersService(
      {} as DataSource,
      undefined,
      undefined,
      undefined,
      reliability as never,
      undefined,
      undefined,
      undefined,
      { canSuperviseExecutionOrder: jest.fn().mockResolvedValue(true) } as never,
      undefined,
      undefined,
      undefined,
      { hasClosedVisitRequestWithManager: jest.fn().mockResolvedValue(true) } as never,
    );
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));

    const result = await service.createFollowUp(
      order.id,
      { reasonCode: 'REVISIT_REQUIRED' },
      actor,
      { ...context, idempotencyKey: 'follow-up-key-0001' },
    );

    expect(result).toMatchObject({
      intentId: 'intent-followup-001',
      status: 'ACCEPTED',
      version: 4,
    });
    expect(result.resourceRef).toMatch(/^[0-9a-f-]{36}$/iu);
    expect(reliability.appendOutbox).toHaveBeenCalledWith(
      manager,
      expect.objectContaining({
        aggregateId: order.id,
        aggregateVersion: 4,
        eventType: 'ExecutionOrderFollowUpRequiredV1',
        correlationId: context.correlationId,
        payload: expect.objectContaining({
          executionOrderId: order.id,
          followUpId: result.resourceRef,
          reasonCode: 'REVISIT_REQUIRED',
        }),
      }),
    );
    expect(savedPayloads[0]).toMatchObject({ version: 4 });
  });

  it.each([
    [{ status: ExecutionOrderStatus.IN_PROGRESS }, {}],
    [{ status: ExecutionOrderStatus.BLOCKED }, {}],
    [{ status: ExecutionOrderStatus.COMPLETED }, {}],
    [{ status: ExecutionOrderStatus.NOT_EXECUTED }, {}],
    [{ status: ExecutionOrderStatus.CANCELLED, isAnnulled: true }, {}],
    // Reagendada o todavía sin cerrar: la solicitud no está cerrada apuntando a esta orden.
    [{ status: ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS }, { closedRequest: false }],
    // Otra devolución espera al worker.
    [{ status: ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS }, { pending: true }],
  ])('rechaza devolver a programación con %j y %j', async (overrides, world) => {
    const { closedRequest = true, pending = false } = world as {
      closedRequest?: boolean;
      pending?: boolean;
    };
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'eo-001',
        tenantId: 'tenant-001',
        organizationSiteId: 'site-001',
        version: 1,
        ...overrides,
      }),
      query: jest.fn().mockResolvedValue([{ pending }]),
    };
    const reliability = {
      beginIdempotent: jest.fn().mockResolvedValue({
        intentId: 'intent-followup-002',
        replay: false,
        resourceRef: null,
        resultStatus: 'PENDING',
        resourceVersion: null,
      }),
    };
    const service = new ExecutionOrdersService(
      {} as DataSource,
      undefined,
      undefined,
      undefined,
      reliability as never,
      undefined,
      undefined,
      undefined,
      { canSuperviseExecutionOrder: jest.fn().mockResolvedValue(true) } as never,
      undefined,
      undefined,
      undefined,
      { hasClosedVisitRequestWithManager: jest.fn().mockResolvedValue(closedRequest) } as never,
    );
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));

    await expect(
      service.createFollowUp('eo-001', { reasonCode: 'REVISIT_REQUIRED' }, actor, {
        ...context,
        idempotencyKey: 'follow-up-key-0002',
      }),
    ).rejects.toMatchObject({ response: { code: 'FOLLOW_UP_NOT_ALLOWED' } });
  });

  it('rechaza eventos DLQ cuyo owner no es MOD11', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'outbox-row-foreign',
        eventId: '77777777-7777-4777-8777-777777777777',
        tenantId: 'tenant-001',
        aggregateId: 'eo-foreign',
        aggregateVersion: 1,
        eventType: 'VisitCancelledV1',
        payload: { executionOrderId: 'eo-foreign' },
        correlationId: '88888888-8888-4888-8888-888888888888',
        lastError: 'consumer failed',
      }),
    };
    const service = new ExecutionOrdersService({} as DataSource);
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));

    await expect(
      service.redriveEvent(
        '77777777-7777-4777-8777-777777777777',
        { causeCode: 'DELIVERY_TIMEOUT', ticketId: 'ticket-001' },
        actor,
        context,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('read port lista solo la proyección mínima de evidencia PHOTO/DOCUMENT del tenant actual', async () => {
    const service = new ExecutionOrdersService({} as DataSource);
    const manager = {
      query: jest.fn().mockResolvedValue([
        {
          id: 'evidence-001',
          evidence_type: 'PHOTO',
          requirement_key: 'ROUTER_LABEL',
          created_at: new Date('2026-10-20T10:00:00.000Z'),
        },
      ]),
    };
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, operation) =>
      operation({ query: manager.query } as never),
    );

    await expect(service.listProvisioningEvidence('eo-001')).resolves.toEqual([
      {
        id: 'evidence-001',
        evidenceType: 'PHOTO',
        requirementKey: 'ROUTER_LABEL',
        createdAt: '2026-10-20T10:00:00.000Z',
      },
    ]);

    expect(manager.query).toHaveBeenCalledWith(
      expect.stringContaining('SELECT id, evidence_type, requirement_key, created_at'),
      ['tenant-001', 'eo-001', ['PHOTO', 'DOCUMENT']],
    );
    const [sql] = manager.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('WHERE tenant_id = $1 AND execution_order_id = $2');
    expect(sql).toContain('AND evidence_type = ANY($3::varchar[])');
    expect(sql).not.toMatch(/storage_key|private_metadata/i);
  });

  it('read port ubica la OT con una referencia mínima que no consulta la etiqueta del cliente', async () => {
    const service = new ExecutionOrdersService({} as DataSource);
    const manager = {
      query: jest.fn().mockResolvedValue([{ id: 'eo-001', assigned_technician_id: 'tech-001' }]),
    };
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, operation) =>
      operation({ query: manager.query } as never),
    );

    await expect(service.getExecutionReference('eo-001')).resolves.toEqual({
      id: 'eo-001',
      assignedTechnicianId: 'tech-001',
    });

    expect(manager.query).toHaveBeenCalledWith(
      expect.stringContaining('SELECT id, assigned_technician_id'),
      ['tenant-001', 'eo-001'],
    );
    const [sql] = manager.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('WHERE tenant_id = $1 AND id = $2');
    expect(sql).not.toContain('customer_display_label');
  });

  it('falla cerrado si la asignación de supervisión fue revocada antes del comando', async () => {
    const event = {
      id: 'outbox-row-revoked',
      eventId: '99999999-9999-4999-8999-999999999999',
      tenantId: 'tenant-001',
      aggregateId: 'eo-revoked',
      aggregateVersion: 2,
      eventType: 'ExecutionOrderClosedV1',
      payload: { executionOrderId: 'eo-revoked' },
      correlationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      lastError: 'consumer failed',
    };
    const manager = {
      findOne: jest.fn().mockResolvedValueOnce(event).mockResolvedValueOnce({
        id: 'eo-revoked',
        tenantId: 'tenant-001',
        organizationSiteId: 'site-revoked',
        ticketId: 'ticket-001',
      }),
      createQueryBuilder: jest.fn(),
    };
    const reliability = { beginIdempotent: jest.fn() };
    const service = new ExecutionOrdersService(
      {} as DataSource,
      undefined,
      undefined,
      undefined,
      reliability as never,
      undefined,
      undefined,
      undefined,
      { canSuperviseExecutionOrder: jest.fn().mockResolvedValue(false) } as never,
    );
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, fn) => fn({ manager } as never));

    await expect(
      service.redriveEvent(
        event.eventId,
        { causeCode: 'DELIVERY_TIMEOUT', ticketId: 'ticket-001' },
        actor,
        context,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(reliability.beginIdempotent).not.toHaveBeenCalled();
  });
});
