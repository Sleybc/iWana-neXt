/**
 * El proveedor de sesión cambia el objeto `user` de la misma persona (llega el nombre, o recupera
 * la sesión en sitio): la página no puede reabrir el caso y borrar lo escrito.
 */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  SlaBreachStatus,
  TicketFieldDecision,
  TicketPriority,
  TicketRequesterType,
  TicketSource,
  TicketStatus,
  TicketSubjectType,
  TicketType,
} from '@iwana/shared';
import { assuranceApi } from '@/lib/api-client';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import { AssuranceTicketPageClient } from './AssuranceTicketPageClient';

const mockAuth: { user: { id: string; displayName?: string }; isLoading: boolean } = {
  user: { id: 'user-1' },
  isLoading: false,
};
// El hook real devuelve el mismo router entre renders; solo `mockAuth.user` cambia a propósito.
const mockRouter = { push: jest.fn() };
jest.mock('@/components/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));
jest.mock('next/navigation', () => ({
  useParams: () => ({ id: 'ticket-1' }),
  useRouter: () => mockRouter,
}));
jest.mock('@/components/access-control/permissions-context', () => {
  const permissions = { hasPermission: () => true };
  return { usePermissions: () => permissions };
});
jest.mock('@/lib/api-client', () => ({
  ApiError: class MockApiError extends Error {
    status = 500;
  },
  assuranceApi: { tickets: { get: jest.fn(), listComments: jest.fn(), listTimeline: jest.fn() } },
  usersApi: { list: jest.fn().mockResolvedValue({ data: [], meta: { nextCursor: null } }) },
}));

const getTicket = assuranceApi.tickets.get as jest.Mock;
const TICKET = {
  id: 'ticket-1',
  ticketNumber: 'TK-1',
  type: TicketType.CUSTOMER_INCIDENT,
  status: TicketStatus.OPEN,
  priority: TicketPriority.NORMAL,
  subject: 'Caso de prueba',
  description: null,
  source: TicketSource.PORTAL,
  requesterType: TicketRequesterType.SUBSCRIBER,
  subjectType: TicketSubjectType.SUBSCRIBER,
  assignedUserId: null,
  slaBreachStatus: SlaBreachStatus.OK,
  fieldDecision: TicketFieldDecision.NOT_REQUIRED,
  workOrderId: null,
  createdAt: '2026-06-24T20:13:00.000Z',
  updatedAt: '2026-06-24T20:13:00.000Z',
};

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth.user = { id: 'user-1' };
  getTicket.mockResolvedValue(TICKET);
  (assuranceApi.tickets.listComments as jest.Mock).mockResolvedValue([]);
  (assuranceApi.tickets.listTimeline as jest.Mock).mockResolvedValue([]);
});

describe('AssuranceTicketPageClient · identidad de la sesión', () => {
  it('conserva el comentario sin enviar al llegar el nombre y al recuperar la sesión', async () => {
    const { rerender } = render(<AssuranceTicketPageClient />);
    const comment = await screen.findByLabelText('Nuevo comentario');
    await userEvent.type(comment, 'Borrador sin enviar');

    mockAuth.user = { id: 'user-1', displayName: 'Persona de prueba' };
    rerender(<AssuranceTicketPageClient />);
    mockAuth.user = { id: 'user-1', displayName: 'Persona de prueba' };
    rerender(<AssuranceTicketPageClient />);

    expect(getTicket).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Nuevo comentario')).toHaveValue('Borrador sin enviar');
  });

  it('si la lectura había fallado, al recuperar la sesión vuelve a pedir el caso', async () => {
    getTicket.mockRejectedValueOnce(new Error('x'));
    const { rerender } = render(<AssuranceTicketPageClient />);
    await screen.findByText('No fue posible cargar el ticket');

    mockAuth.user = { id: 'user-1' };
    rerender(<AssuranceTicketPageClient />);

    expect(await screen.findByLabelText('Nuevo comentario')).toBeInTheDocument();
    expect(getTicket).toHaveBeenCalledTimes(2);
  });
});
