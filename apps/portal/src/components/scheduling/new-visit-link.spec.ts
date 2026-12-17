import { WfmWorkType } from '@iwana/shared';
import {
  NEW_VISIT_PATH,
  buildAgendaWithEventHref,
  buildNewVisitHref,
  buildNewVisitRedirect,
  parseNewVisitParams,
  resolveVisitReturnTo,
} from './new-visit-link';

const ZONE = 'America/Bogota';
const UUID = '3f2b7c1e-9a4d-4e8b-8c1f-0d5a6b7c8d9e';
const parse = (query: string, zone = ZONE) => parseNewVisitParams(new URLSearchParams(query), zone);

describe('parseNewVisitParams (entrada no confiable)', () => {
  it('acepta los parámetros válidos', () => {
    expect(
      parse(
        `date=2026-12-17&start=09:30&duration=90&technicianId=${UUID}&returnTo=${encodeURIComponent('/dashboard/scheduling/agenda?view=week')}`,
      ),
    ).toEqual({
      date: '2026-12-17',
      start: '09:30',
      durationMinutes: 90,
      technicianId: UUID,
      expedienteId: null,
      expedienteInvalid: false,
      returnTo: '/dashboard/scheduling/agenda?view=week',
    });
  });

  it.each([
    ['fecha inexistente', 'date=2026-02-31', 'date'],
    ['fecha con otro formato', 'date=17/12/2026', 'date'],
    ['hora fuera de rango', 'start=25:00', 'start'],
    ['hora con otro formato', 'start=9am', 'start'],
    ['duración menor al mínimo', 'duration=5', 'durationMinutes'],
    ['duración mayor al máximo', 'duration=900', 'durationMinutes'],
    ['duración no numérica', 'duration=abc', 'durationMinutes'],
    ['técnico que no es UUID', 'technicianId=otro', 'technicianId'],
  ])('descarta en silencio %s', (_name, query, key) => {
    expect(parse(query)[key as 'date' | 'start' | 'durationMinutes' | 'technicianId']).toBeNull();
  });

  it('descarta una hora que el cambio de horario salta en la zona de la empresa', () => {
    // En Madrid el 29 de marzo de 2026 los relojes pasan de 02:00 a 03:00.
    expect(parse('date=2026-03-29&start=02:30', 'Europe/Madrid').start).toBeNull();
    expect(parse('date=2026-03-29&start=03:30', 'Europe/Madrid').start).toBe('03:30');
  });

  it('descarta un returnTo fuera de la agenda y cae a la agenda', () => {
    expect(parse(`returnTo=${encodeURIComponent('https://example.test/x')}`).returnTo).toBe(
      '/dashboard/scheduling/agenda',
    );
    expect(parse(`returnTo=${encodeURIComponent('/dashboard/crm')}`).returnTo).toBe(
      '/dashboard/scheduling/agenda',
    );
    expect(resolveVisitReturnTo(null)).toBe('/dashboard/scheduling/agenda');
  });

  it('expedienteId solo cuenta con type=INSTALLATION; uno mal formado se marca como inválido', () => {
    expect(parse(`type=${WfmWorkType.INSTALLATION}&expedienteId=${UUID}`)).toMatchObject({
      expedienteId: UUID,
      expedienteInvalid: false,
    });
    expect(parse(`type=${WfmWorkType.INSTALLATION}&expedienteId=no-es-uuid`)).toMatchObject({
      expedienteId: null,
      expedienteInvalid: true,
    });
    // Sin type, el expediente se ignora sin avisar (como hacía la agenda).
    expect(parse(`expedienteId=${UUID}`)).toMatchObject({
      expedienteId: null,
      expedienteInvalid: false,
    });
    expect(parse(`type=${WfmWorkType.INSTALLATION}`)).toMatchObject({ expedienteInvalid: false });
  });
});

describe('buildNewVisitHref', () => {
  it('lleva fecha, hora, duración y técnico, y la agenda de origen como returnTo sin el evento abierto', () => {
    const href = buildNewVisitHref({
      agendaQuery: `view=week&fromDate=2026-12-14&eventId=${UUID}`,
      date: '2026-12-17',
      start: '07:00',
      durationMinutes: 60,
      technicianId: UUID,
    });
    const url = new URL(href, 'https://portal.test');

    expect(url.pathname).toBe(NEW_VISIT_PATH);
    expect(url.searchParams.get('date')).toBe('2026-12-17');
    expect(url.searchParams.get('start')).toBe('07:00');
    expect(url.searchParams.get('duration')).toBe('60');
    expect(url.searchParams.get('technicianId')).toBe(UUID);
    expect(url.searchParams.get('returnTo')).toBe(
      '/dashboard/scheduling/agenda?view=week&fromDate=2026-12-14',
    );
  });

  it('sin celda solo lleva el retorno', () => {
    expect(buildNewVisitHref({ agendaQuery: '' })).toBe(
      `${NEW_VISIT_PATH}?returnTo=%2Fdashboard%2Fscheduling%2Fagenda`,
    );
  });
});

describe('buildAgendaWithEventHref', () => {
  it('abre el evento conservando la vista y los filtros de origen', () => {
    expect(buildAgendaWithEventHref('/dashboard/scheduling/agenda?view=week', 'ev-1')).toBe(
      '/dashboard/scheduling/agenda?view=week&eventId=ev-1',
    );
    expect(buildAgendaWithEventHref('/dashboard/scheduling/agenda', 'ev-1')).toBe(
      '/dashboard/scheduling/agenda?eventId=ev-1',
    );
  });
});

describe('buildNewVisitRedirect', () => {
  it('solo redirige con open=create y conserva type y expedienteId', () => {
    expect(buildNewVisitRedirect({ open: 'create' })).toBe(NEW_VISIT_PATH);
    expect(
      buildNewVisitRedirect({ open: 'create', type: 'INSTALLATION', expedienteId: UUID }),
    ).toBe(`${NEW_VISIT_PATH}?type=INSTALLATION&expedienteId=${UUID}`);
    expect(buildNewVisitRedirect({ view: 'week' })).toBeNull();
  });
});
