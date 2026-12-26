'use client';

import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import {
  Button,
  FilterChip,
  formatInt,
  MetricCard,
  MetricGrid,
  SkeletonBlock,
  StackedBar,
  type StackedBarSeries,
} from '@iwana/ui';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';

const COPY = PLATFORM_UI_COPY.figures;

/** `missing` = nunca llegaron; `stale` = las de una lectura anterior con los mismos filtros. */
export type FiguresState = 'loading' | 'missing' | 'ready' | 'stale';

export interface FilterSummaryPart<K extends string> {
  id: string;
  label: string;
  series: StackedBarSeries;
  value: number;
  /** El tramo equivale a otra tarjeta: la elige y lleva ahí el foco. */
  card?: K;
  /** Por defecto «{rótulo}, {n} {recurso}». */
  accessibleName?: string;
}

export interface FilterSummaryCard<K extends string> {
  key: K;
  label: string;
  description: ReactNode;
  chartName: string;
  value: number;
  parts: readonly FilterSummaryPart<K>[];
}

interface FilterSummaryProps<K extends string> {
  label: string;
  cards: readonly FilterSummaryCard<K>[];
  activeKey: K;
  pressedPart: string | null;
  state: FiguresState;
  countText: (count: number) => string;
  onSelectCard: (key: K) => void;
  onSelectPart: (id: string) => void;
  /** Texto fijo al final de la fila de reparto. */
  note?: ReactNode;
  refreshing: boolean;
  /** Sin ella no se ofrece reintento: ya lo da el aviso del listado. */
  onRetry?: (() => void) | undefined;
}

/**
 * Tarjetas que filtran un listado con su fila de reparto (contrato §3.33, «Listado que filtra con
 * tarjetas»). Las cifras las cuenta el servidor; aquí no se cuenta nada.
 */
export function FilterSummary<K extends string>({
  label,
  cards,
  activeKey,
  pressedPart,
  state,
  countText,
  onSelectCard,
  onSelectPart,
  note,
  refreshing,
  onRetry,
}: FilterSummaryProps<K>) {
  const cardsRef = useRef<HTMLDivElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const retried = useRef(false);
  const known = state === 'ready' || state === 'stale';
  const activeCard = cards.find((card) => card.key === activeKey);

  const focusCard = useCallback(
    (key: K) => cardsRef.current?.querySelector<HTMLElement>(`[data-card="${key}"]`)?.focus(),
    [],
  );

  // Al terminar el reintento: si volvió a fallar, el foco va al aviso; si no, a la tarjeta elegida,
  // porque el botón desapareció.
  useEffect(() => {
    if (!retried.current || refreshing || state === 'loading') return;
    retried.current = false;
    const focused = document.activeElement;
    const notice = noticeRef.current;
    if (focused !== document.body && !notice?.contains(focused)) return;
    if (notice) notice.focus();
    else focusCard(activeKey);
  }, [activeKey, focusCard, refreshing, state]);

  const retryRow = (message: string) => (
    <div
      ref={noticeRef}
      tabIndex={-1}
      className="flex min-h-8 flex-wrap items-center gap-2 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
    >
      <p role="alert" className="text-sm font-medium text-error-700 dark:text-error-400">
        {message}
      </p>
      {onRetry ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          loading={refreshing}
          onClick={() => {
            retried.current = true;
            onRetry();
          }}
        >
          {COPY.retry}
        </Button>
      ) : null}
    </div>
  );

  return (
    <div className="space-y-2">
      <MetricGrid ref={cardsRef} aria-label={label}>
        {cards.map((card) => (
          <MetricCard
            key={card.key}
            data-card={card.key}
            size="kpi"
            state={state === 'loading' ? 'loading' : 'idle'}
            label={card.label}
            value={known ? card.value : null}
            description={known ? card.description : COPY.cardError}
            visual={
              known ? (
                <StackedBar
                  size="kpi"
                  ariaLabel={card.chartName}
                  segments={card.parts.map((part) => ({
                    key: part.id,
                    label: part.label,
                    value: part.value,
                    series: part.series,
                  }))}
                />
              ) : null
            }
            // Sin cifras la tarjeta sigue filtrando.
            isActive={card.key === activeKey}
            onActivate={() => onSelectCard(card.key)}
          />
        ))}
      </MetricGrid>

      {state === 'loading' ? (
        <SkeletonBlock className="h-8 w-72 max-w-full rounded-full" />
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <div
            role="group"
            aria-label={COPY.partsLabel(activeCard?.label ?? '')}
            className="flex min-h-8 flex-wrap gap-1.5"
          >
            {activeCard?.parts.map((part) => (
              <FilterChip
                key={part.id}
                series={part.series}
                count={known ? part.value : undefined}
                pressed={part.id === pressedPart}
                {...(known
                  ? {
                      'aria-label':
                        part.accessibleName ?? `${part.label}, ${countText(part.value)}`,
                    }
                  : {})}
                onClick={() => {
                  if (!part.card) {
                    onSelectPart(part.id);
                    return;
                  }
                  onSelectCard(part.card);
                  focusCard(part.card);
                }}
              >
                {part.label}
              </FilterChip>
            ))}
          </div>
          {note}
        </div>
      )}

      {state === 'missing' || state === 'stale' ? retryRow(COPY[state]) : null}
    </div>
  );
}

/** Conteo con separador de miles y su sustantivo. */
export const countOf = (count: number, one: string, many: string) =>
  `${formatInt(count)} ${count === 1 ? one : many}`;
