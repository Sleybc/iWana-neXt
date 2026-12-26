import { ScheduleEventStatus, WfmWorkType, WorkOrderSourceContext } from '@iwana/shared';
import { EVENT_STATE_LABELS } from '@iwana/ui';
import {
  buildDefaultSchedulingFilters,
  buildSchedulingFiltersForViewSwitch,
  buildSchedulingSearchParams,
  formatScheduleEventCoordinates,
  formatSchedulingExpedienteLabel,
  getEventReferenceLabel,
  getSchedulingVisibleDescription,
  getTechnicianDisplayName,
  getWorkOrderSourceContextLabel,
  getWorkOrderSourceReferenceLabel,
  getDefaultSchedulingView,
  getSchedulingViewDescription,
  getSchedulingQueryKeyWithoutViewState,
  hasScheduleEventCoordinates,
  hydrateSchedulingFiltersFromSearchParams,
  parseLocalDayKey,
  parseOptionalCoordinate,
  parseSchedulingView,
  WORK_ORDER_SOURCE_CONTEXT_OPTIONS,
  getScheduleEventStatusLabel,
  SCHEDULE_EVENT_STATE,
  buildCalendarDays,
  getEventsForLocalDay,
} from './scheduling-ui';
import type { WfmScheduleEvent } from '@/lib/api-client';
import { formatScheduleEventLocation } from './visit-request-field-access';

const TIME_ZONE = 'America/Bogota';
const DEFAULT_FILTERS = buildDefaultSchedulingFilters(TIME_ZONE, 'day');

describe('scheduling-ui', () => {
  it('las opciones de origen de entrada no incluyen MIGRATION (solo lo asigna la importación)', () => {
    const values = WORK_ORDER_SOURCE_CONTEXT_OPTIONS.map((option) => option.value);
    expect(values).not.toContain(WorkOrderSourceContext.MIGRATION);
    expect(values).toEqual(
      expect.arrayContaining(
        Object.values(WorkOrderSourceContext).filter(
          (value) => value !== WorkOrderSourceContext.MIGRATION,
        ),
      ),
    );
    // La etiqueta sigue disponible para mostrar OT importadas.
    expect(getWorkOrderSourceContextLabel(WorkOrderSourceContext.MIGRATION)).toBe('Importación');
  });

  it('formatea la referencia corta del expediente para operaciones de campo', () => {
    expect(formatSchedulingExpedienteLabel('fcda817a-6340-4b83-bdd3-8bb4caa6cae9')).toBe(
      'FCDA817A',
    );
  });

  it('humaniza descripciones legacy originadas desde CRM', () => {
    expect(
      getSchedulingVisibleDescription(
        'Evento originado desde CRM para el expediente fcda817a-6340-4b83-bdd3-8bb4caa6cae9.',
      ),
    ).toBe('Evento originado para la oportunidad FCDA817A.');
  });

  it('etiqueta el origen comercial como oportunidades', () => {
    expect(getWorkOrderSourceContextLabel(WorkOrderSourceContext.CRM)).toBe('Oportunidades');
  });

  it('muestra referencias cortas para expediente y orden de trabajo CRM', () => {
    expect(
      getEventReferenceLabel({
        ticketId: null,
        contractId: null,
        subscriberId: null,
        expedienteId: 'fcda817a-6340-4b83-bdd3-8bb4caa6cae9',
      } as any),
    ).toBe('Oportunidad FCDA817A');

    expect(
      getWorkOrderSourceReferenceLabel({
        sourceContext: WorkOrderSourceContext.CRM,
        sourceRef: 'fcda817a-6340-4b83-bdd3-8bb4caa6cae9',
      }),
    ).toBe('FCDA817A');
  });

  it('mantiene el rango actual al cambiar desde una jornada a la vista lista', () => {
    expect(
      buildSchedulingFiltersForViewSwitch(
        {
          fromDate: '2026-06-19',
          toDate: '2026-06-19',
          technicianId: '',
          type: '',
          status: '',
          view: 'day',
        },
        'list',
        TIME_ZONE,
      ),
    ).toMatchObject({
      fromDate: '2026-06-19',
      toDate: '2026-06-19',
      view: 'list',
    });
  });

  it('colapsa a un solo día al abrir lista desde una vista analítica', () => {
    expect(
      buildSchedulingFiltersForViewSwitch(
        {
          fromDate: '2026-06-16',
          toDate: '2026-06-22',
          technicianId: '',
          type: '',
          status: '',
          view: 'week',
        },
        'list',
        TIME_ZONE,
      ),
    ).toMatchObject({
      fromDate: '2026-06-16',
      toDate: '2026-06-16',
      view: 'list',
    });
  });

  it('expone copy de vista y fallback operativo por rol', () => {
    expect(getDefaultSchedulingView()).toBe('day');
    expect(getSchedulingViewDescription('list')).toBe('Revisa todo el volumen del rango activo.');
  });

  it('normaliza y formatea coordenadas del evento', () => {
    expect(parseOptionalCoordinate('4,7110')).toBeCloseTo(4.711, 3);
    expect(parseOptionalCoordinate('-74.0721')).toBeCloseTo(-74.0721, 4);
    expect(
      hasScheduleEventCoordinates({
        latitude: '4.711',
        longitude: '-74.0721',
      } as any),
    ).toBe(true);
    expect(
      formatScheduleEventCoordinates({
        latitude: '4.711',
        longitude: '-74.0721',
      } as any),
    ).toBe('4.711, -74.0721');
  });

  it('hidrata view+fromDate desde la dirección (CA-V2-05 / I-1)', () => {
    expect(parseSchedulingView('day')).toBe('day');
    expect(parseSchedulingView('bogus')).toBeNull();
    expect(parseLocalDayKey('2026-08-10')).toBe('2026-08-10');
    expect(parseLocalDayKey('2026-02-31')).toBeNull();

    const hydrated = hydrateSchedulingFiltersFromSearchParams(
      new URLSearchParams('view=day&fromDate=2026-08-10'),
      DEFAULT_FILTERS,
    );
    expect(hydrated).toEqual(
      expect.objectContaining({
        view: 'day',
        fromDate: '2026-08-10',
        toDate: '2026-08-10',
      }),
    );
  });

  it('escribe vista, fecha base y filtros en la dirección sin tocar otros parámetros (§3 E)', () => {
    const current = new URLSearchParams(
      'source=pending-visits&visitRequestId=vr-1&technicianId=tech-viejo&status=SCHEDULED',
    );
    const next = buildSchedulingSearchParams(current, {
      view: 'week',
      fromDate: '2026-11-16',
      toDate: '2026-11-22',
      technicianId: '',
      type: WfmWorkType.INSTALLATION,
      status: '',
    });

    expect(next.get('source')).toBe('pending-visits');
    expect(next.get('visitRequestId')).toBe('vr-1');
    expect(next.get('view')).toBe('week');
    expect(next.get('fromDate')).toBe('2026-11-16');
    expect(next.get('workType')).toBe(WfmWorkType.INSTALLATION);
    expect(next.has('type')).toBe(false);
    expect(next.has('technicianId')).toBe(false);
    expect(next.has('status')).toBe(false);
    expect(current.get('technicianId')).toBe('tech-viejo');
  });

  it('reproduce desde la dirección lo que escribió: vista, rango y filtros válidos', () => {
    const written = buildSchedulingSearchParams(new URLSearchParams(), {
      view: 'month',
      fromDate: '2026-11-01',
      toDate: '2026-11-30',
      technicianId: 'tech-1',
      type: WfmWorkType.INSTALLATION,
      status: ScheduleEventStatus.SCHEDULED,
    });

    expect(hydrateSchedulingFiltersFromSearchParams(written, DEFAULT_FILTERS)).toEqual({
      view: 'month',
      fromDate: '2026-11-01',
      toDate: '2026-11-30',
      technicianId: 'tech-1',
      type: WfmWorkType.INSTALLATION,
      status: ScheduleEventStatus.SCHEDULED,
    });
    expect(written.get('workType')).toBe(WfmWorkType.INSTALLATION);
    expect(written.has('type')).toBe(false);
    expect(
      hydrateSchedulingFiltersFromSearchParams(
        new URLSearchParams('workType=BOGUS&status=nada'),
        DEFAULT_FILTERS,
      ),
    ).toEqual(expect.objectContaining({ type: '', status: '' }));
  });

  it('el `type` del enlace entrante de CRM no se lee como filtro de tipo de trabajo', () => {
    expect(
      hydrateSchedulingFiltersFromSearchParams(
        new URLSearchParams('open=create&type=INSTALLATION&expedienteId=x'),
        DEFAULT_FILTERS,
      ),
    ).toEqual(expect.objectContaining({ type: '' }));
  });

  it('escribir filtros conserva `type` y `expedienteId` del enlace pendiente', () => {
    const next = buildSchedulingSearchParams(
      new URLSearchParams('open=create&type=INSTALLATION&expedienteId=x'),
      {
        view: 'day',
        fromDate: '2026-11-19',
        toDate: '2026-11-19',
        technicianId: 'tech-1',
        type: '',
        status: '',
      },
    );
    expect(next.get('open')).toBe('create');
    expect(next.get('type')).toBe('INSTALLATION');
    expect(next.get('expedienteId')).toBe('x');
    expect(next.has('workType')).toBe(false);
  });

  it('la clave de enlaces entrantes ignora el estado de la agenda', () => {
    expect(
      getSchedulingQueryKeyWithoutViewState(
        new URLSearchParams(
          'source=pending-visits&visitRequestId=vr-1&view=week&fromDate=2026-11-16&workType=INSTALLATION',
        ),
      ),
    ).toBe('source=pending-visits&visitRequestId=vr-1');
    expect(
      getSchedulingQueryKeyWithoutViewState(
        new URLSearchParams('open=create&type=INSTALLATION&expedienteId=x&workType=REPAIR'),
      ),
    ).toBe('open=create&type=INSTALLATION&expedienteId=x');
  });
});

describe('ADR-120 D2: responsable sin correo y ubicación restringida', () => {
  it('sin nombre ni correo el responsable tiene texto de respaldo', () => {
    expect(getTechnicianDisplayName({ firstName: null, lastName: null })).toBe(
      'Responsable sin nombre',
    );
  });

  it('la dirección null sin permiso se dice restringida; con permiso se omite', () => {
    const event = { address: null, sector: 'Chapinero', municipality: 'Bogotá' };
    expect(formatScheduleEventLocation(event, false)).toBe(
      'Dirección restringida por tus permisos · Chapinero · Bogotá',
    );
    expect(formatScheduleEventLocation(event, true)).toBe('Chapinero · Bogotá');
    expect(formatScheduleEventLocation({ ...event, address: 'Cra 1' }, false)).toBe(
      'Cra 1 · Chapinero · Bogotá',
    );
  });
});

describe('nombre del estado de la visita', () => {
  it('usa el del contrato del calendario', () => {
    expect(
      Object.values(ScheduleEventStatus).map((status) => getScheduleEventStatusLabel(status)),
    ).toEqual(
      Object.values(ScheduleEventStatus).map(
        (status) => EVENT_STATE_LABELS[SCHEDULE_EVENT_STATE[status]],
      ),
    );
    expect(getScheduleEventStatusLabel(ScheduleEventStatus.NO_SHOW)).toBe('No asistió');
    expect(getScheduleEventStatusLabel(ScheduleEventStatus.EXPIRED)).toBe('Vencida');
  });
});

describe('visita que viene del día anterior', () => {
  const event = (id: string, start: string, end: string) =>
    ({ id, scheduledStartAt: start, scheduledEndAt: end }) as WfmScheduleEvent;
  // Bogotá: de ayer 23:00 a hoy 01:00, y otra que termina justo a las 00:00.
  const events = [
    event('night', '2026-06-05T04:00:00Z', '2026-06-05T06:00:00Z'),
    event('closing', '2026-06-05T03:00:00Z', '2026-06-05T05:00:00Z'),
  ];

  it('entra una sola vez por el primer día del rango', () => {
    const days = buildCalendarDays(
      events,
      { fromDate: '2026-06-05', toDate: '2026-06-06' },
      TIME_ZONE,
    );
    expect(days.map((day) => day.events.map((item) => item.id))).toEqual([['night'], []]);
  });

  it('cuenta en la jornada de cada día que toca', () => {
    const idsOf = (key: string) =>
      getEventsForLocalDay(events, key, TIME_ZONE).map((item) => item.id);
    expect(idsOf('2026-06-05')).toEqual(['night']);
    expect(idsOf('2026-06-04')).toEqual(['closing', 'night']);
  });
});
