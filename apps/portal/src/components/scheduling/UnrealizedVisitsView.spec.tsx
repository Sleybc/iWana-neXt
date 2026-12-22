import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  AccessPermissionKey,
  ScheduleEventStatus,
  VisitRequestStatus,
  WorkOrderPriority,
  WorkOrderSourceContext,
  WfmWorkType,
} from '@iwana/shared';
import type { WfmVisitRequest } from '@/lib/api-client';
import { pressVeil } from '@/test-utils/layer-veil';
import { UnrealizedVisitsView } from './UnrealizedVisitsView';

jest.mock('./agenda-zone', () => require('./agenda-zone.test-double').agendaZoneDouble());

const listVisitRequestsMock = jest.fn();
const listEventsMock = jest.fn();
const listCausesMock = jest.fn();
const listAssigneesMock = jest.fn();
const mockPermissions = {
  current: new Set<string>([
    AccessPermissionKey.WFM_SCHEDULE_READ,
    AccessPermissionKey.WFM_DISPATCH_READ,
    AccessPermissionKey.WFM_DISPATCH_MANAGE,
    AccessPermissionKey.WFM_PLANNING_READ,
    AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE,
  ]),
};
const mockPermissionContexts = new WeakMap<Set<string>, unknown>();

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => {
    const permissions = mockPermissions.current;
    if (!mockPermissionContexts.has(permissions)) {
      mockPermissionContexts.set(permissions, {
        status: 'ready',
        hasPermission: (permission: string) => permissions.has(permission),
      });
    }
    return mockPermissionContexts.get(permissions);
  },
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

jest.mock('@iwana/ui', () => {
  const React = require('react') as typeof import('react');
  return {
    ...jest.requireActual('@iwana/ui'),
    Badge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
    Button: ({
      children,
      onClick,
      asChild,
      ...props
    }: React.ButtonHTMLAttributes<HTMLButtonElement> & { asChild?: boolean }) =>
      asChild ? (
        <>{children}</>
      ) : (
        <button type="button" onClick={onClick} {...props}>
          {children}
        </button>
      ),
    Select: ({
      id,
      label,
      value,
      onChange,
      options = [],
    }: {
      id: string;
      label: string;
      value: string;
      onChange: (event: { target: { value: string } }) => void;
      options?: Array<{ value: string; label: string }>;
    }) => (
      <label>
        {label}
        <select
          id={id}
          aria-label={label}
          value={value}
          onChange={(event) => onChange({ target: { value: event.target.value } })}
        >
          {options.map((option) => (
            <option key={option.value || 'all'} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
    ),
  };
});

jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  },
  wfmApi: {
    nonRealizationCauses: {
      list: (...args: unknown[]) => listCausesMock(...args),
    },
    eligibleAssignees: {
      list: (...args: unknown[]) => listAssigneesMock(...args),
    },
    visitRequests: {
      list: (...args: unknown[]) => listVisitRequestsMock(...args),
      cancel: jest.fn(),
    },
    events: {
      list: (...args: unknown[]) => listEventsMock(...args),
      reviewCause: jest.fn(),
    },
  },
}));

function buildVisitRequest(overrides: Partial<WfmVisitRequest> = {}): WfmVisitRequest {
  return {
    id: 'vr-1',
    tenantId: 'tenant-1',
    status: VisitRequestStatus.REQUIRES_RESCHEDULE,
    originContext: WorkOrderSourceContext.ASSURANCE,
    originRef: 'ticket-1',
    originLabel: 'Ticket ticket-1',
    workType: WfmWorkType.SUPPORT,
    priority: WorkOrderPriority.NORMAL,
    title: 'Soporte en sitio',
    description: null,
    requestedWindowStartAt: null,
    requestedWindowEndAt: null,
    slaDueAt: null,
    address: 'Calle 2',
    municipality: 'EL_COLEGIO',
    sector: null,
    latitude: null,
    longitude: null,
    expedienteId: null,
    subscriberId: null,
    ticketId: 'ticket-1',
    contractId: null,
    scheduleEventId: 'evt-1',
    workOrderId: null,
    requestedByUserId: 'user-1',
    scheduledByUserId: 'tech-1',
    scheduledAt: null,
    cancelledAt: null,
    cancelledByUserId: null,
    cancelReason: null,
    createdAt: '2026-08-01T10:00:00.000Z',
    updatedAt: '2026-08-04T10:00:00.000Z',
    deletedAt: null,
    retryCount: 2,
    nonRealizationCauseId: 'cause-1',
    lastNonRealizationCauseLabel: 'El cliente no estaba',
    ...overrides,
  };
}

describe('UnrealizedVisitsView', () => {
  beforeEach(() => {
    mockPermissions.current = new Set([
      AccessPermissionKey.WFM_SCHEDULE_READ,
      AccessPermissionKey.WFM_DISPATCH_READ,
      AccessPermissionKey.WFM_DISPATCH_MANAGE,
      AccessPermissionKey.WFM_PLANNING_READ,
      AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE,
    ]);
    listCausesMock.mockResolvedValue([
      {
        id: 'cause-1',
        code: 'CUSTOMER_ABSENT',
        label: 'El cliente no estaba',
        category: 'CUSTOMER',
        requiresEvidence: true,
      },
    ]);
    listAssigneesMock.mockResolvedValue([
      {
        id: 'tech-1',
        firstName: 'Luis',
        lastName: 'Mora',
        email: 'luis@example.com',
        role: 'TECHNICIAN',
      },
    ]);
    listVisitRequestsMock.mockResolvedValue({
      items: [buildVisitRequest()],
      meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
    });
    listEventsMock.mockImplementation(({ status }: { status: ScheduleEventStatus }) => {
      if (status === ScheduleEventStatus.EXPIRED) {
        return Promise.resolve({
          data: [
            {
              id: 'evt-expired-1',
              tenantId: 'tenant-1',
              workOrderId: null,
              type: WfmWorkType.SUPPORT,
              status: ScheduleEventStatus.EXPIRED,
              title: 'Visita vencida sin reporte',
              description: null,
              scheduledStartAt: '2026-08-03T14:00:00.000Z',
              scheduledEndAt: '2026-08-03T15:00:00.000Z',
              assignedUserId: 'tech-1',
              assignedTeamId: null,
              address: null,
              municipality: null,
              sector: null,
              latitude: null,
              longitude: null,
              expedienteId: null,
              subscriberId: null,
              organizationSiteId: null,
              ticketId: null,
              contractId: null,
              createdBy: 'user-1',
              updatedBy: null,
              createdAt: '2026-08-03T10:00:00.000Z',
              updatedAt: '2026-08-03T16:00:00.000Z',
              deletedAt: null,
            },
          ],
          meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
        });
      }
      return Promise.resolve({
        data: [],
        meta: { total: 0, page: 1, limit: 100, totalPages: 0 },
      });
    });
  });

  it('monta la vista con copy E2 y acciones de decisión', async () => {
    render(<UnrealizedVisitsView />);

    const pageTitle = screen.getByRole('heading', { level: 1, name: 'Visitas sin realizar' });
    expect(pageTitle.closest('header')?.querySelector('a, button')).toBeNull();

    await waitFor(() => {
      expect(listVisitRequestsMock).toHaveBeenCalledWith(
        expect.objectContaining({ status: VisitRequestStatus.REQUIRES_RESCHEDULE }),
      );
    });

    expect(await screen.findByText('Soporte en sitio')).toBeInTheDocument();
    expect(screen.getByText('Visita vencida sin reporte')).toBeInTheDocument();
    expect(screen.getByText('Sin reporte')).toBeInTheDocument();
    expect(screen.getByText('Intento 2 de 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reagendar Soporte en sitio/i })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Cerrar el caso de Soporte en sitio/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ir a pendientes' })).toHaveAttribute(
      'href',
      '/dashboard/scheduling/pending-visits',
    );
  });

  it('sin claves de gestión solo lista: no ofrece reagendar, cerrar ni reclasificar', async () => {
    mockPermissions.current = new Set([
      AccessPermissionKey.WFM_SCHEDULE_READ,
      AccessPermissionKey.WFM_DISPATCH_READ,
    ]);

    render(<UnrealizedVisitsView />);

    expect(await screen.findByText('Soporte en sitio')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reagendar/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Cerrar el caso/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reclasificar/i })).not.toBeInTheDocument();
  });

  it('cada carga pide la clave de su ruta: sin `dispatch.read` ni `planning.read` no las consulta', async () => {
    listVisitRequestsMock.mockClear();
    listAssigneesMock.mockClear();
    mockPermissions.current = new Set([AccessPermissionKey.WFM_SCHEDULE_READ]);

    render(<UnrealizedVisitsView />);

    await waitFor(() => expect(listEventsMock).toHaveBeenCalled());
    expect(listVisitRequestsMock).not.toHaveBeenCalled();
    expect(listAssigneesMock).not.toHaveBeenCalled();
    expect(listCausesMock).toHaveBeenCalled();
  });

  it('muestra chip Requiere decisión con status REQUIRES_RESCHEDULE real', async () => {
    listVisitRequestsMock.mockResolvedValue({
      items: [
        buildVisitRequest({
          status: VisitRequestStatus.REQUIRES_RESCHEDULE,
          retryCount: 3,
        }),
      ],
      meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
    });

    render(<UnrealizedVisitsView />);

    expect(await screen.findByText('Requiere decisión')).toBeInTheDocument();
  });

  it('ejecuta Cargar más para la segunda página y bloquea el control durante la carga', async () => {
    const visitRequests = Array.from({ length: 21 }, (_, index) =>
      buildVisitRequest({ id: `vr-page-${index + 1}`, title: `Soporte página ${index + 1}` }),
    );
    const pageResponse = {
      items: visitRequests,
      meta: { total: visitRequests.length, page: 1, limit: 100, totalPages: 1 },
    };
    listVisitRequestsMock.mockResolvedValue(pageResponse);

    render(<UnrealizedVisitsView />);
    expect(await screen.findByText('Soporte página 1')).toBeInTheDocument();

    let releaseReload: (value: typeof pageResponse) => void = () => undefined;
    const reload = new Promise<typeof pageResponse>((resolve) => {
      releaseReload = resolve;
    });
    listVisitRequestsMock.mockImplementationOnce(() => reload);

    const loadMore = screen.getByRole('button', { name: 'Cargar más' });
    fireEvent.click(loadMore);
    expect(screen.getByRole('button', { name: 'Cargar más' })).toBeDisabled();

    releaseReload(pageResponse);
    expect(await screen.findByText('Soporte página 21')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    expect(listVisitRequestsMock.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  // Ola 4 · B1 (remate): el diálogo de revisión es estructurado y su velo respeta el campo tocado (§3.16 req. 5).
  describe('diálogo de revisión de causa', () => {
    async function openCloseCaseDialog() {
      render(<UnrealizedVisitsView />);
      await screen.findByText('Soporte en sitio');
      fireEvent.click(screen.getByRole('button', { name: /Cerrar el caso de Soporte en sitio/i }));
      return screen.findByRole('dialog');
    }

    it('avisa que cerrar el caso también cancela la orden de trabajo', async () => {
      const dialog = await openCloseCaseDialog();

      expect(dialog).toHaveTextContent('Si tiene orden de trabajo, también se cancela.');
    });

    it.each([
      ['revisión de causa', 2],
      ['intentos agotados', 3],
    ])('un 409 al cancelar (%s) recarga la lista', async (path, retryCount) => {
      const { ApiError, wfmApi } = jest.requireMock('@/lib/api-client');
      wfmApi.visitRequests.cancel.mockRejectedValueOnce(
        new ApiError(409, 'La solicitud ya no está en pendientes y no se puede cancelar.'),
      );
      listVisitRequestsMock.mockResolvedValue({
        items: [buildVisitRequest({ retryCount, nonRealizationCauseId: 'cause-1' })],
        meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
      });
      if (path === 'intentos agotados') {
        // El diálogo de intentos agotados se abre al pedir reagendar.
        render(<UnrealizedVisitsView />);
        fireEvent.click(await screen.findByRole('button', { name: /Reagendar Soporte en sitio/i }));
        fireEvent.click(await screen.findByRole('radio', { name: /Cerrar el caso/i }));
      } else {
        await openCloseCaseDialog();
      }
      fireEvent.change(screen.getByLabelText('Motivo del cierre'), {
        target: { value: 'El cliente desistió' },
      });
      listVisitRequestsMock.mockClear();

      fireEvent.click(screen.getByRole('button', { name: /^Confirmar/ }));

      expect(await screen.findByText(/ya no está en pendientes/)).toBeInTheDocument();
      await waitFor(() => expect(listVisitRequestsMock).toHaveBeenCalled());
    });

    it('con el motivo escrito, el velo no lo cierra y conserva el texto', async () => {
      await openCloseCaseDialog();
      fireEvent.change(screen.getByLabelText('Motivo del cierre'), {
        target: { value: 'El cliente desistió' },
      });

      pressVeil();

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByLabelText('Motivo del cierre')).toHaveValue('El cliente desistió');
    });

    it('sin cambios, el velo lo cierra', async () => {
      await openCloseCaseDialog();

      pressVeil();

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('la × no colisiona por prefijo con las acciones «Cerrar el caso» de las filas', async () => {
      await openCloseCaseDialog();

      const close = screen.getByRole('button', { name: 'Cerrar revisión de la visita' });
      expect(close).toBeInTheDocument();
      // Solo las dos filas; el nombre de la × no empieza por «Cerrar el caso».
      expect(screen.getAllByRole('button', { name: /^Cerrar el caso/i })).toHaveLength(2);
    });
  });
});
