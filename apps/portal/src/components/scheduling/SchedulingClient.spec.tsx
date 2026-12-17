import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import {
  AccessPermissionKey,
  ScheduleEventStatus,
  UserRole,
  VisitRequestStatus,
  WfmWorkType,
  WorkOrderPriority,
  WorkOrderSourceContext,
  zonedInstant,
} from '@iwana/shared';
import { wfmPermissionsTestState } from '@/test-utils/wfm-permissions';
import { SchedulingClient } from './SchedulingClient';
import { ApiError, assuranceApi, crmApi, tasksApi, wfmApi } from '@/lib/api-client';
import { todayKey } from '@/lib/agenda-time';
import { PENDING_VISIT_DRAG_MIME, serializePendingVisitDragPayload } from './daily-schedule-draft';
import { setTestAgendaTimeZone, TEST_AGENDA_TIME_ZONE } from './agenda-zone.test-double';

jest.mock('./agenda-zone', () => require('./agenda-zone.test-double').agendaZoneDouble());

// 06:00 del 23-jun-2026 en Bogotá (UTC−5): un instante con Z no cambia con la zona de Jest.
const SYSTEM_TIME_0600_BOGOTA = new Date('2026-06-23T11:00:00.000Z');

const useAuthMock = jest.fn();
const replaceMock = jest.fn();
const pushMock = jest.fn();
const useOperatingWindowMock = jest.fn();
const useWeekWindowsMock = jest.fn((..._args: unknown[]) => ({}));
const useDailyWindowMock = jest.fn((..._args: unknown[]) => undefined);
const useClosuresMock = jest.fn((..._args: unknown[]) => ({ closures: {}, failed: false }));
let searchParamsMock = new URLSearchParams();
let pathnameMock = '/dashboard/scheduling/agenda';
const TECHNICIAN_ID = '11111111-1111-4111-8111-111111111111';

jest.mock('./useOperatingWindow', () => ({
  useOperatingWindow: (...args: unknown[]) => useOperatingWindowMock(...args),
  useOperatingWindowsByDate: (...args: unknown[]) => useWeekWindowsMock(...args),
  // El rango es la función real; la lectura se prueba en `useOperatingWindow.closures.spec.tsx`.
  calendarClosuresRange: jest.requireActual('./useOperatingWindow').calendarClosuresRange,
  useCalendarClosures: (...args: unknown[]) => useClosuresMock(...args),
  useDailyDisplayOperatingWindow: (...args: unknown[]) => {
    useDailyWindowMock(...args);
    return {
      operatingWindow: {
        status: 'OPEN',
        source: 'COMPANY_HOURS',
        startTime: '08:00',
        endTime: '18:00',
        reason: null,
      },
      isLoadingOperatingWindow: false,
      operatingWindowError: null,
    };
  },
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

// Los conteos del encabezado (§3 H) se prueban en scheduling-pending-counts.spec.ts; aquí se
// aíslan para no alterar los conteos de llamadas a los listados que verifican estas pruebas.
const usePendingCountsMock = jest.fn<{ toSchedule: number | null; unrealized: number | null }, []>(
  () => ({ toSchedule: null, unrealized: null }),
);
jest.mock('./scheduling-pending-counts', () => ({
  ...jest.requireActual('./scheduling-pending-counts'),
  useSchedulingPendingCounts: () => usePendingCountsMock(),
}));

jest.mock('next/navigation', () => ({
  usePathname: () => pathnameMock,
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { replace: replaceMock, push: pushMock });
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
    details?: unknown;

    constructor(status: number, code: string, message: string, details?: unknown) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.code = code;
      this.details = details;
    }
  }

  return {
    ApiError: MockApiError,
    assuranceApi: {
      tickets: {
        findOrCreateInstallation: jest.fn(),
        linkWorkOrder: jest.fn(),
      },
    },
    crmApi: {
      getExpediente: jest.fn(),
      linkInstallationOperationalRefs: jest.fn(),
      transitionExpedienteStatus: jest.fn(),
    },
    tasksApi: {
      create: jest.fn(),
      linkScheduleEvent: jest.fn(),
      linkWorkOrder: jest.fn(),
      executionOrders: {
        get: jest.fn(),
      },
    },
    wfmApi: {
      visitRequests: {
        list: jest.fn(),
        get: jest.fn(),
        updateContext: jest.fn(),
        recommend: jest.fn(),
        schedule: jest.fn(),
      },
      events: {
        list: jest.fn(),
        get: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        transitionStatus: jest.fn(),
        reschedule: jest.fn(),
        moveToPending: jest.fn(),
        remove: jest.fn(),
      },
      recommendations: {
        create: jest.fn(),
      },
      workOrders: {
        list: jest.fn(),
        get: jest.fn(),
        transitionStatus: jest.fn(),
      },
      dashboard: {
        getSummary: jest.fn(),
      },
      eligibleAssignees: {
        list: jest.fn(),
      },
      technicians: {
        listAvailability: jest.fn(),
        createAvailability: jest.fn(),
      },
      calendarClosures: { list: jest.fn() },
    },
  };
});

const tasksApiMock = tasksApi as unknown as {
  create: jest.Mock;
  linkScheduleEvent: jest.Mock;
  linkWorkOrder: jest.Mock;
  executionOrders: {
    get: jest.Mock;
  };
};

const crmApiMock = crmApi as unknown as { getExpediente: jest.Mock };

const assuranceApiMock = assuranceApi as unknown as {
  tickets: { findOrCreateInstallation: jest.Mock };
};

const wfmApiMock = wfmApi as unknown as {
  visitRequests: {
    list: jest.Mock;
    get: jest.Mock;
    updateContext: jest.Mock;
    recommend: jest.Mock;
    schedule: jest.Mock;
  };
  events: {
    list: jest.Mock;
    get: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
    transitionStatus: jest.Mock;
    reschedule: jest.Mock;
    moveToPending: jest.Mock;
    remove: jest.Mock;
  };
  recommendations: {
    create: jest.Mock;
  };
  workOrders: {
    list: jest.Mock;
    get: jest.Mock;
    transitionStatus: jest.Mock;
  };
  dashboard: {
    getSummary: jest.Mock;
  };
  eligibleAssignees: {
    list: jest.Mock;
  };
  technicians: {
    listAvailability: jest.Mock;
    createAvailability: jest.Mock;
  };
  calendarClosures: { list: jest.Mock };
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

function buildTechnician() {
  return {
    id: TECHNICIAN_ID,
    email: 'tecnico@demo.co',
    role: UserRole.TECHNICIAN,
    status: 'ACTIVE',
    tenantId: 'tenant-1',
    mfaEnabled: true,
    mfaRequired: false,
    isOperationalResource: true,
    emailVerified: true,
    passwordResetRequired: false,
    lastLoginAt: null,
    createdAt: '2026-05-01T00:00:00.000Z',
    updatedAt: '2026-05-01T00:00:00.000Z',
    deletedAt: null,
    firstName: 'Luisa',
    lastName: 'Campos',
    phone: null,
    jobTitle: 'Técnica de campo',
    documentType: null,
    documentNumber: null,
    avatarUrl: null,
  };
}

function buildEvent() {
  return {
    id: 'evt-1',
    tenantId: 'tenant-1',
    workOrderId: null,
    type: WfmWorkType.INSTALLATION,
    status: ScheduleEventStatus.SCHEDULED,
    title: 'Instalación GPON barrio norte',
    description: 'Coordinar ventana con cliente.',
    scheduledStartAt: '2026-05-07T13:00:00.000Z',
    scheduledEndAt: '2026-05-07T15:00:00.000Z',
    assignedUserId: TECHNICIAN_ID,
    assignedTeamId: null,
    address: 'Cra 10 # 10 - 10',
    municipality: 'Bogotá',
    latitude: null,
    longitude: null,
    expedienteId: null,
    subscriberId: null,
    ticketId: 'TK-001',
    contractId: null,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    createdAt: '2026-05-06T00:00:00.000Z',
    updatedAt: '2026-05-06T00:00:00.000Z',
    deletedAt: null,
  };
}

// Hora de la empresa (Bogotá), no la del navegador: con Jest en otra zona el «hoy» de la agenda
// y el de la prueba serían días distintos.
function buildEventForVisibleDay(index: number, dayKey = todayKey(TEST_AGENDA_TIME_ZONE)) {
  const hour = String(7 + (index % 10)).padStart(2, '0');
  const scheduledStartAt = zonedInstant(
    dayKey,
    `${hour}:${(index % 2) * 30 === 0 ? '00' : '30'}`,
    TEST_AGENDA_TIME_ZONE,
  );
  const scheduledEndAt = new Date(scheduledStartAt.getTime() + 45 * 60 * 1000);

  return {
    ...buildEvent(),
    id: `evt-${index}`,
    title: `Instalación ${index}`,
    scheduledStartAt: scheduledStartAt.toISOString(),
    scheduledEndAt: scheduledEndAt.toISOString(),
  };
}

function buildHighDensityVisibleDayEvents(count = 20) {
  return Array.from({ length: count }, (_value, index) => buildEventForVisibleDay(index + 1));
}

function buildPendingVisitRequest() {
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
  };
}

describe('SchedulingClient', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    wfmPermissionsTestState.override = null;
    useClosuresMock.mockImplementation(() => ({ closures: {}, failed: false }));
    replaceMock.mockReset();
    pushMock.mockReset();
    usePendingCountsMock.mockReturnValue({ toSchedule: null, unrealized: null });
    searchParamsMock = new URLSearchParams();
    pathnameMock = '/dashboard/scheduling/agenda';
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
    useAuthMock.mockReturnValue({
      user: buildAuthUser(),
      isLoading: false,
    });
    wfmApiMock.eligibleAssignees.list.mockResolvedValue([buildTechnician()]);
    wfmApiMock.dashboard.getSummary.mockResolvedValue({
      todayCount: 1,
      overdueCount: 0,
      upcomingCount: 3,
      activeCount: 1,
      enRouteCount: 0,
      atRiskCount: 0,
      pendingInbox: {
        totalOpen: 1,
        readyToScheduleCount: 1,
        needsContextCount: 0,
        overdueSlaCount: 0,
        highPriorityOpenCount: 1,
      },
      alerts: [],
      technicianLoad: [{ assignedUserId: TECHNICIAN_ID, todayCount: 1 }],
    });
    wfmApiMock.technicians.listAvailability.mockResolvedValue({
      data: [],
      meta: {
        nextCursor: null,
        total: 0,
        totalIsEstimate: false,
        page: 1,
        limit: 20,
        totalPages: 0,
        hasMore: false,
        mode: 'page',
        capabilities: { randomAccess: true, sortableFields: [] },
        sort: null,
      },
    });
    wfmApiMock.workOrders.list.mockResolvedValue({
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
    wfmApiMock.events.list.mockResolvedValue({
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
    wfmApiMock.events.get.mockResolvedValue(buildEvent());
    wfmApiMock.visitRequests.list.mockResolvedValue({
      items: [],
      meta: { total: 0, page: 1, limit: 5, totalPages: 1 },
    });
    wfmApiMock.visitRequests.get.mockResolvedValue(buildPendingVisitRequest());
    wfmApiMock.visitRequests.recommend.mockResolvedValue([]);
    wfmApiMock.recommendations.create.mockResolvedValue([]);
  });

  it('muestra estado de carga mientras resuelve la sesión del portal', () => {
    useAuthMock.mockReturnValue({ user: null, isLoading: true });

    render(<SchedulingClient surface="agenda" />);

    expect(screen.getByText('Agenda')).toBeInTheDocument();
    expect(screen.getByText(/Cargando la agenda operativa/i)).toBeInTheDocument();
  });

  it('renderiza error bloqueante cuando falla la carga principal de eventos', async () => {
    wfmApiMock.events.list.mockRejectedValue(new ApiError(503, 'UNAVAILABLE', 'Servicio caído'));

    render(<SchedulingClient surface="agenda" />);

    await waitFor(() => {
      expect(screen.getByText('No fue posible cargar la programación')).toBeInTheDocument();
    });

    expect(screen.getByText('Servicio caído')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar carga' })).toBeInTheDocument();
  });

  it('carga la agenda una sola vez y no la repite sin una acción del usuario', async () => {
    render(<SchedulingClient surface="agenda" />);

    await waitFor(() => expect(wfmApiMock.events.list).toHaveBeenCalled());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
    });

    expect(wfmApiMock.events.list).toHaveBeenCalledTimes(1);
    expect(wfmApiMock.eligibleAssignees.list).toHaveBeenCalledTimes(1);
  });

  it('muestra estado vacío cuando no hay eventos en la lista del rango', async () => {
    render(<SchedulingClient surface="agenda" />);

    fireEvent.click(await screen.findByRole('radio', { name: 'Lista' }));

    expect(await screen.findByText('Sin eventos en el rango')).toBeInTheDocument();
  });

  it('arranca en día y separa vistas operativas de analíticas en el toolbar', async () => {
    render(<SchedulingClient surface="agenda" />);

    expect(await screen.findByRole('radio', { name: 'Día' })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // El toolbar consolida las vistas en un único grupo "Vista de agenda":
    // las operativas (Día, Lista) van primero y las analíticas (Semana, Mes) después.
    expect(screen.queryByRole('group', { name: 'Vistas operativas' })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Vistas analíticas' })).not.toBeInTheDocument();
    const agendaViews = screen.getByRole('radiogroup', { name: 'Vista de agenda' });
    const viewLabels = within(agendaViews)
      .getAllByRole('radio')
      .map((button) => button.textContent?.trim());
    expect(viewLabels).toEqual(['Día', 'Semana', 'Mes', 'Lista']);
    expect(within(agendaViews).getByRole('radio', { name: 'Día' })).toBeInTheDocument();
    expect(within(agendaViews).getByRole('radio', { name: 'Lista' })).toBeInTheDocument();
    expect(within(agendaViews).getByRole('radio', { name: 'Semana' })).toBeInTheDocument();
    expect(within(agendaViews).getByRole('radio', { name: 'Mes' })).toBeInTheDocument();
  });

  it('un enlace con ?view=list bajo md muestra la lista por día, sin tabla de Lista ni rejilla ni conmutador (§3.41.14)', async () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      }),
    });
    searchParamsMock = new URLSearchParams({ view: 'list' });
    try {
      wfmApiMock.events.list.mockResolvedValue({
        data: buildHighDensityVisibleDayEvents(),
        meta: {
          nextCursor: null,
          total: 20,
          totalIsEstimate: false,
          page: 1,
          limit: 100,
          totalPages: 1,
          hasMore: false,
          mode: 'page',
          capabilities: { randomAccess: true, sortableFields: [] },
          sort: null,
        },
      });
      render(<SchedulingClient surface="agenda" />);

      expect(await screen.findByRole('list', { name: 'Agenda por día' })).toBeInTheDocument();
      expect(screen.queryByRole('grid')).not.toBeInTheDocument();
      // La «Lista» de escritorio es una tabla; bajo md no se monta.
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
      // El conmutador de vistas se oculta bajo md (clase `hidden md:block` en su contenedor).
      const switcher = screen.getByRole('radiogroup', { name: 'Vista de agenda', hidden: true });
      expect(switcher.closest('.hidden.md\\:block')).not.toBeNull();
    } finally {
      Reflect.deleteProperty(window, 'matchMedia');
    }
  });

  it('mantiene la vista elegida manualmente aunque el día tenga alta densidad', async () => {
    wfmApiMock.events.list.mockResolvedValue({
      data: buildHighDensityVisibleDayEvents(),
      meta: {
        nextCursor: null,
        total: 20,
        totalIsEstimate: false,
        page: 1,
        limit: 100,
        totalPages: 1,
        hasMore: false,
        mode: 'page',
        capabilities: { randomAccess: true, sortableFields: [] },
        sort: null,
      },
    });

    render(<SchedulingClient surface="agenda" />);

    fireEvent.click(await screen.findByRole('radio', { name: 'Semana' }));

    await waitFor(() => {
      expect(screen.getByRole('radio', { name: 'Semana' })).toHaveAttribute('aria-checked', 'true');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));

    await waitFor(() => {
      expect(screen.getByRole('radio', { name: 'Semana' })).toHaveAttribute('aria-checked', 'true');
    });
  });

  it('con 22 eventos en el día, Día no muestra «Jornada de alto volumen» ni Lista «Superficie recomendada activa» (v2.45)', async () => {
    wfmApiMock.events.list.mockResolvedValue({
      data: buildHighDensityVisibleDayEvents(22),
      meta: {
        nextCursor: null,
        total: 22,
        totalIsEstimate: false,
        page: 1,
        limit: 100,
        totalPages: 1,
        hasMore: false,
        mode: 'page',
        capabilities: { randomAccess: true, sortableFields: [] },
        sort: null,
      },
    });

    render(<SchedulingClient surface="agenda" />);

    // Día ya cargó los 22 eventos del día (el subtítulo los cuenta) y no hay aviso de alto volumen.
    expect(await screen.findByText('Despacho diario')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getAllByText(/22 eventos/).length).toBeGreaterThan(0);
    });
    expect(screen.queryByText('Jornada de alto volumen')).not.toBeInTheDocument();
    expect(screen.queryByText(/Lista queda recomendada/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'Lista' }));
    await waitFor(() => {
      expect(screen.getByRole('radio', { name: 'Lista' })).toHaveAttribute('aria-checked', 'true');
    });
    expect(screen.getAllByText(/22 eventos/).length).toBeGreaterThan(0);
    expect(screen.queryByText('Superficie recomendada activa')).not.toBeInTheDocument();
    expect(screen.queryByText(/superficie recomendada para jornadas/)).not.toBeInTheDocument();
  });

  it('mantiene disponible el CTA de tarea rápida sobre la jornada diaria', async () => {
    render(<SchedulingClient surface="agenda" />);

    expect(
      await screen.findByRole('gridcell', { name: /^Luisa Campos, 07:00/ }),
    ).toBeInTheDocument();
  });

  it('abre el mismo wizard desde quick create con valores de franja precargados', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(SYSTEM_TIME_0600_BOGOTA);

    try {
      render(<SchedulingClient surface="agenda" />);

      fireEvent.click(await screen.findByRole('gridcell', { name: /^Luisa Campos, 07:00/ }));

      expect(await screen.findByText('Crear tarea con agenda sugerida')).toBeInTheDocument();
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText(/Paso 1 de 2/)).toBeInTheDocument();
      // F5: el responsable es un combobox typeahead; el valor precargado
      // muestra la etiqueta del técnico de la franja.
      expect(within(dialog).getByRole('combobox', { name: 'Responsable' })).toHaveValue(
        'Luisa Campos',
      );

      fireEvent.change(within(dialog).getByLabelText('Título'), {
        target: { value: 'Visita rapida centro' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar' }));

      await waitFor(() => {
        expect(within(dialog).getByText(/Paso 2 de 2/)).toBeInTheDocument();
      });
      expect(within(dialog).getByText('Agenda - Tipo de Trabajo')).toBeInTheDocument();
      expect(within(dialog).getByRole('combobox', { name: 'Hora de llegada' })).toHaveTextContent(
        '07:00',
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('ante un 409 de llave con otro cuerpo muestra que la tarea ya existe y no crea otra', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(SYSTEM_TIME_0600_BOGOTA);
    // jsdom no trae crypto.randomUUID; la llave del envío lo necesita.
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      configurable: true,
      value: () => '00000000-0000-4000-8000-000000000001',
    });
    tasksApiMock.create.mockRejectedValue(
      new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reutilizada con otro cuerpo'),
    );

    try {
      render(<SchedulingClient surface="agenda" />);
      fireEvent.click(await screen.findByRole('gridcell', { name: /^Luisa Campos, 07:00/ }));
      await screen.findByText('Crear tarea con agenda sugerida');
      const dialog = screen.getByRole('dialog');

      fireEvent.change(within(dialog).getByLabelText('Título'), {
        target: { value: 'Visita rapida centro' },
      });
      fireEvent.change(within(dialog).getByLabelText('Destinatario'), {
        target: { value: 'operations-area' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar' }));
      await within(dialog).findByText(/Paso 2 de 2/);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Crear tarea y agenda' }));

      expect(
        await within(dialog).findByText(
          'La tarea ya se creó en un intento anterior y no se creará otra. Revísala en Tareas.',
        ),
      ).toBeInTheDocument();
      expect(tasksApiMock.create).toHaveBeenCalledTimes(1);
      expect(tasksApiMock.linkScheduleEvent).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(globalThis.crypto, 'randomUUID');
      jest.useRealTimers();
    }
  });

  // La celda de las 07:00 es la de la pared de la empresa; el navegador de Jest (Bogotá, Los Ángeles,
  // Madrid) no entra. Nueva York el 14-mar-2027 es el día del cambio de horario (UTC−5 → UTC−4).
  it.each([
    ['Bogotá', TEST_AGENDA_TIME_ZONE, '2026-06-23T11:00:00.000Z', '2026-06-23T12:00:00.000Z'],
    [
      'Nueva York (14-mar-2027)',
      'America/New_York',
      '2027-03-14T10:00:00.000Z',
      '2027-03-14T11:00:00.000Z',
    ],
  ])(
    'alta rápida: la celda de las 07:00 de la empresa en %s guarda la tarea con agenda en su hora',
    async (_company, companyZone, now, expectedStart) => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date(now));
      setTestAgendaTimeZone(companyZone);
      Object.defineProperty(globalThis.crypto, 'randomUUID', {
        configurable: true,
        value: () => '00000000-0000-4000-8000-000000000002',
      });
      tasksApiMock.create.mockResolvedValue({ id: 'task-001', taskNumber: 'TAR-001' });
      tasksApiMock.linkScheduleEvent.mockResolvedValue({});
      wfmApiMock.events.create.mockResolvedValue({ ...buildEvent(), id: 'evt-new' });

      try {
        render(<SchedulingClient surface="agenda" />);
        fireEvent.click(
          await screen.findByRole('gridcell', {
            name: /^Luisa Campos, 07:00/,
          }),
        );
        await screen.findByText('Crear tarea con agenda sugerida');
        const dialog = screen.getByRole('dialog');
        fireEvent.change(within(dialog).getByLabelText('Título'), {
          target: { value: 'Visita rapida centro' },
        });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar' }));
        await within(dialog).findByText(/Paso 2 de 2/);
        fireEvent.click(within(dialog).getByRole('button', { name: 'Crear tarea y agenda' }));

        await screen.findByText(/quedó creada con la agenda/);
        expect(wfmApiMock.events.create).toHaveBeenCalledTimes(1);
        expect(wfmApiMock.events.create).toHaveBeenCalledWith(
          expect.objectContaining({
            scheduledStartAt: expectedStart,
            // Una hora de duración: la de la franja de la celda.
            scheduledEndAt: new Date(new Date(expectedStart).getTime() + 3_600_000).toISOString(),
          }),
        );
      } finally {
        setTestAgendaTimeZone(null);
        Reflect.deleteProperty(globalThis.crypto, 'randomUUID');
        jest.useRealTimers();
      }
    },
  );

  it('abre la jornada diaria desde una celda del mes para conservar el contexto operativo', async () => {
    render(<SchedulingClient surface="agenda" />);

    fireEvent.click(await screen.findByRole('radio', { name: 'Mes' }));
    const [firstOpenDayButton] = await screen.findAllByRole('button', { name: /Abrir día/i });

    expect(firstOpenDayButton).toBeDefined();
    fireEvent.click(firstOpenDayButton as HTMLElement);

    await waitFor(() => {
      expect(screen.getByRole('radio', { name: 'Día' })).toHaveAttribute('aria-checked', 'true');
    });
  });

  it('no muestra la sección de carga por recurso en la agenda principal', async () => {
    wfmApiMock.events.list.mockResolvedValue({
      data: [buildEvent()],
      meta: {
        nextCursor: null,
        total: 1,
        totalIsEstimate: false,
        page: 1,
        limit: 100,
        totalPages: 1,
        hasMore: false,
        mode: 'page',
        capabilities: { randomAccess: true, sortableFields: [] },
        sort: null,
      },
    });

    render(<SchedulingClient surface="agenda" />);

    await waitFor(() => {
      expect(wfmApiMock.events.list).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText('Carga por recurso')).not.toBeInTheDocument();
    expect(screen.queryByText('Capacidad operativa')).not.toBeInTheDocument();
  });

  it('el enlace entrante de CRM con `type` no filtra los eventos por tipo de trabajo', async () => {
    searchParamsMock = new URLSearchParams('open=create&type=INSTALLATION&expedienteId=x');
    wfmApiMock.events.list.mockResolvedValue({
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

    render(<SchedulingClient surface="agenda" />);

    await waitFor(() => {
      expect(wfmApiMock.events.list).toHaveBeenCalled();
    });
    wfmApiMock.events.list.mock.calls.forEach(([args]) => {
      expect((args as { type?: string }).type ?? '').toBe('');
    });
  });

  it('mapea tipo, estado y técnico al renderizar eventos cargados', async () => {
    wfmApiMock.events.list.mockResolvedValue({
      data: [buildEvent()],
      meta: {
        nextCursor: null,
        total: 1,
        totalIsEstimate: false,
        page: 1,
        limit: 100,
        totalPages: 1,
        hasMore: false,
        mode: 'page',
        capabilities: { randomAccess: true, sortableFields: [] },
        sort: null,
      },
    });

    render(<SchedulingClient surface="agenda" />);

    await waitFor(() => {
      expect(wfmApiMock.events.list).toHaveBeenCalled();
    });
    // H-FE-ENVELOPE-OLA7: page/limit + unwrap .data (no Array.isArray sobre envelope)
    expect(wfmApiMock.events.list.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ page: 1, limit: 100 }),
    );
    expect(wfmApiMock.workOrders.list.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ page: 1, limit: 100 }),
    );

    fireEvent.click(await screen.findByRole('radio', { name: 'Lista' }));

    expect(await screen.findByText('Instalación GPON barrio norte')).toBeInTheDocument();
    expect((await screen.findAllByText('Instalación')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Programado').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Luisa Campos').length).toBeGreaterThan(0);
    expect(wfmApiMock.eligibleAssignees.list.mock.calls.length).toBeGreaterThan(0);
  });

  it('mueve un evento a pendientes desde el detalle y refresca agenda y pendientes', async () => {
    const event = {
      ...buildEventForVisibleDay(1),
      title: 'Instalación GPON barrio norte',
    };
    wfmApiMock.events.list.mockResolvedValue({
      data: [event],
      meta: {
        nextCursor: null,
        total: 1,
        totalIsEstimate: false,
        page: 1,
        limit: 100,
        totalPages: 1,
        hasMore: false,
        mode: 'page',
        capabilities: { randomAccess: true, sortableFields: [] },
        sort: null,
      },
    });
    wfmApiMock.events.get.mockResolvedValue(event);
    wfmApiMock.events.moveToPending.mockResolvedValue(buildPendingVisitRequest());
    wfmApiMock.visitRequests.list.mockResolvedValue({
      items: [buildPendingVisitRequest()],
      meta: { total: 1, page: 1, limit: 8, totalPages: 1 },
    });

    render(<SchedulingClient surface="agenda" />);

    fireEvent.click(
      await screen.findByRole('button', {
        name: /^\d\d:\d\d a \d\d:\d\d, Instalación GPON barrio norte,/,
      }),
    );

    expect(await screen.findByText('Instalación GPON barrio norte')).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: 'Mover a pendientes' }));

    expect(await screen.findByText('Mover a pendientes')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Motivo opcional'), {
      target: { value: 'Cliente pidió una nueva ventana.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar movimiento' }));

    await waitFor(() => {
      expect(wfmApiMock.events.moveToPending).toHaveBeenCalledWith('evt-1', {
        reason: 'Cliente pidió una nueva ventana.',
      });
    });

    await waitFor(() => {
      expect(wfmApiMock.events.list.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(wfmApiMock.visitRequests.list.mock.calls.length).toBeGreaterThanOrEqual(2);
    });

    expect(
      await screen.findByText(
        'El evento volvió a pendientes para reprocesar su nueva ventana de atención.',
      ),
    ).toBeInTheDocument();
  });

  it('carga la OT vinculada desde executionOrderId al abrir el detalle de Agenda', async () => {
    const event = {
      ...buildEventForVisibleDay(1),
      title: 'Instalación GPON barrio norte',
      executionOrderId: 'eo-001',
    };
    wfmApiMock.events.list.mockResolvedValue({
      data: [event],
      meta: {
        nextCursor: null,
        total: 1,
        totalIsEstimate: false,
        page: 1,
        limit: 100,
        totalPages: 1,
        hasMore: false,
        mode: 'page',
        capabilities: { randomAccess: true, sortableFields: [] },
        sort: null,
      },
    });
    wfmApiMock.events.get.mockResolvedValue(event);
    tasksApiMock.executionOrders.get.mockResolvedValue({
      id: 'eo-001',
      tenantId: 'tenant-1',
      executionOrderNumber: 'OT-001',
      visitRequestId: null,
      scheduleEventId: 'evt-1',
      assignedTechnicianId: TECHNICIAN_ID,
      assignedCrewId: null,
      originContext: 'CRM',
      originRefId: null,
      customerDisplayLabel: 'Sitio autorizado',
      serviceAddress: 'Cra 10 # 10 - 10',
      municipality: 'Bogotá',
      sector: 'Chapinero',
      workType: WfmWorkType.INSTALLATION,
      workSummary: 'Instalación GPON',
      workInstructions: null,
      plannedWindowStartAt: '2026-05-07T13:00:00.000Z',
      plannedWindowEndAt: '2026-05-07T15:00:00.000Z',
      status: 'ASSIGNED',
      result: null,
      startedAt: null,
      closedAt: null,
      closeNotes: null,
      createdByUserId: 'user-1',
      updatedByUserId: null,
      createdAt: '2026-05-06T00:00:00.000Z',
      updatedAt: '2026-05-06T00:00:00.000Z',
    });

    render(<SchedulingClient surface="agenda" />);
    fireEvent.click(
      await screen.findByRole('button', {
        name: /^\d\d:\d\d a \d\d:\d\d, Instalación GPON barrio norte,/,
      }),
    );

    expect(await screen.findByText('OT-001')).toBeInTheDocument();
    expect(tasksApiMock.executionOrders.get).toHaveBeenCalledWith('eo-001');
    const openButton = screen.getByRole('button', { name: 'Abrir orden de trabajo' });
    expect(openButton).toBeInTheDocument();
    fireEvent.click(openButton);
    // URL canónica desde F2 (spec 2026-09-13 §4.2); la raíz mantiene vivo el
    // deep link legado con redirect 307.
    expect(pushMock).toHaveBeenCalledWith(
      '/dashboard/operations/execution-orders?executionOrderId=eo-001',
    );
  });

  it('abre una solicitud pendiente fijada desde query y conserva la vista diaria', async () => {
    searchParamsMock = new URLSearchParams({
      source: 'pending-visits',
      visitRequestId: 'vr-1',
      focusDate: '2026-06-01',
    });

    render(<SchedulingClient surface="agenda" />);

    expect(await screen.findByText('Despacho de la solicitud')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cerrar panel' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Día' })).toHaveAttribute('aria-checked', 'true');
    expect(
      screen.getByRole('button', { name: /Prefiero agendar manualmente/i }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(wfmApiMock.visitRequests.get).toHaveBeenCalledWith('vr-1');
    });
  });

  it('mantiene el rail de pendientes al soltar una solicitud en la grilla diaria', async () => {
    // El slot objetivo son las 14:00 del día seleccionado (hoy). `ScheduleCalendar`
    // descarta el drop sobre franjas pasadas (`isScheduleDaySlotInPast`, que compara
    // contra `new Date()` real), así que sin reloj fijo este caso es verde hasta las
    // 14:00 locales y rojo el resto de la jornada — y en CI, que corre en UTC, rojo
    // cinco horas antes. Se fija el reloj con el patrón que ya usa este archivo.
    jest.useFakeTimers();
    jest.setSystemTime(SYSTEM_TIME_0600_BOGOTA);

    try {
      wfmApiMock.visitRequests.list.mockResolvedValue({
        items: [buildPendingVisitRequest()],
        meta: { total: 1, page: 1, limit: 8, totalPages: 1 },
      });

      render(<SchedulingClient surface="agenda" />);

      expect(
        await screen.findByRole('heading', { name: 'Pendientes por programar' }),
      ).toBeInTheDocument();
      await waitFor(() => {
        expect(wfmApiMock.visitRequests.list).toHaveBeenCalledWith(
          expect.objectContaining({ scope: 'actionable' }),
        );
      });
      expect(screen.getByText('María Gómez')).toBeInTheDocument();

      const dropTarget = await screen.findByRole('gridcell', {
        name: /^Luisa Campos, 14:00/,
      });
      const dragPayload = serializePendingVisitDragPayload({
        visitRequestId: 'vr-1',
        organizationSiteId: '77777777-7777-4777-8777-777777777777',
        workType: WfmWorkType.INSTALLATION,
        durationMinutes: 120,
        customerDisplayName: 'María Gómez',
        title: 'Instalación GPON barrio norte',
      });
      const dataTransfer = {
        getData: jest.fn((type: string) => (type === PENDING_VISIT_DRAG_MIME ? dragPayload : '')),
        dropEffect: 'copy',
      };

      fireEvent.dragOver(dropTarget, { dataTransfer });
      fireEvent.drop(dropTarget, { dataTransfer });

      expect(screen.getByRole('heading', { name: 'Pendientes por programar' })).toBeInTheDocument();
      expect(screen.queryByText('Despacho de la solicitud')).not.toBeInTheDocument();
      expect(screen.getByText('Instalación GPON barrio norte')).toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  // Borrador arrastrado a la celda de las 14:00 → «Confirmar agenda» de la grilla → confirmación:
  // lo que viaja a `visitRequests.schedule` es la pared de la empresa, no la del navegador.
  it.each([
    ['Bogotá', TEST_AGENDA_TIME_ZONE, '2026-06-23T11:00:00.000Z', '2026-06-23T19:00:00.000Z'],
    [
      'Nueva York (14-mar-2027)',
      'America/New_York',
      '2027-03-14T10:00:00.000Z',
      '2027-03-14T18:00:00.000Z',
    ],
  ])(
    'borrador arrastrado a las 14:00 de la empresa en %s se agenda en su hora',
    async (_company, companyZone, now, expectedStart) => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date(now));
      setTestAgendaTimeZone(companyZone);
      wfmApiMock.visitRequests.list.mockResolvedValue({
        items: [buildPendingVisitRequest()],
        meta: { total: 1, page: 1, limit: 8, totalPages: 1 },
      });
      wfmApiMock.visitRequests.schedule.mockResolvedValue({
        ...buildPendingVisitRequest(),
        expedienteId: null,
      });

      try {
        render(<SchedulingClient surface="agenda" />);

        const dropTarget = await screen.findByRole('gridcell', {
          name: /^Luisa Campos, 14:00/,
        });
        const dragPayload = serializePendingVisitDragPayload({
          visitRequestId: 'vr-1',
          organizationSiteId: '77777777-7777-4777-8777-777777777777',
          workType: WfmWorkType.INSTALLATION,
          durationMinutes: 90,
          customerDisplayName: 'María Gómez',
          title: 'Instalación GPON barrio norte',
        });
        const dataTransfer = {
          getData: jest.fn((type: string) => (type === PENDING_VISIT_DRAG_MIME ? dragPayload : '')),
          dropEffect: 'copy',
        };
        fireEvent.dragOver(dropTarget, { dataTransfer });
        fireEvent.drop(dropTarget, { dataTransfer });

        fireEvent.click(await screen.findByRole('button', { name: 'Confirmar agenda' }));
        const dialog = await screen.findByRole('dialog', { name: /Confirmar agendamiento/i });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar agenda' }));

        // Se espera al aviso final para que los cambios de estado de la carga posterior cierren dentro de la prueba.
        await screen.findByText(/quedó agendada correctamente/);
        expect(wfmApiMock.visitRequests.schedule).toHaveBeenCalledTimes(1);
        expect(wfmApiMock.visitRequests.schedule).toHaveBeenCalledWith(
          'vr-1',
          expect.objectContaining({
            assignedUserId: TECHNICIAN_ID,
            scheduledStartAt: expectedStart,
            // 90 minutos de duración del arrastre.
            scheduledEndAt: new Date(new Date(expectedStart).getTime() + 90 * 60_000).toISOString(),
          }),
        );
      } finally {
        setTestAgendaTimeZone(null);
        jest.useRealTimers();
      }
    },
  );

  it('renderiza el resumen operativo y no muestra calendario completo en dashboard', async () => {
    pathnameMock = '/dashboard/scheduling';
    wfmApiMock.events.list.mockResolvedValue({
      data: [buildEvent()],
      meta: {
        nextCursor: null,
        total: 1,
        totalIsEstimate: false,
        page: 1,
        limit: 100,
        totalPages: 1,
        hasMore: false,
        mode: 'page',
        capabilities: { randomAccess: true, sortableFields: [] },
        sort: null,
      },
    });
    wfmApiMock.visitRequests.list.mockResolvedValue({
      items: [buildPendingVisitRequest()],
      meta: { total: 1, page: 1, limit: 12, totalPages: 1 },
    });

    render(<SchedulingClient surface="dashboard" />);

    expect(await screen.findByText('Programación')).toBeInTheDocument();
    await waitFor(() => {
      expect(wfmApiMock.visitRequests.list).toHaveBeenCalledWith(
        expect.objectContaining({ scope: 'actionable' }),
      );
    });
    expect(
      screen.getByText(/Prioridades, presión operativa y alertas del equipo de campo/),
    ).toBeInTheDocument();
    expect(await screen.findByText('Capacidad operativa')).toBeInTheDocument();
    expect(screen.getByText('Requiere atención')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Lista' })).not.toBeInTheDocument();

    const pageHeader = screen.getByRole('heading', { name: 'Programación' }).parentElement
      ?.parentElement;
    expect(pageHeader).not.toBeNull();
    const headerActions = within(pageHeader as HTMLElement);

    expect(headerActions.queryByRole('link', { name: 'Ir a agenda' })).not.toBeInTheDocument();
    expect(headerActions.queryByRole('link', { name: 'Pendientes' })).not.toBeInTheDocument();
    expect(
      headerActions.queryByRole('link', { name: 'Visitas sin realizar' }),
    ).not.toBeInTheDocument();
  });

  it('redirige a TECHNICIAN desde el resumen hacia agenda', async () => {
    pathnameMock = '/dashboard/scheduling';
    useAuthMock.mockReturnValue({
      user: buildAuthUser(UserRole.TECHNICIAN),
      isLoading: false,
    });

    render(<SchedulingClient surface="dashboard" />);

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/dashboard/scheduling/agenda');
    });
  });

  it('shows manual visit language instead of generic business capture', async () => {
    render(<SchedulingClient surface="agenda" />);

    expect(
      // WCAG 2.5.3: el nombre accesible contiene el texto visible «Nueva solicitud» (antes «Crear solicitud manual»).
      await screen.findByRole('button', { name: 'Nueva solicitud manual' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Agendar tarea')).not.toBeInTheDocument();
  });

  it('hidrata view=day y fromDate desde la dirección (CA-V2-05 / I-1)', async () => {
    searchParamsMock = new URLSearchParams({
      view: 'day',
      fromDate: '2026-08-10',
    });

    render(<SchedulingClient surface="agenda" />);

    expect(await screen.findByRole('radio', { name: 'Día' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await waitFor(() => {
      expect(wfmApiMock.events.list).toHaveBeenCalled();
    });
    const listArgs = wfmApiMock.events.list.mock.calls[0]?.[0] as {
      from?: string;
      to?: string;
    };
    expect(listArgs.from).toBeTruthy();
    expect(listArgs.to).toBeTruthy();
    // Mismo día local hidratado: el rango API cae en 2026-08-10 (ISO con offset).
    expect(`${listArgs.from} ${listArgs.to}`).toMatch(/2026-08-10/);
  });

  describe('enlace a un evento y conteos del encabezado (spec MOD09 agenda §3 G–H)', () => {
    const LINKED_EVENT_ID = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

    it('eventId abre el panel del evento y lleva la agenda a su día', async () => {
      searchParamsMock = new URLSearchParams(`eventId=${LINKED_EVENT_ID}`);
      wfmApiMock.events.get.mockResolvedValue({ ...buildEvent(), id: LINKED_EVENT_ID });

      render(<SchedulingClient surface="agenda" />);

      await waitFor(() => expect(wfmApiMock.events.get).toHaveBeenCalledWith(LINKED_EVENT_ID));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Instalación GPON barrio norte')).toBeInTheDocument();
      await waitFor(() =>
        expect(replaceMock).toHaveBeenCalledWith(
          expect.stringMatching(/view=day&fromDate=2026-05-07/u),
          { scroll: false },
        ),
      );
      const dayCall = replaceMock.mock.calls.find(([url]) => String(url).includes('fromDate'));
      expect(String(dayCall?.[0])).toContain(`eventId=${LINKED_EVENT_ID}`);
    });

    it('404 (inexistente o ajeno): sin panel, con aviso y sin el parámetro', async () => {
      searchParamsMock = new URLSearchParams(
        `view=day&fromDate=2026-05-07&eventId=${LINKED_EVENT_ID}`,
      );
      wfmApiMock.events.get.mockRejectedValue(
        new ApiError(404, 'NOT_FOUND', 'Evento no encontrado'),
      );

      render(<SchedulingClient surface="agenda" />);

      expect(
        await screen.findByText('El evento del enlace no está disponible. Se muestra la agenda.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByText('Evento no encontrado')).not.toBeInTheDocument();
      expect(replaceMock).toHaveBeenCalledWith(
        '/dashboard/scheduling/agenda?view=day&fromDate=2026-05-07',
        { scroll: false },
      );
    });

    it('cerrar el panel quita el parámetro con router.replace', async () => {
      searchParamsMock = new URLSearchParams(
        `view=day&fromDate=2026-05-07&eventId=${LINKED_EVENT_ID}`,
      );
      wfmApiMock.events.get.mockResolvedValue({ ...buildEvent(), id: LINKED_EVENT_ID });

      render(<SchedulingClient surface="agenda" />);
      const dialog = await screen.findByRole('dialog');
      await within(dialog).findByText('Instalación GPON barrio norte');
      replaceMock.mockClear();

      fireEvent.keyDown(dialog, { key: 'Escape' });

      await waitFor(() =>
        expect(replaceMock).toHaveBeenCalledWith(
          '/dashboard/scheduling/agenda?view=day&fromDate=2026-05-07',
          { scroll: false },
        ),
      );
    });

    it('muestra los conteos junto a sus accesos con el número en el nombre accesible', async () => {
      usePendingCountsMock.mockReturnValue({ toSchedule: 3, unrealized: 5 });

      render(<SchedulingClient surface="agenda" />);

      expect(await screen.findByRole('link', { name: 'Pendientes: 3' })).toHaveAttribute(
        'href',
        '/dashboard/scheduling/pending-visits',
      );
      expect(screen.getByRole('link', { name: 'Visitas sin realizar: 5' })).toHaveAttribute(
        'href',
        '/dashboard/scheduling/unrealized-visits',
      );
    });

    it('sin conteo (403 o fallo) los accesos quedan sin número', async () => {
      usePendingCountsMock.mockReturnValue({ toSchedule: null, unrealized: null });

      render(<SchedulingClient surface="agenda" />);

      expect(await screen.findByRole('link', { name: 'Pendientes' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Visitas sin realizar' })).toBeInTheDocument();
    });
  });

  it('oculta el rail de pendientes para roles sin permiso de despacho', async () => {
    useAuthMock.mockReturnValue({
      user: buildAuthUser(UserRole.TECHNICIAN),
      isLoading: false,
    });

    render(<SchedulingClient surface="agenda" />);

    expect(await screen.findByText('Despacho diario')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Pendientes por programar' }),
    ).not.toBeInTheDocument();
  });

  it('B4: el despacho completo sale de `dispatch.read`, no del tipo de usuario', async () => {
    useAuthMock.mockReturnValue({
      user: buildAuthUser(UserRole.TECHNICIAN),
      isLoading: false,
    });
    wfmPermissionsTestState.override = new Set([
      AccessPermissionKey.WFM_SCHEDULE_READ,
      AccessPermissionKey.WFM_DISPATCH_READ,
      AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE,
    ]);

    render(<SchedulingClient surface="agenda" />);

    expect(await screen.findByRole('heading', { name: 'Pendientes por programar' })).toBeVisible();
    expect(wfmApiMock.visitRequests.list).toHaveBeenCalled();
  });

  it('B4: un ADMIN sin `dispatch.read` solo ve lo propio y no consulta el despacho', async () => {
    useAuthMock.mockReturnValue({
      user: buildAuthUser(UserRole.ADMIN),
      isLoading: false,
    });
    wfmPermissionsTestState.override = new Set([AccessPermissionKey.WFM_SCHEDULE_READ]);

    render(<SchedulingClient surface="agenda" />);

    expect(await screen.findByText('Despacho diario')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Pendientes por programar' }),
    ).not.toBeInTheDocument();
    expect(wfmApiMock.visitRequests.list).not.toHaveBeenCalled();
    expect(wfmApiMock.dashboard.getSummary).not.toHaveBeenCalled();
  });

  it('sin `planning.read` la Agenda no pide la ventana operativa y con él sí (el endpoint la exige)', async () => {
    useAuthMock.mockReturnValue({ user: buildAuthUser(UserRole.ADMIN), isLoading: false });
    wfmPermissionsTestState.override = new Set([AccessPermissionKey.WFM_SCHEDULE_READ]);
    useDailyWindowMock.mockClear();
    useWeekWindowsMock.mockClear();
    const { unmount } = render(<SchedulingClient surface="agenda" />);
    await screen.findByText('Despacho diario');
    const enabledOf = (mock: jest.Mock) =>
      mock.mock.calls.map((call) => (call[0] as { enabled?: boolean }).enabled);
    expect(enabledOf(useDailyWindowMock)).not.toContain(true);
    expect(enabledOf(useWeekWindowsMock)).not.toContain(true);
    unmount();

    useDailyWindowMock.mockClear();
    wfmPermissionsTestState.override = new Set([
      AccessPermissionKey.WFM_SCHEDULE_READ,
      AccessPermissionKey.WFM_PLANNING_READ,
    ]);
    render(<SchedulingClient surface="agenda" />);
    await screen.findByText('Despacho diario');
    expect(enabledOf(useDailyWindowMock)).toContain(true);
  });

  it('Semana: sin `planning.read` no pide la ventana operativa de cada día y con él sí', async () => {
    useAuthMock.mockReturnValue({ user: buildAuthUser(UserRole.ADMIN), isLoading: false });
    searchParamsMock = new URLSearchParams({ view: 'week' });
    wfmPermissionsTestState.override = new Set([AccessPermissionKey.WFM_SCHEDULE_READ]);
    useWeekWindowsMock.mockClear();
    const enabledOf = (mock: jest.Mock) =>
      mock.mock.calls.map((call) => (call[0] as { enabled?: boolean }).enabled);
    const { unmount } = render(<SchedulingClient surface="agenda" />);
    await waitFor(() => {
      expect(screen.getByRole('radio', { name: 'Semana' })).toHaveAttribute('aria-checked', 'true');
    });
    expect(useWeekWindowsMock).toHaveBeenCalled();
    expect(enabledOf(useWeekWindowsMock)).not.toContain(true);
    unmount();

    useWeekWindowsMock.mockClear();
    wfmPermissionsTestState.override = new Set([
      AccessPermissionKey.WFM_SCHEDULE_READ,
      AccessPermissionKey.WFM_PLANNING_READ,
    ]);
    render(<SchedulingClient surface="agenda" />);
    await waitFor(() => {
      expect(screen.getByRole('radio', { name: 'Semana' })).toHaveAttribute('aria-checked', 'true');
    });
    expect(enabledOf(useWeekWindowsMock)).toContain(true);
  });

  describe('festivos y cierres (una sola fuente)', () => {
    const scheduleReadOnly = () => {
      useAuthMock.mockReturnValue({ user: buildAuthUser(UserRole.ADMIN), isLoading: false });
      wfmPermissionsTestState.override = new Set([AccessPermissionKey.WFM_SCHEDULE_READ]);
    };
    const lastClosuresInput = () =>
      useClosuresMock.mock.calls[useClosuresMock.mock.calls.length - 1]?.[0] as {
        range: { from: string; to: string } | null;
        enabled: boolean;
        refreshKey: number;
      };

    it.each([
      ['day', 1],
      ['week', 7],
      ['month', 42],
    ])(
      'con solo `schedule.read`, %s lee los cierres del rango (%i días) sin pedir la ventana operativa',
      async (view, days) => {
        scheduleReadOnly();
        searchParamsMock = new URLSearchParams({ view });
        useDailyWindowMock.mockClear();
        useWeekWindowsMock.mockClear();
        render(<SchedulingClient surface="agenda" />);
        await waitFor(() => expect(lastClosuresInput().enabled).toBe(true));
        const { from, to } = lastClosuresInput().range!;
        expect((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5 + 1).toBe(
          days,
        );
        const enabledOf = (mock: jest.Mock) =>
          mock.mock.calls.map((call) => (call[0] as { enabled?: boolean }).enabled);
        expect(enabledOf(useDailyWindowMock)).not.toContain(true);
        expect(enabledOf(useWeekWindowsMock)).not.toContain(true);
      },
    );

    it('Mes marca el cierre de una celda de otro mes con su nombre', async () => {
      scheduleReadOnly();
      searchParamsMock = new URLSearchParams({ view: 'month' });
      // La última celda de la rejilla siempre cae fuera del mes mostrado.
      useClosuresMock.mockImplementation((input) => ({
        closures: { [(input as { range: { to: string } }).range.to]: 'Cierre de prueba' },
        failed: false,
      }));
      render(<SchedulingClient surface="agenda" />);
      expect(await screen.findByLabelText(/festivo Cierre de prueba/i)).toBeInTheDocument();
    });

    it('si la lectura de cierres falla, la agenda sigue y lo dice', async () => {
      scheduleReadOnly();
      useClosuresMock.mockImplementation(() => ({ closures: {}, failed: true }));
      render(<SchedulingClient surface="agenda" />);
      expect(
        await screen.findByText(/No pudimos cargar los festivos y cierres/),
      ).toBeInTheDocument();
      expect(await screen.findByText('Despacho diario')).toBeInTheDocument();
    });

    it('Actualizar vuelve a leer los cierres', async () => {
      scheduleReadOnly();
      render(<SchedulingClient surface="agenda" />);
      await screen.findByText('Despacho diario');
      const before = lastClosuresInput().refreshKey;
      fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
      await waitFor(() => expect(lastClosuresInput().refreshKey).toBeGreaterThan(before));
    });

    it('la sede de la solicitud fijada llega a la lectura de cierres', async () => {
      searchParamsMock = new URLSearchParams({
        source: 'pending-visits',
        visitRequestId: 'vr-handoff',
      });
      useAuthMock.mockReturnValue({ user: buildAuthUser(UserRole.ADMIN), isLoading: false });
      wfmPermissionsTestState.override = new Set([
        AccessPermissionKey.WFM_SCHEDULE_READ,
        AccessPermissionKey.WFM_VISIT_REQUESTS_READ,
      ]);
      render(<SchedulingClient surface="agenda" />);
      await waitFor(() =>
        expect(
          (useClosuresMock.mock.calls.at(-1)?.[0] as { organizationSiteId: string | null })
            .organizationSiteId,
        ).toBe('77777777-7777-4777-8777-777777777777'),
      );
    });

    it('fuera de la agenda (resumen) no lee cierres', async () => {
      pathnameMock = '/dashboard/scheduling';
      render(<SchedulingClient surface="dashboard" />);
      await waitFor(() => expect(useClosuresMock).toHaveBeenCalled());
      expect(
        useClosuresMock.mock.calls.map((call) => (call[0] as { enabled: boolean }).enabled),
      ).not.toContain(true);
    });

    it('la lista de escritorio no pide rango de cierres', async () => {
      scheduleReadOnly();
      searchParamsMock = new URLSearchParams({ view: 'list' });
      render(<SchedulingClient surface="agenda" />);
      await waitFor(() => expect(wfmApiMock.events.list).toHaveBeenCalled());
      expect(lastClosuresInput().range).toBeNull();
      expect(lastClosuresInput().enabled).toBe(false);
    });

    it('con el directorio caído Día sigue mostrando las visitas y avisa cobertura parcial', async () => {
      useAuthMock.mockReturnValue({ user: buildAuthUser(UserRole.ADMIN), isLoading: false });
      wfmPermissionsTestState.override = new Set([
        AccessPermissionKey.WFM_SCHEDULE_READ,
        AccessPermissionKey.WFM_PLANNING_READ,
      ]);
      wfmApiMock.eligibleAssignees.list.mockRejectedValue(new Error('caído'));
      wfmApiMock.events.list.mockResolvedValue({
        data: [buildEventForVisibleDay(1)],
        meta: { total: 1, page: 1, limit: 100, totalPages: 1, hasMore: false },
      });
      render(<SchedulingClient surface="agenda" />);
      expect(
        (await screen.findAllByRole('gridcell', { name: /^Responsable no disponible, / })).length,
      ).toBeGreaterThan(0);
      expect(screen.getByText('Cobertura parcial')).toBeInTheDocument();
      expect(screen.getByText(/directorio de responsables/)).toBeInTheDocument();
      expect(screen.queryByText('Sin eventos en el rango')).not.toBeInTheDocument();
    });

    it('con un filtro a un responsable fuera del directorio, mientras llega la respuesta siguen los eventos anteriores', async () => {
      scheduleReadOnly();
      searchParamsMock = new URLSearchParams({ technicianId: 'otro-responsable' });
      wfmApiMock.events.list.mockResolvedValue({
        data: [{ ...buildEventForVisibleDay(1), assignedUserId: 'user-1' }],
        meta: { total: 1, page: 1, limit: 100, totalPages: 1, hasMore: false },
      });
      render(<SchedulingClient surface="agenda" />);
      expect(await screen.findAllByRole('gridcell', { name: /^Operaciones, / })).not.toHaveLength(
        0,
      );
      expect(screen.queryByText('Sin eventos en el rango')).not.toBeInTheDocument();
    });

    it('con la lectura real, Mes marca un festivo de otro mes y pide desde el lunes', async () => {
      scheduleReadOnly();
      searchParamsMock = new URLSearchParams({ view: 'month', fromDate: '2026-12-16' });
      useClosuresMock.mockImplementation(
        jest.requireActual('./useOperatingWindow').useCalendarClosures,
      );
      wfmApiMock.calendarClosures.list.mockResolvedValue({
        data: [{ date: '2027-01-02', name: 'Cierre de prueba' }],
      });
      render(<SchedulingClient surface="agenda" />);
      expect(await screen.findByLabelText(/festivo Cierre de prueba/i)).toBeInTheDocument();
      expect(wfmApiMock.calendarClosures.list).toHaveBeenCalledTimes(1);
      expect(wfmApiMock.calendarClosures.list).toHaveBeenCalledWith({
        from: '2026-11-30',
        to: '2027-01-10',
        organizationSiteId: undefined,
      });
    });

    it('Día con solo `schedule.read` muestra la visita propia con el nombre de la sesión', async () => {
      scheduleReadOnly();
      wfmApiMock.events.list.mockResolvedValue({
        data: [{ ...buildEventForVisibleDay(1), assignedUserId: 'user-1' }],
        meta: { total: 1, page: 1, limit: 100, totalPages: 1, hasMore: false },
      });
      render(<SchedulingClient surface="agenda" />);
      expect(await screen.findAllByRole('gridcell', { name: /^Operaciones, / })).not.toHaveLength(
        0,
      );
      expect(screen.queryByText('No hay responsables visibles')).not.toBeInTheDocument();
      expect(wfmApiMock.eligibleAssignees.list).not.toHaveBeenCalled();
    });
  });

  it('B4: el resumen de un usuario sin `dispatch.read` redirige a la agenda', async () => {
    pathnameMock = '/dashboard/scheduling';
    useAuthMock.mockReturnValue({
      user: buildAuthUser(UserRole.ADMIN),
      isLoading: false,
    });
    wfmPermissionsTestState.override = new Set([AccessPermissionKey.WFM_SCHEDULE_READ]);

    render(<SchedulingClient surface="dashboard" />);

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/dashboard/scheduling/agenda');
    });
  });

  it.each([
    ['ADMIN', UserRole.ADMIN, true],
    ['NOC', UserRole.NOC, true],
    ['SUPPORT', UserRole.SUPPORT, true],
    ['TECHNICIAN', UserRole.TECHNICIAN, false],
  ])(
    'B4: «Nueva solicitud» pide las claves del evento y de la tarea (%s)',
    async (_label, role, visible) => {
      useAuthMock.mockReturnValue({ user: buildAuthUser(role), isLoading: false });

      render(<SchedulingClient surface="agenda" />);

      expect(await screen.findByText('Despacho diario')).toBeInTheDocument();
      const button = screen.queryByRole('button', { name: 'Nueva solicitud manual' });
      expect(Boolean(button)).toBe(visible);
    },
  );

  it.each([
    ['sin gestionar solicitudes', AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE],
    ['sin crear tareas', AccessPermissionKey.OPERATIONS_TASKS_CREATE],
    ['sin gestionar tareas', AccessPermissionKey.OPERATIONS_TASKS_MANAGE],
  ])('B4: «Nueva solicitud» no se ofrece %s', async (_label, missing) => {
    useAuthMock.mockReturnValue({ user: buildAuthUser(UserRole.ADMIN), isLoading: false });
    wfmPermissionsTestState.override = new Set(
      [
        AccessPermissionKey.WFM_SCHEDULE_READ,
        AccessPermissionKey.WFM_DISPATCH_READ,
        AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE,
        AccessPermissionKey.OPERATIONS_TASKS_CREATE,
        AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
      ].filter((permission) => permission !== missing),
    );

    render(<SchedulingClient surface="agenda" />);

    expect(await screen.findByText('Despacho diario')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Nueva solicitud manual' }),
    ).not.toBeInTheDocument();
  });

  it('B4: sin `planning.read` no consulta los responsables elegibles', async () => {
    useAuthMock.mockReturnValue({ user: buildAuthUser(UserRole.ADMIN), isLoading: false });
    wfmPermissionsTestState.override = new Set([
      AccessPermissionKey.WFM_SCHEDULE_READ,
      AccessPermissionKey.WFM_DISPATCH_READ,
    ]);

    render(<SchedulingClient surface="agenda" />);

    expect(await screen.findByText('Despacho diario')).toBeInTheDocument();
    expect(wfmApiMock.eligibleAssignees.list).not.toHaveBeenCalled();
  });

  it.each([
    ['sin `visit_requests.read` no abre la solicitud del enlace', false, 0],
    ['con `visit_requests.read` abre la solicitud del enlace', true, 1],
  ])('B4: %s', async (_label, withRead, calls) => {
    searchParamsMock = new URLSearchParams({
      source: 'pending-visits',
      visitRequestId: 'vr-handoff',
    });
    useAuthMock.mockReturnValue({ user: buildAuthUser(UserRole.ADMIN), isLoading: false });
    wfmPermissionsTestState.override = new Set([
      AccessPermissionKey.WFM_SCHEDULE_READ,
      AccessPermissionKey.WFM_DISPATCH_READ,
      ...(withRead ? [AccessPermissionKey.WFM_VISIT_REQUESTS_READ] : []),
    ]);

    render(<SchedulingClient surface="agenda" />);

    expect(await screen.findByText('Despacho diario')).toBeInTheDocument();
    await waitFor(() => expect(wfmApiMock.visitRequests.get).toHaveBeenCalledTimes(calls));
  });

  it('muestra el rail de pendientes para roles con permiso de despacho', async () => {
    useAuthMock.mockReturnValue({
      user: buildAuthUser(UserRole.ADMIN),
      isLoading: false,
    });

    render(<SchedulingClient surface="agenda" />);

    expect(await screen.findByText('Despacho diario')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pendientes por programar' })).toBeInTheDocument();
  });

  describe('estado en la dirección y barra estable (spec MOD09 agenda §3 E)', () => {
    it('escribe vista y fecha base al cambiar de vista y conserva los demás parámetros', async () => {
      searchParamsMock = new URLSearchParams({
        view: 'day',
        fromDate: '2026-08-10',
        technicianId: TECHNICIAN_ID,
      });

      render(<SchedulingClient surface="agenda" />);

      fireEvent.click(await screen.findByRole('radio', { name: 'Semana' }));

      await waitFor(() => {
        expect(replaceMock).toHaveBeenCalledWith(
          `/dashboard/scheduling/agenda?view=week&fromDate=2026-08-10&technicianId=${TECHNICIAN_ID}`,
          { scroll: false },
        );
      });
    });

    it('no escribe la dirección solo por entrar a la agenda', async () => {
      render(<SchedulingClient surface="agenda" />);

      expect(
        await screen.findByRole('gridcell', { name: /^Luisa Campos, 07:00/ }),
      ).toBeInTheDocument();
      expect(replaceMock).not.toHaveBeenCalled();
    });

    it('conserva el borrador y la misma barra al cambiar de vista y volver a Día', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(SYSTEM_TIME_0600_BOGOTA);

      try {
        wfmApiMock.visitRequests.list.mockResolvedValue({
          items: [buildPendingVisitRequest()],
          meta: { total: 1, page: 1, limit: 8, totalPages: 1 },
        });

        render(<SchedulingClient surface="agenda" />);

        const dropTarget = await screen.findByRole('gridcell', {
          name: /^Luisa Campos, 14:00/,
        });
        const dragPayload = serializePendingVisitDragPayload({
          visitRequestId: 'vr-1',
          organizationSiteId: '77777777-7777-4777-8777-777777777777',
          workType: WfmWorkType.INSTALLATION,
          durationMinutes: 60,
          customerDisplayName: 'María Gómez',
          title: 'Instalación GPON barrio norte',
        });
        const dataTransfer = {
          getData: jest.fn((type: string) => (type === PENDING_VISIT_DRAG_MIME ? dragPayload : '')),
          dropEffect: 'copy',
        };
        fireEvent.dragOver(dropTarget, { dataTransfer });
        fireEvent.drop(dropTarget, { dataTransfer });
        expect(await screen.findByRole('button', { name: 'Confirmar agenda' })).toBeInTheDocument();

        const viewsGroup = screen.getByRole('radiogroup', { name: 'Vista de agenda' });
        fireEvent.click(within(viewsGroup).getByRole('radio', { name: 'Semana' }));
        await waitFor(() => {
          expect(within(viewsGroup).getByRole('radio', { name: 'Semana' })).toHaveAttribute(
            'aria-checked',
            'true',
          );
        });
        expect(screen.getByRole('radiogroup', { name: 'Vista de agenda' })).toBe(viewsGroup);

        fireEvent.click(within(viewsGroup).getByRole('radio', { name: 'Día' }));

        expect(await screen.findByRole('button', { name: 'Confirmar agenda' })).toBeInTheDocument();
        expect(screen.getByRole('radiogroup', { name: 'Vista de agenda' })).toBe(viewsGroup);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  // F-19: crear una solicitud tiene tres entradas (botón, celda de la agenda y enlace desde CRM)
  // y las tres piden las mismas claves: `visit_requests.manage`, `tasks.create` y `tasks.manage`.
  describe('crear solicitud: botón, celda de la agenda y enlace desde CRM (F-19)', () => {
    const CREATE_KEYS = [
      AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE,
      AccessPermissionKey.OPERATIONS_TASKS_CREATE,
      AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
    ];
    const MISSING_KEY_CASES: Array<[string, AccessPermissionKey]> = [
      ['sin gestionar solicitudes', AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE],
      ['sin crear tareas', AccessPermissionKey.OPERATIONS_TASKS_CREATE],
      ['sin gestionar tareas', AccessPermissionKey.OPERATIONS_TASKS_MANAGE],
    ];
    const EXPEDIENTE_ID = '550e8400-e29b-41d4-a716-446655440111';
    const CRM_LINK = `open=create&type=INSTALLATION&expedienteId=${EXPEDIENTE_ID}`;
    const EMPTY_EVENTS_PAGE = {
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
    };
    const CRM_DENIED_MESSAGE =
      'Tu acceso actual no permite crear agendamientos desde CRM en Programación.';

    function grantAgenda(without?: AccessPermissionKey): void {
      wfmPermissionsTestState.override = new Set(
        [
          AccessPermissionKey.WFM_SCHEDULE_READ,
          AccessPermissionKey.WFM_DISPATCH_READ,
          AccessPermissionKey.WFM_PLANNING_READ,
          ...CREATE_KEYS,
        ].filter((permission) => permission !== without),
      );
    }

    function buildExpedienteResponse(status: string) {
      return {
        data: {
          id: EXPEDIENTE_ID,
          status,
          fullName: 'Cliente sintético',
          address: 'Calle 1 # 2 - 3',
          municipality: 'Bogotá',
          completenessOverall: 90,
        },
        completeness: { overall: 90, installationReadiness: { canTransition: true } },
      };
    }

    describe('botón «Nueva solicitud»', () => {
      it('con las tres claves abre la solicitud manual de visita', async () => {
        grantAgenda();

        render(<SchedulingClient surface="agenda" />);

        fireEvent.click(await screen.findByRole('button', { name: 'Nueva solicitud manual' }));

        expect(await screen.findByRole('dialog')).toHaveTextContent('Solicitud manual de visita');
      });
    });

    describe('celda de la agenda', () => {
      // Reloj fijo: ScheduleCalendar descarta las franjas pasadas contra `new Date()` real.
      beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(SYSTEM_TIME_0600_BOGOTA);
      });
      afterEach(() => {
        jest.useRealTimers();
      });

      const CELL = /^Luisa Campos, 07:00/;

      it('con las tres claves abre la creación rápida con la franja de la celda', async () => {
        grantAgenda();

        render(<SchedulingClient surface="agenda" />);

        fireEvent.click(await screen.findByRole('gridcell', { name: CELL }));

        expect(await screen.findByText('Crear tarea con agenda sugerida')).toBeInTheDocument();
      });

      it.each(MISSING_KEY_CASES)('%s no abre la creación rápida', async (_label, missing) => {
        grantAgenda(missing);

        render(<SchedulingClient surface="agenda" />);

        fireEvent.click(await screen.findByRole('gridcell', { name: CELL }));

        expect(screen.queryByText('Crear tarea con agenda sugerida')).not.toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });

      it('sin ninguna clave de creación la celda queda deshabilitada', async () => {
        wfmPermissionsTestState.override = new Set([
          AccessPermissionKey.WFM_SCHEDULE_READ,
          AccessPermissionKey.WFM_DISPATCH_READ,
          AccessPermissionKey.WFM_PLANNING_READ,
        ]);

        render(<SchedulingClient surface="agenda" />);

        expect(await screen.findByRole('gridcell', { name: CELL })).toHaveAttribute(
          'aria-disabled',
          'true',
        );
      });
    });

    describe('enlace desde CRM (`open=create`)', () => {
      // Con la carga inicial pendiente se prueba lo que decide el enlace; la carrera con la carga
      // se fija en el último caso.
      beforeEach(() => {
        wfmApiMock.events.list.mockReturnValue(new Promise(() => undefined));
      });

      it('sin tipo ni expediente abre la solicitud manual y limpia la dirección', async () => {
        grantAgenda();
        searchParamsMock = new URLSearchParams('open=create');

        render(<SchedulingClient surface="agenda" />);

        expect(await screen.findByRole('dialog')).toHaveTextContent('Solicitud manual de visita');
        expect(replaceMock).toHaveBeenCalledWith('/dashboard/scheduling/agenda');
        expect(crmApiMock.getExpediente).not.toHaveBeenCalled();
      });

      it.each(MISSING_KEY_CASES)(
        '%s avisa, limpia la dirección y no consulta el expediente',
        async (_label, missing) => {
          grantAgenda(missing);
          searchParamsMock = new URLSearchParams(CRM_LINK);

          render(<SchedulingClient surface="agenda" />);

          expect(await screen.findByText(CRM_DENIED_MESSAGE)).toBeInTheDocument();
          expect(replaceMock).toHaveBeenCalledWith('/dashboard/scheduling/agenda');
          expect(crmApiMock.getExpediente).not.toHaveBeenCalled();
          expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        },
      );

      // Regresión (F-19): la carga inicial no debe borrar el aviso del enlace.
      it('el aviso del enlace sin permiso sobrevive a la carga inicial de la agenda', async () => {
        grantAgenda(AccessPermissionKey.OPERATIONS_TASKS_CREATE);
        searchParamsMock = new URLSearchParams(CRM_LINK);
        wfmApiMock.events.list.mockResolvedValue(EMPTY_EVENTS_PAGE);

        render(<SchedulingClient surface="agenda" />);

        expect(await screen.findByText('Despacho diario')).toBeInTheDocument();
        expect(screen.getByText(CRM_DENIED_MESSAGE)).toBeInTheDocument();
      });

      it('con un identificador de expediente inválido avisa y no lo consulta', async () => {
        grantAgenda();
        searchParamsMock = new URLSearchParams('open=create&type=INSTALLATION&expedienteId=x');

        render(<SchedulingClient surface="agenda" />);

        expect(
          await screen.findByText(
            'El identificador del expediente no es válido para abrir el agendamiento.',
          ),
        ).toBeInTheDocument();
        expect(replaceMock).toHaveBeenCalledWith('/dashboard/scheduling/agenda');
        expect(crmApiMock.getExpediente).not.toHaveBeenCalled();
      });

      it('con un expediente que aún no está listo para instalar avisa y no abre la creación', async () => {
        grantAgenda();
        searchParamsMock = new URLSearchParams(CRM_LINK);
        crmApiMock.getExpediente.mockResolvedValue(buildExpedienteResponse('EN_REVISION'));

        render(<SchedulingClient surface="agenda" />);

        expect(
          await screen.findByText(/El expediente aún no está habilitado para agendar instalación/),
        ).toBeInTheDocument();
        expect(crmApiMock.getExpediente).toHaveBeenCalledWith(EXPEDIENTE_ID);
        expect(assuranceApiMock.tickets.findOrCreateInstallation).not.toHaveBeenCalled();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        await waitFor(() => {
          expect(replaceMock).toHaveBeenCalledWith('/dashboard/scheduling/agenda');
        });
      });

      it('con un expediente listo asegura el ticket y abre la creación con su contexto', async () => {
        grantAgenda();
        searchParamsMock = new URLSearchParams(CRM_LINK);
        crmApiMock.getExpediente.mockResolvedValue(
          buildExpedienteResponse('LISTO_PARA_INSTALACION'),
        );
        wfmApiMock.events.list.mockResolvedValue(EMPTY_EVENTS_PAGE);
        assuranceApiMock.tickets.findOrCreateInstallation.mockResolvedValue({
          ticket: { id: 'ticket-sintetico' },
        });

        render(<SchedulingClient surface="agenda" />);

        expect(await screen.findByRole('dialog')).toHaveTextContent(
          'Agendando instalación para Cliente sintético.',
        );
        expect(crmApiMock.getExpediente).toHaveBeenCalledWith(EXPEDIENTE_ID);
        expect(wfmApiMock.events.list).toHaveBeenCalledWith(
          expect.objectContaining({ expedienteId: EXPEDIENTE_ID }),
        );
        expect(assuranceApiMock.tickets.findOrCreateInstallation).toHaveBeenCalledWith(
          expect.objectContaining({ expedienteId: EXPEDIENTE_ID }),
        );
        await waitFor(() => {
          expect(replaceMock).toHaveBeenCalledWith('/dashboard/scheduling/agenda');
        });
      });
    });
  });
});
