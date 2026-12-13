'use client';

import { memo } from 'react';
import { Badge, EmptyState, ListRow, SkeletonBlock } from '@iwana/ui';

export interface StockIssueSearchResultRow {
  itemId: string;
  productLabel: string;
  /** Disponible en origen como dato; vacío mientras no haya bodega de origen. */
  availabilityLabel: string;
  /** Con origen definido y disponible 0: la fila lo anuncia con badge. */
  noStock: boolean;
}

interface StockIssueSearchResultsProps {
  rows: StockIssueSearchResultRow[];
  isLoading: boolean;
  emptyTitle: string;
  emptyDescription: string;
  onOpenItem: (itemId: string) => void;
}

/**
 * Resultados del buscador del alta (búsqueda primero): cada fila es una
 * acción que abre el panel de captura de línea. Sin selección de casilleros:
 * un producto, una acción; la disponibilidad se muestra como dato.
 */
export const StockIssueSearchResults = memo(function StockIssueSearchResults({
  rows,
  isLoading,
  emptyTitle,
  emptyDescription,
  onOpenItem,
}: StockIssueSearchResultsProps) {
  if (isLoading) {
    return (
      <div className="space-y-2" aria-label="Cargando resultados de la búsqueda" role="status">
        <SkeletonBlock className="h-14 w-full" />
        <SkeletonBlock className="h-14 w-full" />
        <SkeletonBlock className="h-14 w-full" />
      </div>
    );
  }

  if (rows.length === 0) {
    return <EmptyState variant="block" title={emptyTitle} message={emptyDescription} />;
  }

  return (
    <ul className="space-y-2">
      {rows.map((row) => (
        <li key={row.itemId}>
          <ListRow onClick={() => onOpenItem(row.itemId)}>
            <span className="text-sm font-medium">{row.productLabel}</span>
            {row.availabilityLabel && !row.noStock ? (
              <span className="text-xs tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {row.availabilityLabel}
              </span>
            ) : null}
            {row.noStock ? <Badge variant="warning">Sin disponible en origen</Badge> : null}
          </ListRow>
        </li>
      ))}
    </ul>
  );
});
