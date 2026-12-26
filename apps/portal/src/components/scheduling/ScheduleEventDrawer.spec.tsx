import { fireEvent, render, screen } from '@testing-library/react';
import { ExecutionOrderStatus, ScheduleEventStatus, WfmWorkType } from '@iwana/shared';
import type { WfmScheduleEvent } from '@/lib/api-client';
import { ScheduleEventDrawer } from './ScheduleEventDrawer';

jest.mock('./agenda-zone', () => require('./agenda-zone.test-double').agendaZoneDouble());

const baseEvent: WfmScheduleEvent = {
  id: 'evt-1',
  tenantId: 'tenant-1',
  title: 'Instalación fibra óptica',
  type: WfmWorkType.INSTALLATION,
  status: ScheduleEventStatus.SCHEDULED,
  scheduledStartAt: '2026-07-27T10:00:00.000Z',
  scheduledEndAt: '2026-07-27T11:00:00.000Z',
  assignedUserId: 'tech-1',
  address: 'Calle 10 #5-30',
  municipality: 'Bogotá',
  sector: 'Chapinero',
  description: 'Instalación de servicio FTTH',
  workOrderId: null,
  executionOrderId: null,
  assignedTeamId: null,
  latitude: null,
  longitude: null,
  expedienteId: null,
  subscriberId: null,
  organizationSiteId: null,
  ticketId: null,
  contractId: null,
  createdBy: 'user-1',
  updatedBy: 'user-1',
  createdAt: '2026-07-27T08:00:00.000Z',
  updatedAt: '2026-07-27T09:00:00.000Z',
  deletedAt: null,
};

const baseProps = {
  open: true,
  event: baseEvent,
  technician: null,
  executionOrder: null,
  onOpenChange: jest.fn(),
  onRetry: jest.fn().mockResolvedValue(undefined),
  onRefreshDetail: jest.fn().mockResolvedValue(undefined),
  isLoading: false,
  error: null,
  canReschedule: true,
};

describe('ScheduleEventDrawer — coordinación', () => {
  // ─── Positive: estados de carga ───
  it('muestra skeleton de carga cuando isLoading es true', () => {
    render(<ScheduleEventDrawer {...baseProps} isLoading />);
    expect(screen.getByLabelText('Cargando detalle de la visita')).toBeInTheDocument();
  });

  it('muestra error con botón de reintento cuando hay error', () => {
    const onRetry = jest.fn().mockResolvedValue(undefined);
    render(
      <ScheduleEventDrawer
        {...baseProps}
        event={null}
        error="Servicio no disponible"
        onRetry={onRetry}
      />,
    );

    expect(screen.getByText('No fue posible cargar el detalle')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('no muestra reintento si no recibe un handler efectivo', () => {
    const { onRetry: _onRetry, ...propsWithoutRetry } = baseProps;
    render(<ScheduleEventDrawer {...propsWithoutRetry} error="Servicio no disponible" />);

    expect(screen.getByText('No fue posible cargar el detalle')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
  });

  it('muestra estado vacío cuando no hay evento', () => {
    render(<ScheduleEventDrawer {...baseProps} event={null} />);
    expect(screen.getByText('Visita no disponible')).toBeInTheDocument();
    expect(screen.getByText(/Selecciona otra visita/)).toBeInTheDocument();
  });

  // ─── Positive: contexto operativo ───
  it('muestra badges de tipo y estado del evento', () => {
    render(<ScheduleEventDrawer {...baseProps} />);
    expect(screen.getByText('Instalación')).toBeInTheDocument();
    expect(screen.getByText('Programada')).toBeInTheDocument();
  });

  it('muestra coordenadas cuando el evento las tiene', () => {
    const event = {
      ...baseEvent,
      latitude: '4.43712',
      longitude: '-74.52198',
    };
    render(<ScheduleEventDrawer {...baseProps} event={event} />);
    expect(screen.getByText(/Coordenadas:/)).toBeInTheDocument();
    expect(screen.getByText(/4\.43712, -74\.52198/)).toBeInTheDocument();
  });

  it('muestra ventana programada, responsable y ubicación en contexto', () => {
    render(<ScheduleEventDrawer {...baseProps} />);
    // La ventana se formatea con la fecha local
    expect(screen.getByText(/Calle 10 #5-30/)).toBeInTheDocument();
    expect(screen.getByText(/Chapinero/)).toBeInTheDocument();
    expect(screen.getByText(/Bogotá/)).toBeInTheDocument();
  });

  // ─── Positive: resumen de OT ───
  it('muestra la sección de resumen de OT', () => {
    render(<ScheduleEventDrawer {...baseProps} />);
    expect(screen.getByText('Orden vinculada — qué aporta')).toBeInTheDocument();
    expect(
      screen.getByText(/Solo lo que la orden añade o cambia respecto a la visita/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Visita sin orden vinculada/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Actualizar detalle' })).toBeInTheDocument();
  });

  it('no promete actualizar el detalle cuando la agenda no recibe handler', () => {
    const { onRefreshDetail: _onRefreshDetail, ...propsWithoutRefresh } = baseProps;
    render(<ScheduleEventDrawer {...propsWithoutRefresh} />);

    expect(
      screen.getByText(/No hay una acción para actualizar el detalle disponible/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Actualizar detalle' })).not.toBeInTheDocument();
  });

  it('no usa el handler de reintento como sustituto de actualizar el detalle', () => {
    const { onRefreshDetail: _onRefreshDetail, ...propsWithoutRefresh } = baseProps;
    render(<ScheduleEventDrawer {...propsWithoutRefresh} />);

    expect(screen.queryByRole('button', { name: 'Actualizar detalle' })).not.toBeInTheDocument();
  });

  it('prioriza actualizar el detalle antes de abrir la OT cuando hay error de consulta', () => {
    const event = { ...baseEvent, executionOrderId: 'eo-001' };
    render(<ScheduleEventDrawer {...baseProps} event={event} onOpenExecutionOrder={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Actualizar detalle' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Abrir orden de trabajo' }),
    ).not.toBeInTheDocument();
  });

  it('no muestra enlace a OT cuando no hay executionOrderId', () => {
    render(<ScheduleEventDrawer {...baseProps} />);
    expect(
      screen.queryByRole('button', { name: 'Abrir orden de trabajo' }),
    ).not.toBeInTheDocument();
  });

  it('explica cuando la OT vinculada aún no está disponible sin ofrecer una acción inefectiva', () => {
    const event = { ...baseEvent, executionOrderId: 'eo-001' };
    render(<ScheduleEventDrawer {...baseProps} event={event} />);

    expect(screen.getByText('Orden no disponible')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reintentar/ })).not.toBeInTheDocument();
  });

  it('separa la advertencia de la orden de trabajo del error de la OT', () => {
    const event = { ...baseEvent, executionOrderId: 'eo-001', workOrderId: 'wo-001' };
    render(
      <ScheduleEventDrawer
        {...baseProps}
        event={event}
        workOrderWarning="La orden de trabajo vinculada no está disponible."
        executionOrderError="No fue posible consultar la ejecución en Operaciones."
      />,
    );

    expect(screen.getByText('Orden de trabajo no disponible')).toBeInTheDocument();
    expect(screen.getByText('No fue posible cargar el resumen')).toBeInTheDocument();
    expect(
      screen.getByText('No fue posible consultar la ejecución en Operaciones.'),
    ).toBeInTheDocument();
  });

  // ─── Positive: acción de coordinación ───
  it('muestra "Mover a pendientes" cuando canReschedule es true y el evento no es terminal', () => {
    render(<ScheduleEventDrawer {...baseProps} canReschedule onOpenMoveToPending={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Mover a pendientes' })).toBeInTheDocument();
  });

  it('no muestra "Mover a pendientes" cuando canReschedule es false', () => {
    render(<ScheduleEventDrawer {...baseProps} canReschedule={false} />);
    expect(screen.queryByRole('button', { name: 'Mover a pendientes' })).not.toBeInTheDocument();
  });

  it('no muestra "Mover a pendientes" cuando el evento es terminal', () => {
    const event = { ...baseEvent, status: ScheduleEventStatus.COMPLETED };
    render(<ScheduleEventDrawer {...baseProps} event={event} canReschedule />);
    expect(screen.queryByRole('button', { name: 'Mover a pendientes' })).not.toBeInTheDocument();
  });

  it('muestra aviso de evento terminal cuando está cerrado', () => {
    const event = { ...baseEvent, status: ScheduleEventStatus.COMPLETED };
    render(<ScheduleEventDrawer {...baseProps} event={event} />);
    // Spec 2026-12-17 §6: el panel dice «La visita está cerrada…» (el verbo «evento» sale del texto visible).
    expect(
      screen.getByText('La visita está cerrada y solo puede consultarse.'),
    ).toBeInTheDocument();
  });

  // ════════════════════════════════════════════
  // NEGATIVE: verifica que NO hay ejecución de campo
  // ════════════════════════════════════════════

  it('NO contiene botones de transición de evento de campo (Confirmar agenda)', () => {
    render(<ScheduleEventDrawer {...baseProps} />);
    expect(screen.queryByRole('button', { name: 'Confirmar agenda' })).not.toBeInTheDocument();
  });

  it('NO contiene botones de transición de evento de campo (Marcar en ruta)', () => {
    render(<ScheduleEventDrawer {...baseProps} />);
    expect(screen.queryByRole('button', { name: 'Marcar en ruta' })).not.toBeInTheDocument();
  });

  it('NO contiene botones de transición de evento de campo (Iniciar atención)', () => {
    render(<ScheduleEventDrawer {...baseProps} />);
    expect(screen.queryByRole('button', { name: 'Iniciar atención' })).not.toBeInTheDocument();
  });

  it('NO contiene botones de transición de evento de campo (Cerrar atención)', () => {
    render(<ScheduleEventDrawer {...baseProps} />);
    expect(screen.queryByRole('button', { name: 'Cerrar atención' })).not.toBeInTheDocument();
  });

  it('NO contiene botones de transición de evento de campo (Marcar sin atención)', () => {
    render(<ScheduleEventDrawer {...baseProps} />);
    expect(screen.queryByRole('button', { name: 'Marcar sin atención' })).not.toBeInTheDocument();
  });

  it('NO contiene botones de transición de evento de campo (Confirmar nueva franja)', () => {
    render(<ScheduleEventDrawer {...baseProps} />);
    expect(
      screen.queryByRole('button', { name: 'Confirmar nueva franja' }),
    ).not.toBeInTheDocument();
  });

  it('NO contiene el botón "Aplicar estado" para eventos terminales', () => {
    const event = { ...baseEvent, status: ScheduleEventStatus.COMPLETED };
    render(<ScheduleEventDrawer {...baseProps} event={event} />);
    expect(screen.queryByRole('button', { name: 'Aplicar estado' })).not.toBeInTheDocument();
  });

  it('NO contiene selectores genéricos de estado', () => {
    render(<ScheduleEventDrawer {...baseProps} />);
    // No debe haber un dropdown/select para cambiar estado
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('NO contiene formularios de actividad de campo', () => {
    render(<ScheduleEventDrawer {...baseProps} />);
    expect(screen.queryByText('Checklist de instalación')).not.toBeInTheDocument();
    expect(screen.queryByText('Trabajo realizado')).not.toBeInTheDocument();
    expect(screen.queryByText('Equipos y materiales')).not.toBeInTheDocument();
    expect(screen.queryByText('Evidencias y conformidad')).not.toBeInTheDocument();
  });

  it('NO contiene controles de ejecución (iniciar, bloquear, cerrar)', () => {
    render(<ScheduleEventDrawer {...baseProps} />);
    expect(screen.queryByRole('button', { name: 'Iniciar ejecución' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Bloquear/ })).not.toBeInTheDocument();
  });

  it('NO expone UUID como contenido principal', () => {
    // El ID del evento no debe ser texto visible prominente
    render(<ScheduleEventDrawer {...baseProps} />);
    // El id técnico no debe estar en un heading o label principal.
    // Se busca en `document.body` y no en el `container` del render: el cajón se
    // portala al body, así que un `container` vacío haría pasar la aserción sin
    // recorrer un solo encabezado.
    const headings = document.body.querySelectorAll('h2, h3');
    for (const heading of headings) {
      expect(heading.textContent).not.toContain(baseEvent.id);
    }
  });

  // ─── Cobertura: historial de cambios ───
  it('muestra sección de historial de cambios', () => {
    render(<ScheduleEventDrawer {...baseProps} />);
    expect(screen.getByText('Historial de cambios')).toBeInTheDocument();
  });
});

// Reagendar visita (spec 2026-12-17): CA-RG-01, 02, 12, 13 y 25 en el detalle.
describe('ScheduleEventDrawer — Reagendar visita', () => {
  const withReschedule = {
    ...baseProps,
    onOpenReschedule: jest.fn(),
    onOpenMoveToPending: jest.fn(),
  };

  it('CA-RG-01: «Reagendar» acompaña a «Mover a pendientes» y abre el diálogo', () => {
    const onOpenReschedule = jest.fn();
    render(<ScheduleEventDrawer {...withReschedule} onOpenReschedule={onOpenReschedule} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reagendar' }));
    expect(onOpenReschedule).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Mover a pendientes' })).toBeInTheDocument();
  });

  it('R9: sin permiso de despacho no hay ninguna acción', () => {
    render(<ScheduleEventDrawer {...withReschedule} canReschedule={false} />);
    expect(screen.queryByRole('button', { name: 'Reagendar' })).not.toBeInTheDocument();
  });

  it.each([
    [ScheduleEventStatus.EN_ROUTE, 'No se puede reagendar mientras la visita está en ruta.'],
    [ScheduleEventStatus.IN_PROGRESS, 'No se puede reagendar mientras la visita está en progreso.'],
  ])('CA-RG-02: %s no ofrece «Reagendar» y dice por qué', (status, text) => {
    render(<ScheduleEventDrawer {...withReschedule} event={{ ...baseEvent, status }} />);
    expect(screen.queryByRole('button', { name: 'Reagendar' })).not.toBeInTheDocument();
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('una visita vencida lleva a «Visitas sin realizar»', () => {
    render(
      <ScheduleEventDrawer
        {...withReschedule}
        event={{ ...baseEvent, status: ScheduleEventStatus.EXPIRED }}
      />,
    );
    expect(screen.getByRole('link', { name: 'Visitas sin realizar' })).toHaveAttribute(
      'href',
      '/dashboard/scheduling/unrealized-visits',
    );
  });

  it('una orden vinculada en curso bloquea «Reagendar»', () => {
    render(
      <ScheduleEventDrawer
        {...withReschedule}
        executionOrder={{ status: ExecutionOrderStatus.IN_PROGRESS } as never}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Reagendar' })).not.toBeInTheDocument();
    expect(
      screen.getByText('No se puede reagendar: la orden vinculada ya está en curso.'),
    ).toBeInTheDocument();
  });

  it('CA-RG-13: el historial muestra la hora y solo nombra responsables cuando existen y cambian', () => {
    const entry = (id: string, from: string | null, to: string | null) => ({
      id,
      changedAt: '2026-12-16T15:00:00.000Z',
      fromStartAt: '2026-12-17T14:00:00.000Z',
      toStartAt: '2026-12-18T14:00:00.000Z',
      fromAssignedUserId: from,
      toAssignedUserId: to,
      reason: 'El cliente pidió el cambio',
    });
    render(
      <ScheduleEventDrawer
        {...withReschedule}
        rescheduleHistory={{
          status: 'ready',
          items: [entry('h1', 'tech-1', 'tech-2'), entry('h2', null, null)] as never,
        }}
        techniciansById={new Map()}
      />,
    );
    const items = screen.getAllByText(/Reagendada de/);
    expect(items).toHaveLength(2);
    expect(screen.getAllByText(/^Responsable: .+ a .+\.$/)).toHaveLength(1);
  });

  it('si el historial falla, el resto sigue y se puede volver a cargar', () => {
    const retry = jest.fn();
    render(
      <ScheduleEventDrawer
        {...withReschedule}
        rescheduleHistory={{ status: 'error' }}
        onRetryRescheduleHistory={retry}
      />,
    );
    expect(screen.getByRole('button', { name: 'Reagendar' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Volver a cargar' }));
    expect(retry).toHaveBeenCalled();
  });
});
