/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TimeGrid } from './TimeGrid';
import { MonthGrid } from './MonthGrid';
import { AgendaDayList } from './AgendaDayList';
import { EventBlock } from './EventBlock';
import { DraftEventBlock } from './DraftEventBlock';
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

// Nueva York, domingo 14-mar-2027 (cambio a horario de verano a las 02:00); el proceso corre en otra zona.
const NY = 'America/New_York';
const NOW = new Date('2027-03-14T15:30:00Z'); // 11:30 EDT
const WEEK = [
  '2027-03-08',
  '2027-03-09',
  '2027-03-10',
  '2027-03-11',
  '2027-03-12',
  '2027-03-13',
  '2027-03-14',
];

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

const EVENTS = [
  ev('A', '2027-03-14T12:00:00Z', '2027-03-14T13:00:00Z'), // 08:00-09:00 EDT
  ev('B', '2027-03-14T12:30:00Z', '2027-03-14T14:00:00Z'), // 08:30-10:00
  ev('C', '2027-03-14T13:30:00Z', '2027-03-14T15:00:00Z'), // 09:30-11:00
];

const renderWeek = (events = EVENTS) =>
  act(() =>
    root.render(
      <TimeGrid
        view="week"
        timeZone={NY}
        now={NOW}
        dates={WEEK}
        events={events}
        activeCell={{ row: 0, col: 0 }}
        onActiveCellChange={() => undefined}
        onDayOpen={() => undefined}
      />,
    ),
  );

describe('TimeGrid Semana (§3.19, §3.41.14)', () => {
  it('un solo grid con 7 columnas de mínimo 9 rem y encabezados con total del día en su zona', () => {
    renderWeek();
    expect(container.querySelectorAll('[role="grid"]')).toHaveLength(1);
    const grid = container.querySelector<HTMLElement>('[role="grid"]')!;
    expect(grid.getAttribute('aria-label')).toBe('Agenda de la semana por hora');
    expect(grid.style.gridTemplateColumns).toContain('minmax(9rem, 1fr)');
    const heads = [...container.querySelectorAll('[role="columnheader"]')].map((h) =>
      h.getAttribute('aria-label'),
    );
    expect(heads).toContain('domingo 14 de marzo, hoy, 3 eventos');
    expect(heads).toContain('lunes 8 de marzo, sin eventos');
    expect(container.textContent).toContain('Sin eventos');
    expect(container.textContent).toContain('3 eventos');
  });

  it('con dos o más simultáneas muestra una y «+N»; la oculta no es alcanzable', () => {
    renderWeek();
    const blocks = [...container.querySelectorAll('[data-est]')].map((b) =>
      b.getAttribute('aria-label'),
    );
    expect(blocks).toEqual([
      '08:00 a 09:00, Cliente A, Luis Gómez, Programada, Instalación',
      '09:30 a 11:00, Cliente C, Luis Gómez, Programada, Instalación',
    ]);
    const more = container.querySelector('[aria-label^="+1:"]')!;
    expect(more.getAttribute('aria-label')).toBe(
      '+1: 1 evento oculto el domingo 14 de marzo, entre 08:30 y 10:00. Abre el día',
    );
    expect(more.getAttribute('title')).toBe(more.getAttribute('aria-label'));
  });

  it('solo la celda activa es tab stop (roving) y la línea de hora actual es aria-hidden', () => {
    renderWeek();
    expect(container.querySelectorAll('[role="gridcell"][tabindex="0"]')).toHaveLength(1);
    const line = container.querySelector('[role="gridcell"] .bg-error-600[aria-hidden="true"]');
    expect(line).not.toBeNull();
    // CA 17: la hora no va sobre los bloques; la etiqueta vive en la columna fija de horas.
    expect(line?.textContent).toBe('');
  });

  it('la celda libre de una franja antes del horario dice «fuera de horario»', () => {
    renderWeek();
    const cell = container.querySelector('[role="gridcell"][data-row="0"][data-col="0"]')!;
    expect(cell.getAttribute('aria-label')).toBe('lunes 8 de marzo, 07:00, fuera de horario');
  });

  it('flechas y Fin mueven la celda activa; Enter en una celda libre pide «Nueva visita»', () => {
    const onActive = jest.fn();
    const onSlot = jest.fn();
    act(() =>
      root.render(
        <TimeGrid
          view="week"
          timeZone={NY}
          now={NOW}
          dates={WEEK}
          events={[]}
          activeCell={{ row: 2, col: 1 }}
          onActiveCellChange={onActive}
          onSlotActivate={onSlot}
        />,
      ),
    );
    const cell = container.querySelector<HTMLElement>(
      '[role="gridcell"][data-row="2"][data-col="1"]',
    )!;
    const key = (init: KeyboardEventInit) =>
      act(() => {
        cell.dispatchEvent(
          new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
        );
      });
    key({ key: 'ArrowRight' });
    expect(onActive).toHaveBeenLastCalledWith({ row: 2, col: 2 });
    key({ key: 'End' });
    expect(onActive).toHaveBeenLastCalledWith({ row: 2, col: 6 });
    key({ key: 'Enter' });
    expect(onSlot).toHaveBeenCalledWith({
      date: '2027-03-09',
      minutes: 8 * 60,
      resourceId: undefined,
    });
  });
});

describe('TimeGrid Día', () => {
  it('conserva carriles y muestra la carga con sobrecarga como texto, tono y aria-valuetext', () => {
    const long = [
      ev('L1', '2027-03-14T11:00:00Z', '2027-03-14T17:00:00Z'), // 07:00-13:00 (6 h)
      ev('L2', '2027-03-14T12:00:00Z', '2027-03-14T17:00:00Z', { state: 'cancelled' }), // no cuenta
      ev('L3', '2027-03-14T17:00:00Z', '2027-03-14T20:00:00Z'), // 13:00-16:00 (3 h) → 9 h
    ];
    act(() =>
      root.render(
        <TimeGrid
          view="day"
          timeZone={NY}
          now={NOW}
          dates={['2027-03-14']}
          events={long}
          resources={[{ id: 't1', name: 'Luis Gómez' }]}
          activeCell={{ row: 0, col: 0 }}
          onActiveCellChange={() => undefined}
        />,
      ),
    );
    expect(container.querySelector('[role="grid"]')?.getAttribute('aria-label')).toBe(
      'Agenda del día por técnico',
    );
    expect(container.textContent).toContain('9,0 h de 8,0 h · sobrecarga');
    const meter = container.querySelector('progress')!;
    expect(meter.getAttribute('aria-valuetext')).toBe('sobre la capacidad');
    expect(container.querySelectorAll('[data-est]')).toHaveLength(3); // L1, L2 (carril 2) y L3
    expect(container.querySelectorAll('[role="gridcell"]')).toHaveLength(24);
  });
});

describe('TimeGrid: festivo visible (§3.19)', () => {
  const dayWith = (holidays?: Record<string, string>) =>
    act(() =>
      root.render(
        <TimeGrid
          view="day"
          timeZone={NY}
          now={NOW}
          dates={['2027-03-14']}
          events={[]}
          resources={[{ id: 't1', name: 'Luis Gómez' }]}
          holidays={holidays}
          activeCell={{ row: 0, col: 0 }}
          onActiveCellChange={() => undefined}
        />,
      ),
    );
  const corner = () => container.querySelector('[role="columnheader"]:not([aria-label])')!;

  it('Día nombra el festivo en la esquina, sin repetirlo al lector, y conserva «Técnico»', () => {
    dayWith({ '2027-03-14': 'Festivo de prueba' });
    expect(corner().querySelector('.sr-only')?.textContent).toBe('Técnico');
    const chip = corner().querySelector('span[aria-hidden="true"]')!;
    expect(chip.textContent).toBe('Festivo de prueba');
    expect(chip.getAttribute('title')).toBe('Festivo de prueba');
  });

  it('Día sin festivo no pinta nada en la esquina', () => {
    dayWith({ '2027-03-20': 'Otro día' });
    expect(corner().querySelector('span[aria-hidden="true"]')).toBeNull();
  });

  it('Semana pone el nombre completo del festivo en `title`', () => {
    act(() =>
      root.render(
        <TimeGrid
          view="week"
          timeZone={NY}
          now={NOW}
          dates={WEEK}
          events={[]}
          holidays={{ '2027-03-10': 'Festivo de prueba' }}
          activeCell={{ row: 0, col: 0 }}
          onActiveCellChange={() => undefined}
        />,
      ),
    );
    expect(
      container.querySelector('span[aria-hidden="true"][title="Festivo de prueba"]'),
    ).not.toBeNull();
    expect(corner().querySelector('span[aria-hidden="true"]')).toBeNull();
  });
});

describe('MonthGrid y lista por día', () => {
  it('muestra 3 chips y «+2 más» con 5 eventos; abre el día', () => {
    const five = ['08', '09', '10', '11', '12'].map((h, i) =>
      ev(
        `E${i}`,
        `2027-03-10T${String(Number(h) + 5).padStart(2, '0')}:00:00Z`,
        `2027-03-10T${String(Number(h) + 5).padStart(2, '0')}:30:00Z`,
      ),
    );
    const onDay = jest.fn();
    act(() =>
      root.render(
        <MonthGrid
          anchor="2027-03-14"
          timeZone={NY}
          now={NOW}
          events={five}
          activeCell={{ row: 0, col: 0 }}
          onActiveCellChange={() => undefined}
          onDayOpen={onDay}
        />,
      ),
    );
    expect(container.querySelectorAll('[role="gridcell"]')).toHaveLength(42);
    const day = [...container.querySelectorAll('[role="gridcell"]')].find((c) =>
      c.getAttribute('aria-label')?.startsWith('miércoles 10 de marzo'),
    )!;
    expect(day.querySelectorAll('[data-est]')).toHaveLength(3);
    expect(day.textContent).toContain('+2 más');
    const moreChip = day.querySelector('button[aria-label$="Abre el día"]')!;
    expect(moreChip.getAttribute('title')).toBe(moreChip.getAttribute('aria-label'));
    expect(day.getAttribute('aria-label')).toContain('5 eventos');
    // §3.19: la celda mide `min-h-28` y ninguna otra altura (ni fija ni máxima): crece solo con 3 chips y «+n».
    const heights = (cell: Element) =>
      cell.className.split(/\s+/).filter((token) => /^(min-|max-)?h-/.test(token));
    expect(heights(day)).toEqual(['min-h-28']);
    for (const cell of container.querySelectorAll('[role="gridcell"]')) {
      expect(heights(cell)).toEqual(['min-h-28']);
    }
    act(() => day.querySelector<HTMLButtonElement>('button[aria-label$="Abre el día"]')!.click());
    expect(onDay).toHaveBeenCalledWith('2027-03-10');
  });

  it('la lista por día agrupa por fecha de la zona de la empresa con su total', () => {
    act(() =>
      root.render(
        <AgendaDayList
          dates={['2027-03-14', '2027-03-15']}
          timeZone="Asia/Tokyo"
          now={NOW}
          events={EVENTS}
        />,
      ),
    );
    // En Tokio (UTC+9) las tres caen el 14 (21:00 a 24:00) y «hoy» ya es el 15.
    expect(container.querySelectorAll('ul[aria-label] > li')).toHaveLength(2);
    expect(
      container.querySelectorAll('ul[aria-label] > li')[1]?.querySelector('h3')?.textContent,
    ).toContain('lunes 15 de marzo');
    expect(container.querySelectorAll('ul[aria-label] > li')[1]?.textContent).toContain('Hoy');
    expect(
      container.querySelectorAll('ul[aria-label] > li')[0]?.querySelectorAll('[data-est]'),
    ).toHaveLength(3);
  });
});

function Harness({
  initial,
  events = EVENTS,
  onDayOpen,
}: {
  initial: CalendarGridPosition;
  events?: CalendarEvent[];
  onDayOpen?: () => void;
}) {
  const [active, setActive] = React.useState(initial);
  return (
    <TimeGrid
      view="week"
      timeZone={NY}
      now={NOW}
      dates={WEEK}
      events={events}
      activeCell={active}
      onActiveCellChange={setActive}
      onDayOpen={onDayOpen ?? (() => undefined)}
    />
  );
}

const press = (key: string, init: KeyboardEventInit = {}) =>
  act(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
    );
  });
const focused = () => document.activeElement?.getAttribute('aria-label');

describe('TimeGrid Semana: teclado por bloques (§3.41.14, regla 6)', () => {
  it('↑ ↓ recorren bloques y «+N» por hora de inicio; ↑ desde el primero llega a «Abrir día»; ← → van a la misma hora', () => {
    act(() => root.render(<Harness initial={{ row: 2, col: 6, item: 0 }} />));
    const first = container.querySelector<HTMLElement>('[data-est]')!;
    act(() => first.focus());
    expect(focused()).toContain('08:00 a 09:00, Cliente A');
    press('ArrowDown');
    expect(focused()).toMatch(/^\+1: 1 evento oculto/);
    press('ArrowDown');
    expect(focused()).toContain('09:30 a 11:00, Cliente C');
    press('ArrowDown'); // el último se queda
    expect(focused()).toContain('Cliente C');
    press('ArrowUp');
    press('ArrowUp');
    expect(focused()).toContain('Cliente A');
    press('ArrowUp');
    expect(focused()).toBe('Abrir día domingo 14 de marzo');
    expect(container.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
    press('ArrowDown');
    expect(focused()).toContain('Cliente A');
    press('ArrowLeft'); // sábado a las 08:00: celda libre
    expect(focused()).toBe('sábado 13 de marzo, 08:00');
    press('ArrowRight');
    expect(focused()).toContain('Cliente A');
  });

  it('en una columna sin bloques las celdas libres se recorren franja a franja', () => {
    act(() => root.render(<Harness initial={{ row: 2, col: 0 }} />));
    act(() =>
      container
        .querySelector<HTMLElement>('[role="gridcell"][data-row="2"][data-col="0"]')!
        .focus(),
    );
    press('ArrowDown');
    expect(focused()).toBe('lunes 8 de marzo, 08:30');
    press('ArrowUp');
    press('ArrowUp');
    expect(focused()).toBe('lunes 8 de marzo, 07:30, fuera de horario');
  });
});

describe('TimeGrid: ningún evento desaparece (horas visibles ampliadas)', () => {
  const early = ev('E', '2027-03-10T10:30:00Z', '2027-03-10T11:30:00Z'); // 05:30-06:30 EST
  const late = ev('L', '2027-03-11T01:00:00Z', '2027-03-11T02:00:00Z'); // 20:00-21:00 EST del 10
  const overlap = ev('M', '2027-03-11T01:30:00Z', '2027-03-11T02:30:00Z'); // 20:30-21:30

  it('Semana se amplía a horas completas y mostradas + «+N» = total', () => {
    renderWeek([early, late, overlap]);
    // 05:00 a 22:00 = 34 franjas × 7 columnas
    expect(container.querySelectorAll('[role="gridcell"]')).toHaveLength(34 * 7);
    const heads = [...container.querySelectorAll('[role="columnheader"]')].map((h) =>
      h.getAttribute('aria-label'),
    );
    expect(heads).toContain('miércoles 10 de marzo, 3 eventos');
    const shown = container.querySelectorAll('[data-est]').length;
    const hidden = Number(
      container.querySelector('[aria-label^="+1:"]')?.textContent?.replace('+', ''),
    );
    expect(shown + hidden).toBe(3);
  });

  it('Día también se amplía', () => {
    act(() =>
      root.render(
        <TimeGrid
          view="day"
          timeZone={NY}
          now={NOW}
          dates={['2027-03-10']}
          events={[early, late]}
          resources={[{ id: 't1', name: 'Luis Gómez' }]}
          activeCell={{ row: 0, col: 0 }}
          onActiveCellChange={() => undefined}
        />,
      ),
    );
    expect(container.querySelectorAll('[role="gridcell"]')).toHaveLength(32);
    expect(container.querySelectorAll('[data-est]')).toHaveLength(2);
  });
});

describe('EventBlock: zona táctil y recorte', () => {
  it('el botón no recorta; el recorte vive en el contenido interior y la zona sobresale', () => {
    act(() =>
      root.render(
        <EventBlock
          state="scheduled"
          title="x"
          time={{ start: '08:00', end: '08:30' }}
          touchZone={{ top: 6, bottom: 6 }}
        />,
      ),
    );
    const button = container.querySelector('button')!;
    expect(button.className).not.toContain('overflow-hidden');
    expect(button.querySelector('.overflow-hidden')).not.toBeNull();
    const zone = button.firstElementChild as HTMLElement;
    expect(parseFloat(zone.style.top)).toBeCloseTo(-0.375);
    expect(parseFloat(zone.style.bottom)).toBeCloseTo(-0.375);
  });

  it('la zona táctil de «+N» solo se pinta con puntero grueso', () => {
    renderWeek();
    const more = container.querySelector<HTMLElement>('button[aria-label^="+1:"]')!;
    const zone = more.querySelector<HTMLElement>('span[aria-hidden].absolute.inset-x-0')!;
    expect(zone).not.toBeNull();
    expect(zone.classList.contains('hidden')).toBe(true);
    expect(zone.classList.contains('pointer-coarse:block')).toBe(true);
    expect(zone.classList.contains('block')).toBe(false);
  });

  it('en Semana, la zona táctil se recorta donde otra visita está pegada', () => {
    const a = ev('P', '2027-03-14T12:00:00Z', '2027-03-14T12:30:00Z'); // 08:00-08:30
    const b = ev('Q', '2027-03-14T12:30:00Z', '2027-03-14T13:00:00Z'); // contigua
    renderWeek([a, b]);
    const zones = [...container.querySelectorAll<HTMLElement>('[data-est] > span[style]')];
    expect(zones).toHaveLength(2);
    // Contiguas: no se invaden (arriba de Q y abajo de P valen 0)
    expect(parseFloat(zones[0]?.style.bottom ?? 'x')).toBeCloseTo(0);
    expect(parseFloat(zones[1]?.style.top ?? 'x')).toBeCloseTo(0);
  });
});

describe('TimeGrid: cabecera, borrador y región viva estable', () => {
  it('la cabecera de Semana mide 16 + 32 + 16 (sin relleno ni separación extra)', () => {
    renderWeek();
    const inner = container.querySelector('[role="columnheader"][aria-label^="lunes"] > div')!;
    expect(inner.className).toContain('min-h-16');
    expect(inner.className).not.toMatch(/\bpy-|\bgap-/);
  });

  it('el anuncio del borrador va a la misma región viva antes y después de cambiar de técnico', () => {
    const resources = [
      { id: 't1', name: 'Luis Gómez' },
      { id: 't2', name: 'Ana Ruiz' },
    ];
    const Draft = ({ res, start }: { res: string; start: number }) => (
      <TimeGrid
        view="day"
        timeZone={NY}
        now={NOW}
        dates={['2027-03-14']}
        events={[]}
        resources={resources}
        activeCell={{ row: 0, col: 0 }}
        onActiveCellChange={() => undefined}
        draft={{
          title: 'Nueva visita',
          date: '2027-03-14',
          resourceId: res,
          startMin: start,
          endMin: start + 60,
          node: (
            <DraftEventBlock
              className="h-full"
              title="Nueva visita"
              time={{ start: `${start / 60}:00`.padStart(5, '0'), end: '10:00' }}
              onMove={() => undefined}
              onChangeResource={() => undefined}
              onResize={() => undefined}
            />
          ),
        }}
      />
    );
    act(() => root.render(<Draft res="t1" start={540} />));
    const region = container.querySelector('p[role="status"]');
    const before = container.querySelector<HTMLElement>('[role="group"]')!;
    expect(region).not.toBeNull();
    act(() => before.focus());
    act(() => root.render(<Draft res="t2" start={540} />));
    // El borrador se remonta en otra celda; la región viva es el mismo nodo y dice el técnico.
    expect(container.querySelector('[role="group"]')).not.toBe(before);
    expect(container.querySelector('p[role="status"]')).toBe(region);
    expect(region?.textContent).toBe('Nueva visita, 09:00 a 10:00, Ana Ruiz');
    // Y se ve la hora sin lector de pantalla.
    expect(container.querySelector('[role="group"]')?.textContent).toContain('09:00–10:00');
  });

  it('la lista pone hora de inicio y fin a la izquierda (48 px) y la tarjeta no la repite ni recorta', () => {
    act(() =>
      root.render(
        <AgendaDayList
          dates={['2027-03-14']}
          timeZone={NY}
          now={NOW}
          events={[EVENTS[0] as CalendarEvent]}
        />,
      ),
    );
    const row = container.querySelector('li li')!;
    const time = row.firstElementChild as HTMLElement;
    expect(time.className).toContain('w-12');
    expect(time.className).toContain('font-mono');
    expect(time.textContent).toBe('08:0009:00');
    const card = row.querySelector('button')!;
    expect(card.textContent).not.toContain('08:00');
    expect(card.textContent).toContain('Luis Gómez · Instalación · Programada');
    expect(card.innerHTML).not.toContain('truncate');
    expect(card.getAttribute('aria-label')).toContain('08:00 a 09:00');
  });
});

describe('TimeGrid Día: soltar desde fuera y franjas deshabilitadas (B11)', () => {
  const resources = [
    { id: 't1', name: 'Luis Gómez' },
    { id: 't2', name: 'Ana Ruiz' },
  ];
  const renderDay = (props: Partial<React.ComponentProps<typeof TimeGrid>> = {}) =>
    act(() =>
      root.render(
        <TimeGrid
          view="day"
          timeZone={NY}
          now={NOW}
          dates={['2027-03-14']}
          events={[]}
          resources={resources}
          activeCell={{ row: 0, col: 0 }}
          onActiveCellChange={() => undefined}
          {...props}
        />,
      ),
    );
  const cell = (row: number, col: number) =>
    container.querySelector<HTMLElement>(
      `[role="gridcell"][data-row="${row}"][data-col="${col}"]`,
    )!;
  const dropOn = (target: HTMLElement) => {
    const dataTransfer = { getData: () => 'payload', dropEffect: '' };
    const over = new Event('dragover', { bubbles: true, cancelable: true });
    Object.assign(over, { dataTransfer });
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.assign(drop, { dataTransfer });
    act(() => {
      target.dispatchEvent(over);
      target.dispatchEvent(drop);
    });
    return { over, drop };
  };

  it('soltar sobre una franja entrega técnico, día y hora; la franja deshabilitada no recibe', () => {
    const onSlotDrop = jest.fn();
    renderDay({
      onSlotDrop,
      isSlotDisabled: (target) => (target.minutes < 8 * 60 ? 'ya pasó' : false),
    });
    // 07:00 (columna 0) deshabilitada; 09:00 (columna 4) del segundo técnico, no.
    const blocked = dropOn(cell(0, 0));
    expect(onSlotDrop).not.toHaveBeenCalled();
    expect(blocked.over.defaultPrevented).toBe(false);
    expect(cell(0, 0).getAttribute('aria-disabled')).toBe('true');
    expect(cell(0, 0).getAttribute('aria-label')).toContain('ya pasó');

    const allowed = dropOn(cell(1, 4));
    expect(allowed.drop.defaultPrevented).toBe(true);
    expect(onSlotDrop).toHaveBeenCalledWith(
      { date: '2027-03-14', minutes: 9 * 60, resourceId: 't2' },
      expect.objectContaining({ getData: expect.any(Function) }),
    );
  });

  it('una franja deshabilitada no se activa con clic ni con Enter', () => {
    const onSlotActivate = jest.fn();
    renderDay({ onSlotActivate, isSlotDisabled: (target) => target.minutes < 8 * 60 });
    act(() => cell(0, 0).click());
    act(() => {
      cell(0, 0).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onSlotActivate).not.toHaveBeenCalled();
    act(() => cell(0, 2).click());
    expect(onSlotActivate).toHaveBeenCalledWith({
      date: '2027-03-14',
      minutes: 8 * 60,
      resourceId: 't1',
    });
  });

  it('una franja deshabilitada con un bloque no declara aria-disabled para que el bloque se pueda abrir', () => {
    renderDay({
      events: [ev('X', '2027-03-14T12:00:00Z', '2027-03-14T13:00:00Z')], // 08:00-09:00 EDT
      isSlotDisabled: () => 'ya pasó',
    });
    const withBlock = container.querySelector('[role="gridcell"][data-row="0"][data-col="2"]')!;
    expect(withBlock.querySelector('button')).not.toBeNull();
    expect(withBlock.getAttribute('aria-disabled')).toBeNull();
    expect(cell(1, 2).getAttribute('aria-disabled')).toBe('true');
  });

  it('un motivo `true` se lee «no disponible» en el nombre de la celda', () => {
    renderDay({ isSlotDisabled: () => true });
    expect(cell(0, 0).getAttribute('aria-label')).toContain('no disponible');
    expect(cell(0, 0).getAttribute('aria-label')).not.toContain('ya pasó');
  });

  // Regla (CA 11): con `w-full` el cuadro medía el contenedor y el `sticky left-0` se soltaba al desplazar.
  it('Día fija el ancho mínimo a la columna de técnicos más las franjas de 80 px', () => {
    renderDay();
    const grid = container.querySelector<HTMLElement>('[role="grid"]')!;
    expect(grid.style.minWidth).toMatch(/^calc\(8\.5rem \+ \d+px\)$/);
  });

  it('el nombre completo del técnico es el `title` de su fila', () => {
    renderDay();
    expect(container.querySelector('[title="Luis Gómez"]')).not.toBeNull();
  });
});

describe('DraftEventBlock: acciones', () => {
  it('las acciones van en el borde derecho y el texto les deja sitio', () => {
    act(() =>
      root.render(
        <DraftEventBlock
          title="Nueva visita"
          time={{ start: '09:00', end: '10:00' }}
          onMove={() => undefined}
          onChangeResource={() => undefined}
          onResize={() => undefined}
          actions={<button type="button">Quitar borrador</button>}
        />,
      ),
    );
    const group = container.querySelector<HTMLElement>('[role="group"]')!;
    expect(group.className).toContain('pr-20');
    expect(group.className).toContain('h-full');
    expect(group.querySelector('button')?.parentElement?.className).toContain('right-3');
  });
});

describe('TimeGrid: desplazamiento inicial y horario por día (§3.19)', () => {
  const resources = [{ id: 't1', name: 'Luis Gómez' }];
  /** jsdom no mide: cada celda de Día mide 80 px por columna (tras 136 px de cabecera) y 32 px por fila en Semana. */
  const stubGeometry = () =>
    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const col = Number(this.dataset['col'] ?? 0);
      const row = Number(this.dataset['row'] ?? 0);
      const role = this.getAttribute('role');
      const dayView = this.closest('[data-view]')?.getAttribute('data-view') === 'day';
      let left = 0;
      let top = 0;
      let width = 100;
      let height = 20;
      if (role === 'gridcell') {
        left = dayView ? 136 + col * 80 : 56 + col * 150;
        top = dayView ? 64 : 64 + row * 32;
        width = 80;
        height = 32;
      } else if (role === 'rowheader') {
        width = 136;
      } else if (role === 'columnheader') {
        top = 0;
        height = 64;
      }
      return {
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
        x: left,
        y: top,
        toJSON: () => ({}),
      };
    });
  const scroller = () => container.querySelector('[role="grid"]')!.parentElement as HTMLElement;
  const renderGrid = (props: Partial<React.ComponentProps<typeof TimeGrid>>) =>
    act(() =>
      root.render(
        <TimeGrid
          view="day"
          timeZone={NY}
          now={NOW}
          dates={['2027-03-14']}
          events={[]}
          resources={resources}
          activeCell={{ row: 0, col: 0 }}
          onActiveCellChange={() => undefined}
          {...props}
        />,
      ),
    );
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('Día de hoy abre en la hora actual de la zona (11:00 de las 11:30 EDT), sin tocar el foco', () => {
    stubGeometry();
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    renderGrid({});
    // Rango por defecto 07:00-19:00: 11:00 es la columna 8; 8 × 80 px a la derecha de su sitio.
    expect(scroller().scrollLeft).toBe(8 * 80);
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it('Día de otra fecha abre a las 08:00 y Semana a las 08:00', () => {
    stubGeometry();
    renderGrid({ dates: ['2027-03-15'] });
    expect(scroller().scrollLeft).toBe(2 * 80);
    renderGrid({ view: 'week', dates: WEEK, resources: undefined });
    // 08:00 con rango desde las 07:00: dos franjas de 30 min = 64 px bajo la cabecera.
    expect(scroller().scrollTop).toBe(2 * 32);
  });

  it('no se repite al refrescar los eventos ni al mover el borrador', () => {
    stubGeometry();
    renderGrid({});
    scroller().scrollLeft = 3;
    renderGrid({ events: [ev('Z', '2027-03-14T12:00:00Z', '2027-03-14T13:00:00Z')] });
    expect(scroller().scrollLeft).toBe(3);
  });

  it('`workHoursByDate` rayado por fecha: un día cerrado queda fuera de horario completo', () => {
    renderGrid({
      view: 'week',
      dates: ['2027-03-14', '2027-03-15'],
      resources: undefined,
      workHoursByDate: {
        '2027-03-14': { startMin: 0, endMin: 0 },
        '2027-03-15': { startMin: 480, endMin: 1080 },
      },
    });
    const cellOf = (col: number) =>
      container.querySelector(`[role="gridcell"][data-row="4"][data-col="${col}"]`)!; // 09:00
    expect(cellOf(0).getAttribute('aria-label')).toContain('fuera de horario');
    expect(cellOf(1).getAttribute('aria-label')).not.toContain('fuera de horario');
  });
});

describe('TimeGrid Día: «N eventos» por técnico (v2.44)', () => {
  it('va en el nombre accesible y en el `title` de la fila, igual, y no se agrega a la línea visible', () => {
    act(() =>
      root.render(
        <TimeGrid
          view="day"
          timeZone={NY}
          now={NOW}
          dates={['2027-03-14']}
          events={EVENTS}
          resources={[{ id: 't1', name: 'Luis Gómez' }]}
          activeCell={{ row: 0, col: 0 }}
          onActiveCellChange={() => undefined}
        />,
      ),
    );
    const row = container.querySelector<HTMLElement>('[role="rowheader"]')!;
    expect(row.getAttribute('aria-label')).toMatch(/^Luis Gómez, 3 eventos, /);
    expect(row.getAttribute('title')).toBe(row.getAttribute('aria-label'));
    const visible = [...row.querySelectorAll('span:not(.sr-only)')].map((n) => n.textContent ?? '');
    expect(visible.some((text) => /evento/.test(text))).toBe(false);
  });
});

describe('TimeGrid: el cuadro mide lo que sus columnas (CA 11)', () => {
  // Regla: con `w-full` el cuadro medía el contenedor y el `sticky left-0` se soltaba al desplazar.
  it('Semana fija el ancho mínimo a la columna de horas más 7 × 9 rem', () => {
    renderWeek();
    const grid = container.querySelector<HTMLElement>('[role="grid"]')!;
    expect(grid.style.minWidth).toBe('calc(3.5rem + 63rem)');
  });
});

describe('TimeGrid: etiqueta de la hora actual (CA 17)', () => {
  const labelOf = () => container.querySelector<HTMLElement>('[data-now-label]');

  it('Semana pone «11:30» en la columna de horas, fija y fuera de las celdas', () => {
    renderWeek();
    const label = labelOf()!;
    expect(label.textContent).toBe('11:30');
    const header = label.closest('[role="rowheader"]')!;
    expect(header).not.toBeNull();
    expect(label.closest('[role="gridcell"]')).toBeNull();
    expect(header.className).toContain('sticky');
    expect(header.className).toContain('left-0');
    // La fila de la etiqueta pasa sobre las vecinas pero no sobre la esquina (z-20).
    expect(header.className).toContain('z-[12]');
    // 11:30 cae en el arranque de la franja de las 11:30: sin desfase.
    expect(label.style.top).toContain('0rem');
  });

  it('cerca de la hora en punto la etiqueta sustituye al rótulo de esa hora, sin encimarse', () => {
    const near = new Date('2027-03-14T15:05:00Z'); // 11:05 EDT
    act(() =>
      root.render(
        <TimeGrid
          view="week"
          timeZone={NY}
          now={near}
          dates={WEEK}
          events={[]}
          activeCell={{ row: 0, col: 0 }}
          onActiveCellChange={() => undefined}
        />,
      ),
    );
    expect(labelOf()?.textContent).toBe('11:05');
    const hourHeaders = [...container.querySelectorAll('[role="rowheader"]')].filter(
      (h) => h.getAttribute('aria-label') === '11:00',
    );
    expect(hourHeaders).toHaveLength(1);
    // El rótulo «11:00» no se pinta (la etiqueta lo sustituye); el de las 10:00 y 12:00 sí.
    expect(hourHeaders[0]!.textContent).toContain('11:05');
    const visible = [...hourHeaders[0]!.querySelectorAll('[aria-hidden="true"]')].map(
      (n) => n.textContent,
    );
    expect(visible).toEqual(['11:05']);
    const ten = [...container.querySelectorAll('[role="rowheader"]')].find(
      (h) => h.getAttribute('aria-label') === '10:00',
    )!;
    expect([...ten.querySelectorAll('[aria-hidden="true"]')].map((n) => n.textContent)).toEqual([
      '10:00',
    ]);
  });

  it('en ninguno de los 60 minutos la etiqueta se cruza con un rótulo de hora visible', () => {
    // Todo en rem (filas de 2 rem por 30 min; etiqueta y rótulo de 1 rem), así que vale a cualquier tamaño de texto.
    const remOf = (value: string) =>
      [...value.matchAll(/(-?[\d.]+)rem/g)].reduce(
        (sum, m, i) => sum + (i === 0 ? 1 : -1) * Number(m[1]),
        0,
      );
    for (let minute = 0; minute < 60; minute++) {
      const near = new Date(Date.UTC(2027, 2, 14, 14, minute)); // 10:mm EDT
      act(() =>
        root.render(
          <TimeGrid
            view="week"
            timeZone={NY}
            now={near}
            dates={WEEK}
            events={[]}
            activeCell={{ row: 0, col: 0 }}
            onActiveCellChange={() => undefined}
          />,
        ),
      );
      const label = labelOf()!;
      const row = label.closest('[role="rowheader"]')!;
      const [h, m] = row.getAttribute('aria-label')!.split(':').map(Number) as [number, number];
      const rowTop = ((h! * 60 + m!) * 2) / 30;
      // `calc(A - B)`: A es el desfase dentro de la fila y B la mitad de la etiqueta.
      const top = rowTop + remOf(label.style.top.replace('calc(', '').replace(')', ''));
      const nowBox = [top, top + 1];
      for (const header of container.querySelectorAll('[role="rowheader"]')) {
        const visible = header.querySelector('span[aria-hidden="true"]:not([data-now-label])');
        if (!visible) continue;
        const [hh, mm] = header.getAttribute('aria-label')!.split(':').map(Number) as [
          number,
          number,
        ];
        const hourTop = ((hh! * 60 + mm!) * 2) / 30;
        const hourBox = [hourTop, hourTop + 1];
        const cross = nowBox[0]! < hourBox[1]! && nowBox[1]! > hourBox[0]!;
        expect({ minute, hour: header.getAttribute('aria-label'), cross }).toEqual({
          minute,
          hour: header.getAttribute('aria-label'),
          cross: false,
        });
      }
    }
  });

  it('sin hoy en el rango no hay etiqueta', () => {
    act(() =>
      root.render(
        <TimeGrid
          view="week"
          timeZone={NY}
          now={new Date('2027-04-20T15:30:00Z')}
          dates={WEEK}
          events={[]}
          activeCell={{ row: 0, col: 0 }}
          onActiveCellChange={() => undefined}
        />,
      ),
    );
    expect(labelOf()).toBeNull();
  });
});

describe('TimeGrid y bloques: ninguna superficie fija ni bloque es translúcido (v2.44 P1)', () => {
  // Una clase `bg-x/NN` (alfa) sin base opaca deja pasar bloques, trama y líneas por detrás del texto.
  const alpha = /^(?:[a-z-]+:)*bg-[a-z0-9-]+\/\d+$/;
  const translucentBg = (el: Element) =>
    el.className
      .split(/\s+/)
      .filter((c) => alpha.test(c))
      .filter((c) => !c.startsWith('hover:') && !c.startsWith('focus'));
  const opaqueDark = (el: Element) => /(^|\s)dark:bg-dark-surface-[234](\s|$)/.test(el.className);

  it('cabeceras, esquina y columnas fijas de Semana (con «hoy») y de Día no llevan fondo alfa', () => {
    renderWeek();
    const fixed = [...container.querySelectorAll('[role="columnheader"], [role="rowheader"]')];
    expect(fixed.length).toBeGreaterThan(10);
    for (const el of fixed) {
      expect(translucentBg(el)).toEqual([]);
      // Todas conservan base opaca en oscuro: la propia clase o un tinte por imagen sobre ella.
      expect(opaqueDark(el) || el.className.includes('bg-[linear-gradient')).toBe(true);
    }
    // La cabecera de hoy mantiene la base opaca y pone el tinte como imagen.
    const today = [...container.querySelectorAll('[role="columnheader"]')].find((h) =>
      h.getAttribute('aria-label')?.includes('hoy'),
    )!;
    expect(today.className).toContain('dark:bg-dark-surface-2');
    expect(today.className).toContain('dark:bg-[linear-gradient');
  });

  it('el bloque de evento, el chip del Mes y el borrador llevan base opaca en oscuro bajo su tinte', () => {
    renderWeek();
    for (const block of container.querySelectorAll('[data-est]')) {
      expect(block.tagName === 'BUTTON' ? opaqueDark(block) : true).toBe(true);
    }
    act(() =>
      root.render(
        <>
          <EventBlock compact state="scheduled" title="x" time={{ start: '08:00', end: '09:00' }} />
          <DraftEventBlock
            title="Nueva"
            time={{ start: '09:00', end: '10:00' }}
            onMove={() => undefined}
            onChangeResource={() => undefined}
            onResize={() => undefined}
          />
        </>,
      ),
    );
    const chip = container.querySelector('button')!;
    expect(opaqueDark(chip)).toBe(true);
    const draft = container.querySelector('[role="group"]')!;
    expect(draft.className).toContain('dark:bg-dark-surface-2');
    expect(translucentBg(draft)).toEqual([]);
  });
});

describe('TimeGrid: teclado de una visita guardada (v2.49, Reagendar visitas)', () => {
  it('entrega Alt + flecha de un bloque a la pantalla, con su `aria-keyshortcuts` y su id', () => {
    const onEventKeyDown = jest.fn();
    act(() =>
      root.render(
        <TimeGrid
          view="week"
          timeZone={NY}
          now={NOW}
          dates={WEEK}
          events={[
            EVENTS[0] as CalendarEvent,
            ev('D', '2027-03-13T14:00:00Z', '2027-03-13T15:00:00Z'),
          ]}
          activeCell={{ row: 0, col: 0 }}
          onActiveCellChange={() => undefined}
          onEventKeyDown={onEventKeyDown}
          eventKeyShortcuts={(event) => (event.id === 'A' ? 'Alt+ArrowDown' : undefined)}
        />,
      ),
    );
    const a = container.querySelector<HTMLElement>('[data-event-id="A"]')!;
    expect(a.getAttribute('aria-keyshortcuts')).toBe('Alt+ArrowDown');
    expect(container.querySelector('[data-event-id="D"]')?.hasAttribute('aria-keyshortcuts')).toBe(
      false,
    );
    act(() => {
      a.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }),
      );
    });
    expect(onEventKeyDown).toHaveBeenCalledTimes(1);
    expect(onEventKeyDown.mock.calls[0]?.[0]).toMatchObject({ id: 'A' });
  });

  it('el fantasma anuncia su propio texto en la región viva', () => {
    const Ghost = ({ start }: { start: number }) => (
      <TimeGrid
        view="week"
        timeZone={NY}
        now={NOW}
        dates={WEEK}
        events={[]}
        activeCell={{ row: 0, col: 0 }}
        onActiveCellChange={() => undefined}
        draft={{
          title: 'Cliente A',
          date: '2027-03-14',
          startMin: start,
          endMin: start + 60,
          announcement: `Moviendo Cliente A: ${start} min. Enter para reagendar, Escape para cancelar.`,
          node: (
            <DraftEventBlock
              variant="ghost"
              layout="week"
              handles={false}
              className="h-full"
              title="Cliente A"
              time={{ start: '09:00', end: '10:00' }}
              onMove={() => undefined}
              onChangeResource={() => undefined}
              onResize={() => undefined}
            />
          ),
        }}
      />
    );
    act(() => root.render(<Ghost start={540} />));
    act(() => container.querySelector<HTMLElement>('[role="group"]')!.focus());
    act(() => root.render(<Ghost start={570} />));
    expect(container.querySelector('p[role="status"]')?.textContent).toBe(
      'Moviendo Cliente A: 570 min. Enter para reagendar, Escape para cancelar.',
    );
  });
});

describe('TimeGrid: arrastre de una visita guardada (v2.49, C2)', () => {
  const renderGrid = (view: 'day' | 'week', props: Record<string, unknown>) =>
    act(() =>
      root.render(
        <TimeGrid
          view={view}
          timeZone={NY}
          now={NOW}
          dates={view === 'day' ? ['2027-03-14'] : WEEK}
          events={[EVENTS[0] as CalendarEvent, EVENTS[1] as CalendarEvent]}
          resources={view === 'day' ? [{ id: 't1', name: 'Luisa Campos' }] : []}
          activeCell={{ row: 0, col: 0 }}
          onActiveCellChange={() => undefined}
          {...props}
        />,
      ),
    );

  it.each(['week', 'day'] as const)(
    'Semana y Día: solo el bloque arrastrable lleva asa decorativa y avisa de su gesto (%s)',
    (view) => {
      const onEventPointerDown = jest.fn();
      const onEventResizePointerDown = jest.fn();
      renderGrid(view, {
        eventDraggable: (event: CalendarEvent) => event.id === 'A',
        onEventPointerDown,
        onEventResizePointerDown,
      });
      const handles = container.querySelectorAll<HTMLElement>('[data-event-resize]');
      expect(Array.from(handles).map((handle) => handle.dataset['eventResize'])).toEqual(['A']);
      const handle = handles[0]!;
      expect(handle.getAttribute('aria-hidden')).toBe('true');
      expect(handle.getAttribute('tabindex')).toBe('-1');
      expect(handle.className).toContain('pointer-fine:block');
      expect(handle.className).toContain(view === 'day' ? 'cursor-ew-resize' : 'cursor-ns-resize');
      expect(container.querySelector('[data-event-id="A"]')?.className).toContain(
        'pointer-fine:cursor-grab',
      );
      act(() => {
        handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        container
          .querySelector('[data-event-id="A"]')
          ?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        container
          .querySelector('[data-event-id="B"]')
          ?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      });
      expect(onEventResizePointerDown).toHaveBeenCalledTimes(1);
      // El bloque que no se arrastra no entrega el gesto.
      expect(onEventPointerDown).toHaveBeenCalledTimes(1);
      expect(onEventPointerDown.mock.calls[0]?.[0]).toMatchObject({ id: 'A' });
    },
  );

  it('sin `eventDraggable` no hay asa ni cursor de agarre', () => {
    renderGrid('week', {});
    expect(container.querySelector('[data-event-resize]')).toBeNull();
    expect(container.querySelector('[data-event-id="A"]')?.className).not.toContain('cursor-grab');
  });
});
