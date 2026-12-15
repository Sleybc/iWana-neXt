import { render, screen, within } from '@testing-library/react';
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
      title: 'Evento atrasado',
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

describe('SchedulingDashboard', () => {
  // Condición del orquestador (ola 4 · B6 H2): los conteos que antes eran tarjetas propias siguen
  // visibles como texto dentro de las métricas del tablero del DS.
  it('mantiene visibles Programadas hoy, Alta prioridad, En ruta y Próximos 7 días con su número', () => {
    renderDashboard();

    expect(screen.getByText(/Programadas hoy: 5/)).toBeVisible();
    expect(screen.getByText(/En ruta: 3/)).toBeVisible();
    expect(screen.getByText(/Próximos 7 días: 9/)).toBeVisible();
    expect(screen.getByText(/Alta prioridad: 3/)).toBeVisible();
    // Vocabulario aprobado en B7: «Listas para agendar», no «Listas».
    expect(screen.getByText(/Listas para agendar: 4/)).toBeVisible();
  });

  it('muestra las cuatro métricas principales con su valor', () => {
    renderDashboard();

    for (const [label, value] of [
      ['Pendientes por agendar', '6'],
      ['Activas hoy', '4'],
      ['Atrasadas', '2'],
      ['En riesgo', '1'],
    ] as const) {
      const heading = screen.getByText(label);
      expect(heading).toBeVisible();
      // La tarjeta es el ancestro más cercano que contiene también su valor.
      let card = heading.parentElement;
      while (card && within(card).queryAllByText(value).length === 0) card = card.parentElement;
      expect(card).not.toBeNull();
      expect(within(card as HTMLElement).getAllByText(value)[0]).toBeVisible();
    }
  });

  it('sin resumen no inventa conteos', () => {
    renderDashboard({ summary: null, state: 'loading' });

    expect(screen.queryByText(/Programadas hoy:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Alta prioridad:/)).not.toBeInTheDocument();
  });
});
