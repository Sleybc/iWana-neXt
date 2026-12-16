/**
 * Riesgo 39 (BZ2): la Agenda pinta, filtra y guarda en la hora de la EMPRESA, nunca en la del
 * navegador. Este archivo lo corre `jest.tz-runner.js` con el navegador en Los Ángeles y en
 * Madrid; la empresa sigue en Bogotá (o Nueva York) y el resultado no cambia.
 */
import { WfmWorkType } from '@iwana/shared';
import { renderWithTooltips as render } from '@/test-utils/render-with-tooltips';
import { dayKeyOf, minutesOfDay, todayKey } from '@/lib/agenda-time';
import type { InternalUser, WfmScheduleEvent } from '@/lib/api-client';
import { ScheduleCalendar } from './ScheduleCalendar';
import {
  buildScheduleWindow,
  isScheduleWindowAllowedForWorkType,
  toIsoFromLocalDateAndTime,
  toLocalTimeValue,
  toManualSchedulePayload,
} from './schedule-event-time';
import { buildDefaultSchedulingFilters, formatWfmDateTime, toApiDateRange } from './scheduling-ui';

jest.mock('./agenda-zone', () => require('./agenda-zone.test-double').agendaZoneDouble());

const BOGOTA = 'America/Bogota';
const NEW_YORK = 'America/New_York';

describe('hora de la empresa con el navegador en otra zona', () => {
  it('el navegador de la prueba está en la zona que pidió el runner', () => {
    expect(process.env.IWANA_TEST_TZ).toBeDefined();
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(process.env.IWANA_TEST_TZ);
    expect(BOGOTA).not.toBe(process.env.IWANA_TEST_TZ);
  });

  describe('envíos', () => {
    it('09:00 del 16-dic en Bogotá se guarda como 14:00 UTC', () => {
      expect(toIsoFromLocalDateAndTime('2026-12-16', '09:00', BOGOTA)).toBe(
        '2026-12-16T14:00:00.000Z',
      );
      const window = buildScheduleWindow('2026-12-16', '09:00', 120, BOGOTA)!;
      expect(window.startAt.toISOString()).toBe('2026-12-16T14:00:00.000Z');
      expect(window.endAt.toISOString()).toBe('2026-12-16T16:00:00.000Z');
    });

    it('en Nueva York, 09:00 del 14-mar-2027 (cambio de hora) se guarda como 13:00 UTC', () => {
      expect(toIsoFromLocalDateAndTime('2027-03-14', '09:00', NEW_YORK)).toBe(
        '2027-03-14T13:00:00.000Z',
      );
    });

    it('la agenda manual envía inicio y fin en la hora de la empresa', () => {
      expect(
        toManualSchedulePayload({ date: '2026-12-16', startTime: '09:00', duration: '90' }, BOGOTA),
      ).toEqual({
        scheduledStartAt: '2026-12-16T14:00:00.000Z',
        scheduledEndAt: '2026-12-16T15:30:00.000Z',
      });
    });

    it('un día con cambio de hora conserva la duración en milisegundos', () => {
      const window = buildScheduleWindow('2027-03-14', '01:30', 120, NEW_YORK)!;
      expect(window.endAt.getTime() - window.startAt.getTime()).toBe(120 * 60_000);
    });

    it('las horas que se leen de vuelta son las de la empresa', () => {
      expect(toLocalTimeValue('2026-12-16T14:00:00.000Z', BOGOTA)).toBe('09:00');
    });
  });

  describe('«hoy» y la hora actual', () => {
    it('«hoy» es el día de la empresa aunque el navegador ya esté en otro', () => {
      // 23:00 UTC: Bogotá 18:00 del 16; Madrid ya es el 17; Los Ángeles 15:00 del 16.
      const now = new Date('2026-12-16T23:00:00.000Z');
      expect(todayKey(BOGOTA, now)).toBe('2026-12-16');
      // 03:00 UTC del 16: Bogotá 22:00 del 15; Madrid 04:00 del 16.
      expect(todayKey(BOGOTA, new Date('2026-12-16T03:00:00.000Z'))).toBe('2026-12-15');
    });

    it('la hora actual se mide en minutos de la empresa', () => {
      expect(minutesOfDay(new Date('2026-12-16T23:00:00.000Z'), BOGOTA)).toBe(18 * 60);
    });

    it('los filtros por defecto abren en el «hoy» de la empresa', () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-12-16T23:00:00.000Z'));
      try {
        expect(buildDefaultSchedulingFilters(BOGOTA, 'day')).toMatchObject({
          fromDate: '2026-12-16',
          toDate: '2026-12-16',
        });
      } finally {
        jest.useRealTimers();
      }
    });

    describe('línea de la hora actual en la vista diaria', () => {
      const technician = { id: 'tech-1', firstName: 'Luisa', lastName: 'Campos' } as InternalUser;
      const renderDay = (dayKey: string) =>
        render(
          <ScheduleCalendar
            view="day"
            days={[
              { key: dayKey, label: dayKey, shortLabel: dayKey, events: [] as WfmScheduleEvent[] },
            ]}
            technicians={[technician]}
            techniciansById={new Map([[technician.id, technician]])}
            onSelectEvent={jest.fn()}
          />,
        );

      beforeEach(() => {
        jest.useFakeTimers();
        // Bogotá 18:00 del 16-dic.
        jest.setSystemTime(new Date('2026-12-16T23:00:00.000Z'));
      });
      afterEach(() => jest.useRealTimers());

      // §3.19: la línea de la hora actual vive en la celda de la franja en curso y es decorativa.
      const nowLine = (container: HTMLElement) =>
        container.querySelector<HTMLElement>('span[aria-hidden].w-0\\.5.bg-error-600');

      it('se dibuja en el día de la empresa y en la franja de su hora', () => {
        const { container } = renderDay('2026-12-16');
        const line = nowLine(container);
        expect(line).not.toBeNull();
        // 18:00 de Bogotá, no la hora del navegador (10:00 en Los Ángeles, 00:00 en Madrid).
        expect(line!.closest('[role="gridcell"]')).toHaveAttribute(
          'aria-label',
          expect.stringMatching(/^Luisa Campos, 18:00/),
        );
        expect(parseFloat(line!.style.left)).toBe(0);
      });

      it('no se dibuja en el día siguiente del navegador (Madrid)', () => {
        const { container } = renderDay('2026-12-17');
        expect(nowLine(container)).toBeNull();
      });
    });
  });

  describe('un evento se pinta en la hora de la empresa, no en la del navegador', () => {
    const technician = { id: 'tech-1', firstName: 'Luisa', lastName: 'Campos' } as InternalUser;
    // 14:00Z a 16:00Z del 16-dic = 09:00 a 11:00 de Bogotá (04:00 en Los Ángeles, 15:00 en Madrid).
    const visit = {
      id: 'evt-tz',
      title: 'Instalación tz',
      type: WfmWorkType.INSTALLATION,
      status: 'SCHEDULED',
      scheduledStartAt: '2026-12-16T14:00:00.000Z',
      scheduledEndAt: '2026-12-16T16:00:00.000Z',
      assignedUserId: 'tech-1',
    } as unknown as WfmScheduleEvent;
    // 03:00Z del 17 = 22:00 del 16 en Bogotá: para Madrid ya sería el 17 a las 04:00.
    const lateVisit = {
      ...visit,
      id: 'evt-late',
      title: 'Visita nocturna',
      scheduledStartAt: '2026-12-17T03:00:00.000Z',
      scheduledEndAt: '2026-12-17T04:00:00.000Z',
    } as WfmScheduleEvent;
    const keyed = (key: string, events: WfmScheduleEvent[]) => ({
      key,
      label: key,
      shortLabel: key,
      events,
    });
    const renderCalendar = (view: 'day' | 'week' | 'month', events: WfmScheduleEvent[]) => {
      const days =
        view === 'day'
          ? [keyed('2026-12-16', events)]
          : [keyed('2026-12-16', []), keyed('2026-12-17', events)];
      return render(
        <ScheduleCalendar
          view={view}
          days={days}
          technicians={[technician]}
          techniciansById={new Map([[technician.id, technician]])}
          onSelectEvent={jest.fn()}
        />,
      );
    };

    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-12-16T12:00:00.000Z'));
    });
    afterEach(() => jest.useRealTimers());

    it('Día: la visita dice 09:00 a 11:00 y vive en la celda de las 09:00 de su técnico', () => {
      const { container } = renderCalendar('day', [visit]);
      const block = container.querySelector<HTMLElement>('button[data-est]')!;
      expect(block).not.toBeNull();
      expect(block.getAttribute('aria-label')).toMatch(/^09:00 a 11:00, /);
      expect(block.closest('[role="gridcell"]')).toHaveAttribute(
        'aria-label',
        expect.stringMatching(/^Luisa Campos, 09:00/),
      );
    });

    it('Semana: la visita dice 09:00 a 11:00 y cuenta en el día de la empresa', () => {
      const { container } = renderCalendar('week', [visit]);
      const block = container.querySelector<HTMLElement>('button[data-est]')!;
      expect(block.getAttribute('aria-label')).toMatch(/^09:00 a 11:00, /);
      const headers = [...container.querySelectorAll('[role="columnheader"]')].map((header) =>
        header.getAttribute('aria-label'),
      );
      expect(headers.filter((label) => /1 evento/.test(label ?? ''))).toHaveLength(1);
    });

    it('una visita de las 22:00 de Bogotá cuenta en el 16 y no en el 17 del navegador (Madrid)', () => {
      const { container } = renderCalendar('week', [lateVisit]);
      const block = container.querySelector<HTMLElement>('button[data-est]')!;
      expect(block.getAttribute('aria-label')).toMatch(/^22:00 a 23:00, /);
      const total = (day: string) =>
        [...container.querySelectorAll('[role="columnheader"]')]
          .map((header) => header.getAttribute('aria-label') ?? '')
          .find((label) => label.includes(day));
      expect(total('miércoles 16 de diciembre')).toMatch(/1 evento/);
      expect(total('jueves 17 de diciembre')).toMatch(/sin eventos/i);
    });

    it('Mes: la visita nocturna cae en la celda del 16', () => {
      const { container } = renderCalendar('month', [lateVisit]);
      const cells = [...container.querySelectorAll('[role="gridcell"]')];
      const labelOf = (day: string) =>
        cells
          .find((c) => c.getAttribute('aria-label')?.startsWith(day))
          ?.getAttribute('aria-label');
      expect(labelOf('miércoles 16 de diciembre')).toMatch(/1 evento/);
      expect(labelOf('jueves 17 de diciembre')).toMatch(/sin eventos/);
    });
  });

  describe('filtros y etiquetas', () => {
    it('el rango from/to cubre el día completo de la empresa', () => {
      expect(toApiDateRange({ fromDate: '2026-12-16', toDate: '2026-12-16' }, BOGOTA)).toEqual({
        from: '2026-12-16T05:00:00.000Z',
        to: '2026-12-17T04:59:59.999Z',
      });
    });

    it('un día de 23 horas (Nueva York, 14-mar-2027) empieza en su medianoche real', () => {
      expect(toApiDateRange({ fromDate: '2027-03-14', toDate: '2027-03-14' }, NEW_YORK)).toEqual({
        from: '2027-03-14T05:00:00.000Z',
        to: '2027-03-15T03:59:59.999Z',
      });
    });

    it('el día del instante es el de la empresa', () => {
      expect(dayKeyOf('2026-12-17T03:00:00.000Z', BOGOTA)).toBe('2026-12-16');
    });

    it('las etiquetas muestran la hora de la empresa', () => {
      expect(formatWfmDateTime('2026-12-16T14:00:00.000Z', BOGOTA)).toMatch(/9:00|09:00/);
    });
  });

  describe('ventana operativa: valida igual que el servidor', () => {
    // Misma regla que `isScheduleRangeWithinOperatingWindow` (apps/api, installation-schedule-window.ts):
    // mismo día de la empresa y dentro de [inicio, fin]. Tabla de casos compartida con su prueba.
    const open = {
      status: 'OPEN',
      source: 'SITE_HOURS',
      startTime: '08:00',
      endTime: '17:00',
      reason: null,
    } as const;
    const cases: Array<[string, string, string, boolean]> = [
      ['dentro', '2026-12-16T14:00:00.000Z', '2026-12-16T16:00:00.000Z', true], // 09:00-11:00
      ['justo al inicio', '2026-12-16T13:00:00.000Z', '2026-12-16T14:00:00.000Z', true], // 08:00-09:00
      ['justo al cierre', '2026-12-16T21:00:00.000Z', '2026-12-16T22:00:00.000Z', true], // 16:00-17:00
      ['empieza antes', '2026-12-16T12:30:00.000Z', '2026-12-16T14:00:00.000Z', false], // 07:30
      ['termina después', '2026-12-16T21:30:00.000Z', '2026-12-16T22:30:00.000Z', false], // 17:30
      ['cruza la medianoche', '2026-12-17T04:00:00.000Z', '2026-12-17T06:00:00.000Z', false],
      // Para un navegador en Madrid 14:00 UTC serían las 15:00: la regla no debe moverse.
      [
        'hora del navegador no cuenta',
        '2026-12-16T22:00:00.000Z',
        '2026-12-16T23:00:00.000Z',
        false,
      ], // 17:00-18:00
    ];
    it.each(cases)('%s', (_name, start, end, allowed) => {
      expect(
        isScheduleWindowAllowedForWorkType(
          WfmWorkType.INSTALLATION,
          { startAt: new Date(start), endAt: new Date(end) },
          open as never,
          BOGOTA,
        ),
      ).toBe(allowed);
    });
  });
});
