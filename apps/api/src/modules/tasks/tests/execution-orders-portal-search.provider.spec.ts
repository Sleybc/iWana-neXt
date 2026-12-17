import type { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import type { AssuranceTicketTitularReadPort } from '../../assurance/ports/assurance-ticket-titular-read.port';
import type { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import type { PortalSearchExecution } from '../../search/ports/portal-search-provider.port';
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
  const resolveTicketParties = jest.fn();
  const provider = new ExecutionOrdersPortalSearchProvider(
    {} as DataSource,
    { resolveTicketParties } as unknown as CrmSubscriberReadPort,
    { findTitularReferences } as unknown as AssuranceTicketTitularReadPort,
    { findLinks } as unknown as WfmVisitRequestTitularReadPort,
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
});
