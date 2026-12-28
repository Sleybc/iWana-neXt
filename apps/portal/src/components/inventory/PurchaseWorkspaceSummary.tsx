'use client';

import { FilterChip, formatInt, SkeletonBlock } from '@iwana/ui';
import type { PurchaseRequestSummary } from '@iwana/shared';
import { InventoryKpiFilters } from './InventoryKpiFilters';
import {
  PURCHASE_KPI_ALERTS,
  PURCHASE_KPI_CARDS,
  type PurchaseKpiPreset,
  resolveActiveKpiPreset,
  type PurchaseRequestFilters,
} from './purchase-filters';

interface PurchaseWorkspaceSummaryProps {
  /** Totales del servidor; `null` mientras no llegan. */
  summary: PurchaseRequestSummary | null;
  failed?: boolean;
  onRetry?: () => void;
  filters: PurchaseRequestFilters;
  onKpiFilterChange: (preset: PurchaseKpiPreset) => void;
}

export function PurchaseWorkspaceSummary({
  summary,
  failed = false,
  onRetry,
  filters,
  onKpiFilterChange,
}: PurchaseWorkspaceSummaryProps) {
  const activePreset = resolveActiveKpiPreset(filters);

  return (
    <InventoryKpiFilters
      label="Indicadores de compras"
      hasData={summary !== null}
      failed={failed}
      onRetry={onRetry}
      cards={PURCHASE_KPI_CARDS.map(({ preset, label, line }) => ({
        key: preset,
        label,
        line,
        value: summary?.[preset] ?? null,
        active: activePreset === preset,
        onSelect: () => onKpiFilterChange(preset),
      }))}
    >
      {!summary && !failed ? (
        <SkeletonBlock className="h-8 w-72 max-w-full rounded-full" />
      ) : (
        <div
          role="group"
          aria-label="Avisos de compras"
          className="flex min-h-8 flex-wrap items-center gap-1.5"
        >
          {PURCHASE_KPI_ALERTS.map(({ preset, label, line }) => {
            const count = summary?.[preset];
            return (
              <FilterChip
                key={preset}
                title={line}
                count={count}
                pressed={activePreset === preset}
                {...(count === undefined
                  ? {}
                  : {
                      'aria-label': `${label}, ${formatInt(count)} ${count === 1 ? 'solicitud' : 'solicitudes'}`,
                    })}
                onClick={() => onKpiFilterChange(preset)}
              >
                {label}
              </FilterChip>
            );
          })}
        </div>
      )}
    </InventoryKpiFilters>
  );
}
