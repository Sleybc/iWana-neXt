import { fireEvent, render, screen, within } from '@testing-library/react';
import { SchedulingDashboard } from './SchedulingDashboard';

jest.mock('./agenda-zone', () => require('./agenda-zone.test-double').agendaZoneDouble());

const summary = {
  todayCount: 5,
  overdueCount: 2,
  upcomingCount: 9,
  activeCount: 4,
  enRouteCount: 3,
  atRiskCount: 1,
  pendingInbox: {
    totalOpen: 6,
    readyToScheduleCount: 4,
    needsContextCount: 2,
    overdueSlaCount: 1,
    highPriorityOpenCount: 3,
  },
  alerts: [
    {
      id: 'overdue-evt-1',
      type: 'OVERDUE_EVENT',
      severity: 'critical',
      title: 'Visita atrasada',
      description: 'Instalación GPON barrio norte',
      eventId: 'evt-1',
      assignedUserId: 'tech-1',
      scheduledStartAt: '2026-05-09T13:00:00.000Z',
    },
  ],
  technicianLoad: [],
} as any;

function renderDashboard(props: Partial<Parameters<typeof SchedulingDashboard>[0]> = {}) {
  return render(
    <SchedulingDashboard
      title="Programación"
      summary={summary}
      events={[]}
      techniciansById={new Map()}
      selectedDayKey="2026-05-09"
      state="ready"
      readAt={null}
      onSelectEvent={jest.fn()}
      {...props}
    />,
  );
}

const breakdowns = {
  todayBreakdown: { notStarted: 1, enRoute: 2, inProgress: 2 },
  overdueBreakdown: { today: 1, previousDays: 1 },
  upcomingByDay: [3, 0, 2, 0, 0, 1, 0].map((count, index) => ({
    date: `2026-05-${10 + index}`,
    count,
  })),
};

const cards = () => screen.getByRole('group', { name: 'Indicadores de Programación' });
const bars = () =>
  within(cards())
    .queryAllByRole('img')
    .map((bar) => bar.getAttribute('aria-label'));

describe('SchedulingDashboard', () => {
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-05-09T15:00:00.000Z') }));
  afterEach(() => jest.useRealTimers());

  it('pinta las cuatro tarjetas con su cifra, su línea y su reparto', () => {
    renderDashboard({
      summary: {
        ...summary,
        ...breakdowns,
        // 9 abiertas con 4 listas y 2 sin contexto: «Pendiente» es el resto, 3.
        pendingInbox: { ...summary.pendingInbox!, totalOpen: 9 },
      },
    });

    expect(cards()).toHaveTextContent('Por agendar93 de alta prioridad');
    expect(cards()).toHaveTextContent('Para hoy52 en ruta');
    expect(cards()).toHaveTextContent('Atrasadas21 de días anteriores');
    expect(cards()).toHaveTextContent('Próximos 7 días63 mañana');
    expect(screen.queryByText('Activas hoy')).not.toBeInTheDocument();
    expect(screen.queryByText('En riesgo')).not.toBeInTheDocument();
    expect(bars().slice(0, 3)).toEqual([
      'Solicitudes por estado: Lista para agendar 4, Falta contexto 2, Pendiente 3',
      'Para hoy por avance: Por iniciar 1, En ruta 2, En progreso 2',
      'Atrasadas por antigüedad: De hoy 1, De días anteriores 1',
    ]);
    expect(bars()[3]).toMatch(/^Visitas de los próximos 7 días: mañana 3, \S+ 11 0, \S+ 12 2/);
  });

  it('enlazan «Por agendar», «Para hoy» y «Atrasadas»; «Próximos 7 días» informa', () => {
    renderDashboard({ summary: { ...summary, ...breakdowns } });

    const links = within(cards()).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/dashboard/scheduling/pending-visits?status=OPEN',
      '/dashboard/scheduling/agenda?view=list&fromDate=2026-05-09',
      '/dashboard/scheduling/agenda?view=list&overdue=true',
    ]);
    expect(links[0]).toHaveAccessibleName(/^Ver solicitudes por agendar/);
    expect(links[1]).toHaveAccessibleName(/^Ver la agenda de hoy/);
    expect(links[2]).toHaveAccessibleName(/^Ver las visitas atrasadas/);
  });

  it('«Atrasadas» no enlaza en 0', () => {
    renderDashboard({ summary: { ...summary, overdueCount: 0 } });

    expect(
      within(cards()).queryByRole('link', { name: /^Ver las visitas atrasadas/ }),
    ).not.toBeInTheDocument();
  });

  it('sin los repartos del servidor no inventa tramos y «Próximos 7 días» dice «Sin dato»', () => {
    renderDashboard();

    expect(cards()).toHaveTextContent('Para hoy5Abiertas de hoy');
    expect(cards()).toHaveTextContent('Atrasadas2Fuera de su franja');
    expect(cards()).toHaveTextContent('Próximos 7 díasSin dato');
    expect(bars()).toHaveLength(1);
  });

  it('con la bandeja sin leer, «Por agendar» dice «Sin dato» y ofrece reintentar', () => {
    const onRetry = jest.fn();
    renderDashboard({ summary: { ...summary, pendingInbox: null }, onRetry });

    expect(cards()).toHaveTextContent('Por agendarSin dato');
    expect(cards()).not.toHaveTextContent('alta prioridad');
    fireEvent.click(screen.getByRole('button', { name: 'Volver a cargar Por agendar' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Para hoy/)).toBeInTheDocument();
  });

  it('las cifras y las líneas llevan separador de miles', () => {
    renderDashboard({
      summary: {
        ...summary,
        ...breakdowns,
        todayCount: 12000,
        todayBreakdown: { notStarted: 9000, enRoute: 2000, inProgress: 1000 },
      },
    });

    expect(cards()).toHaveTextContent('12.0002.000 en ruta');
  });

  it('con error, las cuatro dicen «Sin dato», se anuncia y no queda ningún enlace', () => {
    renderDashboard({ summary: null, state: 'error', onRetry: jest.fn() });

    expect(within(cards()).getAllByText('Sin dato')).toHaveLength(4);
    expect(within(cards()).queryAllByRole('link')).toHaveLength(0);
    expect(within(cards()).getAllByRole('button', { name: /^Volver a cargar/ })).toHaveLength(4);
    expect(screen.getByText('No pudimos cargar el tablero.')).toBeInTheDocument();
    expect(screen.queryByText('Todo al día')).not.toBeInTheDocument();
    expect(screen.getByText('No se pudo cargar la capacidad')).toBeInTheDocument();
    expect(screen.queryByText('Sin carga operativa visible')).not.toBeInTheDocument();
  });

  it('cargando no inventa conteos', () => {
    renderDashboard({ summary: null, state: 'loading' });

    expect(screen.queryByText(/en ruta/)).not.toBeInTheDocument();
    expect(screen.queryByText(/alta prioridad/)).not.toBeInTheDocument();
    expect(screen.getByText('Cargando el tablero…')).toBeInTheDocument();
  });
});
