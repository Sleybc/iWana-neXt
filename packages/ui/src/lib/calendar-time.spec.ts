import { describe, expect, it } from '@jest/globals';
import {
  assignLanes,
  hiddenEventsLabel,
  visibleRange,
  civilDayLabel,
  eventCountLabel,
  formatHours,
  laneTotal,
  monthMatrix,
  sliceForDay,
  slicesOfDay,
  sliceTime,
  todayKey,
  visibleLane,
  type CalendarEvent,
} from './calendar-time';

// Zonas distintas a la del proceso (Bogotá en el runner) y un día con cambio de hora (§3.41.14).
const NY = 'America/New_York';
const TOKYO = 'Asia/Tokyo';

const event = (id: string, start: string, end: string): CalendarEvent => ({
  id,
  title: id,
  start,
  end,
  state: 'scheduled',
});

describe('calendar-time', () => {
  it('lee el día y los minutos en la zona de la empresa, no en la del proceso', () => {
    // 2027-03-14T15:30Z son las 11:30 EDT en Nueva York y las 00:30 del 15 en Tokio.
    const e = event('a', '2027-03-14T15:30:00Z', '2027-03-14T16:30:00Z');
    expect(sliceForDay(e, '2027-03-14', NY)).toMatchObject({ startMin: 690, endMin: 750 });
    expect(sliceForDay(e, '2027-03-14', TOKYO)).toBeNull();
    expect(sliceForDay(e, '2027-03-15', TOKYO)).toMatchObject({ startMin: 30, endMin: 90 });
    expect(todayKey(new Date('2027-03-14T15:30:00Z'), TOKYO)).toBe('2027-03-15');
  });

  it('en el día del cambio de hora de Nueva York mide en hora de pared', () => {
    // 06:30Z = 01:30 EST; 07:30Z = 03:30 EDT: la hora 02:xx no existe.
    const e = event('dst', '2027-03-14T06:30:00Z', '2027-03-14T07:30:00Z');
    expect(sliceForDay(e, '2027-03-14', NY)).toMatchObject({ startMin: 90, endMin: 210 });
    // 12:00Z ya es EDT (UTC-4): 08:00.
    const after = event('after', '2027-03-14T12:00:00Z', '2027-03-14T13:00:00Z');
    expect(sliceForDay(after, '2027-03-14', NY)).toMatchObject({ startMin: 480, endMin: 540 });
  });

  it('corta por día la visita que cruza la medianoche de la zona', () => {
    const e = event('night', '2027-03-14T03:30:00Z', '2027-03-14T05:30:00Z'); // 22:30 EST a 00:30 EST
    expect(sliceForDay(e, '2027-03-13', NY)).toMatchObject({ startMin: 1350, endMin: 1440 });
    expect(sliceForDay(e, '2027-03-14', NY)).toMatchObject({ startMin: 0, endMin: 30 });
  });

  it('ordena por inicio, la más larga primero y luego por id', () => {
    const list = slicesOfDay(
      [
        event('b', '2027-03-14T12:00:00Z', '2027-03-14T12:30:00Z'),
        event('c', '2027-03-14T12:00:00Z', '2027-03-14T13:00:00Z'),
        event('a', '2027-03-14T12:00:00Z', '2027-03-14T12:30:00Z'),
      ],
      '2027-03-14',
      NY,
    );
    expect(list.map((s) => s.event.id)).toEqual(['c', 'a', 'b']);
  });

  describe('carril visible', () => {
    it('ejemplo A/B/C: A con «+1» y C a todo el ancho', () => {
      const slices = slicesOfDay(
        [
          event('A', '2027-03-14T12:00:00Z', '2027-03-14T13:00:00Z'), // 08:00-09:00
          event('B', '2027-03-14T12:30:00Z', '2027-03-14T14:00:00Z'), // 08:30-10:00
          event('C', '2027-03-14T13:30:00Z', '2027-03-14T15:00:00Z'), // 09:30-11:00
        ],
        '2027-03-14',
        NY,
      );
      const lane = visibleLane(slices);
      expect(lane.map((l) => [l.slice.event.id, l.hidden.length])).toEqual([
        ['A', 1],
        ['C', 0],
      ]);
      expect(lane[0]).toMatchObject({ hiddenFromMin: 510, hiddenToMin: 600, stripEndMin: 570 });
      expect(laneTotal(lane)).toBe(3);
    });

    it('las contiguas no se solapan y cada oculta se cuenta una vez', () => {
      const slices = slicesOfDay(
        [
          event('A', '2027-03-14T12:00:00Z', '2027-03-14T13:00:00Z'),
          event('B', '2027-03-14T13:00:00Z', '2027-03-14T14:00:00Z'),
          event('C', '2027-03-14T12:15:00Z', '2027-03-14T12:45:00Z'),
          event('D', '2027-03-14T12:20:00Z', '2027-03-14T12:40:00Z'),
        ],
        '2027-03-14',
        NY,
      );
      const lane = visibleLane(slices);
      expect(lane.map((l) => l.slice.event.id)).toEqual(['A', 'B']);
      expect(lane[0]?.hidden.map((h) => h.event.id)).toEqual(['C', 'D']);
      expect(laneTotal(lane)).toBe(4);
    });
  });

  it('asigna carriles en Día al primer libre', () => {
    const slices = slicesOfDay(
      [
        event('A', '2027-03-14T12:00:00Z', '2027-03-14T13:00:00Z'),
        event('B', '2027-03-14T12:30:00Z', '2027-03-14T13:30:00Z'),
        event('C', '2027-03-14T13:00:00Z', '2027-03-14T14:00:00Z'),
      ],
      '2027-03-14',
      NY,
    );
    const { items, laneCount } = assignLanes(slices);
    expect(items.map((i) => i.lane)).toEqual([0, 1, 0]);
    expect(laneCount).toBe(2);
  });

  it('textos de fecha y totales', () => {
    expect(civilDayLabel('2026-12-15')).toBe('martes 15 de diciembre');
    expect(eventCountLabel(0)).toBe('Sin visitas');
    expect(eventCountLabel(1)).toBe('1 visita');
    expect(eventCountLabel(23)).toBe('23 visitas');
    expect(eventCountLabel(12345)).toBe('12.345 visitas');
    expect(formatHours(6.5)).toBe('6,5');
    const matrix = monthMatrix('2027-03-14');
    expect(matrix).toHaveLength(6);
    expect(matrix[0]?.[0]).toBe('2027-03-01'); // 1-mar-2027 es lunes
  });

  it('amplía las horas visibles a horas completas y redacta «+N» con «evento(s) oculto(s)»', () => {
    const slices = slicesOfDay(
      [
        event('e', '2027-03-10T10:30:00Z', '2027-03-10T11:30:00Z'), // 05:30-06:30 EST
        event('l', '2027-03-11T01:00:00Z', '2027-03-11T02:10:00Z'), // 20:00-21:10 EST
      ],
      '2027-03-10',
      NY,
    );
    expect(visibleRange(slices)).toEqual({ startMin: 300, endMin: 1320 });
    expect(visibleRange([])).toEqual({ startMin: 420, endMin: 1140 });
    const lane = visibleLane(
      slicesOfDay(
        [
          event('a', '2027-03-14T12:00:00Z', '2027-03-14T13:00:00Z'),
          event('b', '2027-03-14T12:30:00Z', '2027-03-14T14:00:00Z'),
        ],
        '2027-03-14',
        NY,
      ),
    );
    expect(hiddenEventsLabel(lane[0]!, '2027-03-14')).toBe(
      '+1: 1 visita oculta el domingo 14 de marzo, entre 08:30 y 10:00. Abre el día',
    );
  });
});

describe('visita que toca dos días', () => {
  const night = event('night', '2027-03-14T04:00:00Z', '2027-03-14T06:00:00Z');
  const zone = 'America/Bogota'; // 13-mar 23:00 a 14-mar 01:00

  it('recorta por día y conserva el horario real', () => {
    const [first, second] = ['2027-03-13', '2027-03-14'].map(
      (date) => slicesOfDay([night], date, zone)[0]!,
    );
    expect([first!.startMin, first!.endMin, second!.startMin, second!.endMin]).toEqual([
      1380, 1440, 0, 60,
    ]);
    expect([sliceTime(first!), sliceTime(second!)]).toEqual([
      { start: '23:00', end: '01:00' },
      { start: '23:00', end: '01:00' },
    ]);
    expect([first!.span?.continued, second!.span?.continued]).toEqual([false, true]);
  });

  it('si termina a las 00:00 no llega al día siguiente ni se trata como de dos días', () => {
    const closing = event('closing', '2027-03-14T03:00:00Z', '2027-03-14T05:00:00Z');
    expect(slicesOfDay([closing], '2027-03-14', zone)).toEqual([]);
    expect(slicesOfDay([closing], '2027-03-13', zone)[0]!.span).toBeUndefined();
  });
});
