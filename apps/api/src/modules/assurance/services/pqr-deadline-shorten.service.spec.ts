import { In, Not } from 'typeorm';
import { runInTenantSchema } from '@iwana/db';
import { SlaBreachStatus, TicketStatus, TicketTimelineEventType, TicketType } from '@iwana/shared';
import { PqrDeadlineShortenService } from './pqr-deadline-shorten.service';
import { SlaService } from './sla.service';

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db') as Record<string, unknown>;
  return { ...actual, runInTenantSchema: jest.fn() };
});

describe('PqrDeadlineShortenService (spec 2026-11-29 §3.7)', () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const schemaName = 'tenant_demo';
  const sla = new SlaService({} as never, {} as never);
  const receivedAt = new Date('2026-11-30T15:00:00Z');
  const withoutSaturday = sla.calculatePqrDeadline(receivedAt, { saturdayIsBusinessDay: false });
  const withSaturday = sla.calculatePqrDeadline(receivedAt, { saturdayIsBusinessDay: true });

  const pqrService = { moveInitialDeadline: jest.fn() };
  const timelineService = { recordWithManager: jest.fn() };
  const manager = { findOne: jest.fn(), update: jest.fn() };
  const service = new PqrDeadlineShortenService(
    {} as never,
    sla,
    pqrService as never,
    timelineService as never,
  );

  const pqr = (slaResolveByAt: Date | null) =>
    ({
      id: 'ticket-1',
      tenantId,
      status: TicketStatus.IN_PROGRESS,
      createdAt: receivedAt,
      pqrReceivedAt: receivedAt,
      slaResolveByAt,
      slaFirstResponseAt: null,
      firstRespondedAt: null,
      resolvedAt: null,
    }) as never;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    (runInTenantSchema as jest.Mock).mockImplementation(async (_ds, _schema, fn) =>
      fn({ manager }),
    );
  });

  it('acorta el plazo, mueve el registro y deja evento en el historial', async () => {
    const result = await service.shortenWithManager(manager as never, pqr(withoutSaturday), {
      saturdayIsBusinessDay: true,
    });

    expect(result).toEqual({ slaResolveByAt: withSaturday, slaBreachStatus: expect.any(String) });
    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'ticket-1', tenantId },
      result,
    );
    expect(pqrService.moveInitialDeadline).toHaveBeenCalledWith(
      manager,
      'ticket-1',
      tenantId,
      withSaturday,
    );
    expect(timelineService.recordWithManager).toHaveBeenCalledWith(manager, {
      ticketId: 'ticket-1',
      tenantId,
      eventType: TicketTimelineEventType.PQR_DEADLINE_SET,
      payload: {
        previousDeadlineAt: withoutSaturday.toISOString(),
        deadlineAt: withSaturday.toISOString(),
        reason: 'Cambio del horario de atención del sábado',
      },
      actorUserId: null,
    });
  });

  it('nunca alarga un plazo en curso', async () => {
    const result = await service.shortenWithManager(manager as never, pqr(withSaturday), {
      saturdayIsBusinessDay: false,
    });

    expect(result).toBeNull();
    expect(manager.update).not.toHaveBeenCalled();
    expect(pqrService.moveInitialDeadline).not.toHaveBeenCalled();
    expect(timelineService.recordWithManager).not.toHaveBeenCalled();
  });

  it('una PQR que ya venció con el plazo nuevo queda marcada como vencida', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-20T12:00:00Z'));

    const result = await service.shortenWithManager(manager as never, pqr(withoutSaturday), {
      saturdayIsBusinessDay: true,
    });

    expect(result?.slaBreachStatus).toBe(SlaBreachStatus.RESOLUTION_BREACHED);
  });

  it('una sola PQR: la bloquea en su transacción tenant y solo si sigue abierta', async () => {
    manager.findOne.mockResolvedValue(pqr(withoutSaturday));

    const result = await service.shortenTicket(
      { tenantId, schemaName, ticketId: 'ticket-1' },
      { saturdayIsBusinessDay: true },
    );

    expect(runInTenantSchema).toHaveBeenCalledWith(
      expect.anything(),
      schemaName,
      expect.any(Function),
    );
    expect(manager.findOne).toHaveBeenCalledWith(expect.anything(), {
      where: {
        type: TicketType.PQR,
        status: Not(In([TicketStatus.CANCELLED, TicketStatus.CLOSED, TicketStatus.RESOLVED])),
        id: 'ticket-1',
        tenantId,
      },
      lock: { mode: 'pessimistic_write' },
    });
    expect(result?.slaResolveByAt).toEqual(withSaturday);
  });

  it('sin PQR abierta con ese id, no hace nada', async () => {
    manager.findOne.mockResolvedValue(null);

    await expect(
      service.shortenTicket(
        { tenantId, schemaName, ticketId: 'ticket-1' },
        { saturdayIsBusinessDay: true },
      ),
    ).resolves.toBeNull();
    expect(manager.update).not.toHaveBeenCalled();
  });
});
