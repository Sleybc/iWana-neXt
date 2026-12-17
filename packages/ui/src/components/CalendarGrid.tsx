'use client';

import * as React from 'react';
import { LoaderCircle } from 'lucide-react';
import { cn } from '../lib/utils';
import { SkeletonBlock } from '../skeleton';

/**
 * CalendarGrid — la rejilla accesible de la Agenda (contrato DS 2026-12-08 §3.19 «Rejilla y
 * teclado» y §3.41.14). Un solo `role="grid"` por vista y un solo tab stop (roving). La unidad
 * enfocable es una celda, un elemento dentro de ella (`data-grid-item`: un bloque o «+N»; su
 * posición lleva `item`) o, con `row: -1`, el control de la cabecera de la columna
 * (`data-header-focus`).
 *
 * Teclado: ← → ↑ ↓ mueven entre celdas (en el Mes, de día en día: ±1 y ±7), Inicio y Fin van a la
 * primera y última columna, Ctrl + Inicio y Ctrl + Fin a la primera y última celda, Re Pág y
 * Av Pág piden el rango anterior o siguiente (`onRangeStep`; el foco se conserva) y Enter o
 * Espacio sobre una celda libre la activan (`onCellActivate`). `navigate` sustituye la regla de
 * flechas, Inicio y Fin cuando la vista tiene otra (Semana: ↑ ↓ por bloques). Las teclas con Alt
 * son del borrador (`DraftEventBlock`). No sabe de visitas ni de la zona de la empresa.
 */
export type CalendarGridView = 'month' | 'week' | 'day';

export interface CalendarGridColumn {
  key: string;
  /** Nombre accesible del encabezado de columna (p. ej. «martes 15 de diciembre, hoy, 23 eventos»). */
  label: string;
  header: React.ReactNode;
  className?: string | undefined;
}

export interface CalendarGridRow {
  key: string;
  /** Nombre accesible del encabezado de fila. */
  label: string;
  /** Ayuda nativa del encabezado; si repite el nombre accesible no se lee dos veces. */
  title?: string | undefined;
  header?: React.ReactNode;
  className?: string | undefined;
  /** Alto mínimo en px de todas las celdas de la fila. */
  minHeight?: number | string | undefined;
}

export interface CalendarGridPosition {
  /** `-1` es la cabecera de la columna. */
  row: number;
  col: number;
  /** Índice del `data-grid-item` dentro de la celda; sin él, la celda misma. */
  item?: number | undefined;
}

export interface CalendarGridCellContent {
  content: React.ReactNode;
  /** Nombre accesible de la celda («martes 15 de diciembre, 08:00, fuera de horario»). */
  label: string;
  /** Día: la celda con bloques entrega el foco a su primer bloque en vez de tomarlo ella. */
  hasBlock?: boolean | undefined;
  /** Celda no operable (p. ej. una franja pasada): no se activa ni recibe soltar; sigue en el roving. */
  disabled?: boolean | undefined;
  /**
   * `aria-disabled` de la celda (por defecto `disabled`). Una celda con un bloque alcanzable no puede
   * declararse deshabilitada: el bloque heredaría el estado y no se podría abrir.
   */
  ariaDisabled?: boolean | undefined;
  className?: string | undefined;
}

export type CalendarGridStatus = 'ready' | 'loading' | 'empty' | 'error';

export type CalendarGridNavigateKey =
  | 'ArrowUp'
  | 'ArrowDown'
  | 'ArrowLeft'
  | 'ArrowRight'
  | 'Home'
  | 'End';

export interface CalendarGridProps {
  view: CalendarGridView;
  'aria-label': string;
  'aria-describedby'?: string | undefined;
  columns: readonly CalendarGridColumn[];
  rows: readonly CalendarGridRow[];
  /** `grid-template-columns` completo, con la columna de encabezados de fila si la hay. */
  template: string;
  /** Ancho mínimo del cuadro: lo que miden sus columnas, para que el `sticky` no se suelte al desplazar. */
  minWidth?: string | undefined;
  /** Pinta un encabezado de fila (`rowheader`) como primera columna. */
  rowHeaders?: boolean | undefined;
  /** Texto de la celda de esquina para el lector (p. ej. «Hora»). */
  cornerLabel?: string | undefined;
  cornerClassName?: string | undefined;
  /** Contenido visible de la celda de esquina (p. ej. el festivo del día); `cornerLabel` sigue para el lector. */
  cornerContent?: React.ReactNode;
  activeCell: CalendarGridPosition;
  onActiveCellChange: (position: CalendarGridPosition) => void;
  onCellActivate?: ((position: CalendarGridPosition) => void) | undefined;
  /** Soltar algo arrastrado desde fuera (p. ej. una solicitud pendiente) sobre una celda no `disabled`. */
  onCellDrop?:
    | ((position: CalendarGridPosition, event: React.DragEvent<HTMLElement>) => void)
    | undefined;
  /** Re Pág (−1) y Av Pág (1): el rango anterior o siguiente. */
  onRangeStep?: ((direction: -1 | 1) => void) | undefined;
  /** Regla propia de flechas, Inicio y Fin; sin respuesta (`undefined`) rige la de celdas. */
  navigate?:
    | ((input: {
        key: CalendarGridNavigateKey;
        ctrl: boolean;
        from: CalendarGridPosition;
      }) => CalendarGridPosition | undefined)
    | undefined;
  renderCell: (
    position: CalendarGridPosition,
    state: { active: boolean; item: number | undefined },
  ) => CalendarGridCellContent;
  /** Mes: las flechas recorren día a día (±1 y ±7) en lugar de por columna y fila. */
  linear?: boolean | undefined;
  status?: CalendarGridStatus | undefined;
  /** Estado vacío del rango; va sobre la rejilla, que sigue operable. */
  empty?: React.ReactNode;
  /** Error del rango (texto y «Reintentar»); sustituye a la rejilla. */
  error?: React.ReactNode;
  /** Texto de la región viva (cambio de rango o vista, filtro, límite): `role="status"`, `sr-only`. */
  announcement?: string | undefined;
  /**
   * Desplazamiento inicial (§3.19: «Al abrir, Día se desplaza a la hora actual o a las 08:00»): deja la
   * celda dada tras las cabeceras pegadas. Una vez por `key`; solo mueve el contenedor (no el foco ni la
   * página) y es instantáneo, así que respeta `prefers-reduced-motion`.
   */
  initialScroll?: { key: string; row: number; col: number } | undefined;
  /** Clases del contenedor con desplazamiento (alto máximo, borde). */
  className?: string | undefined;
}

const NAVIGATE_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function CalendarGrid({
  view,
  columns,
  rows,
  template,
  minWidth,
  rowHeaders = false,
  cornerLabel = 'Hora',
  cornerClassName,
  cornerContent,
  activeCell,
  onActiveCellChange,
  onCellActivate,
  onCellDrop,
  onRangeStep,
  navigate,
  renderCell,
  linear = false,
  status = 'ready',
  empty,
  error,
  announcement,
  initialScroll,
  className,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
}: CalendarGridProps) {
  const gridRef = React.useRef<HTMLDivElement | null>(null);
  const focusPending = React.useRef(false);
  const scrolledKey = React.useRef<string | null>(null);
  // La región viva se llena tras montar: un texto presente desde el primer pintado no se anuncia.
  const [spoken, setSpoken] = React.useState('');
  React.useEffect(() => setSpoken(announcement ?? ''), [announcement]);
  const maxRow = rows.length - 1;
  const maxCol = columns.length - 1;
  const active: CalendarGridPosition = {
    row: clamp(activeCell.row, -1, maxRow),
    col: clamp(activeCell.col, 0, maxCol),
    item: activeCell.item,
  };

  /** Lo enfocado no queda bajo la cabecera ni bajo la columna de horas (ambas pegadas). */
  const reveal = React.useCallback((element: HTMLElement) => {
    const grid = gridRef.current;
    const scroller = grid?.parentElement;
    if (!grid || !scroller || element.closest('[role="columnheader"]')) return;
    const box = scroller.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    const top =
      grid.querySelector('[role="columnheader"]')?.getBoundingClientRect().bottom ?? box.top;
    const left =
      grid.querySelector('[role="rowheader"]')?.getBoundingClientRect().right ?? box.left;
    if (rect.top < top) scroller.scrollTop -= top - rect.top;
    else if (rect.bottom > box.bottom) scroller.scrollTop += rect.bottom - box.bottom;
    if (rect.left < left) scroller.scrollLeft -= left - rect.left;
    else if (rect.right > box.right) scroller.scrollLeft += rect.right - box.right;
  }, []);

  const focusPosition = React.useCallback(
    (position: CalendarGridPosition) => {
      const grid = gridRef.current;
      if (!grid) return;
      if (position.row === -1) {
        grid.querySelector<HTMLElement>(`[data-header-focus][data-col="${position.col}"]`)?.focus();
        return;
      }
      const cell = grid.querySelector<HTMLElement>(
        `[role="gridcell"][data-row="${position.row}"][data-col="${position.col}"]`,
      );
      if (!cell) return;
      const items = cell.querySelectorAll<HTMLElement>('[data-grid-item]');
      const index = position.item ?? (cell.dataset['hasBlock'] ? 0 : undefined);
      const target = index === undefined ? cell : (items[index] ?? cell);
      target.focus({ preventScroll: true });
      reveal(target);
    },
    [reveal],
  );

  React.useLayoutEffect(() => {
    if (!initialScroll || status !== 'ready' || scrolledKey.current === initialScroll.key) return;
    const grid = gridRef.current;
    const scroller = grid?.parentElement;
    const cell = grid?.querySelector<HTMLElement>(
      `[role="gridcell"][data-row="${initialScroll.row}"][data-col="${initialScroll.col}"]`,
    );
    if (!grid || !scroller || !cell) return;
    scrolledKey.current = initialScroll.key;
    const box = scroller.getBoundingClientRect();
    const rect = cell.getBoundingClientRect();
    if (view === 'day') {
      const left =
        grid.querySelector('[role="rowheader"]')?.getBoundingClientRect().right ?? box.left;
      scroller.scrollLeft += rect.left - left;
    } else {
      const top =
        grid.querySelector('[role="columnheader"]')?.getBoundingClientRect().bottom ?? box.top;
      scroller.scrollTop += rect.top - top;
    }
  }, [initialScroll, status, view]);

  // El foco sigue a la celda activa solo cuando lo movió el teclado (no al hacer clic o Tab).
  React.useLayoutEffect(() => {
    if (!focusPending.current) return;
    focusPending.current = false;
    focusPosition({ row: active.row, col: active.col, item: active.item });
  }, [active.row, active.col, active.item, focusPosition]);

  const moveTo = (next: CalendarGridPosition) => {
    if (next.row === active.row && next.col === active.col && next.item === active.item) {
      focusPosition(next);
      return;
    }
    focusPending.current = true;
    onActiveCellChange(next);
  };

  const cellOf = (target: EventTarget | null): HTMLElement | null =>
    target instanceof HTMLElement ? target.closest<HTMLElement>('[role="gridcell"]') : null;

  /** Posición de lo enfocado: una celda, un elemento dentro de ella o la cabecera. */
  const positionOf = (target: EventTarget | null): CalendarGridPosition | null => {
    if (!(target instanceof HTMLElement)) return null;
    const header = target.closest<HTMLElement>('[data-header-focus]');
    if (header) return { row: -1, col: Number(header.dataset['col']) };
    const cell = cellOf(target);
    if (!cell) return null;
    const index = [...cell.querySelectorAll('[data-grid-item]')].indexOf(
      target.closest('[data-grid-item]') as Element,
    );
    return {
      row: Number(cell.dataset['row']),
      col: Number(cell.dataset['col']),
      item: index >= 0 ? index : undefined,
    };
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.metaKey) return;
    const from = positionOf(event.target);
    if (!from) return;
    const { row, col } = from;

    if (event.key === 'PageUp' || event.key === 'PageDown') {
      if (onRangeStep) {
        event.preventDefault();
        onRangeStep(event.key === 'PageUp' ? -1 : 1);
      }
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && row >= 0) {
      // Sobre un bloque, Enter y Espacio abren su detalle por el propio botón.
      const cell = cellOf(event.target);
      if (
        from.item === undefined &&
        event.target === cell &&
        cell?.getAttribute('aria-disabled') !== 'true' &&
        onCellActivate
      ) {
        event.preventDefault();
        onCellActivate({ row, col });
      }
      return;
    }
    if (!NAVIGATE_KEYS.includes(event.key)) return;

    const custom = navigate?.({
      key: event.key as CalendarGridNavigateKey,
      ctrl: event.ctrlKey,
      from,
    });
    if (custom) {
      event.preventDefault();
      moveTo(custom);
      return;
    }
    if (row < 0) return;

    const total = rows.length * columns.length;
    const index = row * columns.length + col;
    const toIndex = (value: number): CalendarGridPosition => {
      const bounded = clamp(value, 0, total - 1);
      return { row: Math.floor(bounded / columns.length), col: bounded % columns.length };
    };
    let next: CalendarGridPosition;
    switch (event.key) {
      case 'ArrowRight':
        next = linear ? toIndex(index + 1) : { row, col: clamp(col + 1, 0, maxCol) };
        break;
      case 'ArrowLeft':
        next = linear ? toIndex(index - 1) : { row, col: clamp(col - 1, 0, maxCol) };
        break;
      case 'ArrowDown':
        next = linear ? toIndex(index + columns.length) : { row: clamp(row + 1, 0, maxRow), col };
        break;
      case 'ArrowUp':
        next = linear ? toIndex(index - columns.length) : { row: clamp(row - 1, 0, maxRow), col };
        break;
      case 'Home':
        next = event.ctrlKey ? { row: 0, col: 0 } : { row, col: 0 };
        break;
      default:
        next = event.ctrlKey ? { row: maxRow, col: maxCol } : { row, col: maxCol };
    }
    event.preventDefault();
    moveTo(next);
  };

  const handleFocus = (event: React.FocusEvent<HTMLDivElement>) => {
    const position = positionOf(event.target);
    if (!position) return;
    reveal(event.target as HTMLElement);
    if (
      position.row !== active.row ||
      position.col !== active.col ||
      position.item !== active.item
    ) {
      onActiveCellChange(position);
    }
  };

  if (status === 'error') {
    return <div className={className}>{error}</div>;
  }

  if (status === 'loading') {
    return (
      <div aria-busy="true" className={cn('space-y-3 p-4', className)}>
        <p
          role="status"
          className="flex items-center gap-2 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
        >
          <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
          Cargando la agenda…
        </p>
        {Array.from({ length: 4 }, (_, index) => (
          <SkeletonBlock key={index} className="h-10" />
        ))}
      </div>
    );
  }

  const headerCell = cn(
    'sticky top-0 z-10 bg-white dark:bg-dark-surface-2',
    view === 'month' && 'border-b border-line',
  );

  return (
    <>
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {spoken}
      </p>
      {status === 'empty' ? empty : null}
      <div className={cn('overflow-auto', className)}>
        <div
          ref={gridRef}
          role="grid"
          data-view={view}
          aria-label={ariaLabel}
          aria-describedby={ariaDescribedBy}
          aria-rowcount={rows.length + 1}
          aria-colcount={columns.length + (rowHeaders ? 1 : 0)}
          onKeyDown={handleKeyDown}
          onFocus={handleFocus}
          className="grid w-full"
          style={{ gridTemplateColumns: template, minWidth }}
        >
          <div role="row" className="contents">
            {rowHeaders ? (
              <div role="columnheader" className={cn(headerCell, 'left-0 z-20', cornerClassName)}>
                <span className="sr-only">{cornerLabel}</span>
                {cornerContent}
              </div>
            ) : null}
            {columns.map((column) => (
              <div
                key={column.key}
                role="columnheader"
                aria-label={column.label}
                className={cn(headerCell, column.className)}
              >
                <span className="sr-only">{column.label}</span>
                {column.header}
              </div>
            ))}
          </div>
          {rows.map((row, rowIndex) => (
            <div key={row.key} role="row" aria-rowindex={rowIndex + 2} className="contents">
              {rowHeaders ? (
                <div
                  role="rowheader"
                  aria-label={row.label}
                  title={row.title}
                  style={row.minHeight ? { minHeight: row.minHeight } : undefined}
                  className={cn(
                    'sticky left-0 z-10 bg-white dark:bg-dark-surface-2',
                    row.className,
                  )}
                >
                  <span className="sr-only">{row.label}</span>
                  {row.header}
                </div>
              ) : null}
              {columns.map((column, colIndex) => {
                const isActive = rowIndex === active.row && colIndex === active.col;
                const cell = renderCell(
                  { row: rowIndex, col: colIndex },
                  { active: isActive, item: isActive ? active.item : undefined },
                );
                return (
                  <div
                    key={column.key}
                    role="gridcell"
                    data-row={rowIndex}
                    data-col={colIndex}
                    data-has-block={cell.hasBlock ? 'true' : undefined}
                    aria-label={cell.label}
                    aria-disabled={(cell.ariaDisabled ?? cell.disabled) ? true : undefined}
                    tabIndex={isActive && active.item === undefined && !cell.hasBlock ? 0 : -1}
                    style={row.minHeight ? { minHeight: row.minHeight } : undefined}
                    onClick={(event) => {
                      // Un clic en un bloque lo atiende el bloque; el de la celda libre la activa.
                      if (event.target !== event.currentTarget) return;
                      onActiveCellChange({ row: rowIndex, col: colIndex });
                      if (!cell.disabled) onCellActivate?.({ row: rowIndex, col: colIndex });
                    }}
                    onDragOver={
                      onCellDrop && !cell.disabled
                        ? (event) => {
                            event.preventDefault();
                            event.dataTransfer.dropEffect = 'copy';
                          }
                        : undefined
                    }
                    onDrop={
                      onCellDrop && !cell.disabled
                        ? (event) => {
                            event.preventDefault();
                            onCellDrop({ row: rowIndex, col: colIndex }, event);
                          }
                        : undefined
                    }
                    className={cn(
                      'relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus',
                      onCellActivate && (cell.disabled ? 'cursor-not-allowed' : 'cursor-pointer'),
                      cell.className,
                    )}
                  >
                    {cell.content}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
CalendarGrid.displayName = 'CalendarGrid';

export { CalendarGrid };
