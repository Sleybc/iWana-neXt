import { BadRequestException, NotFoundException } from '@nestjs/common';
import { In, Not, type DataSource, type QueryRunner } from 'typeorm';
import { runInTenantSchema, ScheduleEvent, VisitRequest, WorkOrder } from '@iwana/db';
import {
  AccessPermissionKey,
  NonRealizationCauseCategory,
  ScheduleEventStatus,
  UserStatus,
  VisitRequestStatus,
  WfmWorkType,
  WorkOrderSourceContext,
  WorkOrderStatus,
} from '@iwana/shared';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import type { AuditService } from '../../audit/audit.service';
import type { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import type { ExecutionOrderSchedulingPort } from '../../tasks/ports/execution-order-scheduling.port';
import type { UsersService } from '../../users/users.service';
import type { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';
import type { OperatingWindowResolverService } from '../services/operating-window-resolver.service';
import type { ScheduleConflictService } from '../services/schedule-conflict.service';
import { ScheduleEventsService } from '../services/schedule-events.service';
import type { WorkOrdersService } from '../services/work-orders.service';
import { permissionsFor } from '../../access-control/tests/role-permissions';

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({ tenantId: 'tenant-001', schemaName: 'tenant_001' }),
  },
  runInTenantSchema: jest.fn(),
}));

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const CAUSE_ID = '55555555-5555-4555-8555-555555555555';
const PREVIOUS_CAUSE_ID = '66666666-6666-4666-8666-666666666666';
const REQUEST_ID = '77777777-7777-4777-8777-777777777777';

const actor: JwtPayload = {
  sub: USER_ID,
  email: 'hash-sha256-fixture',
  role: 'ADMIN',
  tenantId: 'tenant-001',
  schemaName: 'tenant_001',
  jti: 'jti-fixture',
  type: 'tenant',
};

type Manager = {
  findOne: jest.Mock;
  update: jest.Mock;
  create: jest.Mock;
  save: jest.Mock;
  query: jest.Mock;
  softDelete: jest.Mock;
};

type SlaStub = {
  evaluateSlaAction: jest.Mock;
  consumesRetry: jest.Mock;
  isCustomerCause: jest.Mock;
  computeReclassificationRetryDelta: jest.Mock;
};

const buildEvent = (overrides: Record<string, unknown> = {}) => ({
  id: EVENT_ID,
  tenantId: 'tenant-001',
  type: WfmWorkType.SUPPORT,
  status: ScheduleEventStatus.SCHEDULED,
  assignedUserId: USER_ID,
  organizationSiteId: null,
  workOrderId: null,
  executionOrderId: null,
  nonRealizationCauseId: null,
  reviewedCauseId: null,
  evidenceSubmitted: false,
  scheduledStartAt: new Date('2026-06-01T14:00:00Z'),
  scheduledEndAt: new Date('2026-06-01T16:00:00Z'),
  ...overrides,
});

const buildVisitRequest = (overrides: Record<string, unknown> = {}) => ({
  id: REQUEST_ID,
  tenantId: 'tenant-001',
  scheduleEventId: EVENT_ID,
  workOrderId: null,
  executionOrderId: null,
  retryCount: 0,
  slaPausedAt: null,
  ...overrides,
});

const buildCause = (overrides: Record<string, unknown> = {}) => ({
  id: CAUSE_ID,
  tenantId: 'tenant-001',
  code: 'CLIENTE_AUSENTE',
  label: 'Cliente ausente',
  category: NonRealizationCauseCategory.CUSTOMER,
  requiresEvidence: false,
  pausesSla: true,
  closesWork: false,
  ...overrides,
});

describe('ScheduleEventsService: errores y ciclo de vida', () => {
  const runMock = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;
  let service: ScheduleEventsService;
  let manager: Manager;
  let conflicts: { hasConflictWithManager: jest.Mock };
  let workOrders: { createWithinManager: jest.Mock };
  let eoPort: {
    createFromSchedulingWithManager: jest.Mock;
    taskReferenceExistsWithManager: jest.Mock;
    linkFromSchedulingWithManager: jest.Mock;
    rescheduleFromSchedulingWithManager: jest.Mock;
    cancelFromSchedulingWithManager: jest.Mock;
  };

  const eligibleUsers = {
    findAccountStateWithManager: jest
      .fn()
      .mockResolvedValue({ status: UserStatus.ACTIVE, role: 'TECHNICIAN', deletedAt: null }),
  };

  const TICKET_ID = '77777777-7777-4777-8777-777777777777';
  const ticketPort = {
    findTicketReference: jest.fn(async (id: string) =>
      id.toLowerCase() === TICKET_ID ? { id: TICKET_ID, number: 'TCK-2026-0007' } : null,
    ),
  };
  const build = (withEoPort: boolean): ScheduleEventsService =>
    new ScheduleEventsService(
      {} as DataSource,
      {
        getTimezone: jest.fn().mockResolvedValue('America/Bogota'),
      } as unknown as WfmTenantSettingsReadPort,
      {
        resolve: jest.fn(),
        resolveWithManager: jest.fn(),
      } as unknown as OperatingWindowResolverService,
      conflicts as unknown as ScheduleConflictService,
      workOrders as unknown as WorkOrdersService,
      { findExpedienteId: jest.fn().mockResolvedValue(null) } as unknown as CrmSubscriberReadPort,
      { logWithin: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
      withEoPort ? (eoPort as unknown as ExecutionOrderSchedulingPort) : undefined,
      eligibleUsers as unknown as UsersService,
      {} as never,
      ticketPort as never,
    );

  beforeEach(() => {
    jest.useFakeTimers({ advanceTimers: true });
    jest.setSystemTime(new Date('2026-06-01T08:00:00Z'));
    manager = {
      findOne: jest.fn(),
      update: jest.fn().mockResolvedValue(undefined),
      create: jest.fn((_entity: unknown, data: Record<string, unknown>) => ({ ...data })),
      save: jest.fn(async (_entity: unknown, data: Record<string, unknown>) => ({
        id: EVENT_ID,
        ...data,
      })),
      query: jest.fn().mockResolvedValue(undefined),
      softDelete: jest.fn().mockResolvedValue(undefined),
    };
    runMock.mockReset();
    runMock.mockImplementation(async (_ds, _schema, fn) =>
      fn({ manager } as unknown as QueryRunner),
    );
    conflicts = {
      hasConflictWithManager: jest.fn().mockResolvedValue(false),
    };
    workOrders = { createWithinManager: jest.fn().mockResolvedValue({ id: 'wo-new' }) };
    eoPort = {
      taskReferenceExistsWithManager: jest.fn().mockResolvedValue(true),
      createFromSchedulingWithManager: jest.fn().mockResolvedValue({ id: 'eo-new' }),
      linkFromSchedulingWithManager: jest.fn().mockResolvedValue({ id: 'eo-linked' }),
      rescheduleFromSchedulingWithManager: jest.fn().mockResolvedValue({ id: 'eo-1' }),
      cancelFromSchedulingWithManager: jest.fn().mockResolvedValue({ id: 'eo-1' }),
    };
    service = build(true);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('create: orden de origen Tareas exige ver todo el despacho', () => {
    const sales: JwtPayload = { ...actor, role: 'SALES' };
    const salesKeys = [...permissionsFor(sales)];
    const inputFrom = (sourceContext: WorkOrderSourceContext) =>
      ({
        type: WfmWorkType.SUPPORT,
        title: 'Visita de soporte',
        scheduledStartAt: '2026-06-01T14:00:00Z',
        scheduledEndAt: '2026-06-01T16:00:00Z',
        assignedUserId: USER_ID,
        workOrder: {
          summary: 'Trabajo sintético',
          sourceContext,
          sourceRef: '88888888-8888-4888-8888-888888888888',
        },
      }) as Parameters<ScheduleEventsService['create']>[0];

    it('la plantilla de ventas agenda solicitudes pero no ve todo el despacho', () => {
      expect(salesKeys).toContain(AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE);
      expect(salesKeys).not.toContain(AccessPermissionKey.WFM_DISPATCH_READ);
    });

    it.each([
      ['la plantilla de ventas, con una tarea existente', salesKeys, true],
      ['la plantilla de ventas, con una referencia inexistente', salesKeys, false],
      ['un request sin permisos', undefined, true],
    ])('responde 403 sin buscar la tarea ni abrir transacción: %s', async (_n, keys, exists) => {
      eoPort.taskReferenceExistsWithManager.mockResolvedValue(exists);

      await expect(
        service.create(inputFrom(WorkOrderSourceContext.TASKS), sales, keys),
      ).rejects.toMatchObject({
        status: 403,
        message:
          'No tienes permiso para agendar trabajo originado en una tarea. Pídelo a quien coordina la agenda.',
      });

      expect(runMock).not.toHaveBeenCalled();
      expect(eoPort.taskReferenceExistsWithManager).not.toHaveBeenCalled();
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('con la plantilla de despacho crea la orden ligada a la tarea', async () => {
      await service.create(inputFrom(WorkOrderSourceContext.TASKS), actor, [
        ...permissionsFor(actor),
      ]);

      expect(eoPort.createFromSchedulingWithManager).toHaveBeenCalledWith(
        manager,
        'tenant-001',
        expect.objectContaining({ originContext: WorkOrderSourceContext.TASKS }),
        actor,
        true,
      );
    });

    it.each([WorkOrderSourceContext.CRM, WorkOrderSourceContext.MANUAL])(
      'ventas sigue creando con origen %s',
      async (sourceContext) => {
        await expect(
          service.create(inputFrom(sourceContext), sales, salesKeys),
        ).resolves.toMatchObject({ executionOrderId: 'eo-new' });
      },
    );
  });

  describe('create: enlazar una orden existente y ver el duplicado exigen ver todo el despacho', () => {
    const roleActor = (role: string): JwtPayload => ({ ...actor, role });
    const keysOf = (role: string) => [...permissionsFor({ role })];
    const slot = {
      type: WfmWorkType.SUPPORT,
      title: 'Visita de soporte',
      scheduledStartAt: '2026-06-01T14:00:00Z',
      scheduledEndAt: '2026-06-01T16:00:00Z',
      assignedUserId: USER_ID,
    };
    const linking = { ...slot, executionOrderId: '99999999-9999-4999-8999-999999999999' };

    it.each([
      ['la plantilla de ventas', keysOf('SALES')],
      ['un request sin permisos', undefined],
    ])('responde 403 sin abrir transacción ni tocar la orden: %s', async (_name, keys) => {
      await expect(service.create(linking, roleActor('SALES'), keys)).rejects.toMatchObject({
        status: 403,
        message:
          'No tienes permiso para agendar una orden de trabajo que ya existe. Pídelo a quien coordina la agenda.',
      });

      expect(runMock).not.toHaveBeenCalled();
      expect(manager.findOne).not.toHaveBeenCalled();
      expect(eoPort.linkFromSchedulingWithManager).not.toHaveBeenCalled();
    });

    it.each(['NOC', 'SUPPORT'])('con la plantilla %s enlaza la orden', async (role) => {
      manager.findOne.mockResolvedValue(null);

      await expect(service.create(linking, roleActor(role), keysOf(role))).resolves.toMatchObject({
        executionOrderId: 'eo-linked',
      });
    });

    it.each([
      ['SALES', false],
      ['NOC', true],
    ])('al crear la orden, %s pide ver el duplicado: %s', async (role, reveals) => {
      for (const input of [
        slot,
        {
          ...slot,
          workOrder: { summary: 'Trabajo sintético', sourceContext: WorkOrderSourceContext.CRM },
        },
      ]) {
        eoPort.createFromSchedulingWithManager.mockClear();
        await service.create(
          input as Parameters<ScheduleEventsService['create']>[0],
          roleActor(role),
          keysOf(role),
        );
        expect(eoPort.createFromSchedulingWithManager.mock.calls[0][4]).toBe(reveals);
      }
    });
  });

  describe('create: el ticket que escribe el llamante', () => {
    const keysOf = (role: string) => [...permissionsFor({ role })];
    const withTicket = (ticketId: string) => ({
      type: WfmWorkType.SUPPORT,
      title: 'Visita de soporte',
      scheduledStartAt: '2026-06-01T14:00:00Z',
      scheduledEndAt: '2026-06-01T16:00:00Z',
      assignedUserId: USER_ID,
      ticketId,
    });

    beforeEach(() => ticketPort.findTicketReference.mockClear());

    it.each([
      ['ventas, con un ticket existente', keysOf('SALES'), TICKET_ID],
      ['ventas, con un ticket inexistente', keysOf('SALES'), 'TCK-sintético'],
      ['un request sin permisos', undefined, TICKET_ID],
    ])('responde 403 antes de buscar el ticket: %s', async (_name, keys, ticketId) => {
      await expect(service.create(withTicket(ticketId), actor, keys)).rejects.toMatchObject({
        status: 403,
        message:
          'No tienes permiso para vincular o cambiar el ticket de una visita. Pídelo a quien coordina la agenda.',
      });

      expect(runMock).not.toHaveBeenCalled();
      expect(ticketPort.findTicketReference).not.toHaveBeenCalled();
    });

    it('ventas sigue agendando con el ticket vacío', async () => {
      await expect(service.create(withTicket('  '), actor, keysOf('SALES'))).resolves.toMatchObject(
        {
          ticketId: null,
        },
      );
    });

    it('con permiso guarda el id canónico en el evento y en la orden', async () => {
      await service.create(withTicket(` ${TICKET_ID.toUpperCase()} `), actor, keysOf('NOC'));

      expect(manager.create).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ ticketId: TICKET_ID }),
      );
      expect(eoPort.createFromSchedulingWithManager.mock.calls[0][2]).toMatchObject({
        ticketId: TICKET_ID,
        originRefId: TICKET_ID,
      });
    });

    it('con permiso, una referencia que no es un ticket responde 422 sin escribir', async () => {
      await expect(
        service.create(withTicket('TCK-sintético'), actor, keysOf('NOC')),
      ).rejects.toMatchObject({ status: 422, response: { code: 'TICKET_REFERENCE_NOT_FOUND' } });

      expect(manager.save).not.toHaveBeenCalled();
    });
  });

  describe('create: orden de ejecución', () => {
    const baseInput = {
      type: WfmWorkType.SUPPORT,
      title: 'Visita de soporte',
      scheduledStartAt: '2026-06-01T14:00:00Z',
      scheduledEndAt: '2026-06-01T16:00:00Z',
      assignedUserId: USER_ID,
    };

    it('sin OT embebida crea una orden manual y la deja vinculada al evento', async () => {
      const result = await service.create(baseInput, actor, [...permissionsFor(actor)]);

      expect(eoPort.createFromSchedulingWithManager).toHaveBeenCalledWith(
        manager,
        'tenant-001',
        expect.objectContaining({
          scheduleEventId: EVENT_ID,
          originContext: WorkOrderSourceContext.MANUAL,
          assignedTechnicianId: USER_ID,
          workSummary: 'Visita de soporte',
        }),
        actor,
        true,
      );
      expect(result.executionOrderId).toBe('eo-new');
      expect(workOrders.createWithinManager).not.toHaveBeenCalled();
    });

    it('sin el puerto de MOD11 el evento se crea igual, sin orden de ejecución', async () => {
      service = build(false);

      const result = await service.create(baseInput, actor, [...permissionsFor(actor)]);

      expect(result.executionOrderId).toBeNull();
      expect(eoPort.createFromSchedulingWithManager).not.toHaveBeenCalled();
    });

    it('con OT embebida de origen Tareas, la orden de ejecución lleva la tarea como origen', async () => {
      const taskId = '88888888-8888-4888-8888-888888888888';

      const result = await service.create(
        {
          ...baseInput,
          workOrder: {
            summary: 'Cambio de equipo',
            sourceContext: WorkOrderSourceContext.TASKS,
            sourceRef: taskId,
          },
        } as Parameters<ScheduleEventsService['create']>[0],
        actor,
        [...permissionsFor(actor)],
      );

      expect(workOrders.createWithinManager).toHaveBeenCalledTimes(1);
      expect(eoPort.createFromSchedulingWithManager).toHaveBeenCalledWith(
        manager,
        'tenant-001',
        expect.objectContaining({
          originContext: WorkOrderSourceContext.TASKS,
          originRefId: taskId,
          taskId,
        }),
        actor,
        true,
      );
      expect(result).toMatchObject({ workOrderId: 'wo-new', executionOrderId: 'eo-new' });
    });

    it('vincular una orden existente sin el puerto de MOD11 falla con un error descriptivo', async () => {
      service = build(false);
      manager.findOne.mockResolvedValue(null);

      await expect(
        service.create(
          { ...baseInput, executionOrderId: '99999999-9999-4999-8999-999999999999' },
          actor,
          [...permissionsFor(actor)],
        ),
      ).rejects.toThrow(/EXECUTION_ORDER_SCHEDULING_PORT no está disponible/);
    });

    it('rechaza una duración menor a 15 minutos antes de abrir la transacción', async () => {
      await expect(
        service.create({ ...baseInput, scheduledEndAt: '2026-06-01T14:05:00Z' }, actor, [
          ...permissionsFor(actor),
        ]),
      ).rejects.toThrow('La duracion minima del evento es de 15 minutos');
      expect(runMock).not.toHaveBeenCalled();
    });
  });

  describe('cancel', () => {
    it('un evento inexistente responde 404', async () => {
      manager.findOne.mockResolvedValue(null);

      await expect(service.cancel(EVENT_ID, actor)).rejects.toThrow(NotFoundException);
    });

    it('un evento terminal no puede cancelarse', async () => {
      manager.findOne.mockResolvedValue(buildEvent({ status: ScheduleEventStatus.COMPLETED }));

      await expect(service.cancel(EVENT_ID, actor)).rejects.toThrow(
        'La visita ya está cerrada y no se puede cancelar.',
      );
      expect(manager.softDelete).not.toHaveBeenCalled();
    });

    it.each([ScheduleEventStatus.EN_ROUTE, ScheduleEventStatus.IN_PROGRESS])(
      'una visita %s se rechaza con 409 y no toca nada',
      async (status) => {
        manager.findOne.mockResolvedValue(
          buildEvent({ status, workOrderId: 'wo-1', executionOrderId: 'eo-1' }),
        );

        await expect(service.cancel(EVENT_ID, actor)).rejects.toMatchObject({
          status: 409,
          response: {
            code: 'EXECUTION_ORDER_IN_EXECUTION',
            message: 'La visita ya está en progreso y no se puede cancelar.',
          },
        });
        expect(manager.update).not.toHaveBeenCalled();
        expect(manager.softDelete).not.toHaveBeenCalled();
        expect(eoPort.cancelFromSchedulingWithManager).not.toHaveBeenCalled();
      },
    );

    it('bloquea la visita antes de cancelar la orden (orden visita → orden, igual que reagendar)', async () => {
      manager.findOne.mockResolvedValue(buildEvent({ executionOrderId: 'eo-1' }));

      await service.cancel(EVENT_ID, actor);

      const firstRead = manager.findOne.mock.calls[0]!;
      expect(firstRead[1]).toMatchObject({ lock: { mode: 'pessimistic_write' } });
      expect(manager.findOne.mock.invocationCallOrder[0]).toBeLessThan(
        eoPort.cancelFromSchedulingWithManager.mock.invocationCallOrder[0]!,
      );
    });

    it('con una orden de ejecución y sin el puerto de MOD11 falla antes de cerrar el evento', async () => {
      service = build(false);
      manager.findOne
        .mockResolvedValueOnce(buildEvent({ executionOrderId: 'eo-1' }))
        .mockResolvedValueOnce(null);

      await expect(service.cancel(EVENT_ID, actor)).rejects.toThrow(
        /EXECUTION_ORDER_SCHEDULING_PORT no está disponible/,
      );
      expect(manager.softDelete).not.toHaveBeenCalled();
    });
  });

  describe('moveToPending', () => {
    it('un intento fallido sin causa se rechaza antes de abrir la transacción', async () => {
      await expect(
        service.moveToPending(EVENT_ID, { intent: 'FAILED_ATTEMPT' }, actor),
      ).rejects.toThrow(/obligatorio indicar la causa/);
      expect(runMock).not.toHaveBeenCalled();
    });

    it('un evento inexistente responde 404', async () => {
      manager.findOne.mockResolvedValue(null);

      await expect(service.moveToPending(EVENT_ID, { intent: 'REPROGRAM' }, actor)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('un evento en un estado que no admite devolverlo a pendiente se rechaza', async () => {
      manager.findOne.mockResolvedValue(buildEvent({ status: ScheduleEventStatus.IN_PROGRESS }));

      await expect(service.moveToPending(EVENT_ID, { intent: 'REPROGRAM' }, actor)).rejects.toThrow(
        /no puede devolverse a pendiente/,
      );
    });

    it('sin solicitud de visita vinculada se rechaza y no cambia el evento', async () => {
      manager.findOne.mockResolvedValueOnce(buildEvent()).mockResolvedValueOnce(null);

      await expect(service.moveToPending(EVENT_ID, { intent: 'REPROGRAM' }, actor)).rejects.toThrow(
        /no tiene una solicitud de visita vinculada/,
      );
      expect(manager.update).not.toHaveBeenCalled();
    });

    it.each(
      [
        VisitRequestStatus.CLOSED,
        VisitRequestStatus.CANCELLED,
        VisitRequestStatus.REJECTED,
        VisitRequestStatus.EXPIRED,
      ].flatMap((status) => [
        [status, { intent: 'REPROGRAM' as const }] as const,
        [status, { intent: 'FAILED_ATTEMPT' as const, failureCause: 'CUSTOMER' as const }] as const,
      ]),
    )('con la solicitud %s no la reabre (%o)', async (status, input) => {
      manager.findOne
        .mockResolvedValueOnce(buildEvent())
        .mockResolvedValueOnce(buildVisitRequest({ status }));

      await expect(service.moveToPending(EVENT_ID, input, actor)).rejects.toMatchObject({
        status: 409,
        response: { code: 'VISIT_REQUEST_CLOSED' },
      });
      expect(manager.update).not.toHaveBeenCalled();
      expect(manager.softDelete).not.toHaveBeenCalled();
    });

    it('intento fallido por causa del cliente: NO_SHOW, suma un intento y pausa el SLA con la causa de la taxonomía', async () => {
      const sla: SlaStub = {
        evaluateSlaAction: jest.fn().mockReturnValue({ action: 'PAUSE', reason: 'cliente' }),
        consumesRetry: jest.fn(),
        isCustomerCause: jest.fn().mockReturnValue(true),
        computeReclassificationRetryDelta: jest.fn(),
      };
      service.nonRealizationSlaService = sla;
      manager.findOne
        .mockResolvedValueOnce(buildEvent({ executionOrderId: 'eo-1' }))
        .mockResolvedValueOnce(buildVisitRequest({ retryCount: 1 }))
        .mockResolvedValueOnce(buildCause());

      const result = await service.moveToPending(
        EVENT_ID,
        {
          intent: 'FAILED_ATTEMPT',
          failureCause: 'CUSTOMER',
          nonRealizationCauseId: CAUSE_ID,
          evidenceSubmitted: true,
        },
        actor,
      );

      expect(manager.update).toHaveBeenCalledWith(
        ScheduleEvent,
        { id: EVENT_ID, tenantId: 'tenant-001' },
        expect.objectContaining({
          status: ScheduleEventStatus.NO_SHOW,
          nonRealizationCauseId: CAUSE_ID,
          evidenceSubmitted: true,
          causeReportedById: USER_ID,
        }),
      );
      expect(manager.softDelete).toHaveBeenCalledWith(ScheduleEvent, {
        id: EVENT_ID,
        tenantId: 'tenant-001',
      });
      expect(eoPort.cancelFromSchedulingWithManager).toHaveBeenCalledWith(
        manager,
        'tenant-001',
        'eo-1',
        EVENT_ID,
        '[CLIENTE_AUSENTE] Cliente ausente',
        actor,
      );
      expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('retry_count + 1'), [
        REQUEST_ID,
        'tenant-001',
      ]);
      expect(sla.evaluateSlaAction).toHaveBeenCalledWith(expect.anything(), 2, true);
      expect(manager.update).toHaveBeenCalledWith(
        VisitRequest,
        { id: REQUEST_ID, tenantId: 'tenant-001' },
        expect.objectContaining({
          status: VisitRequestStatus.REQUIRES_RESCHEDULE,
          slaPausedAt: expect.any(Date),
        }),
      );
      expect(result.retryCount).toBe(2);
    });

    it('intento fallido por causa operativa: cancela el evento, no suma intento y cierra la OT vinculada', async () => {
      manager.findOne
        .mockResolvedValueOnce(buildEvent())
        .mockResolvedValueOnce(buildVisitRequest({ workOrderId: 'wo-1' }));

      const result = await service.moveToPending(
        EVENT_ID,
        {
          intent: 'FAILED_ATTEMPT',
          failureCause: 'OPERATIONAL',
          failureReason: 'Falla de transporte',
        },
        actor,
      );

      expect(manager.update).toHaveBeenCalledWith(
        ScheduleEvent,
        { id: EVENT_ID, tenantId: 'tenant-001' },
        expect.objectContaining({
          status: ScheduleEventStatus.CANCELLED,
          failureReason: 'Falla de transporte',
        }),
      );
      expect(manager.update).toHaveBeenCalledWith(
        WorkOrder,
        {
          id: 'wo-1',
          tenantId: 'tenant-001',
          status: Not(In([WorkOrderStatus.DONE, WorkOrderStatus.CANCELLED])),
        },
        expect.objectContaining({ status: WorkOrderStatus.CANCELLED, closedBy: USER_ID }),
      );
      expect(manager.query).not.toHaveBeenCalled();
      expect(result.retryCount).toBe(0);
      expect(result.status).toBe(VisitRequestStatus.REQUIRES_RESCHEDULE);
    });

    it('con una orden de ejecución por cancelar y sin el puerto de MOD11 falla sin cerrar la solicitud', async () => {
      service = build(false);
      manager.findOne
        .mockResolvedValueOnce(buildEvent())
        .mockResolvedValueOnce(buildVisitRequest({ executionOrderId: 'eo-1' }));

      await expect(
        service.moveToPending(
          EVENT_ID,
          { intent: 'FAILED_ATTEMPT', failureCause: 'CUSTOMER' },
          actor,
        ),
      ).rejects.toThrow(/EXECUTION_ORDER_SCHEDULING_PORT no está disponible/);
      expect(manager.update).not.toHaveBeenCalledWith(
        VisitRequest,
        expect.anything(),
        expect.anything(),
      );
    });
  });

  describe('reviewNonRealizationCause', () => {
    let sla: SlaStub;

    beforeEach(() => {
      sla = {
        evaluateSlaAction: jest.fn().mockReturnValue({ action: 'CONTINUE', reason: '' }),
        consumesRetry: jest.fn(),
        isCustomerCause: jest.fn(),
        computeReclassificationRetryDelta: jest.fn().mockReturnValue(0),
      };
      service.nonRealizationSlaService = sla;
    });

    it('un evento inexistente responde 404', async () => {
      manager.findOne.mockResolvedValueOnce(null);

      await expect(
        service.reviewNonRealizationCause(EVENT_ID, { nonRealizationCauseId: CAUSE_ID }, actor),
      ).rejects.toThrow(NotFoundException);
    });

    it('una causa inexistente en el tenant se rechaza con 400 y no escribe', async () => {
      manager.findOne
        .mockResolvedValueOnce(buildEvent({ status: ScheduleEventStatus.NO_SHOW }))
        .mockResolvedValueOnce(null);

      await expect(
        service.reviewNonRealizationCause(EVENT_ID, { nonRealizationCauseId: CAUSE_ID }, actor),
      ).rejects.toThrow(BadRequestException);
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('un evento vencido exige la decisión del coordinador', async () => {
      manager.findOne
        .mockResolvedValueOnce(buildEvent({ status: ScheduleEventStatus.EXPIRED }))
        .mockResolvedValueOnce(buildCause());

      await expect(
        service.reviewNonRealizationCause(EVENT_ID, { nonRealizationCauseId: CAUSE_ID }, actor),
      ).rejects.toThrow(/requiere decision/);
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('reclasificar de no-cliente a cliente suma un intento y conserva la causa del técnico', async () => {
      sla.computeReclassificationRetryDelta.mockReturnValue(1);
      manager.findOne
        .mockResolvedValueOnce(
          buildEvent({
            status: ScheduleEventStatus.NO_SHOW,
            nonRealizationCauseId: PREVIOUS_CAUSE_ID,
          }),
        )
        .mockResolvedValueOnce(buildCause())
        .mockResolvedValueOnce(
          buildCause({ id: PREVIOUS_CAUSE_ID, category: NonRealizationCauseCategory.OPERATIONAL }),
        )
        .mockResolvedValueOnce(buildVisitRequest());

      const result = await service.reviewNonRealizationCause(
        EVENT_ID,
        { nonRealizationCauseId: CAUSE_ID, notes: 'Confirmado por llamada' },
        actor,
      );

      expect(sla.computeReclassificationRetryDelta).toHaveBeenCalledWith(
        NonRealizationCauseCategory.OPERATIONAL,
        NonRealizationCauseCategory.CUSTOMER,
      );
      expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('retry_count + 1'), [
        REQUEST_ID,
        'tenant-001',
      ]);
      expect(manager.update).toHaveBeenCalledWith(
        ScheduleEvent,
        { id: EVENT_ID, tenantId: 'tenant-001' },
        expect.objectContaining({
          reviewedCauseId: CAUSE_ID,
          reviewNotes: 'Confirmado por llamada',
        }),
      );
      expect(result.nonRealizationCauseId).toBe(PREVIOUS_CAUSE_ID);
      expect(result.reviewedCauseId).toBe(CAUSE_ID);
    });

    it('sin decisión y con una causa que pausa el SLA, pausa la solicitud solo si no estaba pausada', async () => {
      sla.evaluateSlaAction.mockReturnValue({ action: 'PAUSE', reason: 'cliente' });
      manager.findOne
        .mockResolvedValueOnce(buildEvent({ status: ScheduleEventStatus.NO_SHOW }))
        .mockResolvedValueOnce(buildCause())
        .mockResolvedValueOnce(buildVisitRequest());

      await service.reviewNonRealizationCause(EVENT_ID, { nonRealizationCauseId: CAUSE_ID }, actor);

      expect(manager.update).toHaveBeenCalledWith(
        VisitRequest,
        { id: REQUEST_ID, tenantId: 'tenant-001' },
        { slaPausedAt: expect.any(Date) },
      );
    });

    it('si el SLA ya estaba pausado no vuelve a pausarlo', async () => {
      sla.evaluateSlaAction.mockReturnValue({ action: 'PAUSE', reason: 'cliente' });
      manager.findOne
        .mockResolvedValueOnce(buildEvent({ status: ScheduleEventStatus.NO_SHOW }))
        .mockResolvedValueOnce(buildCause())
        .mockResolvedValueOnce(
          buildVisitRequest({ slaPausedAt: new Date('2026-05-31T10:00:00Z') }),
        );

      await service.reviewNonRealizationCause(EVENT_ID, { nonRealizationCauseId: CAUSE_ID }, actor);

      expect(manager.update).not.toHaveBeenCalledWith(
        VisitRequest,
        expect.anything(),
        expect.anything(),
      );
    });

    it.each([
      [ScheduleEventStatus.SCHEDULED, 'CLOSE_CASE' as const],
      [ScheduleEventStatus.COMPLETED, 'CLOSE_CASE' as const],
      [ScheduleEventStatus.SCHEDULED, undefined],
      [ScheduleEventStatus.COMPLETED, undefined],
    ])(
      'rechaza revisar la causa de una visita %s con decisión %s y no escribe',
      async (status, decision) => {
        manager.findOne.mockResolvedValueOnce(buildEvent({ status }));

        await expect(
          service.reviewNonRealizationCause(
            EVENT_ID,
            { nonRealizationCauseId: CAUSE_ID, ...(decision ? { decision } : {}) },
            actor,
          ),
        ).rejects.toMatchObject({
          status: 409,
          response: { code: 'SCHEDULE_EVENT_NOT_UNPERFORMED' },
        });
        expect(manager.findOne.mock.calls[0]![1]).toMatchObject({
          lock: { mode: 'pessimistic_write' },
        });
        expect(manager.update).not.toHaveBeenCalled();
      },
    );

    it('decisión CLOSE_CASE: cancela la OT y la orden de ejecución con la causa en el motivo y cierra la solicitud', async () => {
      manager.findOne
        .mockResolvedValueOnce(buildEvent({ status: ScheduleEventStatus.EXPIRED }))
        .mockResolvedValueOnce(buildCause())
        .mockResolvedValueOnce(
          buildVisitRequest({ workOrderId: 'wo-1', executionOrderId: 'eo-1' }),
        );

      await service.reviewNonRealizationCause(
        EVENT_ID,
        { nonRealizationCauseId: CAUSE_ID, decision: 'CLOSE_CASE' },
        actor,
      );

      expect(manager.update).toHaveBeenCalledWith(
        WorkOrder,
        {
          id: 'wo-1',
          tenantId: 'tenant-001',
          status: Not(In([WorkOrderStatus.DONE, WorkOrderStatus.CANCELLED])),
        },
        expect.objectContaining({ status: WorkOrderStatus.CANCELLED }),
      );
      expect(eoPort.cancelFromSchedulingWithManager).toHaveBeenCalledWith(
        manager,
        'tenant-001',
        'eo-1',
        EVENT_ID,
        expect.stringContaining('Cierre por decisión del coordinador'),
        actor,
        { acceptAlreadyUnperformed: true },
      );
      expect(eoPort.cancelFromSchedulingWithManager.mock.calls[0][4]).toContain(
        '[CLIENTE_AUSENTE] Cliente ausente',
      );
      expect(manager.update).toHaveBeenCalledWith(
        VisitRequest,
        { id: REQUEST_ID, tenantId: 'tenant-001' },
        expect.objectContaining({
          status: VisitRequestStatus.CANCELLED,
          cancelledByUserId: USER_ID,
        }),
      );
    });

    it('decisión RESCHEDULE: devuelve la solicitud a reagendar y pausa el SLA si la causa lo pide', async () => {
      sla.evaluateSlaAction.mockReturnValue({ action: 'PAUSE', reason: 'cliente' });
      manager.findOne
        .mockResolvedValueOnce(buildEvent({ status: ScheduleEventStatus.EXPIRED }))
        .mockResolvedValueOnce(buildCause())
        .mockResolvedValueOnce(buildVisitRequest({ executionOrderId: 'eo-1' }));

      await service.reviewNonRealizationCause(
        EVENT_ID,
        { nonRealizationCauseId: CAUSE_ID, decision: 'RESCHEDULE' },
        actor,
      );

      expect(eoPort.cancelFromSchedulingWithManager.mock.calls[0][4]).toContain('Reprogramación');
      expect(manager.update).toHaveBeenCalledWith(
        VisitRequest,
        { id: REQUEST_ID, tenantId: 'tenant-001' },
        expect.objectContaining({
          status: VisitRequestStatus.REQUIRES_RESCHEDULE,
          scheduleEventId: null,
          slaPausedAt: expect.any(Date),
        }),
      );
    });

    it('decisión RESCHEDULE sin el servicio de SLA devuelve la solicitud a reagendar sin pausarla', async () => {
      service = build(true);
      manager.findOne
        .mockResolvedValueOnce(buildEvent({ status: ScheduleEventStatus.EXPIRED }))
        .mockResolvedValueOnce(buildCause())
        .mockResolvedValueOnce(buildVisitRequest());

      await service.reviewNonRealizationCause(
        EVENT_ID,
        { nonRealizationCauseId: CAUSE_ID, decision: 'RESCHEDULE' },
        actor,
      );

      const requestUpdate = manager.update.mock.calls.find(([entity]) => entity === VisitRequest);
      expect(requestUpdate?.[2]).toMatchObject({ status: VisitRequestStatus.REQUIRES_RESCHEDULE });
      expect(requestUpdate?.[2]).not.toHaveProperty('slaPausedAt');
    });
  });
});
