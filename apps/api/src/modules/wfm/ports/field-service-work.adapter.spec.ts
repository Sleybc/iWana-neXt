import type { EntityManager } from 'typeorm';
import { ScheduleEvent, VisitRequest } from '@iwana/db';
import {
  ScheduleEventStatus,
  TICKET_ACTIVE_VISIT_STATUSES,
  VisitRequestStatus,
} from '@iwana/shared';
import type { AuditService } from '../../audit/audit.service';
import type { ExecutionOrderSchedulingPort } from '../../tasks/ports/execution-order-scheduling.port';
import { FieldServiceWorkAdapter } from './field-service-work.adapter';

const TENANT_ID = 'tenant-001';
const REQUEST_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const EVENT_ID = '33333333-3333-4333-8333-333333333333';

type ManagerDouble = { query: jest.Mock; findOne: jest.Mock; update: jest.Mock };

describe('FieldServiceWorkAdapter', () => {
  let manager: ManagerDouble;
  let adapter: FieldServiceWorkAdapter;
  const logWithin = jest.fn();
  const executionOrders = { cancelFromSchedulingWithManager: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
    manager = {
      query: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue(undefined),
    };
    adapter = new FieldServiceWorkAdapter(
      { logWithin } as unknown as AuditService,
      executionOrders as unknown as ExecutionOrderSchedulingPort,
    );
  });

  const asManager = (): EntityManager => manager as unknown as EntityManager;

  describe('findActiveForTicket', () => {
    it('filtra por tenant, ticket y la lista positiva de estados activos del contrato', async () => {
      await adapter.findActiveForTicket(asManager(), TENANT_ID, 'ticket-fixture-1');

      const [sql, params] = manager.query.mock.calls[0];
      expect(sql).toContain('vr.tenant_id = $1::uuid');
      expect(sql).toContain('vr.deleted_at IS NULL');
      // Una visita en pendientes conserva el vínculo a su cita retirada: no se informa.
      expect(sql).toContain('se.id::text AS schedule_event_id');
      expect(params).toEqual([TENANT_ID, 'ticket-fixture-1', TICKET_ACTIVE_VISIT_STATUSES]);
    });

    it('sin visita activa devuelve nulo', async () => {
      await expect(
        adapter.findActiveForTicket(asManager(), TENANT_ID, 'ticket-fixture-1'),
      ).resolves.toBeNull();
    });

    it('una visita agendada informa la ventana del evento de agenda, no la pedida', async () => {
      manager.query.mockResolvedValue([
        {
          id: REQUEST_ID,
          status: VisitRequestStatus.SCHEDULED,
          requested_window_start_at: new Date('2026-06-01T10:00:00Z'),
          requested_window_end_at: new Date('2026-06-01T12:00:00Z'),
          schedule_event_id: EVENT_ID,
          scheduled_start_at: new Date('2026-06-02T14:00:00Z'),
          scheduled_end_at: '2026-06-02T16:00:00.000Z',
        },
      ]);

      await expect(
        adapter.findActiveForTicket(asManager(), TENANT_ID, 'ticket-fixture-1'),
      ).resolves.toEqual({
        id: REQUEST_ID,
        status: VisitRequestStatus.SCHEDULED,
        windowKind: 'SCHEDULED',
        windowStartAt: '2026-06-02T14:00:00.000Z',
        windowEndAt: '2026-06-02T16:00:00.000Z',
        scheduleEventId: EVENT_ID,
      });
    });

    it('una visita sin agendar informa la ventana pedida', async () => {
      manager.query.mockResolvedValue([
        {
          id: REQUEST_ID,
          status: VisitRequestStatus.READY_TO_SCHEDULE,
          requested_window_start_at: '2026-06-01T10:00:00.000Z',
          requested_window_end_at: null,
          schedule_event_id: null,
          scheduled_start_at: null,
          scheduled_end_at: null,
        },
      ]);

      await expect(
        adapter.findActiveForTicket(asManager(), TENANT_ID, 'ticket-fixture-1'),
      ).resolves.toMatchObject({
        windowKind: 'REQUESTED',
        windowStartAt: '2026-06-01T10:00:00.000Z',
        windowEndAt: null,
        scheduleEventId: null,
      });
    });

    it('una visita sin ninguna ventana no declara tipo de ventana', async () => {
      manager.query.mockResolvedValue([
        {
          id: REQUEST_ID,
          status: VisitRequestStatus.PENDING,
          requested_window_start_at: null,
          requested_window_end_at: null,
          schedule_event_id: null,
          scheduled_start_at: null,
          scheduled_end_at: null,
        },
      ]);

      await expect(
        adapter.findActiveForTicket(asManager(), TENANT_ID, 'ticket-fixture-1'),
      ).resolves.toMatchObject({ windowKind: null, windowStartAt: null, windowEndAt: null });
    });
  });

  describe('findActiveForTickets', () => {
    it('sin tickets no consulta la base', async () => {
      const result = await adapter.findActiveForTickets(asManager(), TENANT_ID, []);

      expect(result.size).toBe(0);
      expect(manager.query).not.toHaveBeenCalled();
    });

    it('consulta cada ticket una sola vez y devuelve la visita activa por ticket', async () => {
      manager.query.mockResolvedValue([
        {
          ticket_id: 'ticket-a',
          id: REQUEST_ID,
          status: VisitRequestStatus.PENDING,
          requested_window_start_at: null,
          requested_window_end_at: null,
          schedule_event_id: null,
          scheduled_start_at: null,
          scheduled_end_at: null,
        },
      ]);

      const result = await adapter.findActiveForTickets(asManager(), TENANT_ID, [
        'ticket-a',
        'ticket-a',
        'ticket-b',
      ]);

      expect(manager.query.mock.calls[0][0]).toContain('se.id::text AS schedule_event_id');
      expect(manager.query.mock.calls[0][1]).toEqual([
        TENANT_ID,
        ['ticket-a', 'ticket-b'],
        TICKET_ACTIVE_VISIT_STATUSES,
      ]);
      expect([...result.keys()]).toEqual(['ticket-a']);
      expect(result.get('ticket-a')?.id).toBe(REQUEST_ID);
    });
  });

  describe('cancelActiveForTicket', () => {
    it('sin solicitud para el ticket no cancela nada', async () => {
      await expect(
        adapter.cancelActiveForTicket(
          asManager(),
          TENANT_ID,
          'ticket-fixture-1',
          'Resuelto',
          ACTOR_ID,
        ),
      ).resolves.toEqual({ cancelled: false, visitRequestId: null });
      expect(manager.update).not.toHaveBeenCalled();
    });

    it.each([
      VisitRequestStatus.CANCELLED,
      VisitRequestStatus.REJECTED,
      VisitRequestStatus.CLOSED,
      VisitRequestStatus.EXPIRED,
    ])('una solicitud ya %s se deja intacta e informa su id', async (status) => {
      manager.findOne.mockResolvedValue({ id: REQUEST_ID, status });

      await expect(
        adapter.cancelActiveForTicket(
          asManager(),
          TENANT_ID,
          'ticket-fixture-1',
          'Resuelto',
          ACTOR_ID,
        ),
      ).resolves.toEqual({ cancelled: false, visitRequestId: REQUEST_ID });
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('una solicitud activa se cancela con el motivo y el actor, dentro del tenant', async () => {
      manager.findOne.mockResolvedValue({ id: REQUEST_ID, status: VisitRequestStatus.SCHEDULED });

      const result = await adapter.cancelActiveForTicket(
        asManager(),
        TENANT_ID,
        'ticket-fixture-1',
        'Ticket resuelto sin visita',
        ACTOR_ID,
      );

      expect(result).toEqual({ cancelled: true, visitRequestId: REQUEST_ID });
      expect(manager.findOne).toHaveBeenCalledWith(VisitRequest, {
        where: { tenantId: TENANT_ID, ticketId: 'ticket-fixture-1' },
        order: { createdAt: 'DESC', id: 'DESC' },
      });
      expect(manager.update).toHaveBeenCalledWith(
        VisitRequest,
        { id: REQUEST_ID, tenantId: TENANT_ID },
        {
          status: VisitRequestStatus.CANCELLED,
          cancelReason: 'Ticket resuelto sin visita',
          cancelledAt: expect.any(Date),
          cancelledByUserId: ACTOR_ID,
        },
      );
    });

    it('sin el puerto de MOD11 falla antes de dejar abierta la orden de una visita en pendientes', async () => {
      adapter = new FieldServiceWorkAdapter({ logWithin } as unknown as AuditService);
      manager.findOne.mockImplementation(async (entity: unknown) =>
        entity === ScheduleEvent
          ? {
              id: EVENT_ID,
              status: ScheduleEventStatus.SCHEDULED,
              deletedAt: new Date(),
              executionOrderId: 'eo-1',
            }
          : {
              id: REQUEST_ID,
              status: VisitRequestStatus.READY_TO_SCHEDULE,
              scheduleEventId: EVENT_ID,
            },
      );

      await expect(
        adapter.cancelActiveForTicket(
          asManager(),
          TENANT_ID,
          'ticket-fixture-1',
          'Resuelto',
          ACTOR_ID,
        ),
      ).rejects.toThrow(/EXECUTION_ORDER_SCHEDULING_PORT no está disponible/);
      expect(manager.update).not.toHaveBeenCalled();
    });
  });
});
