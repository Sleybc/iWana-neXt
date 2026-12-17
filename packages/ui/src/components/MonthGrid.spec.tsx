/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { MonthGrid, MONTH_MAX_CHIPS, type MonthGridProps } from './MonthGrid';
import type { CalendarEvent } from '../lib/calendar-time';
import type { CalendarGridPosition } from './CalendarGrid';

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
});

// Diciembre de 2026 en Bogotá (UTC−5): el 1 es martes, la rejilla va del lunes 30-nov al domingo 10-ene.
const BOGOTA = 'America/Bogota';
const NOW = new Date('2026-12-16T15:00:00Z'); // miércoles 16, 10:00
const HOLIDAYS = {
  '2026-12-08': 'Inmaculada Concepción',
  '2026-12-25': 'Navidad',
  '2027-01-01': 'Año Nuevo',
};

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
  resourceId: 't1',
  technician: { initials: 'T1', name: 'Luis Gómez' },
  typeLabel: 'Instalación',
  ...extra,
});
/** `n` visitas de media hora el jueves 10-dic (07:00 a 12:00 en Bogotá). */
const onThe10th = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    ev(
      `D${i}`,
      `2026-12-10T${String(12 + i).padStart(2, '0')}:00:00Z`,
      `2026-12-10T${String(12 + i).padStart(2, '0')}:30:00Z`,
    ),
  );

const baseProps = (): MonthGridProps => ({
  anchor: '2026-12-16',
  timeZone: BOGOTA,
  now: NOW,
  events: [],
  holidays: HOLIDAYS,
  activeCell: { row: 2, col: 2 },
  onActiveCellChange: () => undefined,
});
const renderMonth = (props: Partial<MonthGridProps> = {}) =>
  act(() => root.render(<MonthGrid {...baseProps()} {...props} />));

function Harness(props: Partial<MonthGridProps>) {
  const [active, setActive] = React.useState<CalendarGridPosition>({ row: 2, col: 2 });
  return (
    <MonthGrid
      {...baseProps()}
      {...props}
      activeCell={active}
      onActiveCellChange={(position) => {
        setActive(position);
        props.onActiveCellChange?.(position);
      }}
    />
  );
}

const cellOf = (row: number, col: number) =>
  container.querySelector<HTMLElement>(`[role="gridcell"][data-row="${row}"][data-col="${col}"]`)!;
const cellByLabel = (prefix: string) =>
  [...container.querySelectorAll<HTMLElement>('[role="gridcell"]')].find((c) =>
    c.getAttribute('aria-label')?.startsWith(prefix),
  )!;
const press = (key: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  act(() => {
    document.activeElement?.dispatchEvent(event);
  });
  return event;
};
const focused = () => document.activeElement?.getAttribute('aria-label') ?? '';

describe('MonthGrid: rejilla 6 × 7 (§3.19 «Mes»)', () => {
  it('cubre 42 celdas, incluidos los días de otro mes, con un solo grid de siete columnas con nombre', () => {
    renderMonth();
    expect(container.querySelectorAll('[role="grid"]')).toHaveLength(1);
    expect(container.querySelector('[role="grid"]')?.getAttribute('aria-label')).toBe(
      'Agenda del mes',
    );
    expect(container.querySelectorAll('[role="gridcell"]')).toHaveLength(42);
    expect(
      [...container.querySelectorAll('[role="columnheader"]')].map((h) =>
        h.getAttribute('aria-label'),
      ),
    ).toEqual(['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo']);
    // Primer lunes visible: 30-nov; última celda: 10-ene del año siguiente.
    expect(cellOf(0, 0).getAttribute('aria-label')).toBe(
      'lunes 30 de noviembre, sin eventos, fuera del mes',
    );
    expect(cellOf(5, 6).getAttribute('aria-label')).toBe(
      'domingo 10 de enero, sin eventos, fuera del mes',
    );
  });

  it('acepta nombre y descripción propios', () => {
    renderMonth({ 'aria-label': 'Mes de diciembre', 'aria-describedby': 'ayuda' });
    const grid = container.querySelector('[role="grid"]')!;
    expect(grid.getAttribute('aria-label')).toBe('Mes de diciembre');
    expect(grid.getAttribute('aria-describedby')).toBe('ayuda');
  });

  it('«hoy» es el de la zona de la empresa y solo los días del mes carecen de «fuera del mes»', () => {
    renderMonth();
    expect(cellOf(2, 2).getAttribute('aria-label')).toBe(
      'miércoles 16 de diciembre, hoy, sin eventos',
    );
    expect(container.querySelectorAll('[aria-label*=", hoy"]')).toHaveLength(1);
    expect(
      container.querySelectorAll('[role="gridcell"][aria-label$="fuera del mes"]'),
    ).toHaveLength(
      // 30-nov (1) + 1 a 10-ene (10) = 11 celdas fuera de diciembre.
      11,
    );
    // El mismo instante en Tokio ya es 17: «hoy» cambia con la zona, no con el navegador.
    renderMonth({ timeZone: 'Asia/Tokyo' });
    expect(cellOf(2, 3).getAttribute('aria-label')).toContain('jueves 17 de diciembre, hoy');
    expect(cellOf(2, 2).getAttribute('aria-label')).not.toContain('hoy');
  });

  it('sin `now` toma la hora actual para decidir «hoy»', () => {
    const today = new Date().toISOString().slice(0, 10);
    renderMonth({ now: undefined, anchor: today });
    expect(container.querySelectorAll('[role="gridcell"][aria-label*=", hoy"]')).toHaveLength(1);
  });

  it('solo la celda activa es tab stop; chips y botones internos quedan fuera del orden de Tab', () => {
    renderMonth({ events: onThe10th(5) });
    expect(container.querySelectorAll('[role="gridcell"][tabindex="0"]')).toHaveLength(1);
    expect(cellOf(2, 2).getAttribute('tabindex')).toBe('0');
    const inner = container.querySelectorAll('[role="gridcell"] button');
    expect(inner.length).toBeGreaterThan(42);
    for (const button of inner) expect(button.getAttribute('tabindex')).toBe('-1');
  });
});

describe('MonthGrid: festivos', () => {
  it('el festivo va en el nombre de la celda y visible junto al número del día', () => {
    renderMonth();
    const day = cellByLabel('martes 8 de diciembre');
    expect(day.getAttribute('aria-label')).toBe(
      'martes 8 de diciembre, sin eventos, festivo Inmaculada Concepción',
    );
    const number = day.querySelector('button[aria-label="Abrir día martes 8 de diciembre"]')!;
    // Visible, pegado al número, y sin repetirlo al lector (ya está en el nombre de la celda).
    const label = number.nextElementSibling!;
    expect(label.textContent).toBe('Inmaculada Concepción');
    expect(label.getAttribute('aria-hidden')).toBe('true');
    expect(day.textContent).toContain('Inmaculada Concepción');
  });

  it('el chip del festivo lleva el nombre completo en `title` (se trunca a la vista)', () => {
    renderMonth();
    const chip = cellByLabel('martes 8 de diciembre').querySelector(
      'span[aria-hidden="true"][title]',
    )!;
    expect(chip.getAttribute('title')).toBe('Inmaculada Concepción');
  });

  it('un festivo en un día de otro mes se ve y se anuncia, y conserva «fuera del mes»', () => {
    renderMonth();
    const newYear = cellByLabel('viernes 1 de enero');
    expect(newYear.getAttribute('aria-label')).toBe(
      'viernes 1 de enero, sin eventos, festivo Año Nuevo, fuera del mes',
    );
    expect(newYear.textContent).toContain('Año Nuevo');
  });

  it('un día sin festivo no lo dice y un festivo fuera de la rejilla no aparece', () => {
    renderMonth({ holidays: { ...HOLIDAYS, '2027-03-01': 'Fuera de rango' } });
    expect(cellByLabel('lunes 7 de diciembre').getAttribute('aria-label')).not.toContain('festivo');
    expect(container.textContent).not.toContain('Fuera de rango');
    expect(container.querySelectorAll('[role="gridcell"][aria-label*="festivo"]')).toHaveLength(3);
  });

  it('un festivo con visitas conserva el nombre y el conteo, en ese orden', () => {
    renderMonth({
      events: [ev('H', '2026-12-08T15:00:00Z', '2026-12-08T16:00:00Z')],
    });
    expect(cellByLabel('martes 8 de diciembre').getAttribute('aria-label')).toBe(
      'martes 8 de diciembre, 1 evento, festivo Inmaculada Concepción',
    );
  });

  it('sin la prop `holidays` no hay marcas', () => {
    renderMonth({ holidays: undefined });
    expect(container.querySelectorAll('[role="gridcell"][aria-label*="festivo"]')).toHaveLength(0);
  });

  it('con el rango vacío (status «empty») los festivos siguen a la vista y la rejilla sigue operable', () => {
    const onDayOpen = jest.fn();
    renderMonth({ status: 'empty', empty: <p>No hay visitas este mes</p>, onDayOpen });
    expect(container.textContent).toContain('No hay visitas este mes');
    expect(cellByLabel('martes 8 de diciembre').getAttribute('aria-label')).toContain(
      'festivo Inmaculada Concepción',
    );
    expect(cellByLabel('viernes 25 de diciembre').textContent).toContain('Navidad');
    act(() => cellOf(2, 2).click());
    expect(onDayOpen).toHaveBeenCalledWith('2026-12-16');
  });

  it('cargando o con error no hay rejilla: tampoco festivos (el aviso lo da el estado)', () => {
    renderMonth({ status: 'loading' });
    expect(container.querySelector('[role="grid"]')).toBeNull();
    expect(container.textContent).not.toContain('Navidad');
    expect(container.textContent).toContain('Cargando la agenda…');
    renderMonth({ status: 'error', error: <p>No se pudo cargar la agenda</p> });
    expect(container.querySelector('[role="grid"]')).toBeNull();
    expect(container.textContent).toContain('No se pudo cargar la agenda');
    expect(container.textContent).not.toContain('Navidad');
  });
});

describe('MonthGrid: chips, «+n más» y abrir el día', () => {
  it(`muestra como máximo ${MONTH_MAX_CHIPS} chips y «+n más» con el resto; el conteo del día es el total`, () => {
    renderMonth({ events: onThe10th(5) });
    const day = cellByLabel('jueves 10 de diciembre');
    expect(day.getAttribute('aria-label')).toBe('jueves 10 de diciembre, 5 eventos');
    expect(day.querySelectorAll('[data-est]')).toHaveLength(MONTH_MAX_CHIPS);
    const more = day.querySelector<HTMLButtonElement>('button[aria-label$="Abre el día"]')!;
    expect(more.getAttribute('aria-label')).toBe(
      '2 eventos más el jueves 10 de diciembre. Abre el día',
    );
    expect(more.getAttribute('title')).toBe(more.getAttribute('aria-label'));
    expect(more.textContent).toBe('+2 más');
  });

  it('con un solo evento de más lo dice en singular; con 3 o menos no hay «+n más»', () => {
    renderMonth({ events: onThe10th(4) });
    expect(
      cellByLabel('jueves 10 de diciembre')
        .querySelector('button[aria-label$="Abre el día"]')
        ?.getAttribute('aria-label'),
    ).toBe('1 evento más el jueves 10 de diciembre. Abre el día');
    renderMonth({ events: onThe10th(3) });
    const day = cellByLabel('jueves 10 de diciembre');
    expect(day.querySelectorAll('[data-est]')).toHaveLength(3);
    expect(day.querySelector('button[aria-label$="Abre el día"]')).toBeNull();
  });

  it('«+n más» abre el día; el número del día también, sin que el clic active la celda dos veces', () => {
    const onDayOpen = jest.fn();
    renderMonth({ events: onThe10th(5), onDayOpen });
    const day = cellByLabel('jueves 10 de diciembre');
    act(() => day.querySelector<HTMLButtonElement>('button[aria-label$="Abre el día"]')!.click());
    expect(onDayOpen).toHaveBeenCalledTimes(1);
    expect(onDayOpen).toHaveBeenLastCalledWith('2026-12-10');
    act(() =>
      day
        .querySelector<HTMLButtonElement>('button[aria-label="Abrir día jueves 10 de diciembre"]')!
        .click(),
    );
    expect(onDayOpen).toHaveBeenCalledTimes(2);
  });

  it('el número de día es el texto visible y no se repite al lector', () => {
    renderMonth();
    const number = cellOf(2, 2).querySelector('button[aria-label^="Abrir día"]')!;
    expect(number.textContent).toBe('16');
    expect(number.querySelector('span')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('un chip abre su visita y la seleccionada se marca; el clic no abre el día', () => {
    const onEventOpen = jest.fn();
    const onDayOpen = jest.fn();
    const events = onThe10th(2);
    renderMonth({ events, onEventOpen, onDayOpen, selectedEventId: 'D1' });
    const chips = [
      ...cellByLabel('jueves 10 de diciembre').querySelectorAll<HTMLElement>('[data-est]'),
    ];
    expect(chips.map((c) => c.getAttribute('aria-label'))).toEqual([
      '07:00 a 07:30, Cliente D0, Luis Gómez, Programada, Instalación',
      '08:00 a 08:30, Cliente D1, Luis Gómez, Programada, Instalación',
    ]);
    expect(chips.map((c) => c.dataset['selected'])).toEqual([undefined, 'true']);
    act(() => chips[0]!.click());
    expect(onEventOpen).toHaveBeenCalledWith(events[0]);
    expect(onDayOpen).not.toHaveBeenCalled();
  });

  it('las visitas se ubican por el día de la zona de la empresa, no por el del instante UTC', () => {
    // 02:00 UTC del 11 es el 10 a las 21:00 en Bogotá.
    renderMonth({ events: [ev('Z', '2026-12-11T02:00:00Z', '2026-12-11T03:00:00Z')] });
    expect(cellByLabel('jueves 10 de diciembre').getAttribute('aria-label')).toContain('1 evento');
    expect(cellByLabel('viernes 11 de diciembre').getAttribute('aria-label')).toContain(
      'sin eventos',
    );
  });

  it('sin manejadores no falla al pulsar el día, el chip o «+n más»', () => {
    renderMonth({ events: onThe10th(5) });
    const day = cellByLabel('jueves 10 de diciembre');
    expect(() =>
      act(() => {
        for (const button of day.querySelectorAll<HTMLButtonElement>('button')) button.click();
        day.click();
      }),
    ).not.toThrow();
  });
});

describe('MonthGrid: teclado', () => {
  it('Enter y Espacio sobre la celda abren el día; con Alt no', () => {
    const onDayOpen = jest.fn();
    renderMonth({ onDayOpen });
    act(() => cellOf(2, 2).focus());
    expect(press('Enter').defaultPrevented).toBe(true);
    expect(onDayOpen).toHaveBeenLastCalledWith('2026-12-16');
    press(' ');
    expect(onDayOpen).toHaveBeenCalledTimes(2);
    press('Enter', { altKey: true });
    expect(onDayOpen).toHaveBeenCalledTimes(2);
  });

  it('Enter en una celda de otro mes abre ese día', () => {
    const onDayOpen = jest.fn();
    act(() => root.render(<Harness onDayOpen={onDayOpen} />));
    act(() => cellOf(0, 0).focus());
    press('Enter');
    expect(onDayOpen).toHaveBeenCalledWith('2026-11-30');
  });

  it('las flechas recorren día a día (±1) y semana a semana (±7), cruzando de una semana a otra', () => {
    act(() => root.render(<Harness />));
    act(() => cellOf(2, 2).focus());
    press('ArrowDown');
    expect(focused()).toBe('miércoles 23 de diciembre, sin eventos');
    press('ArrowUp');
    press('ArrowUp');
    expect(focused()).toBe('miércoles 9 de diciembre, sin eventos');
    act(() => cellOf(2, 6).focus());
    press('ArrowRight');
    expect(focused()).toBe('lunes 21 de diciembre, sin eventos');
    press('ArrowLeft');
    expect(focused()).toBe('domingo 20 de diciembre, sin eventos');
  });

  it('Inicio y Fin van al lunes y al domingo de la semana; con Ctrl, a la primera y última celda', () => {
    act(() => root.render(<Harness />));
    act(() => cellOf(2, 2).focus());
    press('End');
    expect(focused()).toBe('domingo 20 de diciembre, sin eventos');
    press('Home');
    expect(focused()).toBe('lunes 14 de diciembre, sin eventos');
    press('End', { ctrlKey: true });
    expect(focused()).toBe('domingo 10 de enero, sin eventos, fuera del mes');
    press('Home', { ctrlKey: true });
    expect(focused()).toBe('lunes 30 de noviembre, sin eventos, fuera del mes');
  });

  it('Re Pág y Av Pág piden el mes anterior y siguiente sin mover el foco', () => {
    const onRangeStep = jest.fn();
    renderMonth({ onRangeStep });
    act(() => cellOf(2, 2).focus());
    press('PageUp');
    press('PageDown');
    expect(onRangeStep.mock.calls).toEqual([[-1], [1]]);
    expect(focused()).toContain('miércoles 16 de diciembre');
  });
});

describe('MonthGrid: región viva', () => {
  it('anuncia el cambio de rango sin pintarlo en la rejilla', () => {
    renderMonth({ announcement: 'Diciembre de 2026.' });
    expect(container.querySelector('p.sr-only[role="status"]')?.textContent).toBe(
      'Diciembre de 2026.',
    );
  });

  it('la clase del contenedor llega a la rejilla con desplazamiento', () => {
    renderMonth({ className: 'max-h-96' });
    expect(container.querySelector('[role="grid"]')?.parentElement?.className).toContain(
      'max-h-96',
    );
  });
});
