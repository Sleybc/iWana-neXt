import type { StockLocationStatus, StockLocationType } from '@iwana/shared';

export interface LocationListFilters {
  search: string;
  typeFilter: 'all' | StockLocationType;
  statusFilter: 'all' | StockLocationStatus;
  onlyWithStock: boolean;
}

export const EMPTY_LOCATION_LIST_FILTERS: LocationListFilters = {
  search: '',
  typeFilter: 'all',
  statusFilter: 'all',
  onlyWithStock: false,
};

export function hasActiveLocationListFilters(filters: LocationListFilters): boolean {
  return (
    filters.search.trim().length > 0 ||
    filters.typeFilter !== 'all' ||
    filters.statusFilter !== 'all' ||
    filters.onlyWithStock
  );
}

/** Query params de `GET /inventory/locations`. */
export function locationListFiltersToParams(filters: LocationListFilters): {
  search?: string;
  type?: StockLocationType;
  status?: StockLocationStatus;
  withStock?: boolean;
} {
  return {
    ...(filters.search.trim() ? { search: filters.search.trim() } : {}),
    ...(filters.typeFilter !== 'all' ? { type: filters.typeFilter } : {}),
    ...(filters.statusFilter !== 'all' ? { status: filters.statusFilter } : {}),
    ...(filters.onlyWithStock ? { withStock: true } : {}),
  };
}
