import type { DataSource, QueryRunner } from 'typeorm';
import { runInTenantSchema } from '@iwana/db';
import {
  ScheduleEventStatus,
  SUBSCRIBER_UPCOMING_VISIT_EVENT_STATUSES,
  SUBSCRIBER_UPCOMING_VISIT_REQUEST_STATUSES,
  SUBSCRIBER_UPCOMING_VISITS_LIMIT,
  VisitRequestStatus,
  WfmWorkType,
} from '@iwana/shared';
import type { AssuranceSubscriberTicketsReadPort } from '../../assurance/ports/assurance-subscriber-tickets-read.port';
import type { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import { SubscriberUpcomingVisitsService } from './subscriber-upcoming-visits.service';

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({ tenantId: 'tenant-001', schemaName: 'tenant_001' }),
  },
  runInTenantSchema: jest.fn(),
}));

const SUBSCRIBER_ID = '11111111-1111-4111-8111-111111111111';
const EXPEDIENTE_ID = '22222222-2222-4222-8222-222222222222';
const CONTRACT_ID = '33333333-3333-4333-8333-333333333333';
const EVENT_ID = '44444444-4444-4444-8444-444444444444';
const REQUEST_ID = '55555555-5555-4555-8555-555555555555';
const OTHER_REQUEST_ID = '66666666-6666-4666-8666-666666666666';
const TICKET_ID = 'ticket-fixture-1';

type QueryResults = {
  requests: object[];
  events: object[];
  linked: object[];
  total: number | null;
};

describe('SubscriberUpcomingVisitsService.list', () => {
  const runMock = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;
  let query: jest.Mock;
  let crm: { findExpedienteId: jest.Mock; listContractIds: jest.Mock };
  let tickets: { listSubscriberTicketRefs: jest.Mock };
  let service: SubscriberUpcomingVisitsService;

  const stubQueries = ({ requests, events, linked, total }: QueryResults): void => {
    query
      .mockResolvedValueOnce(requests)
      .mockResolvedValueOnce(events)
      .mockResolvedValueOnce(linked)
      .mockResolvedValueOnce(total === null ? [] : [{ total }]);
  };

  beforeEach(() => {
    query = jest.fn();
    runMock.mockReset();
    runMock.mockImplementation(async (_ds, _schema, fn) => fn({ query } as unknown as QueryRunner));
    crm = {
      findExpedienteId: jest.fn().mockResolvedValue(EXPEDIENTE_ID),
      listContractIds: jest.fn().mockResolvedValue([CONTRACT_ID]),
    };
    tickets = {
      listSubscriberTicketRefs: jest.fn().mockResolvedValue([{ id: TICKET_ID, number: 'TCK-10' }]),
    };
    service = new SubscriberUpcomingVisitsService(
      {} as DataSource,
      crm as unknown as CrmSubscriberReadPort,
      tickets as unknown as AssuranceSubscriberTicketsReadPort,
    );
  });

  it('resuelve expediente, contratos y tickets por los puertos de sus módulos, con el tenant del contexto', async () => {
    stubQueries({ requests: [], events: [], linked: [], total: 0 });

    await service.list(SUBSCRIBER_ID);

    for (const port of [
      crm.findExpedienteId,
      crm.listContractIds,
      tickets.listSubscriberTicketRefs,
    ]) {
      expect(port).toHaveBeenCalledWith('tenant-001', 'tenant_001', SUBSCRIBER_ID);
    }
    expect(runMock).toHaveBeenCalledWith({}, 'tenant_001', expect.any(Function));
  });

  it('las cuatro consultas filtran por el mismo tenant, estados activos y vínculos del suscriptor', async () => {
    stubQueries({ requests: [], events: [], linked: [], total: 0 });

    await service.list(SUBSCRIBER_ID);

    expect(query).toHaveBeenCalledTimes(4);
    const [requestsCall, eventsCall, linkedCall, countCall] = query.mock.calls;
    const expectedParams = [
      'tenant-001',
      [...SUBSCRIBER_UPCOMING_VISIT_REQUEST_STATUSES],
      SUBSCRIBER_ID,
      EXPEDIENTE_ID,
      [CONTRACT_ID],
      [TICKET_ID],
      [...SUBSCRIBER_UPCOMING_VISIT_EVENT_STATUSES],
    ];
    expect(requestsCall[1]).toEqual(expectedParams);
    expect(eventsCall[1]).toEqual(expectedParams);
    expect(countCall[1]).toEqual(expectedParams);
    expect(linkedCall[1]).toEqual(['tenant-001', []]);
    for (const [sql] of query.mock.calls) {
      expect(sql).toContain('tenant_id = $1::uuid');
      expect(sql).toContain('deleted_at IS NULL');
    }
    expect(requestsCall[0]).toContain(`LIMIT ${SUBSCRIBER_UPCOMING_VISITS_LIMIT + 1}`);
  });

  it('sin expediente ni contratos ni tickets, pasa nulo y listas vacías sin romper la consulta', async () => {
    crm.findExpedienteId.mockResolvedValue(null);
    crm.listContractIds.mockResolvedValue([]);
    tickets.listSubscriberTicketRefs.mockResolvedValue([]);
    stubQueries({ requests: [], events: [], linked: [], total: null });

    const result = await service.list(SUBSCRIBER_ID);

    expect(query.mock.calls[0][1].slice(2, 6)).toEqual([SUBSCRIBER_ID, null, [], []]);
    expect(result).toEqual({ items: [], total: 0, truncated: false });
  });

  it('una solicitud sin evento sale como REQUEST, con su origen de ticket y el número del ticket', async () => {
    stubQueries({
      requests: [
        {
          id: REQUEST_ID,
          status: VisitRequestStatus.READY_TO_SCHEDULE,
          work_type: WfmWorkType.SUPPORT,
          requested_window_start_at: new Date('2026-06-05T13:00:00Z'),
          address: 'Dirección de prueba 1',
          expediente_id: null,
          contract_id: CONTRACT_ID,
          ticket_id: TICKET_ID,
          created_at: new Date('2026-06-01T10:00:00Z'),
        },
      ],
      events: [],
      linked: [],
      total: 1,
    });

    const result = await service.list(SUBSCRIBER_ID);

    expect(result.items).toEqual([
      {
        key: `REQUEST:${REQUEST_ID}`,
        kind: 'REQUEST',
        id: REQUEST_ID,
        visitRequestId: REQUEST_ID,
        scheduleEventId: null,
        status: VisitRequestStatus.READY_TO_SCHEDULE,
        workType: WfmWorkType.SUPPORT,
        scheduledAt: null,
        requestedWindowStartAt: '2026-06-05T13:00:00.000Z',
        address: 'Dirección de prueba 1',
        origin: {
          type: 'TICKET',
          ticketId: TICKET_ID,
          ticketNumber: 'TCK-10',
          expedienteId: null,
          contractId: CONTRACT_ID,
        },
        createdAt: '2026-06-01T10:00:00.000Z',
      },
    ]);
  });

  it('un evento hereda de su solicitud la dirección y el origen que le faltan, y enlaza su visitRequestId', async () => {
    stubQueries({
      requests: [],
      events: [
        {
          id: EVENT_ID,
          status: ScheduleEventStatus.SCHEDULED,
          type: WfmWorkType.INSTALLATION,
          scheduled_start_at: new Date('2026-06-02T15:00:00Z'),
          address: null,
          expediente_id: null,
          contract_id: null,
          ticket_id: null,
          created_at: new Date('2026-06-01T09:00:00Z'),
        },
      ],
      linked: [
        {
          id: REQUEST_ID,
          schedule_event_id: EVENT_ID,
          requested_window_start_at: new Date('2026-06-02T14:00:00Z'),
          address: 'Dirección de la solicitud',
          expediente_id: EXPEDIENTE_ID,
          contract_id: null,
          ticket_id: null,
        },
      ],
      total: 1,
    });

    const result = await service.list(SUBSCRIBER_ID);

    expect(query.mock.calls[2][1]).toEqual(['tenant-001', [EVENT_ID]]);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      key: `EVENT:${EVENT_ID}`,
      kind: 'EVENT',
      visitRequestId: REQUEST_ID,
      scheduleEventId: EVENT_ID,
      scheduledAt: '2026-06-02T15:00:00.000Z',
      requestedWindowStartAt: '2026-06-02T14:00:00.000Z',
      address: 'Dirección de la solicitud',
      origin: { type: 'OPPORTUNITY', expedienteId: EXPEDIENTE_ID, ticketNumber: null },
    });
  });

  it('un evento sin solicitud vinculada usa solo sus propios datos', async () => {
    stubQueries({
      requests: [],
      events: [
        {
          id: EVENT_ID,
          status: ScheduleEventStatus.DRAFT,
          type: WfmWorkType.SUPPORT,
          scheduled_start_at: new Date('2026-06-02T15:00:00Z'),
          address: 'Dirección propia',
          expediente_id: null,
          contract_id: CONTRACT_ID,
          ticket_id: null,
          created_at: new Date('2026-06-01T09:00:00Z'),
        },
      ],
      linked: [],
      total: 1,
    });

    const [item] = (await service.list(SUBSCRIBER_ID)).items;

    expect(item).toMatchObject({
      visitRequestId: null,
      requestedWindowStartAt: null,
      address: 'Dirección propia',
      origin: { type: 'CONTRACT', contractId: CONTRACT_ID },
    });
  });

  it('las solicitudes por agendar van antes que los eventos agendados', async () => {
    stubQueries({
      requests: [
        {
          id: OTHER_REQUEST_ID,
          status: VisitRequestStatus.PENDING,
          work_type: WfmWorkType.SUPPORT,
          requested_window_start_at: null,
          address: null,
          expediente_id: null,
          contract_id: null,
          ticket_id: null,
          created_at: new Date('2026-06-01T10:00:00Z'),
        },
      ],
      events: [
        {
          id: EVENT_ID,
          status: ScheduleEventStatus.SCHEDULED,
          type: WfmWorkType.SUPPORT,
          scheduled_start_at: new Date('2026-06-02T15:00:00Z'),
          address: null,
          expediente_id: null,
          contract_id: null,
          ticket_id: null,
          created_at: new Date('2026-06-01T09:00:00Z'),
        },
      ],
      linked: [],
      total: 2,
    });

    const result = await service.list(SUBSCRIBER_ID);

    expect(result.items.map((item) => item.kind)).toEqual(['REQUEST', 'EVENT']);
    expect(result.items[0]?.origin.type).toBe('NONE');
    expect(result.total).toBe(2);
  });

  it('con más visitas que el tope devuelve el tope, el total exacto y truncated en verdadero', async () => {
    const requests = Array.from({ length: SUBSCRIBER_UPCOMING_VISITS_LIMIT + 1 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      status: VisitRequestStatus.PENDING,
      work_type: WfmWorkType.SUPPORT,
      requested_window_start_at: null,
      address: null,
      expediente_id: null,
      contract_id: null,
      ticket_id: null,
      created_at: new Date(Date.UTC(2026, 5, 1, 0, index)),
    }));
    stubQueries({ requests, events: [], linked: [], total: 73 });

    const result = await service.list(SUBSCRIBER_ID);

    expect(result.items).toHaveLength(SUBSCRIBER_UPCOMING_VISITS_LIMIT);
    expect(result.total).toBe(73);
    expect(result.truncated).toBe(true);
  });

  it('con el total justo en el tope no marca truncated', async () => {
    stubQueries({ requests: [], events: [], linked: [], total: SUBSCRIBER_UPCOMING_VISITS_LIMIT });

    const result = await service.list(SUBSCRIBER_ID);

    expect(result.truncated).toBe(false);
  });
});
