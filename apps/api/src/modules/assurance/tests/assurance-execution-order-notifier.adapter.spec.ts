import { Logger } from '@nestjs/common';
import {
  ExecutionOrderResult,
  TicketStatus,
  TicketSubjectType,
  TicketTimelineEventType,
  TicketType,
  WfmWorkType,
} from '@iwana/shared';
import { AssuranceExecutionOrderNotifierAdapter } from '../ports/assurance-execution-order-notifier.adapter';
import { SlaService } from '../services/sla.service';
import { TimelineService } from '../services/timeline.service';

const mockRunInTenantSchema = jest.fn();
const TICKET_ID = '11111111-1111-4111-8111-111111111111';
const OPPORTUNITY_ID = '22222222-2222-4222-8222-22222222222a';
const notice = { workType: WfmWorkType.INSTALLATION, expedienteId: null };

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db') as Record<string, unknown>;
  return {
    ...actual,
    runInTenantSchema: (...args: Parameters<typeof mockRunInTenantSchema>) =>
      mockRunInTenantSchema(...args),
  };
});

describe('AssuranceExecutionOrderNotifierAdapter', () => {
  let timelineService: jest.Mocked<TimelineService>;
  let adapter: AssuranceExecutionOrderNotifierAdapter;
  let slaService: jest.Mocked<SlaService>;
  let manager: { findOne: jest.Mock; update: jest.Mock };
  const installationTicket = {
    id: TICKET_ID,
    tenantId: 'tenant-001',
    type: TicketType.OPERATIONAL_TASK,
    subjectType: TicketSubjectType.EXPEDIENTE,
    subjectRefId: OPPORTUNITY_ID,
    status: TicketStatus.OPEN,
    firstRespondedAt: null,
  };
  const closeWith = (
    result: ExecutionOrderResult,
    order: Partial<{ ticketId: string; workType: WfmWorkType; expedienteId: string | null }> = {},
  ) =>
    adapter.notifyClosedWithManager(manager as never, {
      ...notice,
      ticketId: TICKET_ID,
      executionOrderId: 'eo-001',
      result,
      tenantId: 'tenant-001',
      actorUserId: 'user-001',
      ...order,
    });

  beforeEach(() => {
    timelineService = {
      recordWithManager: jest.fn().mockResolvedValue({ id: 'timeline-001' }),
      listTimeline: jest.fn(),
    } as unknown as jest.Mocked<TimelineService>;

    slaService = {
      deriveBreachStatus: jest.fn().mockReturnValue('WITHIN_SLA'),
    } as unknown as jest.Mocked<SlaService>;
    manager = {
      findOne: jest.fn().mockResolvedValue({ ...installationTicket }),
      update: jest.fn().mockResolvedValue(undefined),
    };

    adapter = new AssuranceExecutionOrderNotifierAdapter({} as never, timelineService, slaService);
    mockRunInTenantSchema.mockImplementation(
      async (
        _ds: unknown,
        _schema: string,
        callback: (qr: { manager: object }) => Promise<unknown>,
      ) => callback({ manager }),
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('registra EXECUTION_ORDER_CLOSED en timeline del ticket', async () => {
    await adapter.notifyClosed({
      ...notice,
      ticketId: TICKET_ID,
      executionOrderId: 'eo-001',
      result: ExecutionOrderResult.EXECUTED,
      tenantId: 'tenant-001',
      schemaName: 'tenant_001',
      actorUserId: 'user-001',
    });

    expect(mockRunInTenantSchema).toHaveBeenCalledWith(
      expect.anything(),
      'tenant_001',
      expect.any(Function),
    );
    expect(timelineService.recordWithManager).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        ticketId: TICKET_ID,
        tenantId: 'tenant-001',
        eventType: TicketTimelineEventType.EXECUTION_ORDER_CLOSED,
        payload: {
          executionOrderId: 'eo-001',
          result: ExecutionOrderResult.EXECUTED,
        },
        actorUserId: 'user-001',
      }),
    );
  });
  describe('resolución automática del ticket de instalación', () => {
    it('resuelve el ticket cuando la orden cierra como ejecutada y lo deja en el historial', async () => {
      await closeWith(ExecutionOrderResult.EXECUTED);

      expect(manager.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: TICKET_ID, tenantId: 'tenant-001' },
        expect.objectContaining({
          status: TicketStatus.RESOLVED,
          resolvedAt: expect.any(Date),
          firstRespondedAt: expect.any(Date),
          slaBreachStatus: 'WITHIN_SLA',
        }),
      );
      expect(timelineService.recordWithManager).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
          eventType: TicketTimelineEventType.STATUS_CHANGED,
          payload: expect.objectContaining({
            from: TicketStatus.OPEN,
            to: TicketStatus.RESOLVED,
            automatic: true,
            executionOrderId: 'eo-001',
          }),
          actorUserId: 'user-001',
        }),
      );
    });

    it.each([
      ExecutionOrderResult.EXECUTED_WITH_OBSERVATIONS,
      ExecutionOrderResult.REQUIRES_FOLLOW_UP,
      ExecutionOrderResult.NOT_EXECUTED,
      ExecutionOrderResult.CANCELLED,
    ])(
      'deja el ticket abierto si la orden cierra como %s (queda algo pendiente)',
      async (result) => {
        await closeWith(result);

        expect(manager.update).not.toHaveBeenCalled();
        expect(timelineService.recordWithManager).toHaveBeenCalledTimes(1);
      },
    );

    it.each([
      ['un ticket de cliente', { type: TicketType.CUSTOMER_INCIDENT }],
      [
        'una tarea operativa que no es de instalación',
        { subjectType: TicketSubjectType.SUBSCRIBER },
      ],
      ['un ticket ya resuelto', { status: TicketStatus.RESOLVED }],
      ['un ticket cerrado', { status: TicketStatus.CLOSED }],
      ['un ticket cancelado', { status: TicketStatus.CANCELLED }],
    ])('no toca %s aunque la orden cierre como ejecutada', async (_label, patch) => {
      manager.findOne.mockResolvedValue({ ...installationTicket, ...patch });

      await closeWith(ExecutionOrderResult.EXECUTED);

      expect(manager.update).not.toHaveBeenCalled();
      expect(timelineService.recordWithManager).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['no es un UUID', 'TCK-sintético-0001', 0],
      ['no es un ticket de la empresa', '33333333-3333-4333-8333-333333333333', 1],
    ])(
      'si la referencia %s, no escribe nada y avisa solo con la orden',
      async (_name, ticketId, lookups) => {
        manager.findOne.mockResolvedValue(null);
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

        await expect(
          closeWith(ExecutionOrderResult.EXECUTED, { ticketId }),
        ).resolves.toBeUndefined();

        expect(manager.findOne).toHaveBeenCalledTimes(lookups);
        expect(manager.update).not.toHaveBeenCalled();
        expect(timelineService.recordWithManager).not.toHaveBeenCalled();
        const messages = warn.mock.calls.flat().join(' ');
        expect(messages).toContain('eo-001');
        expect(messages).not.toContain(ticketId);
        warn.mockRestore();
      },
    );

    it.each([
      WfmWorkType.SUPPORT,
      WfmWorkType.MAINTENANCE,
      WfmWorkType.TECHNICAL_VISIT,
      WfmWorkType.RETIREMENT,
    ])('una orden %s deja historial pero no resuelve el ticket', async (workType) => {
      await closeWith(ExecutionOrderResult.EXECUTED, { workType });

      expect(manager.update).not.toHaveBeenCalled();
      expect(timelineService.recordWithManager).toHaveBeenCalledTimes(1);
    });

    it('no resuelve si la orden y el ticket nombran oportunidades distintas', async () => {
      await closeWith(ExecutionOrderResult.EXECUTED, {
        expedienteId: '44444444-4444-4444-8444-444444444444',
      });

      expect(manager.update).not.toHaveBeenCalled();
      expect(timelineService.recordWithManager).toHaveBeenCalledTimes(1);
    });

    // El origen de una orden CRM es texto libre: solo un identificador nombra una oportunidad.
    it('resuelve si el origen de la orden no es un identificador de oportunidad', async () => {
      await closeWith(ExecutionOrderResult.EXECUTED, { expedienteId: 'OP-SINTETICA-1' });

      expect(manager.update).toHaveBeenCalled();
    });

    it('resuelve si nombran la misma oportunidad, aunque difieran las mayúsculas', async () => {
      await closeWith(ExecutionOrderResult.EXECUTED, {
        expedienteId: OPPORTUNITY_ID.toUpperCase(),
      });

      expect(manager.update).toHaveBeenCalled();
    });
  });
});
