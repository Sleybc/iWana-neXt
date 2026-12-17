import type { ChangeEvent } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AccessPermissionKey,
  TicketFieldDecision,
  TicketPriority,
  TicketStatus,
  TicketType,
  UserRole,
} from '@iwana/shared';
import { AssuranceClient } from './AssuranceClient';
import { assuranceApi, wfmApi } from '@/lib/api-client';
import type { ListAssuranceTicketsParams } from '@/lib/api-client';
import { createAssuranceVisitRequestAndRoute } from '@/components/scheduling/visit-request-origin-orchestration';

const mockRouterPush = jest.fn();
const mockRouterReplace = jest.fn();
// Referencias estables: los hooks reales (router, auth, permisos) devuelven la misma
// identidad entre renders. Un objeto nuevo por render entra en las dependencias de
// `useTableQueryState`/`loadPage` y relanza la carga en bucle (44 llamadas a
// `tickets.list` en una sola prueba; 3 con mocks estables). Esa carga extra es la
// que dejaba sin CPU al picker en CI (run 41805430065).
const mockRouter = { push: mockRouterPush, replace: mockRouterReplace };
const mockHasPermission = jest.fn().mockReturnValue(true);
let searchParamsMock = new URLSearchParams();
const mockAuth = {
  user: { id: 'user-1', role: UserRole.ADMIN, tenantId: 'tenant-1' },
  isLoading: false,
};
const mockPermissions = { hasPermission: mockHasPermission };

jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/dashboard/assurance',
  useSearchParams: () => searchParamsMock,
}));

jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: () => mockAuth,
}));

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));

jest.mock('@/components/scheduling/visit-request-origin-orchestration', () => ({
  createAssuranceVisitRequestAndRoute: jest.fn(),
}));

jest.mock('@/lib/api-client', () => {
  const { EMPTY_LIST_META } = jest.requireActual(
    '@/lib/list-meta',
  ) as typeof import('@/lib/list-meta');
  class MockApiError extends Error {
    status: number;
    code: string;

    constructor(status: number, code: string, message: string) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.code = code;
    }
  }

  return {
    ApiError: MockApiError,
    assuranceApi: {
      tickets: {
        list: jest.fn().mockResolvedValue({
          data: [],
          total: 0,
          page: 1,
          limit: 20,
          meta: {
            ...EMPTY_LIST_META,
            mode: 'page',
            page: 1,
            limit: 20,
            total: 0,
            totalPages: 0,
            hasMore: false,
            capabilities: { randomAccess: true, sortableFields: [] },
          },
        }),
        get: jest.fn(),
        listComments: jest.fn().mockResolvedValue([]),
        listTimeline: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        assign: jest.fn(),
        requestFieldService: jest.fn(),
      },
      dashboard: {
        getSummary: jest.fn().mockResolvedValue({
          openTickets: 0,
          breachedTickets: 0,
          fieldServiceTickets: 0,
          averageResolutionMinutes: 0,
        }),
      },
      slaPolicies: {
        list: jest.fn().mockResolvedValue([]),
      },
    },
    subscribersApi: {
      list: jest.fn().mockResolvedValue({
        data: [
          {
            id: '22222222-2222-4222-8222-222222222222',
            commercialName: 'Acme Colombia',
            businessName: 'Acme Colombia SAS',
            firstName: null,
            lastName: null,
            city: 'Bogotá',
            email: null,
            documentNumber: null,
          },
        ],
        total: 1,
      }),
    },
    usersApi: {
      list: jest.fn().mockResolvedValue({
        data: [],
        meta: { ...EMPTY_LIST_META, nextCursor: null, total: 0 },
      }),
    },
    wfmApi: {
      visitRequests: {
        create: jest.fn(),
      },
    },
  };
});

jest.mock('@iwana/ui', () => {
  const actual = jest.requireActual('@iwana/ui');

  return {
    ...actual,
    Select: ({
      id,
      label,
      value,
      onChange,
      options = [],
      placeholder,
    }: {
      id?: string;
      label?: string;
      value?: string;
      onChange?: (event: ChangeEvent<HTMLSelectElement>) => void;
      options?: Array<{ value: string; label: string }>;
      placeholder?: string;
    }) => (
      <div>
        {label && <label htmlFor={id}>{label}</label>}
        <select id={id} aria-label={label} value={value} onChange={onChange}>
          <option value="">{placeholder ?? 'Selecciona'}</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
    ),
  };
});

// El picker busca con debounce de 300 ms: bajo carga de CI el 1 s por defecto de findBy no alcanza.
async function pickAcmeSubscriber(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole('option', { name: 'Acme Colombia — Bogotá' }, { timeout: 5000 }),
  );
}

const createTicketMock = jest.mocked(assuranceApi.tickets.create);
const listTicketsMock = jest.mocked(assuranceApi.tickets.list);
const getTicketMock = jest.mocked(assuranceApi.tickets.get);
const createAssuranceVisitRequestAndRouteMock = jest.mocked(createAssuranceVisitRequestAndRoute);

describe('AssuranceClient', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockHasPermission.mockReturnValue(true);
    searchParamsMock = new URLSearchParams();
    mockRouterPush.mockImplementation((href: string) => {
      searchParamsMock = new URLSearchParams(String(href).split('?')[1] ?? '');
    });
    mockRouterReplace.mockImplementation((href: string) => {
      searchParamsMock = new URLSearchParams(String(href).split('?')[1] ?? '');
    });
    Element.prototype.scrollIntoView = jest.fn();
  });

  it('creates a ticket and routes to pending visits when field service is requested later', async () => {
    const user = userEvent.setup();
    createTicketMock.mockResolvedValue({
      id: 'TK-001',
      ticketNumber: 'TK-001',
      subject: 'Sin servicio',
      priority: TicketPriority.NORMAL,
      fieldDecision: TicketFieldDecision.FIELD_SERVICE_REQUIRED,
      description: null,
    } as never);
    createAssuranceVisitRequestAndRouteMock.mockResolvedValue({
      visitRequest: { id: 'vr-001' } as never,
      href: '/dashboard/scheduling/pending-visits?selectedVisitRequestId=vr-001',
    });

    render(<AssuranceClient />);

    await user.click(await screen.findByRole('button', { name: 'Nuevo ticket' }));
    await user.type(screen.getByRole('combobox', { name: 'Suscriptor' }), 'Acme');
    await pickAcmeSubscriber(user);
    await user.type(screen.getByLabelText('Asunto'), 'Sin servicio');
    await user.selectOptions(
      screen.getByLabelText('Visita técnica'),
      TicketFieldDecision.FIELD_SERVICE_REQUIRED,
    );
    await user.selectOptions(screen.getByLabelText('Siguiente paso'), 'send-to-pending');
    await user.click(screen.getByRole('button', { name: 'Crear ticket' }));

    await waitFor(() => {
      expect(mockRouterPush).toHaveBeenCalledWith(
        '/dashboard/scheduling/pending-visits?selectedVisitRequestId=vr-001',
      );
    });
  });

  it('recarga la bandeja tras crear un ticket sin visita', async () => {
    const user = userEvent.setup();
    createTicketMock.mockResolvedValue({
      id: 'TK-002',
      ticketNumber: 'TK-002',
      subject: 'Sin visita',
      priority: TicketPriority.NORMAL,
      fieldDecision: TicketFieldDecision.NOT_REQUIRED,
      description: null,
    } as never);

    render(<AssuranceClient />);

    await user.click(await screen.findByRole('button', { name: 'Nuevo ticket' }));
    await user.type(screen.getByRole('combobox', { name: 'Suscriptor' }), 'Acme');
    await pickAcmeSubscriber(user);
    await user.type(screen.getByLabelText('Asunto'), 'Sin visita');
    await waitFor(() => expect(listTicketsMock).toHaveBeenCalled());
    const callsBeforeCreate = listTicketsMock.mock.calls.length;
    await user.click(screen.getByRole('button', { name: 'Crear ticket' }));

    expect(await screen.findByText('El ticket TK-002 fue creado.')).toBeVisible();
    await waitFor(() =>
      expect(listTicketsMock.mock.calls.length).toBeGreaterThan(callsBeforeCreate),
    );
    expect(createAssuranceVisitRequestAndRouteMock).not.toHaveBeenCalled();
  });

  describe('CUN al radicar una PQR (spec MOD10 2026-11-29 §3.1.7)', () => {
    async function submitPqr() {
      const user = userEvent.setup();
      render(<AssuranceClient />);
      await user.click(await screen.findByRole('button', { name: 'Nuevo ticket' }));
      await user.selectOptions(screen.getByLabelText('Tipo de ticket'), TicketType.PQR);
      await user.type(screen.getByRole('combobox', { name: 'Suscriptor' }), 'Acme');
      await pickAcmeSubscriber(user);
      await user.type(screen.getByLabelText('Asunto'), 'Cobro no reconocido');
      await user.click(screen.getByRole('button', { name: 'Crear ticket' }));
    }

    async function submitPqrWithVisit() {
      const user = userEvent.setup();
      render(<AssuranceClient />);
      await user.click(await screen.findByRole('button', { name: 'Nuevo ticket' }));
      await user.selectOptions(screen.getByLabelText('Tipo de ticket'), TicketType.PQR);
      await user.type(screen.getByRole('combobox', { name: 'Suscriptor' }), 'Acme');
      await pickAcmeSubscriber(user);
      await user.type(screen.getByLabelText('Asunto'), 'Cobro no reconocido');
      await user.selectOptions(
        screen.getByLabelText('Visita técnica'),
        TicketFieldDecision.FIELD_SERVICE_REQUIRED,
      );
      await user.selectOptions(screen.getByLabelText('Siguiente paso'), 'send-to-pending');
      await user.click(screen.getByRole('button', { name: 'Crear ticket' }));
      return user;
    }

    it('con visita no navega: muestra el CUN y agenda con «Continuar a agendar»', async () => {
      createTicketMock.mockResolvedValue({
        id: 'TK-PQR-3',
        ticketNumber: 'TK-PQR-3',
        type: TicketType.PQR,
        pqrCun: '0042260000000009',
        fieldDecision: TicketFieldDecision.FIELD_SERVICE_REQUIRED,
      } as never);
      createAssuranceVisitRequestAndRouteMock.mockResolvedValue({
        visitRequest: { id: 'vr-009' } as never,
        href: '/dashboard/scheduling/pending-visits?selectedVisitRequestId=vr-009',
      });

      const user = await submitPqrWithVisit();

      expect(await screen.findByText('PQR radicada con CUN 0042260000000009')).toBeVisible();
      expect(mockRouterPush).not.toHaveBeenCalledWith(expect.stringContaining('pending-visits'));
      await user.click(screen.getByRole('button', { name: 'Continuar a agendar' }));
      expect(mockRouterPush).toHaveBeenCalledWith(
        '/dashboard/scheduling/pending-visits?selectedVisitRequestId=vr-009',
      );
    });

    it('si la visita falla, cierra el formulario y entrega el CUN sin radicar otra PQR', async () => {
      createTicketMock.mockResolvedValue({
        id: 'TK-PQR-4',
        ticketNumber: 'TK-PQR-4',
        type: TicketType.PQR,
        pqrCun: '0042260000000010',
        fieldDecision: TicketFieldDecision.FIELD_SERVICE_REQUIRED,
      } as never);
      createAssuranceVisitRequestAndRouteMock.mockRejectedValue(new Error('visita no disponible'));

      await submitPqrWithVisit();

      expect(
        await screen.findByText(
          'PQR radicada con CUN 0042260000000010. No se pudo solicitar la visita: pídela desde el ticket en unos minutos.',
        ),
      ).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Crear ticket' })).not.toBeInTheDocument();
      expect(createTicketMock).toHaveBeenCalledTimes(1);
    });

    it('muestra el CUN en el mismo instante de la radicación', async () => {
      createTicketMock.mockResolvedValue({
        id: 'TK-PQR-1',
        ticketNumber: 'TK-PQR-1',
        type: TicketType.PQR,
        pqrCun: '0042260000000007',
        fieldDecision: TicketFieldDecision.NOT_REQUIRED,
      } as never);

      await submitPqr();

      const notice = await screen.findByText('PQR radicada con CUN 0042260000000007');
      expect(notice).toBeVisible();
      // Se anuncia por la región viva montada desde antes, no por un contenedor nuevo.
      expect(notice.closest('[role="status"][aria-live="polite"]')).toHaveClass('contents');
    });

    it('sin código de operador advierte que el CUN quedó pendiente', async () => {
      createTicketMock.mockResolvedValue({
        id: 'TK-PQR-2',
        ticketNumber: 'TK-PQR-2',
        type: TicketType.PQR,
        pqrCun: null,
        fieldDecision: TicketFieldDecision.NOT_REQUIRED,
      } as never);

      await submitPqr();

      expect(
        await screen.findByText(
          'PQR radicada. El CUN está pendiente porque falta el código de operador; avisa al administrador.',
        ),
      ).toBeVisible();
      expect(screen.queryByText('Operación completada')).not.toBeInTheDocument();
    });
  });

  it('does not offer WFM follow-up when the user lacks schedule management permission', async () => {
    const user = userEvent.setup();
    // Todo el acceso de la mesa de ayuda, salvo gestionar la agenda.
    mockHasPermission.mockImplementation(
      (key: string) => key !== AccessPermissionKey.WFM_SCHEDULE_MANAGE,
    );
    createTicketMock.mockResolvedValue({
      id: 'TK-002',
      ticketNumber: 'TK-002',
      subject: 'Sin servicio',
      priority: TicketPriority.NORMAL,
      fieldDecision: TicketFieldDecision.FIELD_SERVICE_REQUIRED,
      description: null,
    } as never);

    render(<AssuranceClient />);

    await user.click(await screen.findByRole('button', { name: 'Nuevo ticket' }));
    await user.type(screen.getByRole('combobox', { name: 'Suscriptor' }), 'Acme');
    await pickAcmeSubscriber(user);
    await user.type(screen.getByLabelText('Asunto'), 'Sin servicio');
    await user.selectOptions(
      screen.getByLabelText('Visita técnica'),
      TicketFieldDecision.FIELD_SERVICE_REQUIRED,
    );
    expect(screen.queryByLabelText('Siguiente paso')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Crear ticket' }));

    await waitFor(() => expect(createTicketMock).toHaveBeenCalled());
    expect(createAssuranceVisitRequestAndRouteMock).not.toHaveBeenCalled();
  });

  it('navigates to operations with assurance prefill when creating a linked task from the drawer', async () => {
    const user = userEvent.setup();
    searchParamsMock = new URLSearchParams('status=IN_PROGRESS&page=2');
    listTicketsMock.mockResolvedValue({
      data: [
        {
          id: 'ticket-123',
          ticketNumber: 'TK-123',
          subject: 'Falla intermitente',
          status: TicketStatus.IN_PROGRESS,
          priority: TicketPriority.HIGH,
          type: 'INCIDENT',
          queueName: 'SUPPORT_L2',
          assignedUserId: null,
          slaBreachStatus: 'OK',
          requesterRefId: 'req-1',
          subjectRefId: 'subj-1',
          updatedAt: '2026-07-07T18:00:00.000Z',
        },
      ],
      total: 1,
      page: 1,
      limit: 20,
    } as never);
    getTicketMock.mockResolvedValue({
      id: 'ticket-123',
      ticketNumber: 'TK-123',
      subject: 'Falla intermitente',
      status: TicketStatus.IN_PROGRESS,
      priority: TicketPriority.HIGH,
      type: 'INCIDENT',
      queueName: 'SUPPORT_L2',
      assignedUserId: null,
      slaBreachStatus: 'OK',
      requesterType: 'SUBSCRIBER',
      requesterRefId: 'req-1',
      subjectType: 'SERVICE',
      subjectRefId: 'subj-1',
      source: 'PORTAL',
      fieldDecision: TicketFieldDecision.NOT_REQUIRED,
      workOrderId: null,
      slaFirstResponseAt: null,
      slaResolveByAt: null,
      updatedAt: '2026-07-07T18:00:00.000Z',
      description: 'Ticket de prueba',
    } as never);

    render(<AssuranceClient />);

    // Bandeja §3 D: desaparece «Ver detalle»; el número (y la fila entera) abre el ticket.
    await user.click(await screen.findByRole('button', { name: 'TK-123' }));
    await user.click(await screen.findByRole('button', { name: 'Crear tarea vinculada' }));

    // URL canónica desde F2 (spec 2026-09-13 §4.2) y, desde la ola 5 (D5-3), con el destino de
    // retorno: «Cancelar» en la tarea nueva vuelve a la mesa de ayuda.
    // La última navegación es la del alta; antes hubo la del ticket abierto desde la bandeja.
    const href = new URL(mockRouterPush.mock.calls.at(-1)![0] as string, 'https://portal.test');
    expect(href.pathname).toBe('/dashboard/operations/tasks/new');
    expect(href.searchParams.get('ticketId')).toBe('ticket-123');
    expect(href.searchParams.get('fromAssurance')).toBe('1');
    // D5-3: el destino de retorno conserva el ticket abierto y los filtros y la página de la bandeja.
    const returnTo = new URL(href.searchParams.get('returnTo')!, 'https://portal.test');
    expect(returnTo.pathname).toBe('/dashboard/assurance');
    expect(returnTo.searchParams.get('ticketId')).toBe('ticket-123');
    expect(returnTo.searchParams.get('status')).toBe('IN_PROGRESS');
    expect(returnTo.searchParams.get('page')).toBe('2');
  });

  it('ADR-065: con total>20 muestra pie numerado y reemplaza la página (sin acumular)', async () => {
    const user = userEvent.setup();
    const page1 = Array.from({ length: 20 }, (_, index) => ({
      id: `ticket-${index + 1}`,
      ticketNumber: `TK-${String(index + 1).padStart(3, '0')}`,
      subject: `Asunto ${index + 1}`,
      status: TicketStatus.OPEN,
      priority: TicketPriority.NORMAL,
      type: 'INCIDENT',
      queueName: 'SUPPORT_L1',
      assignedUserId: null,
      slaBreachStatus: 'OK',
      requesterRefId: `req-${index + 1}`,
      subjectRefId: `subj-${index + 1}`,
      updatedAt: '2026-07-24T12:00:00.000Z',
    }));
    const page2 = [
      {
        id: 'ticket-21',
        ticketNumber: 'TK-021',
        subject: 'Asunto 21',
        status: TicketStatus.OPEN,
        priority: TicketPriority.NORMAL,
        type: 'INCIDENT',
        queueName: 'SUPPORT_L1',
        assignedUserId: null,
        slaBreachStatus: 'OK',
        requesterRefId: 'req-21',
        subjectRefId: 'subj-21',
        updatedAt: '2026-07-24T12:05:00.000Z',
      },
    ];

    listTicketsMock.mockImplementation(async (params?: ListAssuranceTicketsParams) => {
      const page = params?.page ?? 1;
      const data = page === 1 ? page1 : page2;
      const total = 21;
      return {
        data,
        total,
        page,
        limit: 20,
        meta: {
          nextCursor: null,
          total,
          totalIsEstimate: false,
          page,
          limit: 20,
          totalPages: 2,
          hasMore: page < 2,
          mode: 'page' as const,
          capabilities: { randomAccess: true, sortableFields: [] as string[] },
          sort: null,
        },
      } as never;
    });

    const { rerender } = render(<AssuranceClient />);

    expect(await screen.findByText('TK-001')).toBeInTheDocument();
    expect(screen.queryByText('TK-021')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    expect(screen.getAllByText(/Mostrando 1\u201320 de 21 tickets/i).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'Página siguiente' }));
    rerender(<AssuranceClient />);

    await waitFor(() => {
      expect(listTicketsMock).toHaveBeenCalledWith(expect.objectContaining({ page: 2, limit: 20 }));
    });

    expect(await screen.findByText('TK-021')).toBeInTheDocument();
    expect(screen.queryByText('TK-001')).not.toBeInTheDocument();
  });

  it('hidrata slaBreachStatus=AT_RISK desde la dirección (CA-V2-05 / I-4)', async () => {
    searchParamsMock = new URLSearchParams({ slaBreachStatus: 'AT_RISK' });

    render(<AssuranceClient />);

    await waitFor(() => {
      expect(listTicketsMock).toHaveBeenCalledWith(
        expect.objectContaining({ slaBreachStatus: 'AT_RISK' }),
      );
    });
  });
});

describe('Bandeja paso 1 (spec 2026-11-18 §3 A, B, F, G, H, I)', () => {
  const summaryMock = jest.mocked(assuranceApi.dashboard.getSummary);
  const assignMock = jest.mocked(assuranceApi.tickets.assign);
  const unassignedTicket = {
    id: 'ticket-9',
    ticketNumber: 'TK-009',
    subject: 'Sin navegación',
    status: TicketStatus.OPEN,
    priority: TicketPriority.HIGH,
    type: 'CUSTOMER_INCIDENT',
    queueName: 'NOC',
    assignedUserId: null,
    slaBreachStatus: 'OK',
    slaPolicyId: null,
    updatedAt: '2026-11-18T10:00:00.000Z',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockHasPermission.mockReturnValue(true);
    searchParamsMock = new URLSearchParams();
    mockAuth.user.role = UserRole.ADMIN;
    summaryMock.mockResolvedValue({
      openCount: 1,
      inProgressCount: 2,
      atRiskCount: 31,
      fieldServicePendingCount: 32,
      assignedCount: 3,
      resolvedTodayCount: 4,
      breachedCount: 5,
      byPriority: {},
      byType: {},
      // P2 (§3 J): las colas leen su conteo de `byWorkQueue`.
      byQueue: {},
      byWorkQueue: {
        mine: 21,
        dueSoon: 31,
        waitingCustomer: 22,
        fieldService: 32,
        unassigned: 23,
        breached: 24,
        all: 25,
      },
    } as never);
  });

  afterAll(() => {
    mockAuth.user.role = UserRole.ADMIN;
  });

  function lastListCall(): ListAssuranceTicketsParams {
    const calls = listTicketsMock.mock.calls;
    return (calls[calls.length - 1]?.[0] ?? {}) as ListAssuranceTicketsParams;
  }

  it('H: pide el listado con order=urgency por defecto', async () => {
    render(<AssuranceClient />);
    await waitFor(() => expect(listTicketsMock).toHaveBeenCalled());
    expect(lastListCall()).toEqual(expect.objectContaining({ order: 'urgency' }));
  });

  it('B/D2: quien administra entra en «Todos» sin filtro de responsable', async () => {
    render(<AssuranceClient />);
    expect(await screen.findByRole('button', { name: /^Todos/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // QA2 (test-change-reviewer): P2 ya no envía `assignedUserId`; lo que se comprueba es la cola.
    expect(lastListCall().workQueue).toBe('all');
  });

  it('D2: soporte entra en «Míos»: el listado pide sus tickets', async () => {
    mockAuth.user.role = UserRole.SUPPORT;
    // Perfil de soporte: gestiona tickets pero no las políticas de plazo (ADR-120 D7).
    mockHasPermission.mockImplementation((key: string) => key !== 'assurance.sla_policies.manage');
    render(<AssuranceClient />);
    await waitFor(() =>
      // P2 (§3 J): «Míos» es la cola del servidor, no un filtro por responsable.
      expect(listTicketsMock).toHaveBeenCalledWith(expect.objectContaining({ workQueue: 'mine' })),
    );
    expect(await screen.findByRole('button', { name: /^Míos/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('CA-4: ?status=OPEN sigue llegando a la misma lista aunque la cola por defecto sea «Míos»', async () => {
    mockAuth.user.role = UserRole.SUPPORT;
    searchParamsMock = new URLSearchParams({ status: 'OPEN' });
    render(<AssuranceClient />);
    await waitFor(() =>
      expect(listTicketsMock).toHaveBeenCalledWith(expect.objectContaining({ status: 'OPEN' })),
    );
    // QA2: enlace entrante (H10/CA-4) sin cola: no se envía `workQueue`, aunque soporte tenga «Míos».
    expect(lastListCall().workQueue).toBeUndefined();
  });

  it('CA-4: ?slaBreachStatus=AT_RISK abre la cola equivalente «Por vencer»', async () => {
    mockAuth.user.role = UserRole.SUPPORT;
    searchParamsMock = new URLSearchParams({ slaBreachStatus: 'AT_RISK' });
    render(<AssuranceClient />);
    expect(await screen.findByRole('button', { name: /^Por vencer/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // QA2: el enlace entrante marca «Por vencer» pero no reinterpreta la URL como cola (CA-4).
    expect(lastListCall()).toEqual(expect.objectContaining({ slaBreachStatus: 'AT_RISK' }));
    expect(lastListCall().workQueue).toBeUndefined();
  });

  // P2 (§3 J): cada cola escribe `queue` en la URL (antes, sus filtros de estado o plazo).
  it('CA-3: cada cola deja su cola en la URL', async () => {
    const user = userEvent.setup();
    render(<AssuranceClient />);
    await user.click(await screen.findByRole('button', { name: /^Por vencer/ }));
    expect(String(mockRouterReplace.mock.calls.at(-1)?.[0])).toContain('queue=dueSoon');
    await user.click(screen.getByRole('button', { name: /^Espera del cliente/ }));
    const href = String(mockRouterReplace.mock.calls.at(-1)?.[0]);
    expect(href).toContain('queue=waitingCustomer');
    expect(href).not.toContain('slaBreachStatus');
    await user.click(screen.getByRole('button', { name: /^Míos/ }));
    expect(String(mockRouterReplace.mock.calls.at(-1)?.[0])).toContain('queue=mine');
  });

  // P2 (§3 J) levanta D3: Sin asignar y Vencidos existen y todas las colas tienen conteo.
  it('B/J: conteo en todas las colas, con Sin asignar y Vencidos', async () => {
    render(<AssuranceClient />);
    expect(await screen.findByRole('button', { name: /^Por vencer.*31/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Visita técnica.*32/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Sin asignar.*23/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Vencidos.*24/ })).toBeInTheDocument();
  });

  it('F: el resumen queda plegado al pie y conserva sus datos', async () => {
    render(<AssuranceClient />);
    const summaryToggle = await screen.findByText('Resumen de la mesa de ayuda');
    const details = summaryToggle.closest('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details).toHaveTextContent('Resueltos hoy');
    expect(details).toHaveTextContent('Plazo de atención vencido');
  });

  it('F: el resumen sigue reservado a quien tiene assurance.dashboard.read', async () => {
    mockAuth.user.role = UserRole.TECHNICIAN;
    mockHasPermission.mockImplementation(
      (key: string) => key === AccessPermissionKey.ASSURANCE_TICKETS_READ_ASSIGNED,
    );
    render(<AssuranceClient />);
    await waitFor(() => expect(listTicketsMock).toHaveBeenCalled());
    expect(screen.queryByText('Resumen de la mesa de ayuda')).not.toBeInTheDocument();
  });

  it('A/CA-7: cabecera con el título y sin textos de desarrollo', async () => {
    render(<AssuranceClient />);
    expect(await screen.findByRole('heading', { name: 'Mesa de ayuda' })).toBeInTheDocument();
    expect(screen.queryByText(/empresa autenticada|backend|\/api\/v1|Cola operativa/)).toBeNull();
  });

  it('E9: un solo h1 «Mesa de ayuda» (PageHeader) en carga, error, vacío y datos', async () => {
    const onlyTitle = () => {
      const h1s = screen.getAllByRole('heading', { level: 1 });
      expect(h1s).toHaveLength(1);
      expect(h1s[0]).toHaveTextContent('Mesa de ayuda');
      expect(h1s[0]).toHaveClass('text-2xl');
    };
    // Carga: la lista no responde aún.
    let resolveList: (value: never) => void = () => {};
    listTicketsMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveList = resolve;
      }),
    );
    const { unmount } = render(<AssuranceClient />);
    onlyTitle();
    // Vacío.
    resolveList({
      data: [],
      total: 0,
      page: 1,
      limit: 20,
      meta: {
        nextCursor: null,
        total: 0,
        totalIsEstimate: false,
        page: 1,
        limit: 20,
        totalPages: 1,
        hasMore: false,
        mode: 'page' as const,
        capabilities: { randomAccess: true, sortableFields: [] as string[] },
        sort: null,
      },
    } as never);
    await screen.findByText('Aún no hay tickets');
    onlyTitle();
    unmount();
    // Error.
    listTicketsMock.mockRejectedValueOnce(new Error('sin conexión'));
    const errored = render(<AssuranceClient />);
    await screen.findByText('No fue posible cargar la vista');
    onlyTitle();
    errored.unmount();
    // Datos.
    listTicketsMock.mockResolvedValue({
      data: [unassignedTicket],
      total: 1,
      page: 1,
      limit: 20,
      meta: {
        nextCursor: null,
        total: 1,
        totalIsEstimate: false,
        page: 1,
        limit: 20,
        totalPages: 1,
        hasMore: false,
        mode: 'page' as const,
        capabilities: { randomAccess: true, sortableFields: [] as string[] },
        sort: null,
      },
    } as never);
    render(<AssuranceClient />);
    await screen.findByText('1 ticket');
    onlyTitle();
  });

  it('G/CA-6: «Asignarme» asigna a quien consulta y recarga la bandeja', async () => {
    const user = userEvent.setup();
    listTicketsMock.mockResolvedValue({
      data: [unassignedTicket],
      total: 1,
      page: 1,
      limit: 20,
    } as never);
    assignMock.mockResolvedValue({ ...unassignedTicket, assignedUserId: 'user-1' } as never);
    render(<AssuranceClient />);
    const assignButton = await screen.findByRole('button', { name: 'Asignarme TK-009' });
    const callsBefore = listTicketsMock.mock.calls.length;
    await user.click(assignButton);
    expect(assignMock).toHaveBeenCalledWith('ticket-9', { assignedUserId: 'user-1' });
    expect(await screen.findByText(/TK-009 quedó asignado a ti/)).toBeInTheDocument();
    await waitFor(() => expect(listTicketsMock.mock.calls.length).toBeGreaterThan(callsBefore));
  });

  it('G/D4: quien no tiene assurance.tickets.manage no ve «Asignarme»', async () => {
    mockAuth.user.role = UserRole.TECHNICIAN;
    mockHasPermission.mockImplementation(
      (key: string) => key === AccessPermissionKey.ASSURANCE_TICKETS_READ_ASSIGNED,
    );
    listTicketsMock.mockResolvedValue({
      data: [unassignedTicket],
      total: 1,
      page: 1,
      limit: 20,
    } as never);
    render(<AssuranceClient />);
    expect(await screen.findByText('TK-009')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Asignarme/ })).not.toBeInTheDocument();
  });
});

describe('Bandeja P1 · correcciones tras QA1 (bandeja)', () => {
  const summaryMock = jest.mocked(assuranceApi.dashboard.getSummary);
  const assignMock = jest.mocked(assuranceApi.tickets.assign);
  const emptyPage = {
    data: [],
    total: 0,
    page: 1,
    limit: 20,
    meta: {
      mode: 'page',
      page: 1,
      limit: 20,
      total: 0,
      totalPages: 0,
      hasMore: false,
      nextCursor: null,
      capabilities: { randomAccess: true, sortableFields: [] },
    },
  };
  const tickets = [
    {
      id: 'ticket-31',
      ticketNumber: 'TK-031',
      subject: 'Caída del enlace',
      status: TicketStatus.OPEN,
      priority: TicketPriority.HIGH,
      type: 'CUSTOMER_INCIDENT',
      queueName: 'NOC',
      assignedUserId: null,
      slaBreachStatus: 'OK',
      slaPolicyId: null,
      requesterRefId: 'REF-ALFA',
      updatedAt: '2026-11-18T10:00:00.000Z',
    },
    {
      id: 'ticket-32',
      ticketNumber: 'TK-032',
      subject: 'Lentitud',
      status: TicketStatus.OPEN,
      priority: TicketPriority.NORMAL,
      type: 'CUSTOMER_INCIDENT',
      queueName: 'NOC',
      assignedUserId: null,
      slaBreachStatus: 'OK',
      slaPolicyId: null,
      requesterRefId: 'REF-BETA',
      updatedAt: '2026-11-18T10:00:00.000Z',
    },
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    mockHasPermission.mockReturnValue(true);
    searchParamsMock = new URLSearchParams();
    mockAuth.user.role = UserRole.ADMIN;
    summaryMock.mockResolvedValue({
      openCount: 1,
      inProgressCount: 2,
      atRiskCount: 3,
      fieldServicePendingCount: 4,
      assignedCount: 5,
      resolvedTodayCount: 6,
      breachedCount: 7,
      byPriority: {},
      byType: {},
      byQueue: { NOC: 41 },
    } as never);
  });

  afterAll(() => {
    mockAuth.user.role = UserRole.ADMIN;
  });

  it('Corr. 2: soporte con «Míos» vacío ve un estado propio de la cola con salida a «Todos»', async () => {
    const user = userEvent.setup();
    mockAuth.user.role = UserRole.SUPPORT;
    // Perfil de soporte: gestiona tickets pero no las políticas de plazo (ADR-120 D7).
    mockHasPermission.mockImplementation((key: string) => key !== 'assurance.sla_policies.manage');
    listTicketsMock.mockResolvedValue(emptyPage as never);
    render(<AssuranceClient />);
    expect(await screen.findByText('No tienes tickets asignados')).toBeInTheDocument();
    expect(screen.queryByText('Aún no hay tickets')).not.toBeInTheDocument();
    expect(screen.queryByText(/Crea el primer ticket/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ver todos los tickets' }));
    expect(String(mockRouterReplace.mock.calls.at(-1)?.[0])).toContain('queue=all');
  });

  it('Corr. 5 (G): si la asignación falla se avisa el error y no se anuncia éxito', async () => {
    const user = userEvent.setup();
    listTicketsMock.mockResolvedValue({ ...emptyPage, data: tickets, total: 2 } as never);
    assignMock.mockRejectedValue(new Error('rechazo'));
    render(<AssuranceClient />);
    await user.click(await screen.findByRole('button', { name: 'Asignarme TK-031' }));
    expect(await screen.findByText('No fue posible asignarte el ticket')).toBeInTheDocument();
    expect(screen.queryByText(/quedó asignado a ti/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Asignarme TK-031' })).toBeEnabled();
  });

  // P2 (§3 K): la búsqueda ya no filtra la página en memoria; va a la URL y al servidor.
  it('Corr. 5 → K: la búsqueda por referencia va al servidor', async () => {
    const user = userEvent.setup();
    listTicketsMock.mockResolvedValue({ ...emptyPage, data: tickets, total: 2 } as never);
    render(<AssuranceClient />);
    await screen.findByText('TK-031');
    await user.type(screen.getByRole('searchbox'), 'ref-beta');
    await waitFor(() =>
      expect(String(mockRouterReplace.mock.calls.at(-1)?.[0])).toContain('search=ref-beta'),
    );
    expect(screen.getByText('TK-031')).toBeInTheDocument();
  });

  it('Corr. 5 (F): el resumen plegado muestra el conteo por área', async () => {
    render(<AssuranceClient />);
    const details = (await screen.findByText('Resumen de la mesa de ayuda')).closest(
      'details',
    ) as HTMLElement;
    expect(details).toHaveTextContent('Por área');
    expect(details).toHaveTextContent(/41/);
  });
});

describe('Soporte P2 · anterior y siguiente en el panel (spec 2026-11-20 §3 G, CA-11)', () => {
  const row = (id: string, ticketNumber: string, subject: string) => ({
    id,
    ticketNumber,
    subject,
    description: null,
    status: TicketStatus.OPEN,
    priority: TicketPriority.NORMAL,
    type: 'INCIDENT',
    queueName: 'SUPPORT_L1',
    assignedUserId: null,
    slaBreachStatus: 'OK',
    requesterRefId: 'req-1',
    subjectRefId: 'subj-1',
    createdAt: '2026-11-19T10:00:00.000Z',
    updatedAt: '2026-11-19T10:00:00.000Z',
  });
  const rows = [
    row('t-1', 'TK-201', 'Primero'),
    row('t-2', 'TK-202', 'Segundo'),
    row('t-3', 'TK-203', 'Tercero'),
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    mockHasPermission.mockReturnValue(true);
    searchParamsMock = new URLSearchParams();
    mockRouterPush.mockImplementation((href: string) => {
      searchParamsMock = new URLSearchParams(String(href).split('?')[1] ?? '');
    });
    mockRouterReplace.mockImplementation((href: string) => {
      searchParamsMock = new URLSearchParams(String(href).split('?')[1] ?? '');
    });
    Element.prototype.scrollIntoView = jest.fn();
    listTicketsMock.mockResolvedValue({ data: rows, total: 3, page: 1, limit: 20 } as never);
    getTicketMock.mockImplementation(
      async (id: string) =>
        ({
          ...rows.find((ticket) => ticket.id === id),
          requesterType: 'SUBSCRIBER',
          subjectType: 'SERVICE',
          source: 'PORTAL',
          fieldDecision: TicketFieldDecision.NOT_REQUIRED,
          workOrderId: null,
          slaFirstResponseAt: null,
          slaResolveByAt: null,
        }) as never,
    );
  });

  it('recorre la lista cargada sin cerrar el panel y desactiva los bordes', async () => {
    const user = userEvent.setup();
    render(<AssuranceClient />);
    await user.click(await screen.findByRole('button', { name: 'TK-201' }));
    const dialog = await screen.findByRole('dialog');
    const previous = screen.getByRole('button', { name: 'Ticket anterior' });
    const next = screen.getByRole('button', { name: 'Ticket siguiente' });
    expect(previous).toBeDisabled();
    expect(next).toBeEnabled();
    expect(screen.getByText('1 de 3')).toBeInTheDocument();

    await user.click(next);
    await waitFor(() => expect(getTicketMock).toHaveBeenLastCalledWith('t-2'));
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(searchParamsMock.get('ticketId')).toBe('t-2');
    expect(screen.getByText('2 de 3')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ticket siguiente' }));
    await waitFor(() => expect(getTicketMock).toHaveBeenLastCalledWith('t-3'));
    expect(screen.getByRole('button', { name: 'Ticket siguiente' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Ticket anterior' }));
    await waitFor(() => expect(getTicketMock).toHaveBeenLastCalledWith('t-2'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('respeta el ticket de la URL; si no está en la página, ambos botones quedan desactivados', async () => {
    searchParamsMock = new URLSearchParams('ticketId=t-9');
    getTicketMock.mockResolvedValue({
      ...row('t-9', 'TK-209', 'Fuera'),
      requesterType: 'SUBSCRIBER',
      source: 'PORTAL',
      fieldDecision: TicketFieldDecision.NOT_REQUIRED,
    } as never);
    render(<AssuranceClient />);
    await waitFor(() => expect(getTicketMock).toHaveBeenCalledWith('t-9'));
    expect(await screen.findByRole('button', { name: 'Ticket anterior' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Ticket siguiente' })).toBeDisabled();
  });

  it('la tabla pinta el relato bajo el asunto: descripción o extracto del primer comentario', async () => {
    listTicketsMock.mockResolvedValue({
      data: [
        { ...rows[0], description: 'Se cae cada noche' },
        { ...rows[1], firstCommentExcerpt: '<b>Llamó</b> el cliente', commentCount: 2 },
      ],
      total: 2,
      page: 1,
      limit: 20,
    } as never);
    const { container } = render(<AssuranceClient />);
    expect(await screen.findByText('Se cae cada noche')).toBeInTheDocument();
    expect(screen.getByText('<b>Llamó</b> el cliente')).toBeInTheDocument();
    expect(container.querySelector('b')).toBeNull();
    // La tabla conserva sus columnas.
    expect(screen.getAllByRole('columnheader').length).toBeGreaterThanOrEqual(5);
  });
});
