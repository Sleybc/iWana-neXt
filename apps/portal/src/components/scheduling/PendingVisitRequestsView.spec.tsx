import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  AccessPermissionKey,
  UserRole,
  VisitRequestStatus,
  WorkOrderPriority,
  WorkOrderSourceContext,
  WfmWorkType,
} from '@iwana/shared';
import { wfmPermissionsTestState } from '@/test-utils/wfm-permissions';
import { PendingVisitRequestsView } from './PendingVisitRequestsView';
import { setTestAgendaTimeZone, TEST_AGENDA_TIME_ZONE } from './agenda-zone.test-double';

jest.mock('./agenda-zone', () => require('./agenda-zone.test-double').agendaZoneDouble());

const useOperatingWindowMock = jest.fn();

jest.mock('./useOperatingWindow', () => ({
  useOperatingWindow: (...args: unknown[]) => useOperatingWindowMock(...args),
  getOperatingWindowMessage: (
    window: {
      status?: 'OPEN' | 'CLOSED';
      startTime?: string | null;
      endTime?: string | null;
      reason?: string | null;
    } | null,
  ) => {
    if (!window) {
      return null;
    }

    if (window.status === 'OPEN' && window.startTime && window.endTime) {
      return `Ventana operativa vigente: ${window.startTime} a ${window.endTime}.`;
    }

    return window.reason ?? null;
  },
}));

const useAuthMock = jest.fn();
const replaceMock = jest.fn();
let searchParamsMock = new URLSearchParams();

jest.mock('next/navigation', () => ({
  usePathname: () => '/dashboard/scheduling/pending-visits',
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { replace: replaceMock });
  })(),
  useSearchParams: () => searchParamsMock,
}));

jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: () => useAuthMock(),
}));

// Los permisos salen de las plantillas estándar según el tipo de usuario de la prueba, o del
// conjunto exacto de `wfmPermissionsTestState.override`.
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () =>
    jest
      .requireActual<typeof import('@/test-utils/wfm-permissions')>('@/test-utils/wfm-permissions')
      .wfmPermissionsContextFor(useAuthMock()?.user?.role),
}));

jest.mock('@/lib/api-client', () => {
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
        findOrCreateInstallation: jest.fn(),
      },
    },
    crmApi: {
      getExpediente: jest.fn(),
      listExpedientes: jest.fn(),
    },
    usersApi: {
      list: jest.fn(),
    },
    wfmApi: {
      eligibleAssignees: {
        list: jest.fn(),
      },
      visitRequests: {
        list: jest.fn(),
        filterOptions: jest.fn(),
        create: jest.fn(),
        updateContext: jest.fn(),
        recommend: jest.fn(),
        schedule: jest.fn(),
        cancel: jest.fn(),
      },
      events: {
        list: jest.fn(),
      },
    },
  };
});

const { assuranceApi, crmApi, usersApi, wfmApi } = jest.requireMock('@/lib/api-client') as {
  assuranceApi: {
    tickets: {
      findOrCreateInstallation: jest.Mock;
    };
  };
  crmApi: {
    getExpediente: jest.Mock;
    listExpedientes: jest.Mock;
  };
  usersApi: {
    list: jest.Mock;
  };
  wfmApi: {
    eligibleAssignees: {
      list: jest.Mock;
    };
    visitRequests: {
      list: jest.Mock;
      filterOptions: jest.Mock;
      create: jest.Mock;
      updateContext: jest.Mock;
      recommend: jest.Mock;
      schedule: jest.Mock;
      cancel: jest.Mock;
    };
    events: {
      list: jest.Mock;
    };
  };
};

function buildAuthUser(role = UserRole.ADMIN) {
  return {
    id: 'user-1',
    emailHash: 'ops@example.com',
    role,
    type: 'tenant' as const,
    tenantId: 'tenant-1',
    displayName: 'Operaciones',
    subtitle: 'Admin',
    firstName: 'Operaciones',
    lastName: 'Demo',
  };
}

function buildVisitRequest(overrides: Record<string, unknown> = {}) {
  return {
    id: 'vr-1',
    tenantId: 'tenant-1',
    status: VisitRequestStatus.READY_TO_SCHEDULE,
    originContext: WorkOrderSourceContext.CRM,
    originRef: 'EXP-001',
    originLabel: 'Oportunidad EXP-001',
    customerDisplayName: 'María Gómez',
    workType: WfmWorkType.INSTALLATION,
    priority: WorkOrderPriority.HIGH,
    title: 'Instalación GPON barrio norte',
    description: 'Cliente listo para ventana PM.',
    address: 'Cra 10 # 10 - 10',
    municipality: 'Bogotá',
    sector: 'Chapinero',
    latitude: null,
    longitude: null,
    requestedWindowStartAt: '2026-06-01T14:00:00.000Z',
    requestedWindowEndAt: '2026-06-01T18:00:00.000Z',
    organizationSiteId: '77777777-7777-4777-8777-777777777777',
    expedienteId: '550e8400-e29b-41d4-a716-446655440111',
    subscriberId: null,
    ticketId: 'TK-001',
    workOrderId: null,
    assignedEventId: null,
    scheduledStartAt: null,
    scheduledEndAt: null,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    createdAt: '2026-05-30T12:00:00.000Z',
    updatedAt: '2026-05-30T12:00:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

function buildEligibleAssignee(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tech-1',
    email: 'tecnico@demo.co',
    role: UserRole.TECHNICIAN,
    status: 'ACTIVE',
    tenantId: 'tenant-1',
    mfaEnabled: true,
    mfaRequired: false,
    isOperationalResource: true,
    emailVerified: true,
    passwordResetRequired: false,
    lastLoginAt: '2026-05-31T10:00:00.000Z',
    createdAt: '2026-05-31T10:00:00.000Z',
    updatedAt: '2026-05-31T10:00:00.000Z',
    deletedAt: null,
    firstName: 'Luisa',
    lastName: 'Campos',
    phone: null,
    jobTitle: 'Técnico GPON',
    documentType: null,
    documentNumber: null,
    avatarUrl: null,
    ...overrides,
  };
}

describe('PendingVisitRequestsView', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    wfmPermissionsTestState.override = null;
    replaceMock.mockReset();
    searchParamsMock = new URLSearchParams();
    useOperatingWindowMock.mockReturnValue({
      operatingWindow: {
        status: 'OPEN',
        source: 'COMPANY_HOURS',
        startTime: '07:00',
        endTime: '18:00',
        reason: null,
      },
      isLoadingOperatingWindow: false,
      operatingWindowError: null,
    });
    useAuthMock.mockReturnValue({ user: buildAuthUser(), isLoading: false });
    usersApi.list.mockResolvedValue({
      data: [buildEligibleAssignee()],
      meta: { total: 1, nextCursor: null },
    });
    wfmApi.eligibleAssignees.list.mockResolvedValue([buildEligibleAssignee()]);
    wfmApi.visitRequests.list.mockResolvedValue({
      items: [buildVisitRequest()],
      meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
    });
    wfmApi.visitRequests.filterOptions.mockResolvedValue({
      municipalities: [],
      sectors: [],
    });
    wfmApi.events.list.mockResolvedValue({
      data: [],
      meta: {
        nextCursor: null,
        total: 0,
        totalIsEstimate: false,
        page: 1,
        limit: 100,
        totalPages: 0,
        hasMore: false,
        mode: 'page',
        capabilities: { randomAccess: true, sortableFields: [] },
        sort: null,
      },
    });
    crmApi.getExpediente.mockResolvedValue({
      data: {
        id: '550e8400-e29b-41d4-a716-446655440111',
        fullName: 'María Gómez',
      },
    });
    crmApi.listExpedientes.mockResolvedValue({ data: [] });
  });

  it('usa asignables WFM y muestra la UI guiada por recomendaciones para roles con agenda', async () => {
    render(<PendingVisitRequestsView />);

    expect(await screen.findByText('Pendiente por agendar')).toBeInTheDocument();
    const dispatchButtons = await screen.findAllByRole('button', {
      name: 'Abrir despacho para María Gómez',
    });
    crmApi.getExpediente.mockClear();
    fireEvent.click(dispatchButtons[0]!);

    expect(await screen.findByText('Define duración y búsqueda')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Calcular recomendaciones' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'abrir la agenda detallada' })).toHaveAttribute(
      'href',
      '/dashboard/scheduling/agenda?source=pending-visits&visitRequestId=vr-1&focusDate=2026-06-01',
    );

    await waitFor(() => {
      expect(wfmApi.eligibleAssignees.list).toHaveBeenCalledTimes(1);
    });
    expect(usersApi.list).not.toHaveBeenCalled();
  });

  it('oculta la agenda detallada para SALES y muestra una salida asistida desde CRM', async () => {
    useAuthMock.mockReturnValue({ user: buildAuthUser(UserRole.SALES), isLoading: false });
    searchParamsMock = new URLSearchParams({
      expedienteId: '550e8400-e29b-41d4-a716-446655440111',
    });
    crmApi.getExpediente.mockResolvedValue({
      data: {
        id: '550e8400-e29b-41d4-a716-446655440111',
        fullName: 'María Gómez',
        status: 'LISTO_PARA_INSTALACION',
        completenessOverall: 90,
        pipelineProgress: 90,
        address: 'Cra 10 # 10 - 10',
        municipality: 'Bogotá',
        neighborhood: 'Chapinero',
        zoneType: null,
        latitude: null,
        longitude: null,
        subscriberSummary: null,
        specialAccessNotes: null,
        technicalObservations: null,
      },
      completeness: {
        overall: 90,
        installationReadiness: {
          canTransition: true,
        },
      },
      installationReadiness: {
        canTransition: true,
      },
    });
    assuranceApi.tickets.findOrCreateInstallation.mockResolvedValue({
      ticket: { id: 'TK-009' },
    });
    wfmApi.visitRequests.create.mockResolvedValue(
      buildVisitRequest({
        id: 'vr-bootstrap',
        originRef: '550e8400-e29b-41d4-a716-446655440111',
        ticketId: 'TK-009',
      }),
    );

    render(<PendingVisitRequestsView />);

    expect(await screen.findByText('Modo comercial asistido')).toBeInTheDocument();
    expect(await screen.findByText('Define duración y búsqueda')).toBeInTheDocument();
    expect(
      screen.getByText(/Tu acceso actual no incluye la agenda detallada\./i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'abrir la agenda detallada' }),
    ).not.toBeInTheDocument();
    expect(replaceMock).toHaveBeenCalledWith('/dashboard/scheduling/pending-visits');
    expect(wfmApi.visitRequests.create).toHaveBeenCalledWith(
      expect.objectContaining({
        address: 'Cra 10 # 10 - 10',
        municipality: 'Bogotá',
        sector: 'Chapinero',
      }),
    );
  });

  it('una oportunidad sin los requisitos no crea la solicitud y dice qué falta', async () => {
    searchParamsMock = new URLSearchParams({
      expedienteId: '550e8400-e29b-41d4-a716-446655440111',
    });
    crmApi.getExpediente.mockResolvedValue({
      data: { id: '550e8400-e29b-41d4-a716-446655440111', status: 'LISTO_PARA_INSTALACION' },
      completeness: {
        overall: 100,
        installationReadiness: {
          canTransition: false,
          blockingRequirements: [
            {
              sectionKey: 'address',
              sectionLabel: 'Dirección',
              fieldKey: 'municipality',
              fieldLabel: 'Municipio',
            },
          ],
        },
      },
    });

    render(<PendingVisitRequestsView />);

    expect(
      await screen.findByText('Para coordinar la visita falta: municipio.'),
    ).toBeInTheDocument();
    expect(wfmApi.visitRequests.create).not.toHaveBeenCalled();
  });

  it('B4: el modo de solo origen CRM sale de no tener `dispatch.read`, no del tipo de usuario', async () => {
    useAuthMock.mockReturnValue({ user: buildAuthUser(UserRole.ADMIN), isLoading: false });
    wfmPermissionsTestState.override = new Set([
      AccessPermissionKey.WFM_VISIT_REQUESTS_READ,
      AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE,
    ]);

    render(<PendingVisitRequestsView />);

    expect(await screen.findByText('Modo comercial asistido')).toBeInTheDocument();
    // ADR-120 D2: con `visit_requests.read` la API entrega las solicitudes CRM; `filter-options`
    // sigue exigiendo `dispatch.read` y no se pide.
    await waitFor(() => expect(wfmApi.visitRequests.list).toHaveBeenCalled());
    expect(wfmApi.visitRequests.filterOptions).not.toHaveBeenCalled();
  });

  it('B4: sin `visit_requests.manage` el flujo desde una oportunidad no crea la solicitud', async () => {
    useAuthMock.mockReturnValue({ user: buildAuthUser(UserRole.ADMIN), isLoading: false });
    wfmPermissionsTestState.override = new Set([
      AccessPermissionKey.WFM_VISIT_REQUESTS_READ,
      AccessPermissionKey.WFM_PLANNING_READ,
    ]);
    searchParamsMock = new URLSearchParams({
      expedienteId: '550e8400-e29b-41d4-a716-446655440111',
    });

    render(<PendingVisitRequestsView />);

    expect(
      await screen.findByText('Tu acceso actual no permite esta acción en la bandeja de visitas.'),
    ).toBeInTheDocument();
    expect(wfmApi.visitRequests.create).not.toHaveBeenCalled();
  });

  it('B4: sin `planning.read` no consulta los responsables elegibles', async () => {
    useAuthMock.mockReturnValue({ user: buildAuthUser(UserRole.ADMIN), isLoading: false });
    wfmPermissionsTestState.override = new Set([
      AccessPermissionKey.WFM_DISPATCH_READ,
      AccessPermissionKey.WFM_VISIT_REQUESTS_READ,
    ]);

    render(<PendingVisitRequestsView />);

    await waitFor(() => expect(wfmApi.visitRequests.list).toHaveBeenCalled());
    expect(wfmApi.eligibleAssignees.list).not.toHaveBeenCalled();
  });

  it('B4: sin `dispatch.read` ni `visit_requests.read` la bandeja queda restringida', async () => {
    useAuthMock.mockReturnValue({ user: buildAuthUser(UserRole.ADMIN), isLoading: false });
    wfmPermissionsTestState.override = new Set([AccessPermissionKey.WFM_SCHEDULE_READ]);

    render(<PendingVisitRequestsView />);

    expect(await screen.findByText('Acceso restringido')).toBeInTheDocument();
    expect(wfmApi.visitRequests.list).not.toHaveBeenCalled();
  });

  it('hidrata status=READY_TO_SCHEDULE desde la dirección (CA-V2-05 / I-2)', async () => {
    searchParamsMock = new URLSearchParams({ status: 'READY_TO_SCHEDULE' });

    render(<PendingVisitRequestsView />);

    expect(await screen.findByText('Pendiente por agendar')).toBeInTheDocument();
    await waitFor(() => {
      expect(wfmApi.visitRequests.list).toHaveBeenCalledWith(
        expect.objectContaining({ status: VisitRequestStatus.READY_TO_SCHEDULE }),
      );
    });

    const pageTitle = screen.getByRole('heading', { name: 'Visitas pendientes' });
    expect(pageTitle.parentElement?.parentElement?.querySelector('a, button')).toBeNull();
    const nav = screen.getByRole('navigation', { name: 'Vistas de programación' });
    const pendingLink = within(nav).getByRole('link', { name: 'Pendientes' });
    expect(pendingLink).toHaveAttribute('aria-current', 'page');
    expect(pendingLink.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(within(nav).getByRole('link', { name: 'Visitas sin realizar' })).toHaveAttribute(
      'href',
      '/dashboard/scheduling/unrealized-visits',
    );
    const agendaLink = within(nav).getByRole('link', { name: 'Ir a agenda' });
    expect(agendaLink).not.toHaveAttribute('aria-current');
    expect(agendaLink.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('button', { name: 'Ir a agenda' })).not.toBeInTheDocument();
    // Un `nav` de secciones por ruta (TabsNav, §3.8) solo lleva enlaces: «Actualizar» queda fuera.
    expect(within(nav).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Actualizar' }).querySelector('svg')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Limpiar filtros' })).toBeInTheDocument();

    const panelTitle = screen.getByRole('heading', { name: 'Pendiente por agendar' });
    expect(panelTitle.parentElement?.parentElement?.querySelector('button')).toBeNull();
  });

  it('status=OPEN pide scope=open sin estado, y el filtro se ve y se puede quitar', async () => {
    searchParamsMock = new URLSearchParams({ status: 'OPEN' });

    render(<PendingVisitRequestsView />);

    expect(await screen.findByText('Solo solicitudes por agendar')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /Estado/u })).toHaveTextContent('Por agendar');
    await waitFor(() =>
      expect(wfmApi.visitRequests.list).toHaveBeenCalledWith(
        expect.objectContaining({ scope: 'open' }),
      ),
    );
    expect(wfmApi.visitRequests.list.mock.calls[0]![0]).not.toHaveProperty('status');

    fireEvent.click(
      screen.getByRole('button', { name: 'Quitar filtro: Solo solicitudes por agendar' }),
    );
    await waitFor(() =>
      expect(wfmApi.visitRequests.list.mock.calls.at(-1)![0]).not.toHaveProperty('scope'),
    );
    expect(screen.queryByText('Solo solicitudes por agendar')).not.toBeInTheDocument();
    // El chip desaparece: el foco no se pierde, va al filtro de estado.
    expect(screen.getByRole('combobox', { name: /Estado/u })).toHaveFocus();
    expect(replaceMock.mock.calls.at(-1)![0]).not.toContain('status=');
  });

  it('el filtro de origen no ofrece MIGRATION: las visitas nunca tienen ese origen', async () => {
    render(<PendingVisitRequestsView />);
    fireEvent.click(await screen.findByRole('combobox', { name: /Origen/u }));
    const values = (await screen.findAllByRole('option')).map((option) => option.textContent);
    expect(values).not.toContain('Importación');
    expect(values).toContain('Oportunidades');
  });

  it('consolida sectores repetidos entre municipios antes de renderizar el selector', async () => {
    wfmApi.visitRequests.filterOptions.mockResolvedValue({
      municipalities: [],
      sectors: [
        { value: '__missing__', label: 'Sin dato', count: 1, municipality: 'Bogotá' },
        { value: '__missing__', label: 'Sin dato', count: 2, municipality: 'Soacha' },
        { value: 'Chapinero', label: 'Chapinero', count: 1, municipality: 'Bogotá' },
        { value: 'Chapinero', label: 'Chapinero', count: 3, municipality: 'Soacha' },
      ],
    });

    render(<PendingVisitRequestsView />);

    expect(await screen.findByText('Pendiente por agendar')).toBeInTheDocument();

    const options = Array.from(
      document.querySelectorAll<HTMLOptionElement>('#pending-visits-sector-filter-native option'),
    ).map((option) => ({ value: option.value, label: option.textContent }));

    expect(options).toEqual([
      { value: '', label: 'Todos' },
      { value: '__missing__', label: 'Sin sector (3)' },
      { value: 'Chapinero', label: 'Chapinero (4)' },
    ]);
  });

  it('ejecuta Cargar más, conserva la primera página y expone el estado loading', async () => {
    const firstPage = {
      items: [
        buildVisitRequest({
          id: 'vr-page-1',
          title: 'Solicitud página uno',
          customerDisplayName: 'Cliente página uno',
        }),
      ],
      meta: { total: 2, page: 1, limit: 20, totalPages: 2 },
    };
    const secondPage = {
      items: [
        buildVisitRequest({
          id: 'vr-page-2',
          title: 'Solicitud página dos',
          customerDisplayName: 'Cliente página dos',
        }),
      ],
      meta: { total: 2, page: 2, limit: 20, totalPages: 2 },
    };
    let releasePageTwo: (value: typeof secondPage) => void = () => undefined;
    const pageTwo = new Promise<typeof secondPage>((resolve) => {
      releasePageTwo = resolve;
    });

    wfmApi.visitRequests.list.mockImplementation((params?: { page?: number }) =>
      params?.page === 2 ? pageTwo : Promise.resolve(firstPage),
    );

    render(<PendingVisitRequestsView />);

    expect((await screen.findAllByText('Cliente página uno')).length).toBeGreaterThan(0);
    const loadMore = screen.getByRole('button', { name: 'Cargar más' });
    expect(loadMore).toBeEnabled();

    fireEvent.click(loadMore);
    expect(screen.getByRole('button', { name: 'Cargar más' })).toBeDisabled();
    expect(screen.getAllByText('Cliente página uno').length).toBeGreaterThan(0);

    releasePageTwo(secondPage);
    expect((await screen.findAllByText('Cliente página dos')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    expect(wfmApi.visitRequests.list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 2, limit: 20 }),
    );
  });

  it('no repite la consulta del expediente cuando este no trae el contexto que le falta a la solicitud', async () => {
    wfmApi.visitRequests.list.mockResolvedValue({
      items: [buildVisitRequest({ sector: null })],
      meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
    });
    // El expediente tampoco tiene barrio: la solicitud sigue sin sector después de hidratarla.
    // Tras 40 llamadas deja de responder para que un bucle falle por conteo y no por timeout.
    let expedienteCalls = 0;
    crmApi.getExpediente.mockImplementation(() => {
      expedienteCalls += 1;
      return expedienteCalls > 40
        ? new Promise(() => undefined)
        : Promise.resolve({
            data: {
              id: '550e8400-e29b-41d4-a716-446655440111',
              fullName: 'María Gómez',
              address: 'Cra 10 # 10 - 10',
              municipality: 'Bogotá',
              neighborhood: null,
            },
          });
    });

    render(<PendingVisitRequestsView />);
    const dispatchButtons = await screen.findAllByRole('button', {
      name: 'Abrir despacho para María Gómez',
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });

    fireEvent.click(dispatchButtons[0]!);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });

    // Una consulta por el nombre del cliente y otra por el contexto de la solicitud abierta.
    expect(expedienteCalls).toBeLessThanOrEqual(3);
  });

  it('resuelve el nombre de todas las oportunidades aunque una respuesta llegue antes que otra', async () => {
    const idA = '550e8400-e29b-41d4-a716-446655440111';
    const idB = '550e8400-e29b-41d4-a716-446655440222';
    wfmApi.visitRequests.list.mockResolvedValue({
      items: [
        buildVisitRequest({
          id: 'vr-a',
          expedienteId: idA,
          originRef: idA,
          customerDisplayName: null,
        }),
        buildVisitRequest({
          id: 'vr-b',
          expedienteId: idB,
          originRef: idB,
          customerDisplayName: null,
        }),
      ],
      meta: { total: 2, page: 1, limit: 20, totalPages: 1 },
    });
    // La primera responde de inmediato y la segunda después: su respuesta llega con la primera ya aplicada.
    crmApi.getExpediente.mockImplementation((id: string) =>
      id === idA
        ? Promise.resolve({ data: { id: idA, fullName: 'Ana Pérez' } })
        : new Promise((resolve) =>
            setTimeout(() => resolve({ data: { id: idB, fullName: 'Bruno Díaz' } }), 300),
          ),
    );

    render(<PendingVisitRequestsView />);

    expect(
      (await screen.findAllByRole('button', { name: 'Abrir despacho para Ana Pérez' }))[0],
    ).toBeInTheDocument();
    expect(
      (await screen.findAllByRole('button', { name: 'Abrir despacho para Bruno Díaz' }))[0],
    ).toBeInTheDocument();
  });

  describe('ADR-120 D2: datos del suscriptor restringidos y sede', () => {
    const OPERATE = [
      AccessPermissionKey.WFM_DISPATCH_READ,
      AccessPermissionKey.WFM_VISIT_REQUESTS_READ,
      AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE,
    ];

    async function openFirstDispatch() {
      const buttons = await screen.findAllByRole('button', { name: /Abrir despacho para/ });
      fireEvent.click(buttons[0]!);
    }

    it('dirección null sin permiso de dirección dice «Restringido por tus permisos»', async () => {
      wfmPermissionsTestState.override = new Set([
        ...OPERATE,
        AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
      ]);
      wfmApi.visitRequests.list.mockResolvedValue({
        items: [buildVisitRequest({ address: null })],
        meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
      });

      render(<PendingVisitRequestsView />);
      await openFirstDispatch();

      expect((await screen.findAllByText('Restringido por tus permisos')).length).toBeGreaterThan(
        0,
      );
      expect(screen.queryByText('Sin dirección operativa')).not.toBeInTheDocument();
    });

    it('dirección null con permiso de dirección es «sin dato», no restricción', async () => {
      wfmPermissionsTestState.override = new Set([
        ...OPERATE,
        AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
        AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_LIST,
      ]);
      wfmApi.visitRequests.list.mockResolvedValue({
        items: [buildVisitRequest({ address: null })],
        meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
      });

      render(<PendingVisitRequestsView />);
      await openFirstDispatch();

      expect(await screen.findByText('Sin dirección operativa')).toBeInTheDocument();
      expect(screen.queryByText('Restringido por tus permisos')).not.toBeInTheDocument();
    });

    it('con la dirección restringida no la envía al guardar el contexto (un null la borraría)', async () => {
      wfmPermissionsTestState.override = new Set(OPERATE);
      wfmApi.visitRequests.list.mockResolvedValue({
        items: [
          buildVisitRequest({
            originContext: WorkOrderSourceContext.MANUAL,
            customerDisplayName: null,
            address: null,
          }),
        ],
        meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
      });
      wfmApi.visitRequests.updateContext.mockResolvedValue(buildVisitRequest({ address: null }));

      render(<PendingVisitRequestsView />);
      await openFirstDispatch();
      expect(await screen.findByLabelText('Dirección operativa')).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Guardar contexto' }));

      await waitFor(() => expect(wfmApi.visitRequests.updateContext).toHaveBeenCalled());
      const payload = wfmApi.visitRequests.updateContext.mock.calls[0]?.[1];
      expect(payload).not.toHaveProperty('address');
      // B-06: siempre viaja la sede actual de la solicitud.
      expect(payload).toHaveProperty('organizationSiteId', '77777777-7777-4777-8777-777777777777');
    });

    it.each([
      [403, 'Sin el permiso sobre la sede actual', /Tu perfil no cubre la sede actual/],
      [403, 'Forbidden', /Tu acceso actual no permite guardar cambios/],
      [400, 'La sede indicada no existe o no está activa.', /no existe o está inactiva/],
    ])(
      'guardar el contexto con %s de sede muestra un mensaje claro',
      async (status, apiMessage, expected) => {
        wfmPermissionsTestState.override = new Set([
          ...OPERATE,
          AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_LIST,
        ]);
        wfmApi.visitRequests.list.mockResolvedValue({
          items: [buildVisitRequest({ originContext: WorkOrderSourceContext.MANUAL })],
          meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
        });
        const { ApiError } = jest.requireMock('@/lib/api-client') as {
          ApiError: new (status: number, code: string, message: string) => Error;
        };
        wfmApi.visitRequests.updateContext.mockRejectedValue(
          new ApiError(status, 'ERR', apiMessage),
        );

        render(<PendingVisitRequestsView />);
        await openFirstDispatch();
        fireEvent.click(await screen.findByRole('button', { name: 'Guardar contexto' }));

        expect(await screen.findByText(expected)).toBeInTheDocument();
      },
    );

    it('guardar el contexto envía la sede actual, o null si la solicitud no tiene sede', async () => {
      wfmPermissionsTestState.override = new Set([
        ...OPERATE,
        AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_LIST,
      ]);
      wfmApi.visitRequests.list.mockResolvedValue({
        items: [
          buildVisitRequest({
            originContext: WorkOrderSourceContext.MANUAL,
            organizationSiteId: null,
          }),
        ],
        meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
      });
      wfmApi.visitRequests.updateContext.mockResolvedValue(buildVisitRequest());

      render(<PendingVisitRequestsView />);
      await openFirstDispatch();
      fireEvent.click(await screen.findByRole('button', { name: 'Guardar contexto' }));

      await waitFor(() => expect(wfmApi.visitRequests.updateContext).toHaveBeenCalled());
      expect(wfmApi.visitRequests.updateContext.mock.calls[0]?.[1]).toHaveProperty(
        'organizationSiteId',
        null,
      );
    });

    it('sin correo del responsable elegible usa un texto de respaldo y no «undefined»', async () => {
      wfmPermissionsTestState.override = new Set([
        ...OPERATE,
        AccessPermissionKey.WFM_PLANNING_READ,
      ]);
      wfmApi.eligibleAssignees.list.mockResolvedValue([
        buildEligibleAssignee({ email: undefined, firstName: null, lastName: null }),
      ]);

      render(<PendingVisitRequestsView />);
      await openFirstDispatch();

      await waitFor(() => expect(wfmApi.eligibleAssignees.list).toHaveBeenCalled());
      expect(screen.queryByText(/undefined/)).not.toBeInTheDocument();
    });
  });
  // Visitas pendientes guarda con la pared de la empresa: elegir 10:00 envía las 10:00 de la
  // empresa, sin importar la zona del navegador de la prueba (Bogotá, Los Ángeles o Madrid).
  describe('agendar guarda la franja en la hora de la empresa', () => {
    afterEach(() => {
      setTestAgendaTimeZone(null);
      jest.useRealTimers();
    });

    // Cada caso: empresa, «ahora» (06:00 de la empresa), inicio de la ventana pedida (09:00 de la
    // empresa, define la fecha por defecto) y el instante que debe viajar para las 10:00.
    it.each([
      [
        'Bogotá',
        TEST_AGENDA_TIME_ZONE,
        '2026-06-01T11:00:00.000Z',
        '2026-06-02T14:00:00.000Z',
        '2026-06-02T15:00:00.000Z',
      ],
      [
        'Nueva York (14-mar-2027)',
        'America/New_York',
        '2027-03-13T11:00:00.000Z',
        '2027-03-14T13:00:00.000Z',
        '2027-03-14T14:00:00.000Z',
      ],
    ])(
      'agenda manual con la empresa en %s',
      async (_company, companyZone, now, requestedStart, expectedStart) => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date(now));
        setTestAgendaTimeZone(companyZone);
        const request = buildVisitRequest({
          expedienteId: null,
          requestedWindowStartAt: requestedStart,
          requestedWindowEndAt: new Date(
            new Date(requestedStart).getTime() + 4 * 3_600_000,
          ).toISOString(),
        });
        wfmApi.visitRequests.list.mockResolvedValue({
          items: [request],
          meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
        });
        wfmApi.visitRequests.schedule.mockResolvedValue(request);

        render(<PendingVisitRequestsView />);
        fireEvent.click(
          (await screen.findAllByRole('button', { name: /Abrir despacho para/ }))[0]!,
        );
        fireEvent.click(
          await screen.findByRole('button', { name: /Prefiero agendar manualmente/i }),
        );
        fireEvent.click(await screen.findByRole('combobox', { name: 'Técnico' }));
        fireEvent.click(await screen.findByRole('option', { name: 'Luisa Campos' }));
        fireEvent.click(screen.getByRole('button', { name: '10:00' }));
        fireEvent.click(screen.getByRole('button', { name: 'Revisar agenda manual' }));

        const dialog = await screen.findByRole('dialog', { name: /Confirmar agendamiento/i });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar agenda' }));

        await screen.findByText(/quedó agendada correctamente/);
        expect(wfmApi.visitRequests.schedule).toHaveBeenCalledTimes(1);
        expect(wfmApi.visitRequests.schedule).toHaveBeenCalledWith(
          'vr-1',
          expect.objectContaining({
            assignedUserId: 'tech-1',
            scheduledStartAt: expectedStart,
            // 2 horas: la duración por defecto de una instalación.
            scheduledEndAt: new Date(
              new Date(expectedStart).getTime() + 2 * 3_600_000,
            ).toISOString(),
          }),
        );
      },
    );

    // La franja recomendada llega del servidor como instante y se muestra y se envía tal cual: la
    // hora que ve la persona es la de la empresa (9:00), no la del navegador.
    it('la recomendación elegida se muestra en la hora de la empresa y se envía sin moverla', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-06-01T11:00:00.000Z'));
      const request = buildVisitRequest({ expedienteId: null });
      wfmApi.visitRequests.list.mockResolvedValue({
        items: [request],
        meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
      });
      wfmApi.visitRequests.updateContext.mockResolvedValue(request);
      wfmApi.visitRequests.schedule.mockResolvedValue(request);
      // 09:00 a 11:00 de Bogotá (UTC−5).
      wfmApi.visitRequests.recommend.mockResolvedValue([
        {
          technicianId: 'tech-1',
          scheduledStartAt: '2026-06-02T14:00:00.000Z',
          scheduledEndAt: '2026-06-02T16:00:00.000Z',
          score: 90,
          labels: [],
          scoreBreakdown: {
            distance: 20,
            municipality: 20,
            sector: 20,
            routeContinuity: 20,
            load: 5,
            earliest: 5,
          },
          distanceKm: null,
          nearestEventId: null,
          totalScheduledMinutes: 120,
          eventCount: 0,
        },
      ]);

      render(<PendingVisitRequestsView />);
      fireEvent.click((await screen.findAllByRole('button', { name: /Abrir despacho para/ }))[0]!);
      fireEvent.click(await screen.findByRole('button', { name: 'Calcular recomendaciones' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Confirmar franja seleccionada' }));

      const dialog = await screen.findByRole('dialog', { name: /Confirmar agendamiento/i });
      expect(dialog).toHaveTextContent(/9:00/);
      expect(dialog).not.toHaveTextContent(/6:00|7:00|10:00|15:00|14:00/);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar agenda' }));

      await screen.findByText(/quedó agendada correctamente/);
      expect(wfmApi.visitRequests.schedule).toHaveBeenCalledWith(
        'vr-1',
        expect.objectContaining({
          assignedUserId: 'tech-1',
          scheduledStartAt: '2026-06-02T14:00:00.000Z',
          scheduledEndAt: '2026-06-02T16:00:00.000Z',
        }),
      );
    });

    it('si el agendamiento falla, el motivo se ve una sola vez dentro del diálogo y se puede reintentar', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-06-01T11:00:00.000Z'));
      const conflict = 'La persona ya tiene otra visita en esa franja.';
      const { ApiError } = jest.requireMock('@/lib/api-client') as {
        ApiError: new (status: number, code: string, message: string) => Error;
      };
      const request = buildVisitRequest({
        expedienteId: null,
        requestedWindowStartAt: '2026-06-02T14:00:00.000Z',
        requestedWindowEndAt: '2026-06-02T18:00:00.000Z',
      });
      wfmApi.visitRequests.list.mockResolvedValue({
        items: [request],
        meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
      });
      wfmApi.visitRequests.schedule
        .mockRejectedValueOnce(new ApiError(409, 'SCHEDULE_CONFLICT', conflict))
        .mockResolvedValue(request);

      render(<PendingVisitRequestsView />);
      fireEvent.click((await screen.findAllByRole('button', { name: /Abrir despacho para/ }))[0]!);
      fireEvent.click(await screen.findByRole('button', { name: /Prefiero agendar manualmente/i }));
      fireEvent.click(await screen.findByRole('combobox', { name: 'Técnico' }));
      fireEvent.click(await screen.findByRole('option', { name: 'Luisa Campos' }));
      fireEvent.click(screen.getByRole('button', { name: '10:00' }));
      fireEvent.click(screen.getByRole('button', { name: 'Revisar agenda manual' }));
      const dialog = await screen.findByRole('dialog', { name: /Confirmar agendamiento/i });

      fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar agenda' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(conflict);
      expect(screen.getAllByText(conflict)).toHaveLength(1);

      fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar agenda' }));
      await screen.findByText(/quedó agendada correctamente/);
      expect(wfmApi.visitRequests.schedule).toHaveBeenCalledTimes(2);
    });
  });

  it('un 409 al cerrar el caso recarga la bandeja', async () => {
    const { ApiError } = jest.requireMock('@/lib/api-client') as {
      ApiError: new (status: number, code: string, message: string) => Error;
    };
    const message = 'La solicitud ya no está en pendientes y no se puede cancelar.';
    wfmApi.visitRequests.list.mockResolvedValue({
      items: [
        buildVisitRequest({ expedienteId: null, retryCount: 3, status: 'REQUIRES_RESCHEDULE' }),
      ],
      meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
    });
    wfmApi.visitRequests.cancel.mockRejectedValueOnce(
      new ApiError(409, 'VISIT_REQUEST_NOT_PENDING', message),
    );

    render(<PendingVisitRequestsView />);
    fireEvent.click((await screen.findAllByRole('button', { name: /Decidir/ }))[0]!);
    fireEvent.click(await screen.findByLabelText(/Cerrar el caso/i));
    fireEvent.change(screen.getByLabelText('Motivo del cierre'), {
      target: { value: 'El cliente desistió' },
    });
    wfmApi.visitRequests.list.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar decisión' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    await waitFor(() => expect(wfmApi.visitRequests.list).toHaveBeenCalled());
  });

  describe('identidad de la sesión', () => {
    const session = () => ({ user: buildAuthUser(), isLoading: false });

    it('conserva el contexto sin guardar al llegar el nombre y al recuperar la sesión', async () => {
      const { rerender } = render(<PendingVisitRequestsView />);
      fireEvent.click((await screen.findAllByRole('button', { name: /Abrir despacho para/ }))[0]!);
      fireEvent.click(await screen.findByRole('button', { name: /Ajustes de contexto/ }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Dirección operativa' }), {
        target: { value: 'Calle sin guardar' },
      });

      for (let i = 0; i < 2; i += 1) {
        useAuthMock.mockReturnValue(session());
        rerender(<PendingVisitRequestsView />);
      }
      await act(async () => undefined);

      expect(wfmApi.visitRequests.list).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('textbox', { name: 'Dirección operativa' })).toHaveValue(
        'Calle sin guardar',
      );
    });

    it('si la bandeja había fallado, al recuperar la sesión vuelve a pedir', async () => {
      wfmApi.visitRequests.list.mockRejectedValueOnce(new Error('x'));
      const { rerender } = render(<PendingVisitRequestsView />);
      await waitFor(() => expect(wfmApi.visitRequests.list).toHaveBeenCalledTimes(1));
      await act(async () => undefined);

      useAuthMock.mockReturnValue(session());
      rerender(<PendingVisitRequestsView />);

      expect(
        (await screen.findAllByRole('button', { name: /Abrir despacho para/ })).length,
      ).toBeGreaterThan(0);
      expect(wfmApi.visitRequests.list).toHaveBeenCalledTimes(2);
    });
  });
});
