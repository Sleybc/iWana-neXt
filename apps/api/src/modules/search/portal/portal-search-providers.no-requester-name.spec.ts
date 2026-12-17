import type { DataSource } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { ExecutionOrdersPortalSearchProvider } from '../../tasks/execution-orders-portal-search.provider';
import { TicketsPortalSearchProvider } from '../../assurance/tickets-portal-search.provider';
import type { PortalSearchExecution } from '../ports/portal-search-provider.port';

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: { getOrThrow: jest.fn() },
  runInTenantSchema: jest.fn(),
}));

const SUB = '11111111-1111-4111-8111-111111111111';
const NOMBRE = 'Cliente Secreto Prueba';

const crm = {
  resolveTicketParties: jest
    .fn()
    .mockResolvedValue([
      { type: 'SUBSCRIBER', id: SUB, state: 'AVAILABLE', displayName: NOMBRE, profile: null },
    ]),
};
const run = runInTenantSchema as jest.Mock;
const execution = (
  identifier: 'ticket_number' | 'order_number',
  value: string,
): PortalSearchExecution =>
  ({
    query: { identifiers: new Map([[identifier, value]]) },
    actor: {
      userId: 'tech-001',
      role: UserRole.TECHNICIAN,
      // D-6: solo `read_assigned`, sin las lecturas «todas».
      permissions: new Set([
        AccessPermissionKey.ASSURANCE_TICKETS_READ_ASSIGNED,
        AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
        AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED,
      ]),
    },
    limit: 10,
    budgetMs: 500,
  }) as unknown as PortalSearchExecution;

describe('búsqueda global: tickets y órdenes no devuelven el nombre del solicitante (D-6)', () => {
  let query: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    (TenantContext.getOrThrow as jest.Mock).mockReturnValue({
      tenantId: 'tenant-a',
      schemaName: 'tenant_a',
    });
    query = jest.fn();
    run.mockImplementation((_ds, _schema, work) => work({ query }));
  });

  it('ticket: solo identificadores y estado; restringido a los asignados con read_assigned', async () => {
    query.mockResolvedValueOnce(undefined).mockResolvedValueOnce([
      {
        id: 'tk-1',
        ticket_number: 'TK-20261203-001',
        pqr_cun: null,
        category: 'CUSTOMER_INCIDENT',
        status: 'OPEN',
        filed_at: new Date('2026-12-03T10:00:00Z'),
        requester_type: 'SUBSCRIBER',
        requester_ref_id: SUB,
        subject_type: null,
        subject_ref_id: null,
        matched_by: 'ticket_number',
      },
    ]);
    const provider = new TicketsPortalSearchProvider({} as DataSource, crm as never);
    const result = await provider.search(execution('ticket_number', 'TK-20261203-001'));

    expect(JSON.stringify(result)).not.toContain(NOMBRE);
    expect(Object.keys(result.items[0]!).sort()).toEqual(
      ['category', 'filedAt', 'id', 'matchedBy', 'status', 'title', 'type'].sort(),
    );
    // El cuarto parámetro es el actor: el ticket se filtra por asignación.
    expect(query.mock.calls.at(-1)![1][3]).toBe('tech-001');
  });

  it('orden: solo identificadores, estado y municipio; sin cliente', async () => {
    query.mockResolvedValueOnce(undefined).mockResolvedValueOnce([
      {
        id: 'eo-1',
        execution_order_number: 'OTE-20261203-001',
        order_type: 'INSTALLATION',
        status: 'ASSIGNED',
        scheduled_at: null,
        municipality: 'Pasto',
        subscriber_id: SUB,
        ticket_id: null,
        visit_request_id: null,
        origin_context: 'MANUAL',
        origin_ref_id: null,
      },
    ]);
    const provider = new ExecutionOrdersPortalSearchProvider(
      {} as DataSource,
      crm as never,
      { findTitularReferences: jest.fn().mockResolvedValue(new Map()) } as never,
      { findLinks: jest.fn().mockResolvedValue(new Map()) } as never,
      { findLinks: jest.fn().mockResolvedValue(new Map()) } as never,
    );
    const result = await provider.search(execution('order_number', 'OTE-20261203-001'));

    expect(JSON.stringify(result)).not.toContain(NOMBRE);
    expect(Object.keys(result.items[0]!).sort()).toEqual(
      [
        'id',
        'matchedBy',
        'municipality',
        'orderType',
        'scheduledAt',
        'status',
        'title',
        'type',
      ].sort(),
    );
    // Restringido (sin `read`): el tercer parámetro es el indicador de alcance.
    expect(query.mock.calls.at(-1)![1][2]).toBe(true);
  });
});
