'use client';

import { Button, ListToolbar, Select, TableResultsStrip } from '@iwana/ui';
import { StockIssueStatus, StockIssueType } from '@iwana/shared';
import { getStockIssueStatusLabel, getStockIssueTypeLabel } from './inventory-labels';
import { hasActiveIssueFilters, type StockIssueFilters } from './issue-filters';

interface StockIssueFilterChip {
  key: keyof StockIssueFilters;
  label: string;
}

interface StockIssuesToolbarProps {
  filters: StockIssueFilters;
  resultCount: number;
  totalCount: number;
  isRefreshing?: boolean;
  hideResultsLabel?: boolean;
  onFiltersChange: (filters: StockIssueFilters) => void;
  onRefresh: () => void;
  onClearFilters: () => void;
}

const TYPE_OPTIONS = [
  { value: '', label: 'Todos los tipos' },
  ...Object.values(StockIssueType).map((value) => ({
    value,
    label: getStockIssueTypeLabel(value),
  })),
];

const STATUS_OPTIONS = [
  { value: '', label: 'Todos los estados' },
  ...Object.values(StockIssueStatus).map((value) => ({
    value,
    label: getStockIssueStatusLabel(value),
  })),
];

function buildFilterChips(filters: StockIssueFilters): StockIssueFilterChip[] {
  const chips: StockIssueFilterChip[] = [];

  if (filters.type) {
    chips.push({ key: 'type', label: getStockIssueTypeLabel(filters.type) });
  }
  if (filters.status) {
    chips.push({ key: 'status', label: getStockIssueStatusLabel(filters.status) });
  }
  if (filters.search?.trim()) {
    chips.push({ key: 'search', label: `Búsqueda: ${filters.search.trim()}` });
  }

  return chips;
}

export function StockIssuesToolbar({
  filters,
  resultCount,
  totalCount,
  isRefreshing = false,
  hideResultsLabel = false,
  onFiltersChange,
  onRefresh,
  onClearFilters,
}: StockIssuesToolbarProps) {
  const chips = buildFilterChips(filters);
  const hasFilters = hasActiveIssueFilters(filters);
  const resultsLabel =
    totalCount === 0 && !hasFilters
      ? '0 salidas'
      : resultCount === 0
        ? 'Sin resultados con estos filtros'
        : `${resultCount} salida${resultCount === 1 ? '' : 's'}${resultCount !== totalCount ? ` de ${totalCount}` : ''}`;

  function removeChip(key: keyof StockIssueFilters) {
    const next = { ...filters };
    delete next[key];
    onFiltersChange(next);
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
        <Button type="button" variant="secondary" disabled={isRefreshing} onClick={onRefresh}>
          {isRefreshing ? 'Actualizando…' : 'Actualizar'}
        </Button>
      </div>

      <ListToolbar
        search={{
          label: 'Buscar',
          placeholder: 'Ubicación o referencia…',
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

      <div className="grid gap-3 md:grid-cols-2">
        <Select
          id="issue-filter-type"
          label="Tipo de salida"
          value={filters.type ?? ''}
          onChange={(event) => {
            const next = { ...filters };
            next.type = (event.target.value as StockIssueType) || undefined;
            if (!next.type) delete next.type;
            onFiltersChange(next);
          }}
          options={TYPE_OPTIONS}
        />
        <Select
          id="issue-filter-status"
          label="Estado"
          value={filters.status ?? ''}
          onChange={(event) => {
            const next = { ...filters };
            next.status = (event.target.value as StockIssueStatus) || undefined;
            if (!next.status) delete next.status;
            onFiltersChange(next);
          }}
          options={STATUS_OPTIONS}
        />
      </div>

      {chips.length > 0 ? (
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
