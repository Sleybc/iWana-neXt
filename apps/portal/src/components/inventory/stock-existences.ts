import {
  SerializedAssetStatus,
  StockLocationType,
  STOCK_LOCATION_GROUP_BY_TYPE,
  STOCK_LEVELS,
  STOCK_OVERVIEW_SORT_FIELDS,
  type StockControlMode,
  type StockLevel,
  type StockLocationGroup,
  type StockOverviewSortField,
} from '@iwana/shared';
import type { StockOverviewParams } from '@/lib/api-client';
import type { TableSortState } from '@/lib/use-table-query-state';
import { formatInventoryQuantity } from './inventory-labels';

/** Estado de Existencias en la URL (ADR-065): `stock.search`, `stock.level`, `stock.view`… */
export const STOCK_NAMESPACE = 'stock';
export const STOCK_FILTER_KEYS = ['search', 'level', 'location', 'view'] as const;
/** Valor de `stock.location` para «Con técnicos»; los demás son el id de una bodega. */
export const STOCK_CUSTODY_LOCATION = 'custody';

export type StockView = 'existences' | 'kardex' | 'replenishment';

export function resolveStockView(value: string | undefined): StockView {
  return value === 'kardex' || value === 'replenishment' ? value : 'existences';
}

export type StockLevelFilter = Exclude<StockLevel, 'out'> | '';

/** «Bajo mínimo» incluye los productos sin disponible. */
export const STOCK_LEVEL_CHIPS = [
  { value: '', label: 'Todos', count: 'all' },
  { value: 'below-minimum', label: 'Bajo mínimo', count: 'belowMinimum' },
  { value: 'below-reorder', label: 'Por reponer', count: 'belowReorder' },
  { value: 'ok', label: 'Suficiente', count: 'ok' },
] as const;

export const STOCK_SORT_OPTIONS = [
  { value: '', label: 'Más urgentes primero' },
  { value: 'name:asc', label: 'Producto, A a Z' },
  { value: 'name:desc', label: 'Producto, Z a A' },
  { value: 'onHand:desc', label: 'Existencia, de mayor a menor' },
  { value: 'onHand:asc', label: 'Existencia, de menor a mayor' },
] as const;

export const STOCK_CONTROL_LABELS: Record<StockControlMode, { table: string; detail: string }> = {
  SERIAL: { table: 'Con serial', detail: 'Por serial' },
  QUANTITY: { table: 'Por cantidad', detail: 'Por cantidad' },
};

/** Estados de un equipo que sigue contando: ni vendido, consumido, dado de baja, perdido ni pedido. */
const GONE_ASSET_STATUSES: readonly SerializedAssetStatus[] = [
  SerializedAssetStatus.SOLD,
  SerializedAssetStatus.INTERNAL_CONSUMED,
  SerializedAssetStatus.WRITTEN_OFF,
  SerializedAssetStatus.LOST,
  SerializedAssetStatus.ORDERED,
];
export const STOCK_ASSET_STATUSES = Object.values(SerializedAssetStatus)
  .filter((status) => !GONE_ASSET_STATUSES.includes(status))
  .join(',');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEARCH_MAX_LENGTH = 160;

// La URL la puede escribir cualquiera: un valor desconocido daría 400, así que no viaja.
export function parseStockLevel(value: string | undefined): StockLevelFilter {
  return value !== 'out' && STOCK_LEVELS.includes(value as StockLevel)
    ? (value as StockLevelFilter)
    : '';
}

export function parseStockLocation(value: string | undefined): string {
  if (!value) return '';
  return value === STOCK_CUSTODY_LOCATION || UUID_PATTERN.test(value) ? value : '';
}

export function parseStockSort(sort: TableSortState | null): TableSortState | null {
  return sort && sort.by !== 'urgency' && STOCK_OVERVIEW_SORT_FIELDS.includes(sort.by as never)
    ? sort
    : null;
}

export function buildStockOverviewParams(state: {
  search?: string | undefined;
  level?: StockLevelFilter;
  location?: string;
  sort?: TableSortState | null;
  page: number;
  limit: number;
}): StockOverviewParams {
  const search = state.search?.trim().slice(0, SEARCH_MAX_LENGTH);
  return {
    ...(search ? { search } : {}),
    ...(state.level ? { level: state.level } : {}),
    ...(state.location === STOCK_CUSTODY_LOCATION ? { custody: true } : {}),
    ...(state.location && state.location !== STOCK_CUSTODY_LOCATION
      ? { stockLocationId: state.location }
      : {}),
    ...(state.sort
      ? { sortBy: state.sort.by as StockOverviewSortField, sortDir: state.sort.dir }
      : {}),
    page: state.page,
    limit: state.limit,
  };
}

/** Nombre visible de una ubicación: en custodia, el del técnico; si no se conoce, el de la bodega. */
export function stockLocationName(
  location: { name: string; group?: StockLocationGroup; responsibleRefId: string | null },
  userLabelById: Map<string, string> | undefined,
): string {
  if (location.group === 'other' || location.group === 'warehouse') return location.name;
  return (
    (location.responsibleRefId ? userLabelById?.get(location.responsibleRefId) : null) ??
    location.name
  );
}

export const quantityOf = (value: string | null | undefined): number =>
  Number.parseFloat(value ?? '0') || 0;

/** «18 disponibles»: la cifra siempre dice qué cuenta. */
export function formatAvailableStock(value: string | number): string {
  return `${formatInventoryQuantity(value)} ${Number(value) === 1 ? 'disponible' : 'disponibles'}`;
}

export function formatCommittedStock(value: string | number): string {
  return `${formatInventoryQuantity(value)} ${Number(value) === 1 ? 'comprometida' : 'comprometidas'}`;
}

export function formatUnavailableStock(value: string | number): string {
  return `${formatInventoryQuantity(value)} ${Number(value) === 1 ? 'no disponible' : 'no disponibles'}`;
}

/**
 * Lo que se puede mover: también lo que no cuenta como disponible (dañado, en reparación…), para
 * que un equipo reparado pueda volver a bodega (ADR-055, enmienda 1.1).
 */
export function movableQuantity(entry: { available: string; unavailable: string }): number {
  return quantityOf(entry.available) + quantityOf(entry.unavailable);
}

/** Origen de un traslado: bodegas, técnicos, reparación y cuarentena. Nunca el sitio del cliente. */
export function isTransferSourceType(type: StockLocationType): boolean {
  return (
    STOCK_LOCATION_GROUP_BY_TYPE[type] !== 'other' ||
    type === StockLocationType.REPAIR ||
    type === StockLocationType.QUARANTINE
  );
}
