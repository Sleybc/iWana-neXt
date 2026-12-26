/**
 * Lecturas agregadas de Existencias calculadas desde el estado simulado de cada prueba, con las
 * reglas del servidor (`stock-overview.service.ts`): universo, niveles, urgencia, custodia,
 * paginación y rechazo de parámetros desconocidos o inválidos (los vacíos se ignoran).
 */

import { createRequire } from 'node:module';

// La regla del disponible sale de su fuente, no se copia: `@iwana/shared` no se resuelve en runtime
// desde e2e/ y `packages/shared` es CommonJS (mismo cargador que `portal-dashboard-empresa.spec`).
const { PLANNING_UNUSABLE_CONDITIONS, PLANNING_UNUSABLE_LOCATION_TYPES } = createRequire(
  import.meta.url,
)(
  '../../../packages/shared/src/contracts/inventory/stock-overview',
) as typeof import('../../../packages/shared/src/contracts/inventory/stock-overview');

type Row = Record<string, unknown>;

export interface StockMockSource {
  catalogItems: Row[];
  balances: Row[];
  locations: Row[];
  serializedAssets: Row[];
}

const WAREHOUSE_TYPES = ['MAIN_WAREHOUSE', 'OFFICE_STOCK', 'NODE_STOCK'];
const CUSTODY_TYPES = ['MOBILE_TECHNICIAN', 'MOBILE_CREW'];
const GONE_STATUSES = ['SOLD', 'INTERNAL_CONSUMED', 'WRITTEN_OFF', 'LOST'];
const LEVELS = ['out', 'below-minimum', 'below-reorder', 'ok'];
const PAGE_PARAMS = ['page', 'limit'];
const PARAMS = [
  ...PAGE_PARAMS,
  'search',
  'level',
  'stockLocationId',
  'custody',
  'sortBy',
  'sortDir',
];
const SORT_FIELDS = ['urgency', 'name', 'onHand'];
/** Valores que el esquema de la API admite; lo que no está aquí es texto libre. */
const VALID: Record<string, (value: string) => boolean> = {
  level: (value) => LEVELS.includes(value),
  stockLocationId: (value) => UUID.test(value),
  custody: (value) => value === 'true' || value === 'false',
  sortBy: (value) => SORT_FIELDS.includes(value),
  sortDir: (value) => value === 'asc' || value === 'desc',
  search: (value) => value.trim().length <= 160,
  page: (value) => Number.isInteger(Number(value)) && Number(value) >= 1,
  limit: (value) => Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 100,
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const num = (value: unknown) => Number.parseFloat(String(value ?? '0')) || 0;
const qty = (value: number) => value.toFixed(2);
const sum = (rows: Row[], field: string) => rows.reduce((total, row) => total + num(row[field]), 0);
const groupOf = (type: unknown) =>
  WAREHOUSE_TYPES.includes(String(type))
    ? 'warehouse'
    : CUSTODY_TYPES.includes(String(type))
      ? 'custody'
      : 'other';

/** Cifras de unos saldos: `onHand = available + reserved + unavailable` (ADR-055, enmienda 1.1). */
function figures(source: StockMockSource, balances: Row[]) {
  const usable = balances.filter((balance) => {
    const location = source.locations.find((entry) => entry.id === balance.locationId);
    return (
      !(PLANNING_UNUSABLE_LOCATION_TYPES as string[]).includes(String(location?.type)) &&
      !(PLANNING_UNUSABLE_CONDITIONS as string[]).includes(String(balance.condition))
    );
  });
  const onHand = sum(balances, 'quantityOnHand');
  const reserved = sum(balances, 'quantityReserved');
  const available =
    sum(usable, 'quantityOnHand') - sum(usable, 'quantityReserved') - heldUnits(source, usable);
  return { onHand, reserved, available, unavailable: onHand - reserved - available };
}

/** Equipos en existencia que todavía no se pueden entregar. */
export const HELD_ASSET_STATUSES = ['IN_TESTING', 'IN_REPAIR'];

/** Lo que los equipos retenidos restan del disponible: nunca más que el disponible de su ubicación. */
function heldUnits(source: StockMockSource, usable: Row[]) {
  const keyOf = (itemId: unknown, locationId: unknown) => `${itemId}|${locationId}`;
  const free = new Map<string, number>();
  for (const balance of usable) {
    const key = keyOf(balance.itemId, balance.locationId);
    const own = num(balance.quantityOnHand) - num(balance.quantityReserved);
    free.set(key, (free.get(key) ?? 0) + own);
  }
  return [...free].reduce((total, [key, available]) => {
    const held = source.serializedAssets.filter(
      (asset) =>
        HELD_ASSET_STATUSES.includes(String(asset.currentStatus)) &&
        keyOf(asset.inventoryItemId, asset.currentLocationId) === key,
    ).length;
    return total + Math.max(0, Math.min(held, available));
  }, 0);
}

const formatted = (values: ReturnType<typeof figures>) => ({
  onHand: qty(values.onHand),
  reserved: qty(values.reserved),
  available: qty(values.available),
  unavailable: qty(values.unavailable),
});

const controlOf = (item: Row) =>
  ['SERIALIZED', 'FIXED_ASSET'].includes(String(item.trackingMode)) ? 'SERIAL' : 'QUANTITY';

/** Filtros de la petición sin los vacíos, o el 400 que daría la API. */
function parseQuery(url: URL, allowed: string[]) {
  const params = new URLSearchParams();
  for (const [key, value] of url.searchParams) {
    if (!allowed.includes(key) || (value !== '' && !VALID[key]!(value))) {
      return { status: 400, body: { message: `Parámetro no válido: ${key}` } };
    }
    if (value !== '') params.set(key, value);
  }
  return {
    params,
    page: Number(params.get('page') ?? '1'),
    limit: Number(params.get('limit') ?? '20'),
  };
}

function pageMeta(
  total: number,
  page: number,
  limit: number,
  sort: { by: string; dir: string } | null = null,
) {
  return {
    total,
    totalIsEstimate: false,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
    hasMore: page * limit < total,
    nextCursor: null,
    mode: 'page',
    capabilities: { randomAccess: true, sortableFields: sort ? SORT_FIELDS : [] },
    sort,
  };
}

function products(source: StockMockSource, selectedLocationIds: Set<string> | null) {
  return source.catalogItems.flatMap((item) => {
    const balances = source.balances.filter((balance) => balance.itemId === item.id);
    const totals = figures(source, balances);
    const { onHand, available } = totals;
    const listed = (item.status === 'ACTIVE' && item.itemKind !== 'SERVICE') || onHand > 0;
    if (!listed) return [];

    const level =
      available <= 0
        ? 'out'
        : available < num(item.minimumStock)
          ? 'below-minimum'
          : available < num(item.reorderPoint)
            ? 'below-reorder'
            : 'ok';
    const selected = selectedLocationIds
      ? sum(
          balances.filter((balance) => selectedLocationIds.has(String(balance.locationId))),
          'quantityOnHand',
        )
      : onHand;
    const threshold = num(item.reorderPoint) || num(item.minimumStock);

    return [
      {
        row: {
          id: String(item.id),
          sku: String(item.sku),
          name: String(item.name),
          category: { id: String(item.categoryId), name: String(item.categoryName) },
          controlMode: controlOf(item),
          unitOfMeasure: String(item.unitOfMeasure),
          ...formatted(totals),
          locationOnHand: selectedLocationIds ? qty(selected) : null,
          minimumStock: qty(num(item.minimumStock)),
          reorderPoint: qty(num(item.reorderPoint)),
          level,
        },
        selected,
        urgency: threshold ? available / threshold : available <= 0 ? 0 : Number.MAX_SAFE_INTEGER,
      },
    ];
  });
}

const matchesLevel = (level: string, filter: string | null) =>
  !filter || (filter === 'below-minimum' ? level === 'out' || level === filter : level === filter);

function heldAssets(source: StockMockSource, types: string[]) {
  const ids = new Set(
    source.locations.filter((l) => types.includes(String(l.type))).map((l) => String(l.id)),
  );
  return source.serializedAssets.filter(
    (asset) =>
      ids.has(String(asset.currentLocationId)) &&
      !GONE_STATUSES.includes(String(asset.currentStatus)),
  );
}

export function stockIndicators(source: StockMockSource) {
  const all = products(source, null);
  return {
    products: all.length,
    productsWithStock: all.filter((entry) => num(entry.row.onHand) > 0).length,
    belowMinimum: all.filter((entry) => matchesLevel(entry.row.level, 'below-minimum')).length,
    outOfStock: all.filter((entry) => entry.row.level === 'out').length,
    serializedInWarehouses: heldAssets(source, WAREHOUSE_TYPES).length,
    serializedWithTechnicians: heldAssets(source, CUSTODY_TYPES).length,
  };
}

function overview(source: StockMockSource, url: URL) {
  const query = parseQuery(url, PARAMS);
  if (!('params' in query)) return query;
  const { params, page, limit } = query;

  const locationId = params.get('stockLocationId');
  const custody = params.get('custody') === 'true';
  const selection =
    locationId || custody
      ? new Set(
          source.locations
            .filter(
              (location) =>
                (!locationId || location.id === locationId) &&
                (!custody || CUSTODY_TYPES.includes(String(location.type))),
            )
            .map((location) => String(location.id)),
        )
      : null;
  const search = params.get('search')?.toLowerCase() ?? '';
  const filtered = products(source, selection).filter(({ row, selected }) => {
    if (selection && selected <= 0) return false;
    if (!search) return true;
    const serials = source.serializedAssets
      .filter((asset) => asset.inventoryItemId === row.id)
      .map((asset) => String(asset.serialNumber));
    return [row.name, row.sku, row.category.name, ...serials].some((value) =>
      value.toLowerCase().includes(search),
    );
  });
  const level = params.get('level');
  const sortBy = params.get('sortBy') ?? 'urgency';
  const sortDir = params.get('sortDir') ?? 'asc';
  const direction = sortDir === 'desc' ? -1 : 1;
  const sorted = filtered
    .filter(({ row }) => matchesLevel(row.level, level))
    .sort((a, b) => {
      const primary =
        sortBy === 'name'
          ? a.row.name.localeCompare(b.row.name)
          : sortBy === 'onHand'
            ? a.selected - b.selected
            : a.urgency - b.urgency;
      return primary * direction || a.row.name.localeCompare(b.row.name);
    });
  const count = (filter: string) =>
    filtered.filter(({ row }) => matchesLevel(row.level, filter)).length;

  return {
    status: 200,
    body: {
      data: sorted.slice((page - 1) * limit, page * limit).map(({ row }) => row),
      meta: pageMeta(sorted.length, page, limit, { by: sortBy, dir: sortDir }),
      levelCounts: {
        all: filtered.length,
        belowMinimum: count('below-minimum'),
        belowReorder: count('below-reorder'),
        ok: count('ok'),
      },
    },
  };
}

function breakdown(source: StockMockSource, itemId: string) {
  const balances = source.balances.filter((balance) => balance.itemId === itemId);
  const totals = (rows: Row[]) => formatted(figures(source, rows));

  return {
    status: 200,
    body: {
      itemId,
      ...totals(balances),
      locations: source.locations
        .map((location) => ({
          location,
          rows: balances.filter((balance) => balance.locationId === location.id),
        }))
        .filter(({ rows }) => sum(rows, 'quantityOnHand') || sum(rows, 'quantityReserved'))
        .map(({ location, rows }) => ({
          id: location.id,
          code: location.code,
          name: location.name,
          type: location.type,
          group: groupOf(location.type),
          responsibleRefId: location.responsibleRefId ?? null,
          ...totals(rows),
        }))
        .sort((a, b) => String(a.name).localeCompare(String(b.name))),
    },
  };
}

function custodySummary(source: StockMockSource, url: URL) {
  const query = parseQuery(url, PAGE_PARAMS);
  if (!('params' in query)) return query;
  const { page, limit } = query;
  const serialItems = new Set(
    source.catalogItems.filter((item) => controlOf(item) === 'SERIAL').map((item) => item.id),
  );
  const rows = source.locations
    .filter(
      (location) => location.status === 'ACTIVE' && CUSTODY_TYPES.includes(String(location.type)),
    )
    .map((location) => {
      const assets = heldAssets(source, CUSTODY_TYPES).filter(
        (asset) => asset.currentLocationId === location.id,
      );
      const bulk = source.balances.filter(
        (balance) =>
          balance.locationId === location.id &&
          num(balance.quantityOnHand) > 0 &&
          !serialItems.has(balance.itemId),
      );
      // La API la saca de los movimientos; aquí basta el alta más antigua de lo que tiene.
      const [oldestSince = null] = [...assets, ...bulk]
        .flatMap((row) => (row.createdAt ? [String(row.createdAt)] : []))
        .sort();
      return {
        locationId: location.id,
        name: location.name,
        type: location.type,
        responsibleRefId: location.responsibleRefId ?? null,
        serializedUnits: assets.length,
        quantityProducts: new Set(bulk.map((balance) => balance.itemId)).size,
        oldestSince,
      };
    })
    .filter((entry) => entry.serializedUnits + entry.quantityProducts > 0)
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));

  return {
    status: 200,
    body: {
      data: rows.slice((page - 1) * limit, page * limit),
      meta: pageMeta(rows.length, page, limit),
    },
  };
}

/** Respuesta de una lectura de existencias, o `null` si la ruta es de otra cosa. */
export function stockReadResponse(
  url: URL,
  source: StockMockSource,
): { status: number; body: unknown } | null {
  if (url.pathname.endsWith('/inventory/stock-overview')) return overview(source, url);
  const item = url.pathname.match(/\/inventory\/stock-overview\/([^/]+)\/breakdown$/);
  if (item) return breakdown(source, item[1]!);
  if (url.pathname.endsWith('/inventory/custody/summary')) return custodySummary(source, url);
  return null;
}
