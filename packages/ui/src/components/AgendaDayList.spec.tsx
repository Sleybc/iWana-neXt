/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AgendaDayList, type AgendaDayListProps } from './AgendaDayList';
import type { CalendarEvent } from '../lib/calendar-time';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.useRealTimers();
});

// Bogotá es UTC−5 todo el año; el miércoles 16-dic-2026 son las 10:00 allí.
const BOGOTA = 'America/Bogota';
const NOW = new Date('2026-12-16T15:00:00Z');
const DATES = ['2026-12-15', '2026-12-16', '2026-12-17'];

const ev = (
  id: string,
  start: string,
  end: string,
  extra: Partial<CalendarEvent> = {},
): CalendarEvent => ({
  id,
  title: `Cliente ${id}`,
  start,
  end,
  state: 'scheduled',
  technician: { initials: 'T1', name: 'Luis Gómez' },
  typeLabel: 'Instalación',
  ...extra,
});

const renderList = (props: Partial<AgendaDayListProps> = {}) =>
  act(() =>
    root.render(<AgendaDayList dates={DATES} timeZone={BOGOTA} now={NOW} events={[]} {...props} />),
  );
const days = () => [...container.querySelectorAll<HTMLElement>('ul[aria-label] > li')];

describe('AgendaDayList: lista por día del celular (§3.19, §3.41.14)', () => {
  it('es una lista con nombre y un elemento por fecha, cada uno con su encabezado', () => {
    renderList();
    expect(container.querySelector('ul')?.getAttribute('aria-label')).toBe('Agenda por día');
    expect(days().map((day) => day.querySelector('h3')?.textContent)).toEqual([
      'martes 15 de diciembreSin visitas',
      'miércoles 16 de diciembreHoySin visitas',
      'jueves 17 de diciembreSin visitas',
    ]);
    renderList({ 'aria-label': 'Visitas de la semana' });
    expect(container.querySelector('ul')?.getAttribute('aria-label')).toBe('Visitas de la semana');
  });

  it('un día sin visitas dice «Sin eventos.» y no pinta tarjetas', () => {
    renderList();
    for (const day of days()) {
      expect(day.querySelector('p')?.textContent).toBe('Sin visitas.');
      expect(day.querySelector('[data-est]')).toBeNull();
    }
  });

  it('el chip «Hoy» solo marca el día actual de la zona de la empresa', () => {
    renderList();
    expect(container.textContent?.match(/Hoy/g)).toHaveLength(1);
    expect(days()[1]?.querySelector('h3')?.textContent).toContain('Hoy');
    // En Tokio (UTC+9) el mismo instante ya es el jueves 17.
    renderList({ timeZone: 'Asia/Tokyo' });
    expect(days()[1]?.querySelector('h3')?.textContent).not.toContain('Hoy');
    expect(days()[2]?.querySelector('h3')?.textContent).toContain('Hoy');
  });

  it('sin `now` usa la fecha actual de la zona', () => {
    jest.useFakeTimers({
      now: NOW,
      doNotFake: [
        'nextTick',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
        'queueMicrotask',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'requestIdleCallback',
        'cancelIdleCallback',
        'performance',
        'hrtime',
      ],
    });
    renderList({ now: undefined });
    expect(days()[1]?.querySelector('h3')?.textContent).toContain('Hoy');
  });

  it('el festivo se ve en el encabezado del día, también cuando no hay visitas', () => {
    renderList({
      holidays: { '2026-12-17': 'Día de prueba', '2026-12-25': 'Navidad' },
      events: [ev('A', '2026-12-17T15:00:00Z', '2026-12-17T16:00:00Z')],
    });
    expect(days()[2]?.querySelector('h3')?.textContent).toContain('Día de prueba');
    renderList({ holidays: { '2026-12-15': 'Festivo sin visitas' } });
    expect(days()[0]?.querySelector('h3')?.textContent).toContain('Festivo sin visitas');
    expect(days()[0]?.querySelector('p')?.textContent).toBe('Sin visitas.');
    // Un festivo de otra fecha no se pinta en la lista.
    expect(container.textContent).not.toContain('Navidad');
    expect(days()[1]?.querySelector('h3')?.textContent).not.toContain('Festivo');
  });

  it('cada día suma sus visitas en su encabezado, en singular y plural', () => {
    renderList({
      events: [
        ev('A', '2026-12-16T13:00:00Z', '2026-12-16T14:00:00Z'),
        ev('B', '2026-12-16T15:00:00Z', '2026-12-16T16:00:00Z'),
        ev('C', '2026-12-17T15:00:00Z', '2026-12-17T16:00:00Z'),
      ],
    });
    const totals = days().map((day) => day.querySelector('h3 > span:last-child')?.textContent);
    expect(totals).toEqual(['Sin visitas', '2 visitas', '1 visita']);
  });

  it('cada visita es una tarjeta con su nombre completo y la hora de inicio y fin aparte, sin leerla dos veces', () => {
    renderList({
      events: [
        ev('B', '2026-12-16T15:00:00Z', '2026-12-16T16:30:00Z'),
        ev('A', '2026-12-16T13:00:00Z', '2026-12-16T14:00:00Z', { state: 'completed' }),
      ],
    });
    const items = [...days()[1]!.querySelectorAll('ul > li')];
    // Orden por hora, no por entrega.
    expect(
      items.map((item) => item.querySelector('[data-est]')?.getAttribute('aria-label')),
    ).toEqual([
      '08:00 a 09:00, Cliente A, Luis Gómez, Completada, Instalación',
      '10:00 a 11:30, Cliente B, Luis Gómez, Programada, Instalación',
    ]);
    const clock = items[1]!.querySelector('[aria-hidden="true"]')!;
    expect(clock.textContent).toBe('10:0011:30');
    // El texto de la tarjeta lleva técnico, tipo y estado (no solo color).
    expect(items[0]?.querySelector('[data-est]')?.textContent).toContain(
      'Luis Gómez · Instalación · Completada',
    );
  });

  it('una visita que cruza la medianoche aparece en cada día con su horario real', () => {
    // 22:00 del 15 a 02:00 del 16 en Bogotá.
    renderList({ events: [ev('N', '2026-12-16T03:00:00Z', '2026-12-16T07:00:00Z')] });
    const first = days()[0]!.querySelector('li [aria-hidden="true"]')!;
    const second = days()[1]!.querySelector('li [aria-hidden="true"]')!;
    expect(first.textContent).toBe('22:0002:00');
    expect(second.textContent).toBe('22:0002:00');
    expect(days()[0]?.querySelector('h3')?.textContent).toContain('1 visita');
    expect(days()[1]?.querySelector('h3')?.textContent).toContain('1 visita');
  });

  it('la que cruza la medianoche dice de dónde viene y hasta cuándo va, también al lector', () => {
    // 22:00 del 15 a 02:00 del 16 en Bogotá; hoy es el 16.
    renderList({
      events: [ev('N', '2026-12-16T03:00:00Z', '2026-12-16T07:00:00Z')],
      now: new Date('2026-12-16T15:00:00Z'),
    });
    const [first, second] = [days()[0]!, days()[1]!];
    expect(first.textContent).toContain('Hasta el miércoles 16 de diciembre');
    expect(second.textContent).toContain('Desde ayer');
    expect(second.querySelector('button')!.getAttribute('aria-label')).toMatch(
      /^22:00 a 02:00, .*, desde ayer$/,
    );
  });

  it('una tarjeta abre su visita al pulsarla', () => {
    const onEventOpen = jest.fn();
    const events = [ev('A', '2026-12-16T13:00:00Z', '2026-12-16T14:00:00Z')];
    renderList({ events, onEventOpen });
    act(() => days()[1]!.querySelector<HTMLButtonElement>('[data-est]')!.click());
    expect(onEventOpen).toHaveBeenCalledTimes(1);
    expect(onEventOpen).toHaveBeenCalledWith(events[0]);
  });

  it('sin `onEventOpen` pulsar la tarjeta no falla', () => {
    renderList({ events: [ev('A', '2026-12-16T13:00:00Z', '2026-12-16T14:00:00Z')] });
    expect(() =>
      act(() => days()[1]!.querySelector<HTMLButtonElement>('[data-est]')!.click()),
    ).not.toThrow();
  });

  it('sin fechas la lista queda vacía pero sigue nombrada', () => {
    renderList({ dates: [] });
    expect(container.querySelector('ul[aria-label]')?.children).toHaveLength(0);
  });
});
