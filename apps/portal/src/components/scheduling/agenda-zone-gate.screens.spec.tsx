/**
 * Contrato v2.43, CA 14: sin la zona de la empresa, ninguna de las tres pantallas de la Agenda
 * pinta horas ni ofrece agendar, y nunca cae a la hora del navegador. Aquí corre el
 * `AgendaZoneGate` REAL (las demás specs lo sustituyen con `agenda-zone.test-double`): la zona
 * falla con el servidor caído y con una zona que el motor no reconoce.
 * Con el navegador en Los Ángeles o Madrid (`jest.tz.config.js`) tampoco aparece su hora.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { wfmApi } from '@/lib/api-client';
import { AGENDA_ZONE_ERROR_MESSAGE, AGENDA_ZONE_INVALID_MESSAGE } from './agenda-zone';
import { PendingVisitRequestsView } from './PendingVisitRequestsView';
import { SchedulingClient } from './SchedulingClient';
import { UnrealizedVisitsView } from './UnrealizedVisitsView';

jest.mock('next/navigation', () => ({
  usePathname: () => '/dashboard/scheduling/agenda',
  useRouter: (() => {
    let router: { replace: jest.Mock; push: jest.Mock } | undefined;
    return () => (router ??= { replace: jest.fn(), push: jest.fn() });
  })(),
  useSearchParams: () => new URLSearchParams(),
}));

jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: (() => {
    const auth = {
      user: { id: 'user-1', role: 'ADMIN', type: 'tenant', tenantId: 'tenant-1' },
      isLoading: false,
    };
    return () => auth;
  })(),
}));

// Todas las claves concedidas: el único motivo para no ver contenido es la zona.
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: (() => {
    const permissions = { hasPermission: () => true };
    return () => permissions;
  })(),
}));

// Si el Gate dejara pasar el contenido, estos datos pintarían horas y acciones de agendar.
jest.mock('@/lib/api-client', () => {
  class MockApiError extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  }
  const request = {
    id: 'vr-1',
    status: 'REQUIRES_RESCHEDULE',
    originContext: 'MANUAL',
    originRef: null,
    originLabel: 'Manual',
    customerDisplayName: 'María Gómez',
    workType: 'INSTALLATION',
    priority: 'HIGH',
    title: 'Instalación GPON barrio norte',
    description: null,
    address: 'Cra 10 # 10 - 10',
    municipality: 'Bogotá',
    sector: 'Chapinero',
    requestedWindowStartAt: '2026-06-01T14:00:00.000Z',
    requestedWindowEndAt: '2026-06-01T18:00:00.000Z',
    scheduledAt: '2026-06-01T14:00:00.000Z',
    scheduledStartAt: '2026-06-01T14:00:00.000Z',
    scheduledEndAt: '2026-06-01T16:00:00.000Z',
    organizationSiteId: null,
    expedienteId: null,
    ticketId: null,
    scheduleEventId: null,
    createdAt: '2026-05-30T12:00:00.000Z',
    updatedAt: '2026-05-30T12:00:00.000Z',
  };
  const event = {
    id: 'evt-1',
    type: 'INSTALLATION',
    status: 'SCHEDULED',
    title: 'Instalación GPON barrio norte',
    scheduledStartAt: '2026-06-01T14:00:00.000Z',
    scheduledEndAt: '2026-06-01T16:00:00.000Z',
    assignedUserId: null,
    address: 'Cra 10 # 10 - 10',
    createdAt: '2026-05-30T12:00:00.000Z',
    updatedAt: '2026-05-30T12:00:00.000Z',
  };
  const meta = { total: 1, page: 1, limit: 100, totalPages: 1, nextCursor: null, hasMore: false };
  // Cualquier otra consulta responde vacía en lugar de romper el montaje.
  const group = (known: Record<string, unknown>) =>
    new Proxy(known, {
      get: (target, key: string) =>
        key in target ? target[key] : jest.fn().mockResolvedValue({ items: [], data: [], meta }),
    });
  return {
    ApiError: MockApiError,
    wfmApi: group({
      agendaSettings: jest.fn(),
      visitRequests: group({
        list: jest.fn().mockResolvedValue({ items: [request], meta }),
        filterOptions: jest.fn().mockResolvedValue({ municipalities: [], sectors: [] }),
      }),
      events: group({ list: jest.fn().mockResolvedValue({ data: [event], meta }) }),
      eligibleAssignees: { list: jest.fn().mockResolvedValue([]) },
      nonRealizationCauses: { list: jest.fn().mockResolvedValue([]) },
    }),
    assuranceApi: group({}),
    crmApi: group({}),
    tasksApi: group({}),
    usersApi: group({}),
  };
});

const agendaSettings = wfmApi.agendaSettings as jest.Mock;

// Deja pasar las cargas de datos que un Gate roto dispararía antes de comprobar la pantalla.
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

const SCREENS = [
  ['Agenda', 'Agenda', () => <SchedulingClient surface="agenda" />],
  ['Visitas pendientes', 'Visitas pendientes', () => <PendingVisitRequestsView />],
  ['Visitas sin realizar', 'Visitas sin realizar', () => <UnrealizedVisitsView />],
] as const;

const FAILURES = [
  [
    'el servidor falla',
    () => agendaSettings.mockRejectedValue(new Error('red')),
    AGENDA_ZONE_ERROR_MESSAGE,
  ],
  [
    'la zona es inválida',
    () => agendaSettings.mockResolvedValue({ timezone: 'No/Existe' }),
    AGENDA_ZONE_INVALID_MESSAGE,
  ],
] as const;

describe('las tres pantallas de la Agenda sin la zona de la empresa (Gate real)', () => {
  beforeEach(() => {
    agendaSettings.mockReset();
    (wfmApi.visitRequests.list as jest.Mock).mockClear();
    (wfmApi.events.list as jest.Mock).mockClear();
  });

  describe.each(SCREENS)('%s', (_name, title, renderScreen) => {
    it.each(FAILURES)(
      'cuando %s: aviso, «Reintentar», ninguna hora ni acción de agendar',
      async (_failure, arrange, message) => {
        arrange();
        const { container } = render(renderScreen());

        expect(await screen.findByText(message)).toBeInTheDocument();
        await settle();
        // Sin zona no se pide ningún dato: ni solicitudes ni eventos.
        expect(wfmApi.visitRequests.list).not.toHaveBeenCalled();
        expect(wfmApi.events.list).not.toHaveBeenCalled();
        expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();

        // Sin horas, ni la de la empresa ni la del navegador.
        expect(container.textContent).not.toMatch(/\d{1,2}:\d{2}/);
        expect(screen.queryByText(/^Hora de /)).not.toBeInTheDocument();
        expect(screen.queryByText('Hoy')).not.toBeInTheDocument();
        expect(screen.queryByRole('grid')).not.toBeInTheDocument();
        // Sin acciones de agendar ni de abrir una franja.
        for (const action of [
          /Nueva (solicitud|visita)/i,
          /Crear evento/i,
          /Confirmar agenda/i,
          /Abrir despacho/i,
          /Agendar/i,
          /Reagendar/i,
          /Calcular recomendaciones/i,
        ]) {
          expect(screen.queryByRole('button', { name: action })).not.toBeInTheDocument();
          expect(screen.queryByRole('link', { name: action })).not.toBeInTheDocument();
        }
        expect(
          screen.queryByRole('radiogroup', { name: 'Vista de agenda' }),
        ).not.toBeInTheDocument();
      },
    );

    it('«Reintentar» vuelve a pedir la zona y, si sigue fallando, deja el mismo aviso', async () => {
      agendaSettings.mockRejectedValue(new Error('red'));
      render(renderScreen());

      fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));

      await waitFor(() => expect(agendaSettings).toHaveBeenCalledTimes(2));
      expect(await screen.findByText(AGENDA_ZONE_ERROR_MESSAGE)).toBeInTheDocument();
      await settle();
      expect(wfmApi.visitRequests.list).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    });

    it('mientras la zona carga tampoco hay horas ni acciones de agendar', async () => {
      agendaSettings.mockReturnValue(new Promise(() => undefined));
      const { container } = render(renderScreen());
      await settle();
      expect(wfmApi.visitRequests.list).not.toHaveBeenCalled();
      expect(wfmApi.events.list).not.toHaveBeenCalled();

      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
      expect(container.textContent).not.toMatch(/\d{1,2}:\d{2}/);
      expect(
        screen.queryByRole('button', { name: /Nueva solicitud|Crear evento/i }),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Nueva visita/i })).not.toBeInTheDocument();
    });
  });

  it('la Agenda conserva los accesos de navegación («Pendientes» y «Visitas sin realizar»)', async () => {
    agendaSettings.mockRejectedValue(new Error('red'));
    render(<SchedulingClient surface="agenda" />);

    await screen.findByText(AGENDA_ZONE_ERROR_MESSAGE);
    expect(screen.getByRole('link', { name: /Pendientes/ })).toHaveAttribute(
      'href',
      '/dashboard/scheduling/pending-visits',
    );
    expect(screen.getByRole('link', { name: /Visitas sin realizar/ })).toHaveAttribute(
      'href',
      '/dashboard/scheduling/unrealized-visits',
    );
  });
});
