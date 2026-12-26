import { fireEvent, render, screen, within } from '@testing-library/react';
import { ScheduleEventStatus, WfmWorkType } from '@iwana/shared';
import type { InternalUser, WfmScheduleEvent } from '@/lib/api-client';
import { ScheduleList } from './ScheduleList';

jest.mock('./agenda-zone', () => require('./agenda-zone.test-double').agendaZoneDouble());

function buildEvent(
  id: string,
  title: string,
  status: ScheduleEventStatus = ScheduleEventStatus.SCHEDULED,
): WfmScheduleEvent {
  return {
    id,
    tenantId: 'tenant-1',
    workOrderId: null,
    title,
    description: 'Evento operativo',
    type: WfmWorkType.INSTALLATION,
    status,
    assignedUserId: 'tech-1',
    assignedTeamId: null,
    scheduledStartAt: '2026-06-05T08:00:00.000Z',
    scheduledEndAt: '2026-06-05T10:00:00.000Z',
    address: 'Cra 10',
    sector: 'Centro',
    municipality: 'Bogotá',
    latitude: null,
    longitude: null,
    expedienteId: null,
    subscriberId: null,
    organizationSiteId: null,
    ticketId: null,
    contractId: null,
    createdBy: 'admin-1',
    updatedBy: null,
    createdAt: '2026-06-05T07:00:00.000Z',
    updatedAt: '2026-06-05T07:00:00.000Z',
    deletedAt: null,
  };
}

function buildTechnician(): InternalUser {
  return {
    id: 'tech-1',
    email: 'luisa@example.com',
    role: 'TECHNICIAN',
    status: 'ACTIVE',
    tenantId: 'tenant-1',
    mfaEnabled: true,
    mfaRequired: false,
    isOperationalResource: true,
    emailVerified: true,
    passwordResetRequired: false,
    lastLoginAt: null,
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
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

describe('ScheduleList', () => {
  const list = (
    events: WfmScheduleEvent[],
    props: Partial<Parameters<typeof ScheduleList>[0]> = {},
  ) => (
    <ScheduleList
      events={events}
      techniciansById={new Map([['tech-1', buildTechnician()]])}
      rangeLabel="9 dic - 15 dic"
      onSelectEvent={jest.fn()}
      {...props}
    />
  );
  const card = (name: string) =>
    within(screen.getByRole('group', { name: 'Cifras de las visitas del rango' })).getByRole(
      'button',
      { name: new RegExp(`^${name}`) },
    );
  const chip = (name: RegExp) => screen.getByRole('button', { name });
  const titles = () =>
    screen.queryAllByRole('rowheader').map((cell) => cell.querySelector('span')?.textContent);
  const mixed = () => [
    buildEvent('e1', 'Borrador', ScheduleEventStatus.DRAFT),
    buildEvent('e2', 'Programada'),
    buildEvent('e3', 'Reagendada', ScheduleEventStatus.RESCHEDULED),
    buildEvent('e4', 'En curso', ScheduleEventStatus.IN_PROGRESS),
    buildEvent('e5', 'Terminada', ScheduleEventStatus.COMPLETED),
    buildEvent('e6', 'Cancelada', ScheduleEventStatus.CANCELLED),
    buildEvent('e7', 'Vencida', ScheduleEventStatus.EXPIRED),
  ];

  it('entra en «Total», con todas las visitas, y «Ver detalle» sigue en el menú de la fila', () => {
    const onSelectEvent = jest.fn();
    const events = mixed();
    render(list(events, { onSelectEvent }));

    expect(screen.getByRole('heading', { name: 'Visitas del rango' })).toBeInTheDocument();
    expect(screen.queryByText('Todo el rango, sin recortes')).not.toBeInTheDocument();
    expect(screen.queryByText('7 tareas')).not.toBeInTheDocument();
    expect(card('Total')).toHaveAttribute('aria-pressed', 'true');
    expect(card('Total')).toHaveTextContent('Total7Todo el rango');
    expect(card('Por atender')).toHaveTextContent('4Siguen abiertas');
    expect(card('Completadas')).toHaveTextContent('1Visitas terminadas');
    expect(card('No realizadas')).toHaveTextContent('2No se hicieron');
    expect(titles()).toHaveLength(7);
    expect(
      screen.getByRole('table', { name: 'Visitas de 9 dic - 15 dic: Total' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: 'Visitas de 9 dic - 15 dic: Total' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Visita' })).toBeInTheDocument();
    expect(screen.queryByText(/Usa la tabla para revisar/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Más acciones de Programada' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ver detalle' }));
    // Una vez: el clic del menú no abre además la fila.
    expect(onSelectEvent).toHaveBeenCalledTimes(1);
    expect(onSelectEvent).toHaveBeenCalledWith(events[1]);
  });

  it('cada tarjeta filtra con su reparto y «Programada» incluye la heredada «Reagendada»', () => {
    render(list(mixed()));

    fireEvent.click(card('Por atender'));
    expect(titles()).toEqual(['Borrador', 'Programada', 'Reagendada', 'En curso']);
    const parts = screen.getByRole('group', { name: 'Reparto de Por atender' });
    expect(
      within(parts)
        .getAllByRole('button')
        .map((part) => part.getAttribute('aria-label')),
    ).toEqual([
      'Borrador, 1 visita',
      'Programada, 2 visitas',
      'En ruta, 0 visitas',
      'En progreso, 1 visita',
    ]);
    expect(screen.getByText('4 visitas en Por atender')).toBeInTheDocument();

    fireEvent.click(chip(/^Programada,/));
    expect(chip(/^Programada,/)).toHaveAttribute('aria-pressed', 'true');
    expect(titles()).toEqual(['Programada', 'Reagendada']);
    expect(screen.getByText('2 visitas en Por atender, Programada')).toBeInTheDocument();
    expect(
      screen.getByRole('table', { name: 'Visitas de 9 dic - 15 dic: Por atender, Programada' }),
    ).toBeInTheDocument();

    // Volver a pulsar el tramo lo quita; volver a pulsar la tarjeta la conserva.
    fireEvent.click(chip(/^Programada,/));
    expect(titles()).toHaveLength(4);
    fireEvent.click(card('Por atender'));
    expect(card('Por atender')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(chip(/^En ruta,/));
    expect(screen.getByText('No hay visitas en este grupo')).toBeInTheDocument();
    expect(screen.queryByText('No hay visitas en el rango')).not.toBeInTheDocument();
  });

  it('en «Total» cada tramo elige su tarjeta y lleva allí el foco', () => {
    render(list(mixed()));

    fireEvent.click(chip(/^No realizadas, 2 visitas$/));
    expect(card('No realizadas')).toHaveAttribute('aria-pressed', 'true');
    expect(card('No realizadas')).toHaveFocus();
    expect(titles()).toEqual(['Cancelada', 'Vencida']);
  });

  it('conserva la selección al recargar el mismo rango y vuelve a «Total» al cambiarlo', () => {
    const { rerender } = render(list(mixed()));
    fireEvent.click(card('Completadas'));

    rerender(list(mixed()));
    expect(card('Completadas')).toHaveAttribute('aria-pressed', 'true');

    rerender(list(mixed(), { rangeLabel: '16 dic - 22 dic' }));
    expect(card('Total')).toHaveAttribute('aria-pressed', 'true');
  });

  it('poner y quitar el filtro de estado vuelve a «Total», sin revivir la selección', () => {
    const { rerender } = render(list(mixed()));
    fireEvent.click(card('Completadas'));

    rerender(list(mixed(), { statusFilter: ScheduleEventStatus.CANCELLED }));
    expect(card('No realizadas')).toHaveAttribute('aria-pressed', 'true');
    rerender(list(mixed()));
    expect(card('Total')).toHaveAttribute('aria-pressed', 'true');
    expect(titles()).toHaveLength(7);
  });

  const filtered = () => [buildEvent('e5', 'Terminada', ScheduleEventStatus.COMPLETED)];
  const bars = () =>
    screen.queryAllByRole('img').map((bar) => bar.getAttribute('aria-label') ?? '');

  it('con filtro de estado entra en su grupo y lo que no se leyó no se cuenta como 0', () => {
    render(list(filtered(), { statusFilter: ScheduleEventStatus.COMPLETED }));

    expect(card('Completadas')).toHaveAttribute('aria-pressed', 'true');
    expect(titles()).toEqual(['Terminada']);
    expect(card('Completadas')).toHaveTextContent('1Filtro: Completada');
    expect(card('Total')).toHaveTextContent('1Filtro: Completada');
    expect(card('Por atender')).toHaveTextContent('Sin datoFuera del filtro');
    expect(card('No realizadas')).toHaveTextContent('Sin datoFuera del filtro');
    // Ni las franjas nombran en 0 lo que no se leyó.
    expect(bars()).toEqual(['Completadas: Completada 1', 'Total por grupo: Completadas 1']);

    fireEvent.click(card('Por atender'));
    expect(card('Por atender')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Fuera del filtro', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getAllByText('El filtro de estado deja solo «Completada».')).toHaveLength(2);
    expect(screen.queryByText(/0 visitas/)).not.toBeInTheDocument();
    const parts = screen.getByRole('group', { name: 'Reparto de Por atender' });
    expect(
      within(parts)
        .getAllByRole('button')
        .map((part) => part.textContent),
    ).toEqual(['Borrador', 'Programada', 'En ruta', 'En progreso']);
  });

  it('dentro del grupo filtrado, los demás estados van sin conteo', () => {
    render(
      list([buildEvent('e4', 'En curso', ScheduleEventStatus.IN_PROGRESS)], {
        statusFilter: ScheduleEventStatus.IN_PROGRESS,
      }),
    );
    const parts = screen.getByRole('group', { name: 'Reparto de Por atender' });
    expect(
      within(parts)
        .getAllByRole('button')
        .map((part) => part.getAttribute('aria-label') ?? part.textContent),
    ).toEqual(['Borrador', 'Programada', 'En ruta', 'En progreso, 1 visita']);

    fireEvent.click(within(parts).getByRole('button', { name: 'Borrador' }));
    expect(screen.getAllByText('El filtro de estado deja solo «En progreso».')).toHaveLength(2);
  });

  it('con la carga recortada, «Total» no dice que es todo el rango', () => {
    render(list(mixed(), { truncated: true }));
    for (const name of ['Por atender', 'Completadas', 'No realizadas', 'Total']) {
      expect(card(name)).toHaveTextContent('Solo las cargadas');
    }
    expect(screen.queryByText('Todo el rango')).not.toBeInTheDocument();
  });

  it('recortada y con filtro, «Total» dice «Solo las cargadas» antes que el filtro', () => {
    render(list(filtered(), { statusFilter: ScheduleEventStatus.COMPLETED, truncated: true }));
    expect(card('Total')).toHaveTextContent('1Solo las cargadas');
    expect(card('Completadas')).toHaveTextContent('1Solo las cargadas');
  });

  it('muestra estado vacío cuando no hay eventos', () => {
    render(
      <ScheduleList
        events={[]}
        techniciansById={new Map()}
        rangeLabel="9 dic - 15 dic"
        onSelectEvent={jest.fn()}
      />,
    );
    expect(screen.getByText('No hay visitas en el rango')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Visita' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nueva visita' })).not.toBeInTheDocument();
    expect(
      screen.getByText('Prueba otro rango o vuelve a Día para revisar una jornada específica.'),
    ).toBeInTheDocument();
  });

  // CA-RG-25: el menú «⋯» de la fila es la única superficie de la Agenda con acciones.
  describe('menú «⋯»', () => {
    const open = (events = [buildEvent('evt-1', 'Instalación GPON')], canManage = true) => {
      const onSelectEvent = jest.fn();
      const onReschedule = jest.fn();
      const onMoveToPending = jest.fn();
      render(
        <ScheduleList
          events={events}
          techniciansById={new Map([['tech-1', buildTechnician()]])}
          rangeLabel="9 dic - 15 dic"
          onSelectEvent={onSelectEvent}
          canManage={canManage}
          onReschedule={onReschedule}
          onMoveToPending={onMoveToPending}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Más acciones de Instalación GPON' }));
      return { onSelectEvent, onReschedule, onMoveToPending };
    };

    it('con permiso ofrece Ver detalle, Reagendar y Mover a pendientes', () => {
      const { onSelectEvent, onReschedule } = open();
      expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
        'Ver detalle',
        'Reagendar',
        'Mover a pendientes',
      ]);
      fireEvent.click(screen.getByRole('menuitem', { name: 'Reagendar' }));
      expect(onReschedule).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'evt-1' }),
        expect.anything(),
      );
      expect(onSelectEvent).not.toHaveBeenCalled();
    });

    it('sin permiso solo deja Ver detalle', () => {
      open([buildEvent('evt-1', 'Instalación GPON')], false);
      expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
        'Ver detalle',
      ]);
    });

    it('una visita en curso no ofrece Reagendar', () => {
      open([buildEvent('evt-1', 'Instalación GPON', ScheduleEventStatus.IN_PROGRESS)]);
      expect(screen.queryByRole('menuitem', { name: 'Reagendar' })).not.toBeInTheDocument();
    });
  });
});
