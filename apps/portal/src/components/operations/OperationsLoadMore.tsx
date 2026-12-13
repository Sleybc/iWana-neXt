// apps/portal/src/components/operations/OperationsLoadMore.tsx
// Pie «Cargar más» de Operaciones (ADR-064): el DS no tiene pieza para él, así
// que se compone con `Button`. [BLOQUEO-DS] fila «Cargar más» de la ola 4.
'use client';

import { Button } from '@iwana/ui';

export interface OperationsLoadMoreProps {
  hasMore: boolean;
  onLoadMore: () => void;
  loading: boolean;
  /** Vocabulario del recurso para el anuncio («órdenes de ejecución»). */
  resourceLabel?: string | undefined;
  /** Conteo cargado y total: solo se anuncian, no se pintan. */
  shown?: number | undefined;
  total?: number | undefined;
  /** `true`: sin filete superior (dentro de una tarjeta que ya lo trae). */
  bare?: boolean | undefined;
}

export function OperationsLoadMore({
  hasMore,
  onLoadMore,
  loading,
  resourceLabel,
  shown,
  total,
  bare = false,
}: OperationsLoadMoreProps) {
  if (!hasMore) return null;
  const announcement =
    typeof shown === 'number' && typeof total === 'number'
      ? `Mostrando ${shown} de ${total}${resourceLabel ? ` ${resourceLabel}` : ''}`
      : null;

  return (
    <div
      className={
        bare
          ? 'flex items-center justify-center py-2'
          : 'flex items-center justify-center border-t border-line-subtle px-5 py-4'
      }
    >
      {announcement ? (
        <p className="sr-only" aria-live="polite" aria-atomic="true">
          {announcement}
        </p>
      ) : null}
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={onLoadMore}
        disabled={loading}
        loading={loading}
      >
        Cargar más
      </Button>
    </div>
  );
}
