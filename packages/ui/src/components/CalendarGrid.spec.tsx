/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  CalendarGrid,
  type CalendarGridCellContent,
  type CalendarGridPosition,
  type CalendarGridProps,
} from './CalendarGrid';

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
  jest.restoreAllMocks();
});

const columnsOf = (count: number) =>
  Array.from({ length: count }, (_, col) => ({
    key: `c${col}`,
    label: `Columna ${col}`,
    header: (
      <button type="button" data-header-focus data-col={col} tabIndex={-1}>
        Cab {col}
      </button>
    ),
  }));
const rowsOf = (count: number) =>
  Array.from({ length: count }, (_, row) => ({
    key: `r${row}`,
    label: `Fila ${row}`,
    title: `Ayuda fila ${row}`,
    header: <span>F{row}</span>,
    minHeight: 40,
  }));

/** Celda (0, 1) con dos bloques enfocables; el resto, celdas libres. */
const defaultCell = ({ row, col }: CalendarGridPosition): CalendarGridCellContent =>
  row === 0 && col === 1
    ? {
        label: 'celda 0-1',
        hasBlock: true,
        content: (
          <>
            <button type="button" data-grid-item tabIndex={-1} aria-label="bloque 0-1-0" />
            <button type="button" data-grid-item tabIndex={-1} aria-label="bloque 0-1-1" />
          </>
        ),
      }
    : { label: `celda ${row}-${col}`, content: <span>{`${row}.${col}`}</span> };

type HarnessProps = Partial<Omit<CalendarGridProps, 'activeCell'>> & {
  initial?: CalendarGridPosition;
  cols?: number;
  rowCount?: number;
};

function Harness({
  initial = { row: 1, col: 1 },
  cols = 4,
  rowCount = 3,
  onActiveCellChange,
  ...props
}: HarnessProps) {
  const [active, setActive] = React.useState(initial);
  return (
    <CalendarGrid
      view="day"
      aria-label="Rejilla de prueba"
      columns={columnsOf(cols)}
      rows={rowsOf(rowCount)}
      template={`repeat(${cols}, 1fr)`}
      renderCell={defaultCell}
      {...props}
      activeCell={active}
      onActiveCellChange={(position) => {
        setActive(position);
        onActiveCellChange?.(position);
      }}
    />
  );
}

// `key` por posición inicial: un cambio de `initial` remonta la rejilla en vez de heredar el estado.
const renderGrid = (props: HarnessProps = {}) =>
  act(() => root.render(<Harness key={JSON.stringify(props.initial ?? null)} {...props} />));
const cell = (row: number, col: number) =>
  container.querySelector<HTMLElement>(`[role="gridcell"][data-row="${row}"][data-col="${col}"]`)!;
const focusCell = (row: number, col: number) => act(() => cell(row, col).focus());
const press = (key: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  act(() => {
    document.activeElement?.dispatchEvent(event);
  });
  return event;
};
const focused = () => document.activeElement?.getAttribute('aria-label');
const liveRegion = () => container.querySelector('p.sr-only[role="status"]');

describe('CalendarGrid: estructura y roving (§3.19 «Rejilla y teclado»)', () => {
  it('un solo grid con nombre, cabeceras con su nombre accesible y conteos para el lector', () => {
    renderGrid({ 'aria-describedby': 'ayuda-teclado', view: 'week' });
    const grids = container.querySelectorAll('[role="grid"]');
    expect(grids).toHaveLength(1);
    const grid = grids[0] as HTMLElement;
    expect(grid.getAttribute('aria-label')).toBe('Rejilla de prueba');
    expect(grid.getAttribute('aria-describedby')).toBe('ayuda-teclado');
    expect(grid.dataset['view']).toBe('week');
    // 3 filas + la cabecera; 4 columnas sin columna de encabezados de fila.
    expect(grid.getAttribute('aria-rowcount')).toBe('4');
    expect(grid.getAttribute('aria-colcount')).toBe('4');
    expect(
      [...container.querySelectorAll('[role="columnheader"]')].map((h) =>
        h.getAttribute('aria-label'),
      ),
    ).toEqual(['Columna 0', 'Columna 1', 'Columna 2', 'Columna 3']);
    expect(container.querySelectorAll('[role="rowheader"]')).toHaveLength(0);
    expect(container.querySelectorAll('[role="gridcell"]')).toHaveLength(12);
  });

  it('con encabezados de fila suma la columna, nombra la esquina y cada fila con su ayuda', () => {
    renderGrid({ rowHeaders: true });
    const grid = container.querySelector('[role="grid"]')!;
    expect(grid.getAttribute('aria-colcount')).toBe('5');
    const rowHeaders = [...container.querySelectorAll<HTMLElement>('[role="rowheader"]')];
    expect(rowHeaders.map((h) => h.getAttribute('aria-label'))).toEqual([
      'Fila 0',
      'Fila 1',
      'Fila 2',
    ]);
    expect(rowHeaders[1]?.getAttribute('title')).toBe('Ayuda fila 1');
    expect(rowHeaders[1]?.style.minHeight).toBe('40px');
    expect(cell(1, 1).style.minHeight).toBe('40px');
    // La esquina es una cabecera sin nombre visible: el lector oye «Hora» (o el texto dado).
    const corner = container.querySelector('[role="columnheader"]:not([aria-label])')!;
    expect(corner.textContent).toBe('Hora');
    renderGrid({ rowHeaders: true, cornerLabel: 'Técnico' });
    expect(container.querySelector('[role="columnheader"]:not([aria-label])')?.textContent).toBe(
      'Técnico',
    );
  });

  it('`cornerContent` se pinta en la esquina y el nombre para el lector se conserva', () => {
    renderGrid({
      rowHeaders: true,
      cornerLabel: 'Técnico',
      cornerContent: <span data-testid="esquina">Festivo</span>,
    });
    const corner = container.querySelector('[role="columnheader"]:not([aria-label])')!;
    expect(corner.querySelector('.sr-only')?.textContent).toBe('Técnico');
    expect(corner.querySelector('[data-testid="esquina"]')?.textContent).toBe('Festivo');
  });

  it('solo la celda activa es tab stop, salvo la que lleva un bloque, que cede el foco al bloque', () => {
    renderGrid({ initial: { row: 2, col: 3 } });
    expect(container.querySelectorAll('[role="gridcell"][tabindex="0"]')).toHaveLength(1);
    expect(cell(2, 3).getAttribute('tabindex')).toBe('0');
    renderGrid({ initial: { row: 0, col: 1 } });
    expect(container.querySelectorAll('[role="gridcell"][tabindex="0"]')).toHaveLength(0);
    expect(cell(0, 1).dataset['hasBlock']).toBe('true');
  });

  it('una celda activa fuera del rango se recorta a la última celda', () => {
    renderGrid({ initial: { row: 99, col: 99 } });
    expect(cell(2, 3).getAttribute('tabindex')).toBe('0');
  });

  it('la celda lleva su nombre; ariaDisabled prevalece sobre disabled y una celda disabled sigue en el roving', () => {
    renderGrid({
      initial: { row: 1, col: 1 },
      renderCell: ({ row, col }) => ({
        label: `celda ${row}-${col}`,
        content: null,
        disabled: row === 1 && col === 1,
        ariaDisabled: row === 1 && col === 2 ? true : row === 1 && col === 1 ? false : undefined,
      }),
    });
    // Disabled pero con ariaDisabled=false: no se declara deshabilitada (un bloque debe poder abrirse).
    expect(cell(1, 1).getAttribute('aria-disabled')).toBeNull();
    expect(cell(1, 1).getAttribute('tabindex')).toBe('0');
    expect(cell(1, 2).getAttribute('aria-disabled')).toBe('true');
    expect(cell(1, 0).getAttribute('aria-disabled')).toBeNull();
    expect(cell(1, 0).getAttribute('aria-label')).toBe('celda 1-0');
  });
});

describe('CalendarGrid: teclado por celdas', () => {
  it('las flechas mueven la celda activa, el foco las sigue y los bordes no se pasan', () => {
    const onChange = jest.fn();
    renderGrid({ initial: { row: 1, col: 1 }, onActiveCellChange: onChange });
    focusCell(1, 1);
    expect(onChange).not.toHaveBeenCalled();
    const right = press('ArrowRight');
    expect(right.defaultPrevented).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith({ row: 1, col: 2, item: undefined });
    expect(focused()).toBe('celda 1-2');
    press('ArrowDown');
    expect(focused()).toBe('celda 2-2');
    press('ArrowLeft');
    expect(focused()).toBe('celda 2-1');
    press('ArrowUp');
    expect(focused()).toBe('celda 1-1');
    // Fila 0, columna 0: Arriba e Izquierda no salen de la rejilla y el foco se queda.
    focusCell(2, 0);
    press('ArrowDown');
    expect(focused()).toBe('celda 2-0');
    press('ArrowLeft');
    expect(focused()).toBe('celda 2-0');
    expect(cell(2, 0).getAttribute('tabindex')).toBe('0');
  });

  it('Inicio y Fin van a la primera y última columna; con Ctrl, a la primera y última celda', () => {
    renderGrid({ initial: { row: 1, col: 2 } });
    focusCell(1, 2);
    press('End');
    expect(focused()).toBe('celda 1-3');
    press('Home');
    expect(focused()).toBe('celda 1-0');
    press('End', { ctrlKey: true });
    expect(focused()).toBe('celda 2-3');
    press('Home', { ctrlKey: true });
    expect(focused()).toBe('celda 0-0');
  });

  it('en modo lineal (Mes) las flechas recorren de día en día: ±1 y ±columnas, sin salirse', () => {
    renderGrid({ linear: true, cols: 7, rowCount: 3, initial: { row: 0, col: 6 } });
    focusCell(0, 6);
    press('ArrowRight');
    expect(focused()).toBe('celda 1-0');
    press('ArrowLeft');
    expect(focused()).toBe('celda 0-6');
    press('ArrowDown');
    expect(focused()).toBe('celda 1-6');
    press('ArrowDown');
    expect(focused()).toBe('celda 2-6');
    // Pasado el último día no hay más: se queda en la última celda.
    press('ArrowRight');
    expect(focused()).toBe('celda 2-6');
    press('ArrowUp');
    press('ArrowUp');
    expect(focused()).toBe('celda 0-6');
    focusCell(0, 1);
    press('ArrowLeft');
    press('ArrowLeft');
    expect(focused()).toBe('celda 0-0');
  });

  it('Re Pág y Av Pág piden el rango anterior y siguiente sin mover el foco', () => {
    const onRangeStep = jest.fn();
    renderGrid({ onRangeStep, initial: { row: 1, col: 1 } });
    focusCell(1, 1);
    expect(press('PageUp').defaultPrevented).toBe(true);
    expect(onRangeStep).toHaveBeenLastCalledWith(-1);
    press('PageDown');
    expect(onRangeStep).toHaveBeenLastCalledWith(1);
    expect(onRangeStep).toHaveBeenCalledTimes(2);
    expect(focused()).toBe('celda 1-1');
  });

  it('sin `onRangeStep`, Re Pág queda libre para el navegador', () => {
    renderGrid({});
    focusCell(1, 1);
    expect(press('PageDown').defaultPrevented).toBe(false);
  });

  it('las teclas con Alt o Meta no se interpretan (son del borrador)', () => {
    const onChange = jest.fn();
    renderGrid({ onActiveCellChange: onChange });
    focusCell(1, 1);
    expect(press('ArrowRight', { altKey: true }).defaultPrevented).toBe(false);
    expect(press('ArrowRight', { metaKey: true }).defaultPrevented).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    expect(focused()).toBe('celda 1-1');
  });

  it('una tecla que no navega no se intercepta', () => {
    renderGrid({});
    focusCell(1, 1);
    expect(press('a').defaultPrevented).toBe(false);
    expect(press('Tab').defaultPrevented).toBe(false);
  });
});

describe('CalendarGrid: activar celdas libres', () => {
  it('Enter y Espacio sobre una celda libre la activan con su posición', () => {
    const onCellActivate = jest.fn();
    renderGrid({ onCellActivate });
    focusCell(2, 3);
    expect(press('Enter').defaultPrevented).toBe(true);
    expect(onCellActivate).toHaveBeenLastCalledWith({ row: 2, col: 3 });
    press(' ');
    expect(onCellActivate).toHaveBeenCalledTimes(2);
  });

  it('una celda deshabilitada no se activa con Enter ni con clic, aunque el clic la haga activa', () => {
    const onCellActivate = jest.fn();
    const onChange = jest.fn();
    renderGrid({
      onCellActivate,
      onActiveCellChange: onChange,
      renderCell: ({ row, col }) => ({
        label: `celda ${row}-${col}`,
        content: null,
        disabled: row === 1 && col === 1,
      }),
    });
    focusCell(1, 1);
    expect(press('Enter').defaultPrevented).toBe(false);
    act(() => cell(1, 1).click());
    expect(onCellActivate).not.toHaveBeenCalled();
    act(() => cell(1, 2).click());
    expect(onChange).toHaveBeenLastCalledWith({ row: 1, col: 2 });
    expect(onCellActivate).toHaveBeenCalledWith({ row: 1, col: 2 });
  });

  it('Enter sobre un bloque lo atiende el propio bloque, no la celda', () => {
    const onCellActivate = jest.fn();
    renderGrid({ onCellActivate });
    act(() => container.querySelector<HTMLElement>('[aria-label="bloque 0-1-1"]')!.focus());
    expect(press('Enter').defaultPrevented).toBe(false);
    expect(onCellActivate).not.toHaveBeenCalled();
  });

  it('Enter en la cabecera de una columna no activa ninguna celda', () => {
    const onCellActivate = jest.fn();
    renderGrid({ onCellActivate });
    act(() => container.querySelector<HTMLElement>('[data-header-focus][data-col="2"]')!.focus());
    expect(press('Enter').defaultPrevented).toBe(false);
    expect(onCellActivate).not.toHaveBeenCalled();
  });

  it('sin `onCellActivate`, Enter no se intercepta', () => {
    renderGrid({});
    focusCell(1, 1);
    expect(press('Enter').defaultPrevented).toBe(false);
  });

  it('un clic en un bloque no activa la celda que lo contiene', () => {
    const onCellActivate = jest.fn();
    const onChange = jest.fn();
    renderGrid({ onCellActivate, onActiveCellChange: onChange });
    act(() => container.querySelector<HTMLElement>('[aria-label="bloque 0-1-0"]')!.click());
    expect(onCellActivate).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalledWith({ row: 0, col: 1 });
  });

  it('un clic en una celda sin `onCellActivate` solo la hace activa', () => {
    const onChange = jest.fn();
    renderGrid({ onActiveCellChange: onChange });
    act(() => cell(0, 0).click());
    expect(onChange).toHaveBeenCalledWith({ row: 0, col: 0 });
  });
});

describe('CalendarGrid: bloques, cabeceras y regla propia de la vista', () => {
  it('enfocar un bloque o una cabecera informa su posición (celda, índice del bloque o fila −1)', () => {
    const onChange = jest.fn();
    renderGrid({ onActiveCellChange: onChange });
    act(() => container.querySelector<HTMLElement>('[aria-label="bloque 0-1-1"]')!.focus());
    expect(onChange).toHaveBeenLastCalledWith({ row: 0, col: 1, item: 1 });
    act(() => container.querySelector<HTMLElement>('[data-header-focus][data-col="3"]')!.focus());
    expect(onChange).toHaveBeenLastCalledWith({ row: -1, col: 3 });
  });

  it('enfocar algo fuera de una celda o cabecera no cambia la celda activa', () => {
    const onChange = jest.fn();
    renderGrid({ onActiveCellChange: onChange });
    const grid = container.querySelector<HTMLElement>('[role="grid"]')!;
    grid.tabIndex = -1;
    act(() => grid.focus());
    expect(onChange).not.toHaveBeenCalled();
  });

  it('`navigate` sustituye la regla de teclas: recibe tecla, Ctrl y origen, y el foco llega al bloque pedido', () => {
    const navigate = jest.fn<NonNullable<CalendarGridProps['navigate']>>();
    navigate.mockReturnValueOnce({ row: 0, col: 1, item: 1 });
    navigate.mockReturnValueOnce({ row: 0, col: 1 });
    renderGrid({ navigate, initial: { row: 1, col: 1 } });
    focusCell(1, 1);
    const first = press('ArrowUp', { ctrlKey: true });
    expect(first.defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenNthCalledWith(1, {
      key: 'ArrowUp',
      ctrl: true,
      from: { row: 1, col: 1, item: undefined },
    });
    expect(focused()).toBe('bloque 0-1-1');
    // Sin índice, una celda con bloque entrega el foco a su primer bloque.
    press('ArrowRight');
    expect(navigate).toHaveBeenLastCalledWith({
      key: 'ArrowRight',
      ctrl: false,
      from: { row: 0, col: 1, item: 1 },
    });
    expect(focused()).toBe('bloque 0-1-0');
  });

  it('si `navigate` no responde rige la regla de celdas', () => {
    const navigate = jest.fn<NonNullable<CalendarGridProps['navigate']>>(() => undefined);
    renderGrid({ navigate });
    focusCell(1, 1);
    press('ArrowRight');
    expect(navigate).toHaveBeenCalled();
    expect(focused()).toBe('celda 1-2');
  });

  it('desde la cabecera, `navigate` puede bajar a una celda o cambiar de cabecera; sin regla propia no se hace nada', () => {
    const navigate = jest.fn<NonNullable<CalendarGridProps['navigate']>>();
    navigate.mockReturnValueOnce({ row: -1, col: 2 });
    navigate.mockReturnValueOnce({ row: 0, col: 2 });
    renderGrid({ navigate });
    act(() => container.querySelector<HTMLElement>('[data-header-focus][data-col="1"]')!.focus());
    press('ArrowRight');
    expect(document.activeElement?.getAttribute('data-col')).toBe('2');
    expect(document.activeElement?.hasAttribute('data-header-focus')).toBe(true);
    press('ArrowDown');
    expect(focused()).toBe('celda 0-2');

    renderGrid({ initial: { row: -1, col: 1 } });
    act(() => container.querySelector<HTMLElement>('[data-header-focus][data-col="1"]')!.focus());
    expect(press('ArrowDown').defaultPrevented).toBe(false);
  });
});

describe('CalendarGrid: soltar desde fuera', () => {
  const dropOn = (target: HTMLElement) => {
    const dataTransfer = { dropEffect: '' };
    const over = new Event('dragover', { bubbles: true, cancelable: true });
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.assign(over, { dataTransfer });
    Object.assign(drop, { dataTransfer });
    act(() => {
      target.dispatchEvent(over);
      target.dispatchEvent(drop);
    });
    return { over, drop, dataTransfer };
  };

  it('soltar sobre una celda libre entrega su posición; sobre una deshabilitada, nada', () => {
    const onCellDrop = jest.fn();
    renderGrid({
      onCellDrop,
      renderCell: ({ row, col }) => ({
        label: `celda ${row}-${col}`,
        content: null,
        disabled: col === 0,
      }),
    });
    const blocked = dropOn(cell(1, 0));
    expect(onCellDrop).not.toHaveBeenCalled();
    expect(blocked.over.defaultPrevented).toBe(false);
    const allowed = dropOn(cell(2, 3));
    expect(allowed.over.defaultPrevented).toBe(true);
    expect(allowed.dataTransfer.dropEffect).toBe('copy');
    expect(allowed.drop.defaultPrevented).toBe(true);
    expect(onCellDrop).toHaveBeenCalledWith(
      { row: 2, col: 3 },
      expect.objectContaining({ type: 'drop' }),
    );
  });

  it('sin `onCellDrop` la rejilla no acepta soltar', () => {
    renderGrid({});
    expect(dropOn(cell(1, 1)).drop.defaultPrevented).toBe(false);
  });
});

describe('CalendarGrid: estados del rango y región viva', () => {
  it('cargando: sustituye la rejilla por un estado ocupado y anunciado', () => {
    renderGrid({ status: 'loading', empty: <p>vacío</p>, className: 'caja' });
    expect(container.querySelector('[role="grid"]')).toBeNull();
    const busy = container.querySelector('[aria-busy="true"]')!;
    expect(busy.className).toContain('caja');
    expect(busy.querySelector('[role="status"]')?.textContent).toBe('Cargando la agenda…');
    expect(container.textContent).not.toContain('vacío');
  });

  it('error: muestra solo el error entregado, sin rejilla', () => {
    renderGrid({ status: 'error', error: <button type="button">Reintentar</button> });
    expect(container.querySelector('[role="grid"]')).toBeNull();
    expect(container.querySelector('button')?.textContent).toBe('Reintentar');
    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it('vacío: el aviso va sobre la rejilla, que sigue operable', () => {
    const onCellActivate = jest.fn();
    renderGrid({ status: 'empty', empty: <p>No hay visitas</p>, onCellActivate });
    expect(container.textContent).toContain('No hay visitas');
    expect(container.querySelectorAll('[role="gridcell"]')).toHaveLength(12);
    focusCell(1, 1);
    press('Enter');
    expect(onCellActivate).toHaveBeenCalledWith({ row: 1, col: 1 });
  });

  it('listo: el aviso de vacío no se pinta aunque se entregue', () => {
    renderGrid({ status: 'ready', empty: <p>No hay visitas</p> });
    expect(container.textContent).not.toContain('No hay visitas');
  });

  it('la región viva es una sola, cortés y atómica, y repite lo último que se le dice', () => {
    renderGrid({ announcement: 'Vista Semana.' });
    const region = liveRegion()!;
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.getAttribute('aria-atomic')).toBe('true');
    expect(region.textContent).toBe('Vista Semana.');
    renderGrid({ announcement: 'Mostrando hoy.' });
    expect(liveRegion()).toBe(region);
    expect(region.textContent).toBe('Mostrando hoy.');
    renderGrid({});
    expect(region.textContent).toBe('');
  });
});

describe('CalendarGrid: desplazamiento inicial y foco visible bajo cabeceras pegadas', () => {
  type Box = { top: number; left: number; right: number; bottom: number };
  const rect = ({ top, left, right, bottom }: Box) => ({
    top,
    left,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
    x: left,
    y: top,
    toJSON: () => ({}),
  });
  /** Cabecera de columna hasta y=40; encabezado de fila hasta x=60; ventana de 300 × 200; celdas de 80 × 30. */
  const stubGeometry = (cellBox?: (row: number, col: number) => Box) =>
    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const role = this.getAttribute('role');
      if (role === 'columnheader') return rect({ top: 0, left: 0, right: 300, bottom: 40 });
      if (role === 'rowheader') return rect({ top: 40, left: 0, right: 60, bottom: 400 });
      if (this.classList.contains('overflow-auto'))
        return rect({ top: 0, left: 0, right: 300, bottom: 200 });
      const owner = this.closest<HTMLElement>('[role="gridcell"]');
      const row = Number(owner?.dataset['row'] ?? 0);
      const col = Number(owner?.dataset['col'] ?? 0);
      if (cellBox) return rect(cellBox(row, col));
      return rect({
        top: 50 + row * 30,
        left: 100 + col * 80,
        right: 180 + col * 80,
        bottom: 80 + row * 30,
      });
    });
  const scroller = () => container.querySelector('[role="grid"]')!.parentElement as HTMLElement;

  it('Día se desplaza en horizontal hasta dejar la celda tras el encabezado de fila, una vez por clave', () => {
    stubGeometry();
    renderGrid({ rowHeaders: true, initialScroll: { key: 'hoy', row: 1, col: 2 } });
    // Celda a x = 100 + 2 × 80 = 260, encabezado termina en 60.
    expect(scroller().scrollLeft).toBe(200);
    scroller().scrollLeft = 5;
    renderGrid({ rowHeaders: true, initialScroll: { key: 'hoy', row: 1, col: 2 } });
    expect(scroller().scrollLeft).toBe(5);
    renderGrid({ rowHeaders: true, initialScroll: { key: 'otro', row: 1, col: 0 } });
    expect(scroller().scrollLeft).toBe(5 + 40);
  });

  it('Día sin encabezados de fila se mide desde el borde del contenedor', () => {
    stubGeometry();
    renderGrid({ initialScroll: { key: 'k', row: 0, col: 1 } });
    expect(scroller().scrollLeft).toBe(180);
  });

  it('Semana y Mes se desplazan en vertical bajo la cabecera de columna', () => {
    stubGeometry();
    renderGrid({ view: 'week', initialScroll: { key: 'sem', row: 2, col: 0 } });
    // Celda a y = 50 + 2 × 30 = 110; la cabecera termina en 40.
    expect(scroller().scrollTop).toBe(70);
    expect(scroller().scrollLeft).toBe(0);
  });

  it('espera a que haya rejilla y no se anota si la celda no existe', () => {
    stubGeometry();
    renderGrid({ status: 'loading', initialScroll: { key: 'k', row: 1, col: 1 } });
    expect(container.querySelector('[role="grid"]')).toBeNull();
    renderGrid({ status: 'ready', initialScroll: { key: 'k', row: 99, col: 1 } });
    expect(scroller().scrollLeft).toBe(0);
    // La clave no se gastó: con una celda válida sí se desplaza.
    renderGrid({ status: 'ready', initialScroll: { key: 'k', row: 1, col: 1 } });
    expect(scroller().scrollLeft).toBe(180);
  });

  it('al enfocar, una celda bajo la cabecera o a la izquierda del encabezado se trae a la vista', () => {
    stubGeometry((row, col) =>
      row === 0 && col === 0
        ? { top: 10, left: 20, right: 100, bottom: 40 }
        : { top: 50, left: 100, right: 180, bottom: 80 },
    );
    renderGrid({ rowHeaders: true });
    scroller().scrollTop = 100;
    scroller().scrollLeft = 100;
    focusCell(0, 0);
    // Arriba: 40 − 10 = 30; a la izquierda: 60 − 20 = 40.
    expect(scroller().scrollTop).toBe(70);
    expect(scroller().scrollLeft).toBe(60);
  });

  it('al enfocar, una celda que se sale por abajo o por la derecha se trae a la vista', () => {
    stubGeometry((row, col) =>
      row === 2 && col === 3
        ? { top: 150, left: 250, right: 350, bottom: 250 }
        : { top: 50, left: 100, right: 180, bottom: 80 },
    );
    renderGrid({ rowHeaders: true });
    focusCell(2, 3);
    expect(scroller().scrollTop).toBe(50);
    expect(scroller().scrollLeft).toBe(50);
  });

  it('enfocar una cabecera de columna no desplaza nada', () => {
    stubGeometry();
    renderGrid({});
    scroller().scrollTop = 30;
    act(() => container.querySelector<HTMLElement>('[data-header-focus][data-col="1"]')!.focus());
    expect(scroller().scrollTop).toBe(30);
  });
});
