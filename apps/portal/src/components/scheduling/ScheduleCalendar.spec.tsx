import { useState } from 'react';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import {
  ScheduleEventStatus,
  WfmWorkType,
  WorkOrderPriority,
  WorkOrderSourceContext,
  VisitRequestStatus,
} from '@iwana/shared';
import { ScheduleCalendar } from './ScheduleCalendar';
import { setTestAgendaTimeZone } from './agenda-zone.test-double';
import { buildDailyDraftFromDrop, serializePendingVisitDragPayload } from './daily-schedule-draft';
import type { InternalUser, WfmScheduleEvent, WfmVisitRequest } from '@/lib/api-client';
import type { SchedulingCalendarDay } from './scheduling-ui';

jest.mock('./agenda-zone', () => require('./agenda-zone.test-double').agendaZoneDouble());

const technician = {
  id: 'tech-1',
  firstName: 'Luisa',
  lastName: 'Campos',
  email: 'luisa.campos@example.test',
};

type ScheduleEventFixture = {
  id: string;
  title: string;
  type: WfmWorkType;
  status: ScheduleEventStatus;
  scheduledStartAt: string;
  scheduledEndAt: string;
  assignedUserId: string | undefined;
  address: string;
  sector: string;
  municipality: string;
};

function buildEvent(overrides: Partial<ScheduleEventFixture> = {}): ScheduleEventFixture {
  return {
    id: 'evt-1',
    title: 'Instalación agenda',
    type: WfmWorkType.INSTALLATION,
    status: ScheduleEventStatus.SCHEDULED,
    // 08:00 a 10:00 de Bogotá (UTC−5).
    scheduledStartAt: '2026-06-05T13:00:00.000Z',
    scheduledEndAt: '2026-06-05T15:00:00.000Z',
    assignedUserId: 'tech-1',
    address: 'Cra 11',
    sector: 'Norte',
    municipality: 'Bogotá',
    ...overrides,
  };
}

const day = {
  key: '2026-06-05',
  // Medianoche de Bogotá (UTC−5) del 5-jun: con Z no depende de la zona del navegador.
  date: new Date('2026-06-05T05:00:00.000Z'),
  label: 'viernes 5 junio',
  shortLabel: 'JUE 05',
  events: [buildEvent()],
};

/** Día del calendario con los eventos de la prueba; el fixture omite campos que la pantalla no lee. */
const calendarDay = (events: ScheduleEventFixture[], key = day.key): SchedulingCalendarDay => ({
  ...day,
  key,
  events: events as unknown as WfmScheduleEvent[],
});

function buildPendingVisitRequest(): WfmVisitRequest {
  return {
    id: 'visit-1',
    tenantId: 'tenant-1',
    status: VisitRequestStatus.READY_TO_SCHEDULE,
    originContext: WorkOrderSourceContext.CRM,
    originRef: 'exp-1',
    originLabel: 'Expediente',
    customerDisplayName: 'Cliente Norte',
    workType: WfmWorkType.INSTALLATION,
    priority: WorkOrderPriority.NORMAL,
    title: 'Instalación fibra',
    description: null,
    requestedWindowStartAt: null,
    requestedWindowEndAt: null,
    slaDueAt: null,
    address: 'Calle 1',
    municipality: 'Bogotá',
    sector: 'Norte',
    latitude: null,
    longitude: null,
    organizationSiteId: 'site-1',
    expedienteId: null,
    subscriberId: null,
    ticketId: null,
    contractId: null,
    scheduleEventId: null,
    workOrderId: null,
    requestedByUserId: 'user-1',
    scheduledByUserId: null,
    scheduledAt: null,
    cancelledAt: null,
    cancelledByUserId: null,
    cancelReason: null,
    createdAt: '2026-06-05T08:00:00.000Z',
    updatedAt: '2026-06-05T08:00:00.000Z',
    deletedAt: null,
  };
}

const technician2 = { id: 'tech-2', firstName: 'Mario', lastName: 'Rojas' };
const techniciansById = new Map<string, any>([
  ['tech-1', technician],
  ['tech-2', technician2],
]);

/** Evento del 5-jun a la hora (Bogotá) y duración dadas. */
function eventAt(index: number, startHour: number, minutes = 30, extra = {}) {
  const start = new Date(Date.UTC(2026, 5, 5, startHour + 5, index % 2 === 0 ? 0 : 30));
  return buildEvent({
    id: `evt-${index}`,
    title: `Visita ${index}`,
    scheduledStartAt: start.toISOString(),
    scheduledEndAt: new Date(start.getTime() + minutes * 60_000).toISOString(),
    ...extra,
  });
}

const dayProps = {
  days: [day as any],
  technicians: [technician as any],
  techniciansById,
  onSelectEvent: jest.fn(),
};

function buildDraft(startAt = '2026-06-05T13:00:00.000Z', endAt = '2026-06-05T15:00:00.000Z') {
  return {
    ...buildDailyDraftFromDrop({
      visitRequestId: 'visit-1',
      organizationSiteId: 'site-1',
      workType: WfmWorkType.INSTALLATION,
      durationMinutes: 120,
      customerDisplayName: 'Cliente Norte',
      title: 'Instalación fibra',
      assignedUserId: 'tech-1',
      dayKey: '2026-06-05',
      scheduledStartAt: startAt,
      scheduledEndAt: endAt,
    }),
    validationState: 'valid' as const,
  };
}

const cell = (name: RegExp | string) => screen.getByRole('gridcell', { name });

describe('ScheduleCalendar', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    // 05:00 de Bogotá (UTC−5); un instante con Z no cambia con la zona de Jest.
    jest.setSystemTime(new Date('2026-06-05T10:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    setTestAgendaTimeZone(null);
  });

  describe('Día (§3.19)', () => {
    it('una fila por técnico con su nombre completo y su carga en horas', () => {
      render(<ScheduleCalendar {...dayProps} view="day" />);

      expect(screen.getAllByRole('grid')).toHaveLength(1);
      // v2.44 (ds-owner): «N eventos» va en el nombre accesible de la fila, además de la carga.
      expect(
        screen.getByRole('rowheader', { name: 'Luisa Campos, 1 visita, 2,0 h de 8,0 h' }),
      ).toBeVisible();
      expect(screen.getByTitle('Luisa Campos')).toBeInTheDocument();
    });

    it('el bloque dice la hora de la empresa, título, técnico, estado y tipo, y abre el detalle', () => {
      const onSelectEvent = jest.fn();
      render(<ScheduleCalendar {...dayProps} view="day" onSelectEvent={onSelectEvent} />);

      const block = screen.getByRole('button', {
        name: '08:00 a 10:00, Instalación agenda, Luisa Campos, Programada, Instalación',
      });
      fireEvent.click(block);
      expect(onSelectEvent).toHaveBeenCalledWith(expect.objectContaining({ id: 'evt-1' }));
    });

    it('la hora es la de la empresa aunque Jest corra en otra zona (Nueva York, 08:00 EDT)', () => {
      setTestAgendaTimeZone('America/New_York');
      // 12:00Z del 5-jun son las 08:00 en Nueva York (UTC−4) y las 07:00 en Bogotá.
      const ny = buildEvent({
        scheduledStartAt: '2026-06-05T12:00:00.000Z',
        scheduledEndAt: '2026-06-05T13:00:00.000Z',
      });
      render(
        <ScheduleCalendar {...dayProps} view="day" days={[{ ...day, events: [ny] } as any]} />,
      );
      expect(screen.getByRole('button', { name: /^08:00 a 09:00, / })).toBeInTheDocument();
    });

    it('una celda libre abre la creación rápida con técnico, día y hora de la empresa', () => {
      const onCreateEventSlot = jest.fn();
      render(<ScheduleCalendar {...dayProps} view="day" onCreateEventSlot={onCreateEventSlot} />);

      fireEvent.click(cell(/^Luisa Campos, 12:00$/));

      expect(onCreateEventSlot).toHaveBeenCalledWith({
        assignedUserId: 'tech-1',
        dayKey: '2026-06-05',
        scheduledStartAt: '2026-06-05T17:00:00.000Z',
        scheduledEndAt: '2026-06-05T18:00:00.000Z',
      });
      // Las franjas son de 30 min: no hay celda de las 12:15.
      expect(screen.queryByRole('gridcell', { name: /12:15/ })).not.toBeInTheDocument();
    });

    it('una franja que ya pasó se anuncia y no abre nada', () => {
      const onCreateEventSlot = jest.fn();
      render(
        <ScheduleCalendar
          {...dayProps}
          view="day"
          days={[{ ...day, key: '2026-06-04', events: [] } as any]}
          onCreateEventSlot={onCreateEventSlot}
        />,
      );

      const past = cell(/^Luisa Campos, 12:00, ya pasó$/);
      expect(past).toHaveAttribute('aria-disabled', 'true');
      fireEvent.click(past);
      expect(onCreateEventSlot).not.toHaveBeenCalled();
    });

    it('soltar un pendiente sobre una franja entrega la solicitud, el técnico y la hora', () => {
      const onPendingVisitDrop = jest.fn();
      const dragPayload = serializePendingVisitDragPayload({
        visitRequestId: 'visit-1',
        organizationSiteId: 'site-1',
        workType: WfmWorkType.INSTALLATION,
        durationMinutes: 120,
        customerDisplayName: 'Cliente Norte',
        title: 'Instalación fibra',
      });
      render(<ScheduleCalendar {...dayProps} view="day" onPendingVisitDrop={onPendingVisitDrop} />);

      const target = cell(/^Luisa Campos, 14:00$/);
      const dataTransfer = { getData: jest.fn(() => dragPayload), dropEffect: 'copy' };
      fireEvent.dragOver(target, { dataTransfer });
      fireEvent.drop(target, { dataTransfer });

      expect(onPendingVisitDrop).toHaveBeenCalledWith(
        expect.objectContaining({
          visitRequestId: 'visit-1',
          assignedUserId: 'tech-1',
          dayKey: '2026-06-05',
          scheduledStartAt: '2026-06-05T19:00:00.000Z',
          scheduledEndAt: '2026-06-05T21:00:00.000Z',
        }),
      );
    });

    it('sin técnicos visibles ni eventos dice «Sin visitas en el rango» en lugar de pintar la rejilla', () => {
      render(
        <ScheduleCalendar {...dayProps} days={[calendarDay([])]} technicians={[]} view="day" />,
      );
      expect(screen.getByText('Sin visitas en el rango')).toBeInTheDocument();
      expect(screen.queryByText('No hay responsables visibles')).not.toBeInTheDocument();
      expect(screen.queryByRole('grid')).not.toBeInTheDocument();
    });
  });

  describe('Día: responsables fuera del directorio cargado (sin `planning.read` no se carga)', () => {
    const noDirectory = {
      ...dayProps,
      technicians: [],
      techniciansById: new Map<string, any>(),
      view: 'day' as const,
    };
    const withEvents = (...events: ScheduleEventFixture[]) => [calendarDay(events)];

    it('muestra la visita de la propia persona con su nombre de sesión', () => {
      render(
        <ScheduleCalendar
          {...noDirectory}
          days={withEvents(buildEvent({ assignedUserId: 'me' }))}
          currentUser={{ id: 'me', name: 'Ana Pérez' }}
        />,
      );
      expect(screen.getByRole('grid')).toBeInTheDocument();
      expect(cell(/^Ana Pérez, 08:00/)).toBeInTheDocument();
      expect(screen.queryByText('No hay responsables visibles')).not.toBeInTheDocument();
    });

    it('con varios ajenos los numera; con uno solo no lleva número', () => {
      const { unmount } = render(
        <ScheduleCalendar
          {...noDirectory}
          days={withEvents(
            buildEvent({ id: 'a', assignedUserId: 'x' }),
            buildEvent({ id: 'b', assignedUserId: 'y' }),
          )}
        />,
      );
      expect(cell(/^Responsable 1 no disponible, 08:00/)).toBeInTheDocument();
      expect(cell(/^Responsable 2 no disponible, 08:00/)).toBeInTheDocument();
      unmount();

      render(
        <ScheduleCalendar
          {...noDirectory}
          days={withEvents(buildEvent({ assignedUserId: 'x' }))}
        />,
      );
      expect(cell(/^Responsable no disponible, 08:00/)).toBeInTheDocument();
    });

    it('toda fila sale de los eventos: con otros eventos en pantalla (carga de un filtro nuevo) no se vacía', () => {
      render(
        <ScheduleCalendar
          {...dayProps}
          view="day"
          technicians={[]}
          days={withEvents(buildEvent({ id: 'a', assignedUserId: 'tech-1' }))}
        />,
      );
      expect(cell(/^Luisa Campos, 08:00/)).toBeInTheDocument();
      expect(screen.queryByText('Sin visitas en el rango')).not.toBeInTheDocument();
    });

    it('la fila de un responsable no disponible no permite crear ni soltar visitas', () => {
      const onCreateEventSlot = jest.fn();
      const onPendingVisitDrop = jest.fn();
      const dragPayload = serializePendingVisitDragPayload({
        visitRequestId: 'visit-1',
        organizationSiteId: 'site-1',
        workType: WfmWorkType.INSTALLATION,
        durationMinutes: 120,
        customerDisplayName: 'Cliente Norte',
        title: 'Instalación fibra',
      });
      render(
        <ScheduleCalendar
          {...noDirectory}
          days={withEvents(buildEvent({ assignedUserId: 'x' }))}
          onCreateEventSlot={onCreateEventSlot}
          onPendingVisitDrop={onPendingVisitDrop}
        />,
      );
      const free = cell(/^Responsable no disponible, 14:00, responsable no disponible$/);
      expect(free).toHaveAttribute('aria-disabled', 'true');
      fireEvent.click(free);
      const dataTransfer = { getData: jest.fn(() => dragPayload), dropEffect: 'copy' };
      fireEvent.drop(free, { dataTransfer });
      expect(onCreateEventSlot).not.toHaveBeenCalled();
      expect(onPendingVisitDrop).not.toHaveBeenCalled();
    });

    it('Semana y Mes nombran al responsable igual que Día', () => {
      for (const view of ['week', 'month'] as const) {
        const { unmount } = render(
          <ScheduleCalendar
            {...noDirectory}
            view={view}
            days={withEvents(
              buildEvent({ id: 'a', assignedUserId: 'me' }),
              buildEvent({
                id: 'b',
                assignedUserId: 'x',
                title: 'Otra visita',
                scheduledStartAt: '2026-06-05T17:00:00.000Z',
                scheduledEndAt: '2026-06-05T18:00:00.000Z',
              }),
            )}
            currentUser={{ id: 'me', name: 'Ana Pérez' }}
          />,
        );
        expect(screen.getByRole('button', { name: /Instalación agenda.*Ana Pérez/ })).toBeVisible();
        expect(
          screen.getByRole('button', { name: /Otra visita.*Responsable no disponible/ }),
        ).toBeVisible();
        unmount();
      }
    });
  });

  describe('festivos desde `closures` (única fuente)', () => {
    it('Mes marca un cierre en un día de otro mes con su nombre', () => {
      render(
        <ScheduleCalendar
          {...dayProps}
          view="month"
          closures={{ '2026-07-01': 'Día de prueba' }}
        />,
      );
      expect(cell(/^miércoles 1 de julio/)).toHaveAccessibleName(/festivo Día de prueba/);
    });

    describe('festivo sin eventos: el vacío lo nombra', () => {
      const empty = { ...dayProps, technicians: [], days: [calendarDay([])] };
      const asMobile = () =>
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
      afterEach(() => {
        Reflect.deleteProperty(window, 'matchMedia');
      });

      it('Día de escritorio sin responsables ni eventos: «Festivo o cierre: {nombre}.»', () => {
        render(
          <ScheduleCalendar {...empty} view="day" closures={{ '2026-06-05': 'Día de prueba' }} />,
        );
        expect(
          screen.getByText(
            'Festivo o cierre: Día de prueba. Cambia la fecha base o los filtros para ver otras visitas.',
          ),
        ).toBeInTheDocument();
      });

      it('celular con el rango vacío lo nombra en Día, Semana y Mes, con la fecha si hay varios días', () => {
        asMobile();
        const closures = { '2026-06-05': 'Día de prueba', '2026-06-06': 'Otro cierre' };
        const { rerender } = render(<ScheduleCalendar {...empty} view="day" closures={closures} />);
        expect(screen.getByText(/Festivo o cierre: Día de prueba\./)).toBeInTheDocument();

        const days = ['2026-06-05', '2026-06-06', '2026-06-07'].map((key) => calendarDay([], key));
        for (const view of ['week', 'month'] as const) {
          rerender(<ScheduleCalendar {...empty} days={days} view={view} closures={closures} />);
          expect(
            screen.getByText(
              /Festivos o cierres: viernes, 5 de junio, Día de prueba; sábado, 6 de junio, Otro cierre\./,
            ),
          ).toBeInTheDocument();
        }
      });

      it('no nombra cierres de fuera del rango visible ni cambia el texto donde la rejilla ya lo muestra', () => {
        asMobile();
        const { unmount } = render(
          <ScheduleCalendar {...empty} view="month" closures={{ '2026-07-01': 'Fuera' }} />,
        );
        expect(screen.queryByText(/Fuera/)).not.toBeInTheDocument();
        unmount();
        Reflect.deleteProperty(window, 'matchMedia');
        render(
          <ScheduleCalendar
            {...dayProps}
            days={[calendarDay([])]}
            view="week"
            closures={{ '2026-06-05': 'Día de prueba' }}
          />,
        );
        expect(screen.queryByText(/Festivo o cierre:/)).not.toBeInTheDocument();
      });
    });

    it('un cierre de `operatingWindows` ya no marca festivos: la fuente es `closures`', () => {
      render(
        <ScheduleCalendar
          {...dayProps}
          view="month"
          operatingWindows={{
            '2026-06-10': {
              status: 'CLOSED',
              source: 'HOLIDAY_BLACKOUT',
              startTime: null,
              endTime: null,
              reason: 'Solo en la ventana',
            },
          }}
        />,
      );
      expect(screen.queryByText(/Solo en la ventana/)).not.toBeInTheDocument();
      expect(screen.queryAllByLabelText(/festivo/i)).toHaveLength(0);
    });
  });

  describe('rail de pendientes', () => {
    it('muestra rail lateral sin texto descriptivo redundante', () => {
      render(
        <ScheduleCalendar
          {...dayProps}
          view="day"
          pendingVisitRequests={[buildPendingVisitRequest()]}
        />,
      );

      expect(screen.getByRole('heading', { name: 'Pendientes por programar' })).toBeInTheDocument();
      expect(
        screen.queryByText('Tareas listas para pasar a agenda desde la misma mesa de despacho.'),
      ).not.toBeInTheDocument();
      expect(screen.getByText('Cliente Norte')).toBeInTheDocument();
      expect(screen.getByText(/Creada /i)).toBeInTheDocument();
      expect(screen.getByText('Instalación', { selector: 'span, p' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Programar/i })).not.toBeInTheDocument();
    });

    it('oculta solicitudes ya agendadas del rail de pendientes', () => {
      render(
        <ScheduleCalendar
          {...dayProps}
          view="day"
          pendingVisitRequests={[
            {
              id: 'visit-scheduled',
              status: VisitRequestStatus.SCHEDULED,
              customerDisplayName: 'Cliente ya agendado',
              title: 'Instalación cerrada',
            } as any,
          ]}
        />,
      );

      expect(screen.getByText('Sin pendientes inmediatos')).toBeInTheDocument();
      expect(screen.queryByText('Cliente ya agendado')).not.toBeInTheDocument();
    });

    it('oculta el rail con showPendingVisitsRail=false y deja la rejilla', () => {
      render(
        <ScheduleCalendar
          {...dayProps}
          view="day"
          pendingVisitRequests={[buildPendingVisitRequest()]}
          showPendingVisitsRail={false}
        />,
      );

      expect(screen.queryByText('Pendientes por programar')).not.toBeInTheDocument();
      expect(screen.queryByText('Sin pendientes inmediatos')).not.toBeInTheDocument();
      expect(screen.queryByText('Ver bandeja completa')).not.toBeInTheDocument();
      expect(screen.getByRole('grid')).toBeInTheDocument();
    });

    it('muestra el rail y la ayuda de arrastre por defecto cuando se puede despachar', () => {
      render(
        <ScheduleCalendar
          {...dayProps}
          view="day"
          pendingVisitRequests={[buildPendingVisitRequest()]}
          onCreateEventSlot={jest.fn()}
        />,
      );

      expect(screen.getByRole('heading', { name: 'Pendientes por programar' })).toBeInTheDocument();
      expect(screen.getByText(/Arrastra un pendiente a una franja/)).toBeInTheDocument();
      // La ayuda es la descripción de la rejilla (§3.19: aria-describedby).
      expect(screen.getByRole('grid')).toHaveAccessibleDescription(
        /Arrastra un pendiente a una franja/,
      );
    });
  });

  describe('borrador de una visita nueva (§3.41.14)', () => {
    const renderDraft = (props: Record<string, unknown> = {}) => {
      const onDailyDraftChange = jest.fn();
      render(
        <ScheduleCalendar
          {...dayProps}
          technicians={[technician as any, technician2 as any]}
          view="day"
          dailyDraft={buildDraft()}
          onDailyDraftChange={onDailyDraftChange}
          onDailyDraftConfirm={jest.fn()}
          onDailyDraftDiscard={jest.fn()}
          {...props}
        />,
      );
      return {
        onDailyDraftChange,
        group: screen.getByRole('group', { name: /^Instalación fibra, \d\d:\d\d a \d\d:\d\d$/ }),
        live: () =>
          Array.from(document.querySelectorAll('p[role="status"]'))
            .map((node) => node.textContent)
            .join(''),
      };
    };

    it('es un grupo con teclado y conserva «Confirmar agenda» y «Quitar borrador»', () => {
      const { group } = renderDraft();
      expect(group).toHaveAttribute('tabindex', '0');
      expect(group).toHaveAttribute('aria-keyshortcuts', expect.stringContaining('Alt+ArrowLeft'));
      expect(screen.getByRole('button', { name: 'Confirmar agenda' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Quitar borrador' })).toBeEnabled();
      // Las asas son decorativas: sin nombre, sin foco.
      expect(group.querySelectorAll('[aria-hidden="true"][tabindex="-1"]')).toHaveLength(2);
    });

    it('Alt + ← → mueve 30 min en la hora de la empresa', () => {
      const { group, onDailyDraftChange } = renderDraft();
      fireEvent.keyDown(group, { key: 'ArrowRight', altKey: true });
      expect(onDailyDraftChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          scheduledStartAt: '2026-06-05T13:30:00.000Z',
          scheduledEndAt: '2026-06-05T15:30:00.000Z',
        }),
      );
      fireEvent.keyDown(group, { key: 'ArrowLeft', altKey: true });
      expect(onDailyDraftChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ scheduledStartAt: '2026-06-05T12:30:00.000Z' }),
      );
    });

    it('Alt + Mayús + → cambia la duración y respeta el mínimo de 30 minutos', () => {
      const { group, onDailyDraftChange } = renderDraft();
      fireEvent.keyDown(group, { key: 'ArrowRight', altKey: true, shiftKey: true });
      expect(onDailyDraftChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          scheduledStartAt: '2026-06-05T13:00:00.000Z',
          scheduledEndAt: '2026-06-05T15:30:00.000Z',
          durationMinutes: 150,
        }),
      );
    });

    it('al llegar al límite del horario lo dice en la región viva y no cambia el borrador', () => {
      // 07:00 es el inicio del rango visible: moverlo antes no es posible.
      const { group, onDailyDraftChange, live } = renderDraft({
        dailyDraft: buildDraft('2026-06-05T12:00:00.000Z', '2026-06-05T14:00:00.000Z'),
      });
      fireEvent.keyDown(group, { key: 'ArrowLeft', altKey: true });
      expect(onDailyDraftChange).not.toHaveBeenCalled();
      expect(live()).toContain('No se puede mover antes de las 07:00');
    });

    it('Alt + ↓ pasa al técnico siguiente y desde el último dice que no hay más', () => {
      const { group, onDailyDraftChange } = renderDraft();
      fireEvent.keyDown(group, { key: 'ArrowDown', altKey: true });
      expect(onDailyDraftChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ assignedUserId: 'tech-2' }),
      );
    });

    // Verbo y sujeto únicos de la spec 2026-12-17 §6: «responsable» y punto final, igual que el fantasma de Reagendar.
    it('desde el último técnico Alt + ↓ lo dice y no cambia el borrador', () => {
      const { group, onDailyDraftChange, live } = renderDraft({
        dailyDraft: { ...buildDraft(), assignedUserId: 'tech-2' },
      });
      fireEvent.keyDown(group, { key: 'ArrowDown', altKey: true });
      expect(onDailyDraftChange).not.toHaveBeenCalled();
      expect(live()).toContain('Ya es el último responsable de la lista.');
    });

    it('Alt + Mayús + ← quita 30 min hasta el mínimo de 30 y ahí lo dice sin cambiar el borrador', () => {
      // 08:00 a 09:30 (90 min): quitar 30 queda en 60 y vuelve a bajar a 30, el mínimo permitido.
      const ninety = buildDraft('2026-06-05T13:00:00.000Z', '2026-06-05T14:30:00.000Z');
      const first = renderDraft({ dailyDraft: ninety });
      fireEvent.keyDown(first.group, { key: 'ArrowLeft', altKey: true, shiftKey: true });
      expect(first.onDailyDraftChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          scheduledStartAt: '2026-06-05T13:00:00.000Z',
          scheduledEndAt: '2026-06-05T14:00:00.000Z',
          durationMinutes: 60,
        }),
      );
      expect(first.live()).not.toContain('La duración mínima');
    });

    it('con 30 min de duración, Alt + Mayús + ← dice «La duración mínima es de 30 minutos» y no cambia nada', () => {
      const thirty = buildDraft('2026-06-05T13:00:00.000Z', '2026-06-05T13:30:00.000Z');
      const { group, onDailyDraftChange, live } = renderDraft({ dailyDraft: thirty });
      fireEvent.keyDown(group, { key: 'ArrowLeft', altKey: true, shiftKey: true });
      expect(onDailyDraftChange).not.toHaveBeenCalled();
      expect(live()).toContain('La duración mínima es de 30 minutos');
      // Y 30 → 60 sí se puede: el mínimo no bloquea agrandar.
      fireEvent.keyDown(group, { key: 'ArrowRight', altKey: true, shiftKey: true });
      expect(onDailyDraftChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          scheduledEndAt: '2026-06-05T14:00:00.000Z',
          durationMinutes: 60,
        }),
      );
    });

    it('Alt + → no extiende pasado el cierre de la rejilla y lo dice', () => {
      // 18:30 a 19:00 de Bogotá: el borde del rango visible; estirar más no cabe.
      const late = buildDraft('2026-06-05T23:30:00.000Z', '2026-06-06T00:00:00.000Z');
      const { group, onDailyDraftChange, live } = renderDraft({ dailyDraft: late });
      fireEvent.keyDown(group, { key: 'ArrowRight', altKey: true, shiftKey: true });
      expect(onDailyDraftChange).not.toHaveBeenCalled();
      expect(live()).toMatch(/No se puede (extender|mover) después de las \d\d:\d\d/);
    });

    it('Alt + ↑ pasa al técnico anterior; desde el primero dice que no hay más y no cambia el borrador', () => {
      const last = renderDraft({ dailyDraft: { ...buildDraft(), assignedUserId: 'tech-2' } });
      fireEvent.keyDown(last.group, { key: 'ArrowUp', altKey: true });
      expect(last.onDailyDraftChange).toHaveBeenCalledTimes(1);
      expect(last.onDailyDraftChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ assignedUserId: 'tech-1' }),
      );
    });

    it('desde el primer técnico Alt + ↑ dice «Ya es el primer responsable de la lista»', () => {
      const { group, onDailyDraftChange, live } = renderDraft();
      fireEvent.keyDown(group, { key: 'ArrowUp', altKey: true });
      expect(onDailyDraftChange).not.toHaveBeenCalled();
      expect(live()).toContain('Ya es el primer responsable de la lista.');
      expect(live()).not.toContain('último');
    });

    it('anuncia en la región viva el nuevo horario y el técnico tras cada cambio por teclado', () => {
      function Controlled() {
        const [draft, setDraft] = useState(buildDraft());
        return (
          <ScheduleCalendar
            {...dayProps}
            technicians={[technician as any, technician2 as any]}
            view="day"
            dailyDraft={draft}
            onDailyDraftChange={(next) => setDraft({ ...next, validationState: 'valid' })}
            onDailyDraftConfirm={jest.fn()}
            onDailyDraftDiscard={jest.fn()}
          />
        );
      }
      render(<Controlled />);
      const live = () =>
        Array.from(document.querySelectorAll('p[role="status"]'))
          .map((node) => node.textContent)
          .join('');
      const draft = () => screen.getByRole('group', { name: /^Instalación fibra/ });
      // La región viva solo habla si el foco está en el borrador (quien lo opera con el teclado).
      act(() => draft().focus());
      // Mover 30 min: el nombre del borrador y la región viva dicen 08:30 a 10:30.
      fireEvent.keyDown(draft(), { key: 'ArrowRight', altKey: true });
      expect(draft()).toHaveAccessibleName('Instalación fibra, 08:30 a 10:30');
      expect(live()).toContain('Instalación fibra, 08:30 a 10:30');
      // Estirar 30 min: 08:30 a 11:00.
      fireEvent.keyDown(draft(), { key: 'ArrowRight', altKey: true, shiftKey: true });
      expect(live()).toContain('Instalación fibra, 08:30 a 11:00');
      // Cambiar de técnico: el anuncio nombra al nuevo responsable con la misma hora.
      fireEvent.keyDown(draft(), { key: 'ArrowDown', altKey: true });
      expect(live()).toContain('Instalación fibra, 08:30 a 11:00, Mario Rojas');
    });

    it('el tacto no arrastra el borrador: un pointerdown táctil en el cuerpo no empieza ningún gesto', () => {
      const { group, onDailyDraftChange } = renderDraft();
      fireEvent.pointerDown(group, { pointerType: 'touch', clientX: 10, clientY: 10 });
      fireEvent(document, new MouseEvent('pointermove', { clientX: 400, clientY: 10 }));
      fireEvent(document, new MouseEvent('pointerup'));
      expect(onDailyDraftChange).not.toHaveBeenCalled();
    });

    it('arrastrar con puntero fino sigue al puntero aunque el borrador cambie de celda', () => {
      // jsdom no calcula cajas: cada celda mide 80 px de ancho por columna y 60 de alto por fila.
      jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLElement,
      ) {
        const col = Number(this.dataset['col'] ?? -1);
        const row = Number(this.dataset['row'] ?? -1);
        const left = col * 80;
        const top = row * 60;
        return {
          left,
          right: left + 80,
          top,
          bottom: top + 60,
          width: 80,
          height: 60,
          x: left,
          y: top,
          toJSON: () => ({}),
        };
      });
      const seen: string[] = [];
      function Controlled() {
        const [draft, setDraft] = useState(buildDraft());
        return (
          <ScheduleCalendar
            {...dayProps}
            technicians={[technician as any, technician2 as any]}
            view="day"
            dailyDraft={draft}
            onDailyDraftChange={(next) => {
              seen.push(next.scheduledStartAt);
              setDraft({ ...next, validationState: 'valid' });
            }}
            onDailyDraftConfirm={jest.fn()}
            onDailyDraftDiscard={jest.fn()}
          />
        );
      }
      render(<Controlled />);
      const group = screen.getByRole('group', { name: /^Instalación fibra/ });
      fireEvent.pointerDown(group, { pointerType: 'mouse', clientX: 10, clientY: 10 });
      // Columna 3 = 08:30 y columna 5 = 09:30 (el rango visible empieza a las 07:00).
      fireEvent(document, new MouseEvent('pointermove', { clientX: 3 * 80 + 5, clientY: 10 }));
      fireEvent(document, new MouseEvent('pointermove', { clientX: 5 * 80 + 5, clientY: 10 }));
      fireEvent(document, new MouseEvent('pointerup'));

      expect(seen).toEqual(['2026-06-05T13:30:00.000Z', '2026-06-05T14:30:00.000Z']);
    });

    it('estirar el final termina donde acaba la celda bajo el puntero; estirar el inicio sigue en su inicio', () => {
      jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLElement,
      ) {
        const col = Number(this.dataset['col'] ?? -1);
        const row = Number(this.dataset['row'] ?? -1);
        return {
          left: col * 80,
          right: col * 80 + 80,
          top: row * 60,
          bottom: row * 60 + 60,
          width: 80,
          height: 60,
          x: col * 80,
          y: row * 60,
          toJSON: () => ({}),
        };
      });
      const { group, onDailyDraftChange } = renderDraft();
      const handle = (edge: 'start' | 'end') =>
        group.querySelector<HTMLElement>(`[data-edge="${edge}"]`)!;
      const press = (edge: 'start' | 'end') => {
        const down = new MouseEvent('pointerdown', { bubbles: true, clientX: 1, clientY: 10 });
        Object.defineProperty(down, 'pointerType', { value: 'mouse' });
        fireEvent(handle(edge), down);
      };

      // El rango visible empieza a las 07:00: la columna 7 es 10:30-11:00 y el borrador (08:00 a
      // 10:00 de la empresa) pasa a terminar a las 11:00, no a las 10:30.
      press('end');
      fireEvent(document, new MouseEvent('pointermove', { clientX: 7 * 80 + 5, clientY: 10 }));
      fireEvent(document, new MouseEvent('pointerup'));
      expect(onDailyDraftChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          durationMinutes: 180,
          scheduledStartAt: '2026-06-05T13:00:00.000Z',
          scheduledEndAt: '2026-06-05T16:00:00.000Z',
        }),
      );

      // Estirar el inicio no cambia: sigue en el inicio de la celda (columna 1 = 07:30).
      press('start');
      fireEvent(document, new MouseEvent('pointermove', { clientX: 1 * 80 + 5, clientY: 10 }));
      fireEvent(document, new MouseEvent('pointerup'));
      expect(onDailyDraftChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          durationMinutes: 150,
          scheduledStartAt: '2026-06-05T12:30:00.000Z',
          scheduledEndAt: '2026-06-05T15:00:00.000Z',
        }),
      );
    });

    it('un borrador inválido bloquea «Confirmar agenda» y explica por qué', () => {
      renderDraft({ dailyDraft: { ...buildDraft(), validationState: 'conflict' } });
      expect(screen.getByRole('button', { name: 'Confirmar agenda' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Quitar borrador' })).toBeEnabled();
      expect(screen.getByRole('group', { name: /Instalación fibra/ })).toHaveAccessibleDescription(
        /\S/,
      );
    });

    it('confirmar y quitar llaman a sus acciones sin arrastrar el borrador', () => {
      const onDailyDraftConfirm = jest.fn();
      const onDailyDraftDiscard = jest.fn();
      const { onDailyDraftChange } = renderDraft({ onDailyDraftConfirm, onDailyDraftDiscard });
      fireEvent.pointerDown(screen.getByRole('button', { name: 'Confirmar agenda' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar agenda' }));
      fireEvent.click(screen.getByRole('button', { name: 'Quitar borrador' }));
      expect(onDailyDraftConfirm).toHaveBeenCalledTimes(1);
      expect(onDailyDraftDiscard).toHaveBeenCalledTimes(1);
      expect(onDailyDraftChange).not.toHaveBeenCalled();
    });
  });

  describe('Semana (§3.19)', () => {
    it('un solo grid con siete días y el total del día en cada encabezado', () => {
      const days = [
        '2026-06-01',
        '2026-06-02',
        '2026-06-03',
        '2026-06-04',
        '2026-06-05',
        '2026-06-06',
        '2026-06-07',
      ].map((key, index) => ({
        ...day,
        key,
        date: new Date(`${key}T05:00:00.000Z`),
        label: `día ${key}`,
        events:
          index === 4 ? [buildEvent(), buildEvent({ id: 'evt-2', title: 'Otra visita' })] : [],
      }));
      render(<ScheduleCalendar {...dayProps} days={days as any} view="week" />);

      expect(screen.getAllByRole('grid')).toHaveLength(1);
      // 7 días y la esquina «Hora».
      expect(screen.getAllByRole('columnheader')).toHaveLength(8);
      expect(screen.getByRole('columnheader', { name: /5 de junio/i })).toHaveTextContent(
        /2 visitas/,
      );
    });

    it('la suma de los totales de los siete encabezados es la cantidad de eventos del subtítulo (CA 16)', () => {
      const keys = [
        '2026-06-01',
        '2026-06-02',
        '2026-06-03',
        '2026-06-04',
        '2026-06-05',
        '2026-06-06',
        '2026-06-07',
      ];
      const counts = [0, 2, 1, 0, 3, 0, 1];
      const days = keys.map((key, index) => ({
        ...day,
        key,
        date: new Date(`${key}T05:00:00.000Z`),
        events: Array.from({ length: counts[index] as number }, (_, n) =>
          buildEvent({
            id: `${key}-${n}`,
            scheduledStartAt: `${key}T${String(13 + n).padStart(2, '0')}:00:00.000Z`,
            scheduledEndAt: `${key}T${String(14 + n).padStart(2, '0')}:00:00.000Z`,
          }),
        ),
      }));
      render(<ScheduleCalendar {...dayProps} days={days as any} view="week" />);

      const total = screen
        .getAllByRole('columnheader')
        .map((header) => /(\d+) visitas?/.exec(header.getAttribute('aria-label') ?? '')?.[1])
        .reduce((sum, value) => sum + Number(value ?? 0), 0);
      expect(total).toBe(7);
    });

    it('Al abrir un día desde Semana el foco pasa a la rejilla del día y no se pierde en el documento', () => {
      // Regla: el botón «Abrir día» se desmonta al cambiar de vista (contrato §3.19, foco reubicado).
      function Host() {
        const [view, setView] = useState<'week' | 'day'>('week');
        return <ScheduleCalendar {...dayProps} view={view} onOpenDay={() => setView('day')} />;
      }
      render(<Host />);

      const open = screen.getByRole('button', { name: /Abrir día viernes 5 de junio/i });
      open.focus();
      fireEvent.click(open);

      expect(screen.getByRole('grid').contains(document.activeElement)).toBe(true);
    });

    it('Abrir día lleva al día completo', () => {
      const onOpenDay = jest.fn();
      render(<ScheduleCalendar {...dayProps} view="week" onOpenDay={onOpenDay} />);

      fireEvent.click(screen.getByRole('button', { name: /Abrir día viernes 5 de junio/i }));
      expect(onOpenDay).toHaveBeenCalledWith('2026-06-05');
    });

    it('con eventos simultáneos muestra uno y «+N»; ninguno desaparece', () => {
      const same = Array.from({ length: 3 }, (_, index) =>
        buildEvent({ id: `s-${index}`, title: `Simultánea ${index}` }),
      );
      render(
        <ScheduleCalendar {...dayProps} view="week" days={[{ ...day, events: same } as any]} />,
      );
      expect(screen.getByRole('button', { name: /^\+2/ })).toBeInTheDocument();
      // Se muestra una sola de las tres (CA 12): ni dos ni las tres.
      expect(document.querySelectorAll('[data-est]')).toHaveLength(1);
      expect(screen.getAllByRole('button', { name: /Simultánea/ })).toHaveLength(1);
    });
  });

  describe('Mes (§3.19)', () => {
    it('muestra como máximo tres chips y «+n más» con el resto, y abre el día', () => {
      const onOpenDay = jest.fn();
      const many = Array.from({ length: 5 }, (_, index) => eventAt(index, 7 + index));
      render(
        <ScheduleCalendar
          {...dayProps}
          view="month"
          days={[{ ...day, events: many } as any]}
          onOpenDay={onOpenDay}
        />,
      );

      expect(screen.getByText('+2 más')).toBeInTheDocument();
      // CA 2: exactamente tres chips en la celda (ni 2 ni 4) y el resto en «+n más».
      const cellOfDay = cell(/viernes 5 de junio/i);
      expect(cellOfDay.querySelectorAll('[data-est]')).toHaveLength(3);
      expect(
        within(cellOfDay)
          .getAllByRole('button', { name: /Visita \d/ })
          .map((chip) => chip.getAttribute('aria-label')),
      ).toEqual([
        expect.stringContaining('Visita 0'),
        expect.stringContaining('Visita 1'),
        expect.stringContaining('Visita 2'),
      ]);
      fireEvent.click(screen.getByRole('button', { name: /Abrir día viernes 5 de junio/i }));
      expect(onOpenDay).toHaveBeenCalledWith('2026-06-05');
    });

    it('sin días visibles lo dice', () => {
      render(
        <ScheduleCalendar
          days={[]}
          view="month"
          technicians={[]}
          techniciansById={new Map()}
          onSelectEvent={jest.fn()}
        />,
      );
      expect(screen.getByText('No hay días visibles')).toBeInTheDocument();
    });
  });

  describe('estado vacío', () => {
    it('sin eventos en el rango dice «Sin visitas en el rango» y ofrece «Nueva visita»', () => {
      const onCreateRequest = jest.fn();
      render(
        <ScheduleCalendar
          {...dayProps}
          view="week"
          days={[{ ...day, events: [] } as any]}
          onCreateRequest={onCreateRequest}
        />,
      );
      expect(screen.getByText('Sin visitas en el rango')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Nueva visita' }));
      expect(onCreateRequest).toHaveBeenCalledTimes(1);
    });
  });

  describe('bajo md (§3.41.14, regla 2)', () => {
    const mobile = () =>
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
    afterEach(() => {
      Reflect.deleteProperty(window, 'matchMedia');
    });

    it('monta solo la lista por día y ninguna rejilla', () => {
      mobile();
      render(<ScheduleCalendar {...dayProps} view="week" />);

      expect(screen.queryByRole('grid')).not.toBeInTheDocument();
      expect(screen.getByText('Instalación agenda')).toBeInTheDocument();
    });

    it('la lista marca el festivo de `closures`', () => {
      mobile();
      render(
        <ScheduleCalendar {...dayProps} view="week" closures={{ '2026-06-05': 'Día de prueba' }} />,
      );
      expect(screen.getByText(/Día de prueba/)).toBeInTheDocument();
    });

    it('en escritorio monta la rejilla y no la lista', () => {
      render(<ScheduleCalendar {...dayProps} view="week" />);
      expect(screen.getAllByRole('grid')).toHaveLength(1);
    });
  });

  describe('Semana: celda libre, horario por día y festivos (§3.19)', () => {
    const week = ['2026-06-05', '2026-06-06'].map((key) => ({
      ...day,
      key,
      date: new Date(`${key}T05:00:00.000Z`),
      events: [],
    }));

    it('una celda libre abre «Nueva visita» con día y hora, sin responsable', () => {
      const onCreateEventSlot = jest.fn();
      render(
        <ScheduleCalendar
          {...dayProps}
          days={week as any}
          view="week"
          onCreateEventSlot={onCreateEventSlot}
        />,
      );

      fireEvent.click(screen.getByRole('gridcell', { name: /^sábado 6 de junio, 12:00/ }));

      expect(onCreateEventSlot).toHaveBeenCalledWith({
        dayKey: '2026-06-06',
        scheduledStartAt: '2026-06-06T17:00:00.000Z',
        scheduledEndAt: '2026-06-06T18:00:00.000Z',
      });
    });

    it('el horario cambia por día: el cerrado y el festivo se leen «fuera de horario» y «festivo»', () => {
      render(
        <ScheduleCalendar
          {...dayProps}
          days={week as any}
          view="week"
          closures={{ '2026-06-06': 'Día de prueba' }}
          operatingWindows={{
            '2026-06-05': {
              status: 'OPEN',
              source: 'COMPANY_HOURS',
              startTime: '09:00',
              endTime: '17:00',
              reason: null,
            },
            '2026-06-06': {
              status: 'CLOSED',
              source: 'HOLIDAY_BLACKOUT',
              startTime: null,
              endTime: null,
              reason: 'Día de prueba',
            },
          }}
        />,
      );

      // 08:00 del viernes queda fuera de su horario (09:00 a 17:00); 12:00 está dentro.
      expect(
        screen.getByRole('gridcell', { name: /^viernes 5 de junio, 08:00/ }),
      ).toHaveAccessibleName(/fuera de horario/);
      expect(
        screen.getByRole('gridcell', { name: /^viernes 5 de junio, 12:00/ }),
      ).not.toHaveAccessibleName(/fuera de horario/);
      // El sábado es festivo cerrado: todo fuera de horario y con el nombre del festivo.
      const saturday = screen.getByRole('gridcell', { name: /^sábado 6 de junio, 12:00/ });
      expect(saturday).toHaveAccessibleName(/fuera de horario/);
      expect(saturday).toHaveAccessibleName(/festivo Día de prueba/);
    });

    it('sin ventana conocida no inventa horas: ninguna celda dice «fuera de horario»', () => {
      render(<ScheduleCalendar {...dayProps} days={week as any} view="week" />);
      expect(screen.queryAllByRole('gridcell', { name: /fuera de horario/ })).toHaveLength(0);
    });
  });

  describe('región viva (§3.19)', () => {
    const live = () =>
      Array.from(document.querySelectorAll('p[role="status"]'))
        .map((node) => node.textContent)
        .join('');
    const weekDays = ['2026-06-05', '2026-06-06', '2026-06-07'].map((key) => ({
      ...day,
      key,
      date: new Date(`${key}T05:00:00.000Z`),
      events: [buildEvent()],
    }));

    it('dice la vista y el rango real al cambiar de vista, el rango y el responsable, y no al abrir', () => {
      const { rerender } = render(
        <ScheduleCalendar {...dayProps} view="day" selectedTechnicianName={null} />,
      );
      expect(live()).toBe('');

      rerender(
        <ScheduleCalendar
          {...dayProps}
          days={weekDays as any}
          view="week"
          selectedTechnicianName={null}
        />,
      );
      expect(live()).toBe('Vista Semana. 5 al 7 de junio de 2026.');

      rerender(
        <ScheduleCalendar
          {...dayProps}
          days={weekDays.slice(1) as any}
          view="week"
          selectedTechnicianName={null}
        />,
      );
      expect(live()).toBe('6 al 7 de junio de 2026.');

      rerender(
        <ScheduleCalendar
          {...dayProps}
          days={weekDays.slice(1) as any}
          view="week"
          selectedTechnicianName="Luisa Campos"
        />,
      );
      expect(live()).toBe('Responsable: Luisa Campos.');
    });

    it('«Mostrando hoy» cuando el rango es el día de hoy de la empresa', () => {
      const { rerender } = render(<ScheduleCalendar {...dayProps} view="month" />);
      rerender(<ScheduleCalendar {...dayProps} view="day" />);
      expect(live()).toBe('Vista Día. Mostrando hoy, viernes 5 de junio de 2026.');
    });
  });

  // Reagendar visita por teclado (spec 2026-12-17 §5): CA-RG-19, 21 y 23.
  describe('fantasma de «Reagendar visita»', () => {
    const live = () =>
      Array.from(document.querySelectorAll('p[role="status"]'))
        .map((node) => node.textContent)
        .join('');
    const renderGhost = (props: Record<string, unknown> = {}, event = buildEvent()) => {
      const onRescheduleEvent = jest.fn();
      render(
        <ScheduleCalendar
          {...dayProps}
          days={[calendarDay([event]) as any]}
          view="day"
          canReschedule
          onRescheduleEvent={onRescheduleEvent}
          {...props}
        />,
      );
      return {
        onRescheduleEvent,
        block: () =>
          document.querySelector<HTMLElement>(`[data-event-id="${event.id}"]`) as HTMLElement,
        ghost: () => document.querySelector<HTMLElement>('[data-est="ghost"]'),
      };
    };

    it('la visita movible anuncia los atajos y la de solo lectura no', () => {
      const withPermission = renderGhost();
      expect(withPermission.block()).toHaveAttribute(
        'aria-keyshortcuts',
        expect.stringContaining('Alt+ArrowRight'),
      );
    });

    it('sin permiso de despacho no hay atajos ni fantasma (R9)', () => {
      const { block, ghost } = renderGhost({ canReschedule: false });
      expect(block()).not.toHaveAttribute('aria-keyshortcuts');
      fireEvent.keyDown(block(), { key: 'ArrowRight', altKey: true });
      expect(ghost()).toBeNull();
    });

    it('Alt + → crea el fantasma 30 min después, lo anuncia y Enter pide reagendar con esos valores', () => {
      const { block, ghost, onRescheduleEvent } = renderGhost();
      fireEvent.keyDown(block(), { key: 'ArrowRight', altKey: true });
      expect(ghost()).not.toBeNull();
      expect(live()).toContain(
        'Moviendo Instalación agenda: 08:30 a 10:30 con Luisa Campos. Enter para reagendar, Escape para cancelar.',
      );
      fireEvent.keyDown(ghost() as HTMLElement, { key: 'Enter' });
      expect(onRescheduleEvent).toHaveBeenCalledWith(expect.objectContaining({ id: 'evt-1' }), {
        assignedUserId: 'tech-1',
        scheduledStartAt: '2026-06-05T13:30:00.000Z',
        scheduledEndAt: '2026-06-05T15:30:00.000Z',
      });
    });

    it('Alt + Mayús + → cambia la duración y Escape cancela y lo dice (la visita no cambia)', () => {
      const { block, ghost, onRescheduleEvent } = renderGhost();
      fireEvent.keyDown(block(), { key: 'ArrowRight', altKey: true, shiftKey: true });
      expect(live()).toContain('08:00 a 10:30');
      fireEvent.keyDown(ghost() as HTMLElement, { key: 'Escape' });
      expect(ghost()).toBeNull();
      expect(live()).toContain('Cambio cancelado. Instalación agenda sigue en su lugar.');
      expect(onRescheduleEvent).not.toHaveBeenCalled();
    });

    it('una visita en curso no se mueve y el teclado dice por qué', () => {
      const { block, ghost } = renderGhost(
        {},
        buildEvent({ status: ScheduleEventStatus.IN_PROGRESS }),
      );
      fireEvent.keyDown(block(), { key: 'ArrowRight', altKey: true });
      expect(ghost()).toBeNull();
      expect(live()).toContain('No se puede mover: la visita está en progreso.');
    });

    it('un choque conocido se anuncia en el fantasma', () => {
      const other = buildEvent({
        id: 'evt-2',
        title: 'Otra visita',
        scheduledStartAt: '2026-06-05T15:00:00.000Z',
        scheduledEndAt: '2026-06-05T16:00:00.000Z',
      });
      const first = buildEvent();
      const onRescheduleEvent = jest.fn();
      render(
        <ScheduleCalendar
          {...dayProps}
          days={[calendarDay([first, other]) as any]}
          view="day"
          canReschedule
          onRescheduleEvent={onRescheduleEvent}
        />,
      );
      const block = document.querySelector<HTMLElement>('[data-event-id="evt-1"]') as HTMLElement;
      // 08:30 a 10:30 se cruza con «Otra visita» (10:00 a 11:00).
      fireEvent.keyDown(block, { key: 'ArrowRight', altKey: true });
      expect(document.querySelector('[data-conflict="true"]')).not.toBeNull();
      expect(live()).toContain('Choca con otra visita de Luisa Campos');
    });
  });

  // Arrastre de «Reagendar visita» (spec 2026-12-17, C2): CA-RG-31 a 36.
  describe('arrastre de una visita guardada', () => {
    // jsdom no calcula cajas: cada celda mide 80 px de ancho por columna y 60 de alto por fila.
    const stubBoxes = () =>
      jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLElement,
      ) {
        const col = Number(this.dataset['col'] ?? -1);
        const row = Number(this.dataset['row'] ?? -1);
        const left = col * 80;
        const top = row * 60;
        return {
          left,
          right: left + 80,
          top,
          bottom: top + 60,
          width: 80,
          height: 60,
          x: left,
          y: top,
          toJSON: () => ({}),
        };
      });
    afterEach(() => jest.restoreAllMocks());

    // jsdom no trae `PointerEvent`: se dispara un `MouseEvent` con ese nombre y se le pone el tipo de puntero.
    const press = (
      node: Element,
      point: { clientX: number; clientY: number },
      pointerType = 'mouse',
    ) => {
      const down = new MouseEvent('pointerdown', { bubbles: true, button: 0, ...point });
      Object.defineProperty(down, 'pointerType', { value: pointerType });
      fireEvent(node, down);
    };
    const live = () =>
      Array.from(document.querySelectorAll('p[role="status"]'))
        .map((node) => node.textContent)
        .join('');
    const at = (col: number, row = 0) => ({ clientX: col * 80 + 5, clientY: row * 60 + 5 });
    const moveTo = (col: number, row = 0) =>
      fireEvent(document, new MouseEvent('pointermove', at(col, row)));
    const release = (col: number, row = 0) =>
      fireEvent(document, new MouseEvent('pointerup', at(col, row)));

    const renderDrag = (props: Record<string, unknown> = {}, events = [buildEvent()]) => {
      stubBoxes();
      const onRescheduleEvent = jest.fn();
      const onSelectEvent = jest.fn();
      render(
        <ScheduleCalendar
          {...dayProps}
          days={[calendarDay(events) as any]}
          technicians={[technician as any, technician2 as any]}
          view="day"
          canReschedule
          onRescheduleEvent={onRescheduleEvent}
          onSelectEvent={onSelectEvent}
          {...props}
        />,
      );
      const block = (id = 'evt-1') =>
        document.querySelector<HTMLElement>(`[data-event-id="${id}"]`) as HTMLElement;
      return {
        onRescheduleEvent,
        onSelectEvent,
        block,
        ghost: () => document.querySelector<HTMLElement>('[data-est="ghost"]'),
        grab: (col: number, row = 0, pointerType = 'mouse') =>
          press(block(), at(col, row), pointerType),
      };
    };

    it('CA-RG-32: un clic sin pasar los 5 px abre el detalle y no el diálogo', () => {
      const { grab, ghost, block, onRescheduleEvent, onSelectEvent } = renderDrag();
      grab(2);
      fireEvent(document, new MouseEvent('pointermove', { clientX: 2 * 80 + 9, clientY: 5 }));
      expect(ghost()).toBeNull();
      release(2);
      fireEvent.click(block());
      expect(onSelectEvent).toHaveBeenCalledTimes(1);
      expect(onRescheduleEvent).not.toHaveBeenCalled();
    });

    it('CA-RG-31: pasado el umbral aparece el fantasma y al soltar abre el diálogo con esos valores', () => {
      const { grab, ghost, onRescheduleEvent } = renderDrag();
      grab(2);
      moveTo(4);
      expect(ghost()).not.toBeNull();
      // Nada se guarda ni se abre antes de soltar.
      expect(onRescheduleEvent).not.toHaveBeenCalled();
      release(4);
      // Dos franjas de 30 min a la derecha: 08:00 pasa a 09:00 (14:00 UTC) y la duración se conserva.
      expect(onRescheduleEvent).toHaveBeenCalledWith(expect.objectContaining({ id: 'evt-1' }), {
        assignedUserId: 'tech-1',
        scheduledStartAt: '2026-06-05T14:00:00.000Z',
        scheduledEndAt: '2026-06-05T16:00:00.000Z',
      });
    });

    it('CA-RG-31: en Día soltar en otra fila cambia el responsable', () => {
      const { grab, onRescheduleEvent } = renderDrag();
      grab(2);
      moveTo(2, 1);
      release(2, 1);
      expect(onRescheduleEvent).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          assignedUserId: 'tech-2',
          scheduledStartAt: '2026-06-05T13:00:00.000Z',
        }),
      );
    });

    it('un clic tras arrastrar no abre el detalle', () => {
      const { grab, block, onSelectEvent } = renderDrag();
      grab(2);
      moveTo(4);
      release(4);
      fireEvent.click(block());
      expect(onSelectEvent).not.toHaveBeenCalled();
    });

    it('CA-RG-31: Escape durante el arrastre lo cancela, lo dice y no abre el diálogo', () => {
      const { grab, ghost, onRescheduleEvent } = renderDrag();
      grab(2);
      moveTo(4);
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(ghost()).toBeNull();
      expect(live()).toContain('Cambio cancelado. Instalación agenda sigue en su lugar.');
      // Aunque se suelte después, el gesto ya terminó.
      release(4);
      expect(onRescheduleEvent).not.toHaveBeenCalled();
    });

    it('soltar fuera de la rejilla cancela', () => {
      const { grab, ghost, onRescheduleEvent } = renderDrag();
      grab(2);
      moveTo(4);
      fireEvent(document, new MouseEvent('pointerup', { clientX: -500, clientY: -500 }));
      expect(ghost()).toBeNull();
      expect(onRescheduleEvent).not.toHaveBeenCalled();
      expect(live()).toContain('Cambio cancelado.');
    });

    it('soltar donde empezó cancela sin abrir el diálogo', () => {
      const { grab, ghost, onRescheduleEvent } = renderDrag();
      grab(2);
      moveTo(4);
      moveTo(2);
      release(2);
      expect(ghost()).toBeNull();
      expect(onRescheduleEvent).not.toHaveBeenCalled();
    });

    // Una sola regla para arrastre y asa: la media query de puntero fino.
    const withPointer = (fine: boolean, run: () => void) => {
      const original = window.matchMedia;
      window.matchMedia = ((query: string) => ({
        matches: query.includes('min-width') || (query.includes('pointer: fine') ? fine : false),
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      })) as never;
      try {
        run();
      } finally {
        window.matchMedia = original;
      }
    };

    it.each(['touch', 'mouse', 'pen'])(
      'CA-RG-34: sin puntero fino no se arrastra, sea cual sea el dispositivo (%s)',
      (pointerType) => {
        withPointer(false, () => {
          const { grab, ghost, onRescheduleEvent } = renderDrag();
          grab(2, 0, pointerType);
          moveTo(4);
          release(4);
          expect(ghost()).toBeNull();
          expect(onRescheduleEvent).not.toHaveBeenCalled();
        });
      },
    );

    it('con puntero fino se arrastra aunque el dispositivo sea táctil', () => {
      withPointer(true, () => {
        const { grab, ghost } = renderDrag();
        grab(2, 0, 'pen');
        moveTo(4);
        expect(ghost()).not.toBeNull();
      });
    });

    it('el cursor lo fija la rejilla durante el arrastre y se limpia al soltar (mover, Día y Semana)', () => {
      const { grab } = renderDrag();
      const grid = document.querySelector('[role="grid"]') as HTMLElement;
      grab(2);
      expect(grid.dataset['rescheduleDrag']).toBeUndefined();
      moveTo(4);
      expect(grid.dataset['rescheduleDrag']).toBe('move');
      expect(grid.className).toContain('cursor-grabbing');
      release(4);
      expect(grid.dataset['rescheduleDrag']).toBeUndefined();
      expect(grid.className).not.toContain('cursor-grabbing');
    });

    it('estirar muestra el cursor horizontal en Día', () => {
      renderDrag();
      const grid = document.querySelector('[role="grid"]') as HTMLElement;
      const handle = document.querySelector<HTMLElement>(
        '[data-event-resize="evt-1"]',
      ) as HTMLElement;
      press(handle, at(5));
      moveTo(7);
      expect(grid.dataset['rescheduleDrag']).toBe('ew');
      release(7);
    });

    it('el texto de ayuda no dice «fantasma» y depende del puntero fino', () => {
      withPointer(true, () => {
        renderDrag();
        expect(document.body.textContent).toContain(
          'Arrastra una visita para reagendarla o, con ella enfocada, muévela con Alt y flechas; Enter abre el diálogo y Escape cancela.',
        );
        expect(document.body.textContent).not.toMatch(/fantasma/i);
      });
      document.body.innerHTML = '';
      withPointer(false, () => {
        renderDrag();
        expect(document.body.textContent).toContain(
          'Con una visita enfocada, muévela con Alt y flechas para reagendarla; Enter abre el diálogo y Escape cancela.',
        );
        expect(document.body.textContent).not.toMatch(/fantasma/i);
      });
    });

    it('CA-RG-33: el asa de 8 px solo estira la duración, no se enfoca y no se anuncia', () => {
      const { ghost, onRescheduleEvent } = renderDrag();
      const handle = document.querySelector<HTMLElement>(
        '[data-event-resize="evt-1"]',
      ) as HTMLElement;
      expect(handle).toHaveAttribute('aria-hidden', 'true');
      expect(handle).toHaveAttribute('tabindex', '-1');
      press(handle, at(5));
      moveTo(7);
      expect(ghost()).not.toBeNull();
      release(7);
      // La franja 7 va de 10:30 a 11:00 (el rango empieza a las 07:00): el inicio no cambia y termina a las 11:00.
      expect(onRescheduleEvent).toHaveBeenCalledWith(expect.anything(), {
        assignedUserId: 'tech-1',
        scheduledStartAt: '2026-06-05T13:00:00.000Z',
        scheduledEndAt: '2026-06-05T16:00:00.000Z',
      });
    });

    it('CA-RG-35: una visita que no se puede reagendar no se arrastra ni muestra asa', () => {
      const { grab, ghost, onRescheduleEvent } = renderDrag({}, [
        buildEvent({ status: ScheduleEventStatus.IN_PROGRESS }),
      ]);
      expect(document.querySelector('[data-event-resize]')).toBeNull();
      grab(2);
      moveTo(4);
      release(4);
      expect(ghost()).toBeNull();
      expect(onRescheduleEvent).not.toHaveBeenCalled();
    });

    it('sin permiso de despacho no hay asa ni arrastre (R9)', () => {
      const { grab, ghost } = renderDrag({ canReschedule: false });
      expect(document.querySelector('[data-event-resize]')).toBeNull();
      grab(2);
      moveTo(4);
      expect(ghost()).toBeNull();
    });

    it('CA-RG-36: soltar sobre otra visita del mismo responsable marca el choque y abre el diálogo', () => {
      const other = buildEvent({
        id: 'evt-2',
        title: 'Otra visita',
        scheduledStartAt: '2026-06-05T15:00:00.000Z',
        scheduledEndAt: '2026-06-05T16:00:00.000Z',
      });
      const { grab, ghost, onRescheduleEvent } = renderDrag({}, [buildEvent(), other]);
      grab(2);
      moveTo(6);
      expect(ghost()).toHaveAttribute('data-conflict', 'true');
      expect(live()).toContain('Choca con otra visita de Luisa Campos');
      release(6);
      expect(onRescheduleEvent).toHaveBeenCalledTimes(1);
    });

    it('Semana: arrastrar cambia el día y la hora, y el responsable no cambia', () => {
      stubBoxes();
      const onRescheduleEvent = jest.fn();
      render(
        <ScheduleCalendar
          {...dayProps}
          days={[calendarDay([buildEvent()], '2026-06-05'), calendarDay([], '2026-06-06')]}
          view="week"
          canReschedule
          onRescheduleEvent={onRescheduleEvent}
        />,
      );
      const block = document.querySelector<HTMLElement>('[data-event-id="evt-1"]') as HTMLElement;
      press(block, { clientX: 5, clientY: 5 });
      // Una columna a la derecha y dos franjas (1 h) hacia abajo.
      fireEvent(document, new MouseEvent('pointermove', { clientX: 85, clientY: 2 * 60 + 5 }));
      fireEvent(document, new MouseEvent('pointerup', { clientX: 85, clientY: 2 * 60 + 5 }));
      expect(onRescheduleEvent).toHaveBeenCalledTimes(1);
      const proposal = onRescheduleEvent.mock.calls[0]![1];
      expect(proposal.assignedUserId).toBe('tech-1');
      expect(proposal.scheduledStartAt).toBe('2026-06-06T14:00:00.000Z');
    });
  });

  describe('visita que viene del día anterior', () => {
    // De ayer 23:00 a hoy 01:00 (Bogotá).
    const night = () =>
      buildEvent({
        id: 'evt-night',
        scheduledStartAt: '2026-06-05T04:00:00.000Z',
        scheduledEndAt: '2026-06-05T06:00:00.000Z',
      });
    const days = () => [calendarDay([night()])];
    const name = /^23:00 a 01:00, Instalación agenda/;

    it.each(['day', 'week'] as const)('%s: se pinta hoy con su horario real', (view) => {
      render(<ScheduleCalendar {...dayProps} days={days()} view={view} />);
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    });

    it('el tramo recortado no se puede estirar; una visita de un solo día sí', () => {
      render(
        <ScheduleCalendar
          {...dayProps}
          days={[calendarDay([night(), buildEvent()])]}
          view="day"
          canReschedule
          onRescheduleEvent={jest.fn()}
        />,
      );
      expect(document.querySelector('[data-event-resize="evt-1"]')).not.toBeNull();
      expect(document.querySelector('[data-event-resize="evt-night"]')).toBeNull();
    });
  });

  describe('mover por teclado una visita que pasa de un día a otro', () => {
    const night = () =>
      buildEvent({
        id: 'evt-night',
        scheduledStartAt: '2026-06-06T04:00:00.000Z',
        scheduledEndAt: '2026-06-06T06:00:00.000Z',
      });

    it.each(['day', 'week'] as const)('%s: dice el motivo cierto y no crea fantasma', (view) => {
      render(
        <ScheduleCalendar
          {...dayProps}
          days={[calendarDay([night()])]}
          view={view}
          canReschedule
          onRescheduleEvent={jest.fn()}
        />,
      );
      const block = screen.getByRole('button', { name: /^23:00 a 01:00, Instalación agenda/ });
      expect(block).not.toHaveAttribute('aria-keyshortcuts');

      fireEvent.keyDown(block, { key: 'ArrowLeft', altKey: true });

      expect(
        screen.getByText(/pasa de un día a otro y no se puede mover sobre la agenda/),
      ).toBeInTheDocument();
      expect(screen.queryByText(/No se puede mover después de las/)).not.toBeInTheDocument();
      expect(document.querySelector('[data-est="ghost"]')).toBeNull();
    });
  });

  it('en Semana, al cambiar de día el anuncio dice la fecha', () => {
    render(
      <ScheduleCalendar
        {...dayProps}
        days={[day as any, calendarDay([], '2026-06-06')]}
        view="week"
        canReschedule
        onRescheduleEvent={jest.fn()}
      />,
    );
    fireEvent.keyDown(screen.getByRole('button', { name: /^08:00 a 10:00/ }), {
      key: 'ArrowRight',
      altKey: true,
    });
    expect(
      screen.getAllByText(/Moviendo .*sábado.*6 de junio.*, 08:00 a 10:00/i).length,
    ).toBeGreaterThan(0);
  });
});
