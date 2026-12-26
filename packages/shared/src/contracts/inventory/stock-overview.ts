import type { ListResponse } from '../../dto/pagination.dto';
import { StockBalanceCondition, StockLocationType } from '../../enums/inventory';

/**
 * Lectura agregada de existencias (MOD12). Las cantidades viajan como cadena decimal
 * con 2 posiciones; los conteos, como número. Ninguna de estas respuestas lleva costos.
 */

/**
 * Nivel por producto, siempre sobre el disponible de planeación de todas las ubicaciones:
 * `out` (≤ 0), `below-minimum` (< mínimo), `below-reorder` (< punto de reorden) y `ok`.
 */
export const STOCK_LEVELS = ['out', 'below-minimum', 'below-reorder', 'ok'] as const;
export type StockLevel = (typeof STOCK_LEVELS)[number];

export const STOCK_OVERVIEW_SORT_FIELDS = ['urgency', 'name', 'onHand'] as const;
export type StockOverviewSortField = (typeof STOCK_OVERVIEW_SORT_FIELDS)[number];

export type StockControlMode = 'SERIAL' | 'QUANTITY';

export type StockLocationGroup = 'warehouse' | 'custody' | 'other';

export const STOCK_LOCATION_GROUP_BY_TYPE: Record<StockLocationType, StockLocationGroup> = {
  [StockLocationType.MAIN_WAREHOUSE]: 'warehouse',
  [StockLocationType.OFFICE_STOCK]: 'warehouse',
  [StockLocationType.NODE_STOCK]: 'warehouse',
  [StockLocationType.MOBILE_TECHNICIAN]: 'custody',
  [StockLocationType.MOBILE_CREW]: 'custody',
  [StockLocationType.CUSTOMER_SITE]: 'other',
  [StockLocationType.QUARANTINE]: 'other',
  [StockLocationType.REPAIR]: 'other',
  [StockLocationType.SCRAP]: 'other',
  [StockLocationType.INTERNAL_CONSUMPTION]: 'other',
};

/**
 * Disponible de planeación por producto (ADR-055, enmienda 1.1): `existencia − reservado` solo
 * de los saldos utilizables. No lo son los de estas ubicaciones ni los de estas condiciones.
 * Es la única definición de la regla. Las validaciones de movimiento por saldo no la usan.
 */
export const PLANNING_UNUSABLE_LOCATION_TYPES: readonly StockLocationType[] = [
  StockLocationType.CUSTOMER_SITE,
  StockLocationType.QUARANTINE,
  StockLocationType.REPAIR,
  StockLocationType.SCRAP,
  StockLocationType.INTERNAL_CONSUMPTION,
];
export const PLANNING_UNUSABLE_CONDITIONS: readonly StockBalanceCondition[] = [
  StockBalanceCondition.DAMAGED,
];

/** Fila de `GET /inventory/stock-overview`. */
export interface StockOverviewRecord {
  id: string;
  sku: string;
  name: string;
  category: { id: string; name: string };
  controlMode: StockControlMode;
  unitOfMeasure: string;
  /**
   * Totales del producto en todas las ubicaciones, con o sin filtro.
   * `onHand = available + reserved + unavailable`.
   */
  onHand: string;
  reserved: string;
  /** Disponible de planeación: solo saldos utilizables. */
  available: string;
  /** `existencia − reservado` de lo que no se puede usar. */
  unavailable: string;
  /** Existencia en la selección (`stockLocationId` o `custody`); `null` sin filtro de ubicación. */
  locationOnHand: string | null;
  minimumStock: string;
  reorderPoint: string;
  /** Sin control de inventario (`inventoryControlled = false`) no se evalúa y es `ok`. */
  level: StockLevel;
  /**
   * `false`: se muestra porque tiene existencia y no entra en ningún conteo ni filtro de nivel.
   * La API lo envía siempre; opcional para no romper a los consumidores anteriores.
   */
  inventoryControlled?: boolean;
}

/**
 * Conteos con los filtros activos salvo `level`. `belowMinimum` incluye los productos sin
 * existencia; `all` = `belowMinimum` + `belowReorder` + `ok` + los productos sin control de
 * inventario que tienen existencia.
 */
export interface StockLevelCounts {
  all: number;
  belowMinimum: number;
  belowReorder: number;
  ok: number;
}

export interface StockOverviewResponse extends ListResponse<StockOverviewRecord> {
  levelCounts: StockLevelCounts;
}

export interface StockBreakdownLocation {
  id: string;
  code: string;
  name: string;
  type: StockLocationType;
  group: StockLocationGroup;
  responsibleRefId: string | null;
  onHand: string;
  reserved: string;
  /** Utilizable en esta ubicación; `available + unavailable` es lo que no está reservado. */
  available: string;
  unavailable: string;
}

/** `GET /inventory/stock-overview/:itemId/breakdown`. */
export interface StockBreakdownResponse {
  itemId: string;
  onHand: string;
  reserved: string;
  available: string;
  unavailable: string;
  locations: StockBreakdownLocation[];
}

/** Fila de `GET /inventory/custody/summary`: una bodega móvil activa con algo en su poder. */
export interface CustodySummaryRecord {
  locationId: string;
  name: string;
  type: StockLocationType.MOBILE_TECHNICIAN | StockLocationType.MOBILE_CREW;
  responsibleRefId: string | null;
  serializedUnits: number;
  /** Productos por cantidad con existencia. */
  quantityProducts: number;
  /**
   * Fecha ISO de entrada de lo más antiguo que sigue en la bodega, según los movimientos
   * (por cantidad: lo primero que entra es lo primero que sale). `null` si algo de lo que
   * tiene no se puede rastrear hasta un movimiento de entrada.
   */
  oldestSince: string | null;
}

export type CustodySummaryResponse = ListResponse<CustodySummaryRecord>;

/** Campo `stockIndicators` de `GET /inventory/dashboard`. */
export interface InventoryStockIndicators {
  /** Productos del catálogo que muestra Existencias (igual a `levelCounts.all`). */
  products: number;
  productsWithStock: number;
  /** Incluye los que no tienen existencia. */
  belowMinimum: number;
  outOfStock: number;
  serializedInWarehouses: number;
  serializedWithTechnicians: number;
}
