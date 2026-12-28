'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { Button, formatInt, MetricCard, MetricGrid } from '@iwana/ui';

export interface InventoryKpiCard {
  key: string;
  label: string;
  line: string;
  /** `null` mientras no hay cifras. */
  value: number | null;
  active: boolean;
  onSelect: () => void;
}

interface InventoryKpiFiltersProps {
  label: string;
  cards: InventoryKpiCard[];
  /** `false` = las cifras nunca llegaron. */
  hasData: boolean;
  failed: boolean;
  onRetry?: (() => void) | undefined;
  /** Fila bajo las tarjetas, antes del aviso de cifras. */
  children?: ReactNode;
}

const SUMMARY_MISSING_TEXT = 'No se pudieron cargar las cifras';
const SUMMARY_STALE_TEXT = 'No se pudieron actualizar las cifras';

/** Tarjetas que filtran un listado de Inventario, con su aviso de cifras (contrato DS §3.33). */
export function InventoryKpiFilters({
  label,
  cards,
  hasData,
  failed,
  onRetry,
  children,
}: InventoryKpiFiltersProps) {
  const gridRef = useRef<HTMLDivElement | null>(null);
  const retriedRef = useRef(false);

  // El reintento desaparece al llegar las cifras: el foco pasa a la tarjeta elegida.
  useEffect(() => {
    if (!retriedRef.current || !hasData || failed) return;
    retriedRef.current = false;
    if (document.activeElement !== document.body) return;
    (
      gridRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ??
      gridRef.current?.querySelector<HTMLElement>('button')
    )?.focus();
  }, [hasData, failed]);

  return (
    <div className="space-y-2">
      <MetricGrid ref={gridRef} aria-label={label}>
        {cards.map((card) => (
          <MetricCard
            key={card.key}
            size="kpi"
            state={hasData || failed ? 'idle' : 'loading'}
            label={card.label}
            value={hasData ? card.value : null}
            // Sin cifras la tarjeta sigue filtrando.
            description={hasData ? card.line : 'No se pudo cargar'}
            isActive={card.active}
            onActivate={card.onSelect}
          />
        ))}
      </MetricGrid>
      {children}
      {failed ? (
        <div className="flex min-h-8 flex-wrap items-center gap-2">
          <p className="text-sm font-medium text-error-700 dark:text-error-400">
            {hasData ? SUMMARY_STALE_TEXT : SUMMARY_MISSING_TEXT}
          </p>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              retriedRef.current = true;
              onRetry?.();
            }}
          >
            Volver a cargar
          </Button>
        </div>
      ) : null}
    </div>
  );
}

interface InventoryListAnnouncementProps {
  resource: { singular: string; plural: string };
  group: string | null;
  total: number;
  isLoading: boolean;
  isRefreshing: boolean;
  listFailed: boolean;
  summary: { data: unknown; failed: boolean };
}

/**
 * La única región viva del listado (WCAG 4.1.3): el aviso visible de las cifras no lo es. Con el
 * listado caído, del conteo se encarga su alerta.
 */
export function InventoryListAnnouncement({
  resource,
  group,
  total,
  isLoading,
  isRefreshing,
  listFailed,
  summary,
}: InventoryListAnnouncementProps) {
  const summaryFailure = summary.failed
    ? summary.data
      ? SUMMARY_STALE_TEXT
      : SUMMARY_MISSING_TEXT
    : null;
  const count = `${formatInt(total)} ${total === 1 ? resource.singular : resource.plural}`;
  const message = isLoading
    ? `Cargando ${resource.plural}…`
    : isRefreshing
      ? 'Actualizando…'
      : [listFailed ? null : group ? `${group}: ${count}` : count, summaryFailure]
          .filter(Boolean)
          .join('. ');

  return (
    <div className="sr-only" aria-live="polite" aria-atomic="true">
      {message}
    </div>
  );
}
