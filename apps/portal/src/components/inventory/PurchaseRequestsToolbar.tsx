'use client';

import type { Ref } from 'react';
import { Button, ListToolbar, Select, TableResultsStrip } from '@iwana/ui';
import { PurchaseRequestPriority, PurchaseRequestStatus, PurchaseRequestType } from '@iwana/shared';
import {
  getPurchaseRequestPriorityLabel,
  getPurchaseRequestStatusLabel,
  getPurchaseRequestTypeLabel,
} from './inventory-labels';
import {
  PURCHASE_KPI_LABELS,
  type PurchaseKpiPreset,
  type PurchaseRequestFilters,
  hasActivePurchaseFilters,
} from './purchase-filters';

interface PurchaseRequestsToolbarProps {
  filters: PurchaseRequestFilters;
  resultCount: number;
  totalCount: number;
  isRefreshing?: boolean;
  /** Cuando true, el conteo lo muestra el listado y no la barra (ADR-064). */
  hideResultsLabel?: boolean;
  onFiltersChange: (filters: PurchaseRequestFilters) => void;
  onRefresh: () => void;
  onClearFilters: () => void;
  onOpenComposer?: () => void;
  onOpenCounterPurchase?: () => void;
  composerButtonRef?: Ref<HTMLButtonElement>;
  counterPurchaseButtonRef?: Ref<HTMLButtonElement>;
}

const TYPE_OPTIONS = [
  { value: '', label: 'Todos los tipos' },
  ...Object.values(PurchaseRequestType).map((value) => ({
    value,
    label: getPurchaseRequestTypeLabel(value),
  })),
];

const STATUS_OPTIONS = [
  { value: '', label: 'Todos los estados' },
  ...Object.values(PurchaseRequestStatus).map((value) => ({
    value,
    label: getPurchaseRequestStatusLabel(value),
  })),
];

const PRIORITY_OPTIONS = [
  { value: '', label: 'Todas las prioridades' },
  ...Object.values(PurchaseRequestPriority).map((value) => ({
    value,
    label: getPurchaseRequestPriorityLabel(value),
  })),
];

function buildFilterChips(filters: PurchaseRequestFilters): Array<{ key: string; label: string }> {
  const chips: Array<{ key: string; label: string }> = [];

  if (filters.kpiPreset) {
    chips.push({
      key: 'kpiPreset',
      label: PURCHASE_KPI_LABELS[filters.kpiPreset as PurchaseKpiPreset],
    });
  }
  if (filters.requestType) {
    chips.push({ key: 'requestType', label: getPurchaseRequestTypeLabel(filters.requestType) });
  }
  if (filters.status && !filters.kpiPreset) {
    chips.push({ key: 'status', label: getPurchaseRequestStatusLabel(filters.status) });
  }
  if (filters.priority && filters.kpiPreset !== 'urgent') {
    chips.push({ key: 'priority', label: getPurchaseRequestPriorityLabel(filters.priority) });
  }
  if (filters.search?.trim()) {
    chips.push({ key: 'search', label: `Búsqueda: ${filters.search.trim()}` });
  }

  return chips;
}

export function PurchaseRequestsToolbar({
  filters,
  resultCount,
  totalCount,
  isRefreshing = false,
  hideResultsLabel = false,
  onFiltersChange,
  onRefresh,
  onClearFilters,
  onOpenComposer,
  onOpenCounterPurchase,
  composerButtonRef,
  counterPurchaseButtonRef,
}: PurchaseRequestsToolbarProps) {
  const chips = buildFilterChips(filters);
  const resultsLabel =
    resultCount === 0
      ? 'Sin resultados con estos filtros'
      : `${resultCount} solicitud${resultCount === 1 ? '' : 'es'}${resultCount !== totalCount ? ` de ${totalCount}` : ''}`;

  function removeChip(key: string) {
    if (key === 'kpiPreset') {
      const next = { ...filters };
      delete next.kpiPreset;
      if (filters.kpiPreset === 'urgent') delete next.priority;
      if (
        filters.kpiPreset &&
        ['pendingQuotes', 'pendingApproval', 'readyForPo', 'pendingReceipt'].includes(
          filters.kpiPreset,
        )
      ) {
        delete next.status;
      }
      onFiltersChange(next);
      return;
    }

    const next = { ...filters };
    delete (next as Record<string, unknown>)[key];
    onFiltersChange(next);
  }

  function clearKpiPreset(filters: PurchaseRequestFilters): PurchaseRequestFilters {
    const next = { ...filters };
    delete next.kpiPreset;
    return next;
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        {hideResultsLabel ? (
          <span />
        ) : (
          <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {resultsLabel}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {onOpenComposer ? (
            <Button
              ref={composerButtonRef}
              type="button"
              variant="secondary"
              className="scroll-mt-24"
              onClick={onOpenComposer}
            >
              Nueva solicitud
            </Button>
          ) : null}
          {onOpenCounterPurchase ? (
            <Button
              ref={counterPurchaseButtonRef}
              type="button"
              variant="secondary"
              className="scroll-mt-24"
              onClick={onOpenCounterPurchase}
            >
              Ingreso directo
            </Button>
          ) : null}
          <Button type="button" variant="secondary" disabled={isRefreshing} onClick={onRefresh}>
            {isRefreshing ? 'Actualizando…' : 'Actualizar'}
          </Button>
        </div>
      </div>

      <ListToolbar
        search={{
          label: 'Buscar',
          placeholder: 'Número, título o área',
          value: filters.search ?? '',
          onSearchChange: (value) => {
            const trimmed = value.trim();
            const next = { ...filters };
            if (trimmed) {
              next.search = trimmed;
            } else {
              delete next.search;
            }
            onFiltersChange(next);
          },
        }}
      />

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <Select
          id="purchase-filter-type"
          label="Tipo de compra"
          value={filters.requestType ?? ''}
          onChange={(event) => {
            const next = clearKpiPreset(filters);
            next.requestType = (event.target.value as PurchaseRequestType) || undefined;
            if (!next.requestType) delete next.requestType;
            onFiltersChange(next);
          }}
          options={TYPE_OPTIONS}
        />
        <Select
          id="purchase-filter-status"
          label="Estado"
          value={filters.status ?? ''}
          onChange={(event) => {
            const next = clearKpiPreset(filters);
            next.status = (event.target.value as PurchaseRequestStatus) || undefined;
            if (!next.status) delete next.status;
            onFiltersChange(next);
          }}
          options={STATUS_OPTIONS}
        />
        <Select
          id="purchase-filter-priority"
          label="Prioridad"
          value={filters.priority ?? ''}
          onChange={(event) => {
            const next = clearKpiPreset(filters);
            next.priority = (event.target.value as PurchaseRequestPriority) || undefined;
            if (!next.priority) delete next.priority;
            onFiltersChange(next);
          }}
          options={PRIORITY_OPTIONS}
        />
      </div>

      {hasActivePurchaseFilters(filters) ? (
        <TableResultsStrip
          activeFilters={chips.map((chip) => ({
            key: chip.key,
            label: chip.label,
            onRemove: () => removeChip(chip.key),
          }))}
          onClearFilters={onClearFilters}
        />
      ) : null}
    </div>
  );
}
