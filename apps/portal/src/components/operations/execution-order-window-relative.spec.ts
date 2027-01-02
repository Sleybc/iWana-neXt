// Celda de hora de la bandeja de OT (contrato DS §3.28; spec 2027-01-01 §11 V4): día relativo o
// fecha y, aparte, el intervalo en 24 h. El día y la hora son los de la empresa (Bogotá aquí), no
// los del navegador.
import { formatExecutionOrderWindow } from './execution-order-window-relative';

const BOGOTA = 'America/Bogota';
// 10:30 del 19 de noviembre en Bogotá (UTC−5).
const NOW = new Date('2026-11-19T15:30:00.000Z');
const bogota = (day: number, hour: number, minute = 0) =>
  new Date(Date.UTC(2026, 10, day, hour + 5, minute)).toISOString();
const fmt = new Intl.DateTimeFormat('es-CO', {
  dateStyle: 'medium',
  timeZone: BOGOTA,
});
const window = (startAt: string, endAt: string | null = null) => ({ startAt, endAt });
const text = (win: ReturnType<typeof window>, timeZone: string | null = BOGOTA, now = NOW) =>
  formatExecutionOrderWindow(win, timeZone, now);

describe('formatExecutionOrderWindow', () => {
  it('hoy: «Hoy» y la hora en 24 h', () => {
    expect(text(window(bogota(19, 14)))).toEqual({ day: 'Hoy', time: '14:00' });
  });

  it('mañana y ayer: el día relativo y la hora con dos cifras', () => {
    expect(text(window(bogota(20, 9)))).toEqual({ day: 'Mañana', time: '09:00' });
    expect(text(window(bogota(18, 8)))).toEqual({ day: 'Ayer', time: '08:00' });
  });

  it('más lejos: la fecha de inicio sin hora, que va aparte', () => {
    const start = bogota(25, 8, 15);
    expect(text(window(start))).toEqual({ day: fmt.format(new Date(start)), time: '08:15' });
  });

  it('un día: el intervalo `hh:mm–hh:mm`; sin fin distinto, solo el inicio', () => {
    const start = bogota(19, 14);
    expect(text(window(start, bogota(19, 16))).time).toBe('14:00–16:00');
    expect(text(window(start, start)).time).toBe('14:00');
    expect(text(window(start)).time).toBe('14:00');
  });

  it('dos días: el fin lleva su día', () => {
    const start = bogota(19, 22);
    expect(text(window(start, bogota(20, 2))).time).toBe('22:00–Mañana 02:00');
    const end = bogota(25, 9);
    expect(text(window(start, end))).toEqual({
      day: 'Hoy',
      time: `22:00–${fmt.format(new Date(end))} 09:00`,
    });
  });

  it('«Hoy» es el de la empresa: a las 20:00 de Bogotá el navegador en UTC ya vive en «mañana»', () => {
    const night = new Date('2026-11-20T01:00:00.000Z'); // 20:00 del 19 en Bogotá
    expect(text(window(bogota(19, 21)), BOGOTA, night).day).toBe('Hoy');
    expect(text(window(bogota(20, 8)), BOGOTA, night).day).toBe('Mañana');
  });

  it('la hora es la de la zona recibida, no la del navegador', () => {
    // 14:00 en Bogotá son las 11:00 en Los Ángeles (UTC−8 en noviembre).
    expect(text(window(bogota(19, 14)), 'America/Los_Angeles').time).toBe('11:00');
  });

  it('sin la zona de la empresa no pinta hora ni día relativo', () => {
    expect(text(window(bogota(19, 14), bogota(19, 16)), null)).toEqual({
      day: 'Hora no disponible',
      time: null,
    });
  });
});
