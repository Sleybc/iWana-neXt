import type { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import type { AssuranceTicketTitularReadPort } from '../../assurance/ports/assurance-ticket-titular-read.port';
import type { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import type { PortalSearchExecution } from '../../search/ports/portal-search-provider.port';
import type { WfmScheduleEventTitularReadPort } from '../../wfm/ports/wfm-schedule-event-titular-read.port';
import type {
  VisitRequestTitularLinks,
  WfmVisitRequestTitularReadPort,
} from '../../wfm/ports/wfm-visit-request-titular-read.port';
import { ExecutionOrdersPortalSearchProvider } from '../execution-orders-portal-search.provider';

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: { getOrThrow: jest.fn() },
  runInTenantSchema: jest.fn(),
}));

const VISIT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TICKET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ORIGIN_TICKET = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const EXPEDIENTE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const row = (visitRequestId: string) => ({
  id: 'order-1',
  execution_order_number: 'OTE-20261130-001',
  order_type: 'INSTALLATION',
  status: 'ASSIGNED',
  scheduled_at: null,
  municipality: null,
  subscriber_id: null,
  ticket_id: null,
  visit_request_id: visitRequestId,
  schedule_event_id: null as string | null,
  origin_context: 'TICKET',
  origin_ref_id: null,
});

const links = (patch: Partial<VisitRequestTitularLinks>): VisitRequestTitularLinks => ({
  references: [],
  ticketId: null,
  originContext: 'MANUAL',
  originRef: null,
  ...patch,
});

describe('ExecutionOrdersPortalSearchProvider — enlaces de la visita (ADR-119 D5)', () => {
  const query = jest.fn();
  const findTitularReferences = jest.fn();
  const findLinks = jest.fn();
  const findEventLinks = jest.fn();
  const resolveTicketParties = jest.fn();
  const provider = new ExecutionOrdersPortalSearchProvider(
    {} as DataSource,
    { resolveTicketParties } as unknown as CrmSubscriberReadPort,
    { findTitularReferences } as unknown as AssuranceTicketTitularReadPort,
    { findLinks } as unknown as WfmVisitRequestTitularReadPort,
    { findLinks: findEventLinks } as unknown as WfmScheduleEventTitularReadPort,
  );
  const execution = {
    query: { identifiers: new Map([['order_number', 'OTE-20261130-001']]) },
    actor: {
      userId: 'user-1',
      role: UserRole.SUPPORT,
      permissions: new Set([AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ]),
    },
    limit: 10,
    budgetMs: 500,
  } as unknown as PortalSearchExecution;

  beforeEach(() => {
    jest.clearAllMocks();
    findEventLinks.mockResolvedValue(new Map());
    (TenantContext.getOrThrow as jest.Mock).mockReturnValue({
      tenantId: 'tenant-a',
      schemaName: 'tenant_a',
    });
    (runInTenantSchema as jest.Mock).mockImplementation((_ds, _schema, work) => work({ query }));
    resolveTicketParties.mockImplementation(async (references: Array<{ id: string }>) =>
      references.map((reference) => ({ ...reference, state: 'AVAILABLE' })),
    );
  });

  const serve = async (visitRequestId: string, visit: VisitRequestTitularLinks) => {
    query.mockResolvedValueOnce(undefined).mockResolvedValueOnce([row(visitRequestId)]);
    findLinks.mockResolvedValue(new Map([[VISIT, visit]]));
    return (await provider.search(execution)).total;
  };

  it('pide el ticket de la visita y el de su origen Mesa de ayuda como ids completos', async () => {
    findTitularReferences.mockResolvedValue(
      new Map([
        [TICKET, []],
        [ORIGIN_TICKET, []],
      ]),
    );
    const total = await serve(
      VISIT,
      links({
        ticketId: TICKET,
        originContext: 'ASSURANCE',
        originRef: ` ${ORIGIN_TICKET.toUpperCase()} `,
      }),
    );
    expect(findTitularReferences.mock.calls[0]![0]).toEqual([TICKET, ORIGIN_TICKET.toUpperCase()]);
    expect(total).toBe(1);
  });

  it('una visita con la clave en minúsculas y la orden en mayúsculas no pierde el ticket (fallo abierto)', async () => {
    findTitularReferences.mockResolvedValue(new Map());
    const total = await serve(VISIT.toUpperCase(), links({ ticketId: TICKET }));
    expect(findTitularReferences.mock.calls[0]![0]).toEqual([TICKET]);
    expect(total).toBe(0);
  });

  it('el expediente de origen CRM de la visita se consulta aunque la visita declare otro expediente', async () => {
    findTitularReferences.mockResolvedValue(new Map());
    await serve(
      VISIT,
      links({
        references: [{ type: 'EXPEDIENTE', id: 'other' }],
        originContext: 'CRM',
        originRef: EXPEDIENTE,
      }),
    );
    expect(resolveTicketParties.mock.calls[0]![0]).toEqual(
      expect.arrayContaining([{ type: 'EXPEDIENTE', id: EXPEDIENTE }]),
    );
  });

  describe('enlaces del evento de agenda', () => {
    const EVENT = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const EVENT_TICKET = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const serveEvent = async (events: Map<string, unknown>) => {
      query
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([{ ...row(null as never), schedule_event_id: EVENT.toUpperCase() }]);
      findEventLinks.mockResolvedValue(events);
      findTitularReferences.mockResolvedValue(new Map([[EVENT_TICKET, []]]));
      return (await provider.search(execution)).total;
    };

    it('consulta el evento por su id y suma sus referencias a las de la orden', async () => {
      const total = await serveEvent(
        new Map([
          [EVENT, { references: [{ type: 'CONTRACT', id: 'contrato-1' }], ticketId: null }],
        ]),
      );
      expect(findEventLinks.mock.calls[0]![0]).toEqual([EVENT.toUpperCase()]);
      expect(resolveTicketParties.mock.calls[0]![0]).toEqual([
        { type: 'CONTRACT', id: 'contrato-1' },
      ]);
      expect(total).toBe(1);
    });

    it('el ticket del evento se consulta como ticket de la orden', async () => {
      await serveEvent(new Map([[EVENT, { references: [], ticketId: EVENT_TICKET }]]));
      expect(findTitularReferences.mock.calls[0]![0]).toEqual([EVENT_TICKET]);
    });

    it('una orden con evento que no aparece (inexistente) no se sirve', async () => {
      expect(await serveEvent(new Map())).toBe(0);
    });

    it('un evento sin enlaces deja servida la orden', async () => {
      expect(await serveEvent(new Map([[EVENT, { references: [], ticketId: null }]]))).toBe(1);
    });
  });
});
