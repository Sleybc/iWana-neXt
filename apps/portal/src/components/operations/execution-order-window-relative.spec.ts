// Ventana relativa de la bandeja de OT (spec 2026-11-19 bandeja con colas §3 E): «Hoy 14:00»,
// «Mañana 9:00» o la fecha si está más lejos; el texto exacto queda para el `title`. El día y la
// hora son los de la empresa (Bogotá aquí), no los del navegador.
import { formatExecutionOrderWindow } from './execution-order-window-relative';

const BOGOTA = 'America/Bogota';
// 10:30 del 19 de noviembre en Bogotá (UTC−5).
const NOW = new Date('2026-11-19T15:30:00.000Z');
const bogota = (day: number, hour: number, minute = 0) =>
  new Date(Date.UTC(2026, 10, day, hour + 5, minute)).toISOString();
const fmt = new Intl.DateTimeFormat('es-CO', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: BOGOTA,
});
const window = (startAt: string, endAt: string | null = null) => ({ startAt, endAt });
const text = (win: ReturnType<typeof window>, timeZone: string | null = BOGOTA, now = NOW) =>
  formatExecutionOrderWindow(win, timeZone, now);

describe('formatExecutionOrderWindow', () => {
  it('hoy: «Hoy» y la hora en 24 h', () => {
    expect(text(window(bogota(19, 14))).label).toBe('Hoy 14:00');
  });

  it('mañana: «Mañana» y la hora sin cero inicial', () => {
    expect(text(window(bogota(20, 9))).label).toBe('Mañana 9:00');
  });

  it('más lejos (o ayer): la fecha de inicio', () => {
    const start = bogota(25, 8, 15);
    expect(text(window(start)).label).toBe(fmt.format(new Date(start)));
    const yesterday = bogota(18, 8);
    expect(text(window(yesterday)).label).toBe(fmt.format(new Date(yesterday)));
  });

  it('el título lleva el intervalo exacto (fin solo si difiere)', () => {
    const start = bogota(19, 14);
    const end = bogota(19, 16);
    expect(text(window(start, end)).title).toBe(
      `${fmt.format(new Date(start))} – ${fmt.format(new Date(end))}`,
    );
    expect(text(window(start, start)).title).toBe(fmt.format(new Date(start)));
  });

  it('P-1: el fin visible es «hasta» la hora si es el mismo día, si no la fecha; nulo sin fin distinto', () => {
    const start = bogota(19, 14);
    expect(text(window(start, bogota(19, 16))).endLabel).toBe('hasta 16:00');
    const nextDay = bogota(20, 9);
    expect(text(window(start, nextDay)).endLabel).toBe(`hasta ${fmt.format(new Date(nextDay))}`);
    expect(text(window(start, start)).endLabel).toBeNull();
    expect(text(window(start)).endLabel).toBeNull();
  });

  it('«Hoy» es el de la empresa: a las 20:00 de Bogotá el navegador en UTC ya vive en «mañana»', () => {
    const night = new Date('2026-11-20T01:00:00.000Z'); // 20:00 del 19 en Bogotá
    expect(text(window(bogota(19, 21)), BOGOTA, night).label).toBe('Hoy 21:00');
    expect(text(window(bogota(20, 8)), BOGOTA, night).label).toBe('Mañana 8:00');
  });

  it('la hora es la de la zona recibida, no la del navegador', () => {
    // 14:00 en Bogotá son las 11:00 en Los Ángeles (UTC−8 en noviembre).
    expect(text(window(bogota(19, 14)), 'America/Los_Angeles').label).toBe('Hoy 11:00');
  });

  it('sin la zona de la empresa no pinta hora ni día relativo', () => {
    expect(text(window(bogota(19, 14), bogota(19, 16)), null)).toEqual({
      label: 'Hora no disponible',
      title: 'Hora no disponible',
      endLabel: null,
    });
  });
});
