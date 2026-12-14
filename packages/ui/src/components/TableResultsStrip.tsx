// packages/ui/src/components/TableResultsStrip.tsx
'use client';

import * as React from 'react';
import { cn } from '../lib/utils';
import { Button } from './Button';
import { FilterChip } from './FilterChip';
import type { TableResource } from './Table';

export interface TableActiveFilter {
  /** Identificador estable del filtro. */
  key: string;
  /** Texto del chip: «Segmento: Comercial». Alimenta «Quitar filtro: …». */
  label: string;
  onRemove: () => void;
}

export interface TableLoadMoreCount {
  shown: number;
  total: number;
  resource: TableResource;
}

export interface TableResultsStripProps {
  /** `lg` (v2.39, G): los chips «Filtros activos» miden 44 px (`FilterChip size="lg"`); solo donde un CA lo exige. */
  size?: 'md' | 'lg';
  activeFilters?: readonly TableActiveFilter[];
  /** «Limpiar filtros»: la pantalla vacía los filtros y vuelve a página 1. */
  onClearFilters?: () => void;
  /** Orden vigente en palabras del dominio («Más recientes primero»); siempre visible. */
  sortLabel?: string;
  /**
   * Solo en modo «Cargar más» (ADR-064 §3, recursos con `randomAccess: false`): el conteo vive en
   * la franja y no en el pie. En modo numerado el conteo es el del `TablePager` (ADR-065 §4).
   */
  loadMoreCount?: TableLoadMoreCount;
  /** Foco tras «Limpiar filtros»: el buscador del `ListToolbar`. */
  focusAfterClear?: React.RefObject<HTMLElement | null>;
  /** Foco tras quitar el último chip: «Más filtros» del `ListToolbar`. */
  focusAfterLastRemove?: React.RefObject<HTMLElement | null>;
  className?: string;
}

const formatInt = (n: number) => n.toLocaleString('es-CO');

function loadMoreText({ shown, total, resource }: TableLoadMoreCount) {
  const noun = total === 1 ? resource.singular : resource.plural;
  return shown < total
    ? `${formatInt(shown)} de ${formatInt(total)} ${noun}`
    : `${formatInt(total)} ${noun}`;
}

/**
 * Franja de resultados (contrato DS 2026-12-08 §3.15 «Franja»; ADR-064 §3): filtros activos a la
 * izquierda, orden vigente a la derecha. Quitar un chip pasa el foco al primer «×» que quede, o a
 * «Más filtros» si no queda ninguno. El orden se anuncia en un `status` propio («Orden: …»); se
 * vacía y se reescribe a los 30 ms para que se anuncie aunque repita. La pantalla no la dibuja
 * sin datos.
 */
function TableResultsStrip({
  activeFilters = [],
  onClearFilters,
  sortLabel,
  loadMoreCount,
  focusAfterClear,
  focusAfterLastRemove,
  size = 'md',
  className,
}: TableResultsStripProps) {
  const groupRef = React.useRef<HTMLDivElement>(null);
  const removedRef = React.useRef(false);
  const [sortStatus, setSortStatus] = React.useState('');
  const firstRender = React.useRef(true);

  React.useEffect(() => {
    if (!removedRef.current) return;
    removedRef.current = false;
    const next = groupRef.current?.querySelector<HTMLElement>('button[aria-label^="Quitar"]');
    (next ?? focusAfterLastRemove?.current)?.focus();
  }, [activeFilters, focusAfterLastRemove]);

  React.useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (!sortLabel) return;
    setSortStatus('');
    const timer = window.setTimeout(() => setSortStatus(`Orden: ${sortLabel}.`), 30);
    return () => window.clearTimeout(timer);
  }, [sortLabel]);

  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line-subtle px-4 py-2 md:px-5',
        className,
      )}
    >
      <p role="status" className="sr-only">
        {sortStatus}
      </p>
      {loadMoreCount ? (
        <p
          aria-live="polite"
          aria-atomic="true"
          className="text-xs tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400"
        >
          {loadMoreText(loadMoreCount)}
        </p>
      ) : null}
      {activeFilters.length > 0 ? (
        <div
          ref={groupRef}
          role="group"
          aria-label="Filtros activos"
          className="flex flex-wrap items-center gap-2"
        >
          {activeFilters.map((filter) => (
            <FilterChip
              key={filter.key}
              removable
              size={size}
              onRemove={() => {
                removedRef.current = true;
                filter.onRemove();
              }}
            >
              {filter.label}
            </FilterChip>
          ))}
          {onClearFilters ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                onClearFilters();
                focusAfterClear?.current?.focus();
              }}
            >
              Limpiar filtros
            </Button>
          ) : null}
        </div>
      ) : null}
      {sortLabel ? (
        <p className="ml-auto text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          Orden: {sortLabel}
        </p>
      ) : null}
    </div>
  );
}
TableResultsStrip.displayName = 'TableResultsStrip';

export { TableResultsStrip };
