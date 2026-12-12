// packages/ui/src/components/TablePager.tsx
'use client';

import * as React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '../lib/utils';
import { Button } from './Button';
import { Select } from './Select';
import type { TableResource } from './Table';

/**
 * Pie numerado de tabla (contrato DS 2026-12-08 §3.12 «Paginación»; ADR-065). Controlado y puro:
 * `page`, `pageSize` y el orden viven en la URL de la pantalla, que los cambia por callbacks. Va
 * como **hermano** del scroller, nunca dentro. Un solo conteo por tabla, en este pie.
 */
export interface TablePagerLabels {
  previous: string;
  next: string;
  page: (n: number) => string;
  position: (page: number, count: number) => string;
  nav: (resource: string) => string;
}

const DEFAULT_LABELS: TablePagerLabels = {
  previous: 'Página anterior',
  next: 'Página siguiente',
  page: (n) => `Página ${n}`,
  position: (page, count) => `Página ${page} de ${count}`,
  nav: (resource) => `Paginación de ${resource}`,
};

export interface TablePagerProps {
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  /** Rango visible (1 basado) y total de registros. */
  from: number;
  to: number;
  total: number;
  resource: TableResource;
  /** El total es una cota inferior («más de 1.000»). */
  totalIsEstimate?: boolean;
  loading?: boolean;
  /** `TablePageSizeSelect` u otro control; va junto al conteo. */
  pageSizeControl?: React.ReactNode;
  labels?: Partial<TablePagerLabels>;
  className?: string;
}

const formatInt = (n: number) => n.toLocaleString('es-CO');

function countText({
  from,
  to,
  total,
  pageCount,
  resource,
  totalIsEstimate,
}: Pick<TablePagerProps, 'from' | 'to' | 'total' | 'resource'> & {
  pageCount: number;
  totalIsEstimate: boolean;
}) {
  if (total === 1) return `${from}–${to} de 1 ${resource.singular}`;
  if (pageCount <= 1) return `${formatInt(total)} ${resource.plural}`;
  const of = totalIsEstimate ? 'de más de' : 'de';
  return `Mostrando ${from}–${to} ${of} ${formatInt(total)} ${resource.plural}`;
}

type PageItem = number | 'gap';

/** Frontera 1 y vecinos 1 (`1 … 4 5 6 … 12`); un hueco de una sola página se muestra como número. */
function pageWindow(page: number, pageCount: number): PageItem[] {
  const edges = new Set([1, pageCount]);
  const near = new Set([page - 1, page, page + 1]);
  const shown = [...new Set([...edges, ...near])]
    .filter((n) => n >= 1 && n <= pageCount)
    .sort((a, b) => a - b);
  const items: PageItem[] = [];
  shown.forEach((n, index) => {
    const prev = shown[index - 1];
    if (prev !== undefined && n - prev === 2) items.push(prev + 1);
    else if (prev !== undefined && n - prev > 2) items.push('gap');
    items.push(n);
  });
  return items;
}

function TablePager({
  page,
  pageCount,
  onPageChange,
  from,
  to,
  total,
  resource,
  totalIsEstimate = false,
  loading = false,
  pageSizeControl,
  labels: labelsProp,
  className,
}: TablePagerProps) {
  const labels = { ...DEFAULT_LABELS, ...labelsProp };
  const pending = React.useRef<'prev' | 'next' | number | null>(null);
  const prevRef = React.useRef<HTMLButtonElement>(null);
  const nextRef = React.useRef<HTMLButtonElement>(null);
  const pageRefs = React.useRef(new Map<number, HTMLButtonElement>());

  // Foco al paginar con teclado: se queda en el mismo botón; si queda `disabled`, pasa al número
  // actual o al botón contrario habilitado (§3.12 «Foco»).
  React.useLayoutEffect(() => {
    const target = pending.current;
    if (target === null) return;
    const current = pageRefs.current.get(page);
    const candidates =
      target === 'prev'
        ? [prevRef.current, current, nextRef.current]
        : target === 'next'
          ? [nextRef.current, current, prevRef.current]
          : [pageRefs.current.get(target), current, nextRef.current, prevRef.current];
    // Bajo `sm` los números están ocultos: `focus()` no actúa y se prueba el siguiente candidato.
    for (const node of candidates) {
      if (!node || node.disabled) continue;
      node.focus();
      if (document.activeElement === node) {
        pending.current = null;
        return;
      }
    }
  }, [page, pageCount, loading]);

  if (total <= 0) return null;

  const showNav = pageCount > 1;
  const goTo = (next: number, focus: 'prev' | 'next' | number) => {
    if (next < 1 || next > pageCount || next === page || loading) return;
    pending.current = focus;
    onPageChange(next);
  };

  return (
    <div
      className={cn(
        'flex flex-col gap-3 border-t border-line-subtle px-4 py-3 sm:flex-row sm:items-center sm:justify-between md:border-t-0 md:px-5',
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-3">
        <p
          aria-live="polite"
          aria-atomic="true"
          className="text-xs tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400"
        >
          {countText({ from, to, total, pageCount, resource, totalIsEstimate })}
        </p>
        {pageSizeControl}
      </div>

      {showNav ? (
        <nav
          aria-label={labels.nav(resource.plural)}
          aria-busy={loading || undefined}
          className="flex items-center justify-between gap-1 sm:justify-start"
        >
          <Button
            ref={prevRef}
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={labels.previous}
            disabled={loading || page <= 1}
            onClick={() => goTo(page - 1, 'prev')}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>

          <span className="px-2 text-sm tabular-nums text-iwana-neutral-800 dark:text-iwana-neutral-300 sm:hidden">
            {labels.position(page, pageCount)}
          </span>

          {pageWindow(page, pageCount).map((item, index) =>
            item === 'gap' ? (
              <span
                key={`gap-${index}`}
                aria-hidden="true"
                className="hidden min-w-8 justify-center text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400 sm:inline-flex"
              >
                …
              </span>
            ) : (
              <Button
                key={item}
                ref={(node) => {
                  if (node) pageRefs.current.set(item, node);
                  else pageRefs.current.delete(item);
                }}
                type="button"
                variant="ghost"
                size="sm"
                aria-label={labels.page(item)}
                aria-current={item === page ? 'page' : undefined}
                disabled={loading}
                onClick={() => goTo(item, item)}
                className={cn(
                  'max-sm:hidden tabular-nums',
                  // ADR-065 §8: página activa en `primary`; sin lima. Oscuro con `primary-500` (6,97).
                  item === page &&
                    'cursor-default bg-iwana-primary text-white hover:bg-iwana-primary hover:text-white dark:bg-iwana-primary-500 dark:ring-1 dark:ring-inset dark:ring-iwana-primary-300 dark:hover:bg-iwana-primary-500 dark:hover:text-white',
                )}
              >
                {item}
              </Button>
            ),
          )}

          <Button
            ref={nextRef}
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={labels.next}
            disabled={loading || page >= pageCount}
            onClick={() => goTo(page + 1, 'next')}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </nav>
      ) : null}
    </div>
  );
}
TablePager.displayName = 'TablePager';

/** Tamaños de página de ADR-065; el predeterminado del recurso es 20. */
const DEFAULT_PAGE_SIZES: readonly number[] = [10, 20, 50];

export interface TablePageSizeSelectProps {
  value: number;
  onChange: (pageSize: number) => void;
  options?: readonly number[];
  disabled?: boolean;
  id?: string;
  className?: string;
}

/** «Filas por página» (§3.12): etiqueta `text-xs` y `Select` `sm`, ancho automático. */
function TablePageSizeSelect({
  value,
  onChange,
  options = DEFAULT_PAGE_SIZES,
  disabled = false,
  id,
  className,
}: TablePageSizeSelectProps) {
  const autoId = React.useId();
  const selectId = id ?? autoId;
  const labelId = `${selectId}-label`;

  return (
    <div
      className={cn(
        'flex items-center gap-2 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400',
        className,
      )}
    >
      <label id={labelId} htmlFor={selectId} className="shrink-0 whitespace-nowrap">
        Filas por página
      </label>
      <Select
        id={selectId}
        size="sm"
        aria-labelledby={labelId}
        value={String(value)}
        disabled={disabled}
        className="w-auto min-w-20"
        options={options.map((option) => ({ value: String(option), label: String(option) }))}
        onChange={(event) => {
          const next = Number.parseInt(event.target.value, 10);
          if (options.includes(next)) onChange(next);
        }}
      />
    </div>
  );
}
TablePageSizeSelect.displayName = 'TablePageSizeSelect';

export { TablePager, TablePageSizeSelect };
