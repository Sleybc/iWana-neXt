import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import { TenantContext, runInTenantSchema } from '@iwana/db';
import {
  InventoryItemKind,
  InventoryItemStatus,
  InventoryTrackingMode,
  STOCK_LOCATION_GROUP_BY_TYPE,
  STOCK_OVERVIEW_SORT_FIELDS,
  StockLocationStatus,
  StockLocationType,
  type CustodySummaryRecord,
  type CustodySummaryResponse,
  type InventoryStockIndicators,
  type StockBreakdownLocation,
  type StockBreakdownResponse,
  type StockLevel,
  type StockLocationGroup,
  type StockOverviewRecord,
  type StockOverviewResponse,
  type StockOverviewSortField,
} from '@iwana/shared';
import type { ListCustodySummaryQuery, ListStockOverviewQuery } from '../dto/stock-overview.dto';
import { buildPageMeta, clampPage, escapePickerLikePattern } from '../../../common/pagination';
import { planningStockSql, sqlList, stockProductSql } from './planning-availability';
import { ASSET_TERMINAL_STATUSES } from './stock-issue-serial.constants';

type SqlRunner = Pick<EntityManager, 'query'>;

function typesInGroup(group: StockLocationGroup): StockLocationType[] {
  return Object.values(StockLocationType).filter(
    (type) => STOCK_LOCATION_GROUP_BY_TYPE[type] === group,
  );
}

export const SERIAL_TRACKING = sqlList([
  InventoryTrackingMode.SERIALIZED,
  InventoryTrackingMode.FIXED_ASSET,
]);
const MOBILE_TYPES = sqlList(typesInGroup('custody'));
const WAREHOUSE_TYPES = sqlList(typesInGroup('warehouse'));
/** Un equipo en estos estados ya no está en poder de nadie. */
export const GONE_ASSET_STATUSES = sqlList(ASSET_TERMINAL_STATUSES);
/** Los pares reversado/reverso se anulan: no cuentan como entrada. */
const LIVE_MOVEMENT = 'NOT m.is_reversal AND m.reversed_by_movement_id IS NULL';

/**
 * Definición única de existencia y nivel por producto, compartida por el listado y los
 * indicadores. `$1` es el tenant. Universo: productos activos con control de inventario que no
 * sean servicios, más cualquier otro que tenga existencia. El nivel sale del disponible de
 * planeación (`available`) y es `NULL` sin control de inventario: así no entra en ningún conteo ni
 * filtro. Lo no utilizable va aparte en `unavailable`.
 */
function productCte(selection = 'TRUE'): string {
  return `
    WITH balance AS (
      SELECT b.item_id,
             SUM(b.on_hand) AS on_hand,
             SUM(b.reserved) AS reserved,
             SUM(b.available) AS available,
             COALESCE(SUM(b.on_hand) FILTER (WHERE ${selection}), 0) AS selected_on_hand
        FROM (${planningStockSql('$1')}) b
        JOIN stock_locations l ON l.tenant_id = $1 AND l.id = b.location_id
       GROUP BY b.item_id
    ),
    totals AS (
      SELECT i.id, i.sku, i.name, i.category_id, c.name AS category_name,
             CASE WHEN i.tracking_mode IN (${SERIAL_TRACKING}) THEN 'SERIAL' ELSE 'QUANTITY' END
               AS control_mode,
             i.unit_of_measure, i.minimum_stock, i.reorder_point, i.inventory_controlled,
             COALESCE(b.on_hand, 0) AS on_hand,
             COALESCE(b.reserved, 0) AS reserved,
             COALESCE(b.available, 0) AS available,
             COALESCE(b.on_hand - b.reserved - b.available, 0) AS unavailable,
             COALESCE(b.selected_on_hand, 0) AS selected_on_hand
        FROM inventory_items i
        JOIN inventory_categories c ON c.tenant_id = $1 AND c.id = i.category_id
        LEFT JOIN balance b ON b.item_id = i.id
       WHERE i.tenant_id = $1
         AND ${stockProductSql('i', 'b.on_hand')}
    ),
    product AS (
      SELECT t.*,
             CASE
               WHEN NOT t.inventory_controlled THEN NULL
               WHEN t.available <= 0 THEN 'out'
               WHEN t.available < t.minimum_stock THEN 'below-minimum'
               WHEN t.available < t.reorder_point THEN 'below-reorder'
               ELSE 'ok'
             END AS level
        FROM totals t
    )`;
}

const LEVEL_FILTER: Record<StockLevel, string> = {
  out: "p.level = 'out'",
  'below-minimum': "p.level IN ('out', 'below-minimum')",
  'below-reorder': "p.level = 'below-reorder'",
  ok: "p.level = 'ok'",
};

/**
 * Urgencia = disponible ÷ punto de reorden. Sin punto de reorden se divide por el mínimo;
 * sin ninguno, lo que no tiene disponible vale 0 y lo demás queda al final (al principio en
 * orden descendente).
 */
const URGENCY = `COALESCE(
  p.available / COALESCE(NULLIF(p.reorder_point, 0), NULLIF(p.minimum_stock, 0)),
  CASE WHEN p.available <= 0 THEN 0 END
)`;

/** Sin control de inventario no hay urgencia: al final en los dos sentidos. */
const BY_URGENCY = `p.inventory_controlled DESC, ${URGENCY}`;

/** Lista cerrada de órdenes; `selected_on_hand` es la existencia que muestra la pantalla. */
const ORDER_BY: Record<StockOverviewSortField, Record<'asc' | 'desc', string>> = {
  urgency: { asc: `${BY_URGENCY} ASC NULLS LAST`, desc: `${BY_URGENCY} DESC NULLS FIRST` },
  name: { asc: 'LOWER(p.name) ASC', desc: 'LOWER(p.name) DESC' },
  onHand: { asc: 'p.selected_on_hand ASC', desc: 'p.selected_on_hand DESC' },
};

interface OverviewRow {
  id: string;
  sku: string;
  name: string;
  categoryId: string;
  categoryName: string;
  controlMode: StockOverviewRecord['controlMode'];
  unitOfMeasure: string;
  onHand: string;
  reserved: string;
  available: string;
  unavailable: string;
  selectedOnHand: string;
  minimumStock: string;
  reorderPoint: string;
  level: StockLevel | null;
  inventoryControlled: boolean;
}

interface CustodyRow {
  locationId: string;
  name: string;
  type: CustodySummaryRecord['type'];
  responsibleRefId: string | null;
  serializedUnits: number;
  quantityProducts: number;
}

/** Cifras de los indicadores del tablero, sobre la misma definición de nivel del listado. */
export async function loadStockIndicators(
  db: SqlRunner,
  tenantId: string,
): Promise<InventoryStockIndicators> {
  const [products] = await db.query(
    `${productCte()}
     SELECT COUNT(*)::int AS "products",
            COUNT(*) FILTER (WHERE p.on_hand > 0)::int AS "productsWithStock",
            COUNT(*) FILTER (WHERE ${LEVEL_FILTER['below-minimum']})::int AS "belowMinimum",
            COUNT(*) FILTER (WHERE ${LEVEL_FILTER.out})::int AS "outOfStock"
       FROM product p`,
    [tenantId],
  );
  const [serialized] = await db.query(
    `SELECT COUNT(*) FILTER (WHERE l.type IN (${WAREHOUSE_TYPES}))::int AS "serializedInWarehouses",
            COUNT(*) FILTER (WHERE l.type IN (${MOBILE_TYPES}))::int AS "serializedWithTechnicians"
       FROM serialized_assets a
       JOIN stock_locations l ON l.tenant_id = $1 AND l.id = a.current_location_id
      WHERE a.tenant_id = $1 AND a.current_status NOT IN (${GONE_ASSET_STATUSES})`,
    [tenantId],
  );
  return { ...products, ...serialized };
}

/**
 * Fecha de lo más antiguo que sigue en cada bodega, a partir de movimientos reales. Equipos:
 * el evento que los dejó allí. Cantidades: lo primero que entra es lo primero que sale, así que
 * se recorren las entradas de la más reciente a la más antigua hasta cubrir la existencia.
 * Si algo no se puede rastrear, la bodega queda sin fecha.
 */
async function loadOldestSince(
  db: SqlRunner,
  tenantId: string,
  locationIds: string[],
): Promise<Map<string, string>> {
  if (locationIds.length === 0) {
    return new Map();
  }

  const rows: Array<{ locationId: string; oldestSince: Date | null }> = await db.query(
    `WITH serial AS (
       SELECT a.current_location_id AS location_id, entry.entered_at
         FROM serialized_assets a
         LEFT JOIN LATERAL (
           SELECT MIN(e.created_at) AS entered_at
             FROM asset_lifecycle_events e
             JOIN stock_movements m
               ON m.tenant_id = $1 AND m.id = e.stock_movement_id AND ${LIVE_MOVEMENT}
            WHERE e.tenant_id = $1
              AND e.serialized_asset_id = a.id
              AND e.location_id = a.current_location_id
              AND e.created_at > COALESCE((
                SELECT MAX(e2.created_at)
                  FROM asset_lifecycle_events e2
                  JOIN stock_movements m
                    ON m.tenant_id = $1 AND m.id = e2.stock_movement_id AND ${LIVE_MOVEMENT}
                 WHERE e2.tenant_id = $1
                   AND e2.serialized_asset_id = a.id
                   AND e2.location_id IS DISTINCT FROM a.current_location_id
              ), '-infinity')
         ) entry ON TRUE
        WHERE a.tenant_id = $1
          AND a.current_location_id = ANY($2::uuid[])
          AND a.current_status NOT IN (${GONE_ASSET_STATUSES})
     ),
     held AS (
       SELECT b.location_id, b.item_id, SUM(b.quantity_on_hand) AS on_hand
         FROM stock_balances b
         JOIN inventory_items i
           ON i.tenant_id = $1 AND i.id = b.item_id AND i.tracking_mode NOT IN (${SERIAL_TRACKING})
        WHERE b.tenant_id = $1 AND b.location_id = ANY($2::uuid[])
        GROUP BY b.location_id, b.item_id
       HAVING SUM(b.quantity_on_hand) > 0
     ),
     inbound AS (
       SELECT ml.location_id, ml.item_id, m.id AS movement_id, m.created_at AS entered_at,
              SUM(ml.quantity) AS quantity
         FROM stock_movement_lines ml
         JOIN stock_movements m ON m.tenant_id = $1 AND m.id = ml.movement_id AND ${LIVE_MOVEMENT}
        WHERE ml.tenant_id = $1 AND ml.location_id = ANY($2::uuid[])
        GROUP BY ml.location_id, ml.item_id, m.id
       HAVING SUM(ml.quantity) > 0
     ),
     running AS (
       SELECT inbound.*,
              SUM(quantity) OVER (
                PARTITION BY location_id, item_id ORDER BY entered_at DESC, movement_id DESC
              ) AS covered
         FROM inbound
     ),
     bulk AS (
       SELECT h.location_id, MAX(r.entered_at) AS entered_at
         FROM held h
         LEFT JOIN running r
           ON r.location_id = h.location_id AND r.item_id = h.item_id AND r.covered >= h.on_hand
        GROUP BY h.location_id, h.item_id
     )
     SELECT location_id AS "locationId",
            CASE WHEN bool_and(entered_at IS NOT NULL) THEN MIN(entered_at) END AS "oldestSince"
       FROM (SELECT * FROM serial UNION ALL SELECT * FROM bulk) held_since
      GROUP BY location_id`,
    [tenantId, locationIds],
  );

  return new Map(
    rows.flatMap((row) =>
      row.oldestSince ? [[row.locationId, row.oldestSince.toISOString()] as const] : [],
    ),
  );
}

/** Lecturas agregadas de Existencias y custodia (MOD12). Solo lectura y sin costos. */
@Injectable()
export class StockOverviewService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async list(query: ListStockOverviewQuery): Promise<StockOverviewResponse> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const { page, limit } = clampPage(query.page, query.limit);
    const params: unknown[] = [tenantId];
    const bind = (value: unknown) => `$${params.push(value)}`;

    const selection: string[] = [];
    if (query.stockLocationId) {
      selection.push(`b.location_id = ${bind(query.stockLocationId)}`);
    }
    if (query.custody) {
      selection.push(`l.type IN (${MOBILE_TYPES})`);
    }

    const filters: string[] = ['TRUE'];
    if (selection.length > 0) {
      filters.push('p.selected_on_hand > 0');
    }
    if (query.search) {
      const term = bind(`%${escapePickerLikePattern(query.search)}%`);
      filters.push(`(p.name ILIKE ${term} OR p.sku ILIKE ${term} OR p.category_name ILIKE ${term}
        OR p.id IN (
          SELECT a.inventory_item_id FROM serialized_assets a
           WHERE a.tenant_id = $1 AND a.normalized_serial_number ILIKE ${term}
        ))`);
    }

    const cte = productCte(selection.join(' AND ') || 'TRUE');
    const where = filters.join(' AND ');

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const [counts] = await qr.manager.query(
        `${cte}
         SELECT COUNT(*)::int AS "all",
                COUNT(*) FILTER (WHERE ${LEVEL_FILTER['below-minimum']})::int AS "belowMinimum",
                COUNT(*) FILTER (WHERE ${LEVEL_FILTER['below-reorder']})::int AS "belowReorder",
                COUNT(*) FILTER (WHERE ${LEVEL_FILTER.ok})::int AS "ok",
                COUNT(*) FILTER (WHERE ${LEVEL_FILTER.out})::int AS "out"
           FROM product p
          WHERE ${where}`,
        params,
      );
      const total: number = {
        out: counts.out,
        'below-minimum': counts.belowMinimum,
        'below-reorder': counts.belowReorder,
        ok: counts.ok,
        all: counts.all,
      }[query.level ?? 'all'];

      const levelWhere = query.level ? ` AND ${LEVEL_FILTER[query.level]}` : '';
      const rows: OverviewRow[] = await qr.manager.query(
        `${cte}
         SELECT p.id, p.sku, p.name,
                p.category_id AS "categoryId", p.category_name AS "categoryName",
                p.control_mode AS "controlMode", p.unit_of_measure AS "unitOfMeasure",
                p.on_hand::numeric(20, 2)::text AS "onHand",
                p.reserved::numeric(20, 2)::text AS "reserved",
                p.available::numeric(20, 2)::text AS "available",
                p.unavailable::numeric(20, 2)::text AS "unavailable",
                p.selected_on_hand::numeric(20, 2)::text AS "selectedOnHand",
                p.minimum_stock::text AS "minimumStock",
                p.reorder_point::text AS "reorderPoint",
                p.level, p.inventory_controlled AS "inventoryControlled"
           FROM product p
          WHERE ${where}${levelWhere}
          ORDER BY ${ORDER_BY[query.sortBy][query.sortDir]}, LOWER(p.name), p.id
          LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
        params,
      );

      return {
        data: rows.map(({ categoryId, categoryName, selectedOnHand, ...row }) => ({
          ...row,
          level: row.level ?? 'ok',
          category: { id: categoryId, name: categoryName },
          locationOnHand: selection.length > 0 ? selectedOnHand : null,
        })),
        meta: buildPageMeta({
          total,
          page,
          limit,
          sortableFields: [...STOCK_OVERVIEW_SORT_FIELDS],
          sortBy: query.sortBy,
          sortDir: query.sortDir,
        }),
        levelCounts: {
          all: counts.all,
          belowMinimum: counts.belowMinimum,
          belowReorder: counts.belowReorder,
          ok: counts.ok,
        },
      };
    });
  }

  async getBreakdown(itemId: string): Promise<StockBreakdownResponse> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const found = await qr.manager.query(
        'SELECT 1 FROM inventory_items WHERE tenant_id = $1 AND id = $2',
        [tenantId, itemId],
      );
      if (found.length === 0) {
        throw new NotFoundException('El producto no existe.');
      }

      const rows: Array<
        Omit<StockBreakdownLocation, 'group'> & {
          totalOnHand: string;
          totalReserved: string;
          totalAvailable: string;
          totalUnavailable: string;
        }
      > = await qr.manager.query(
        `WITH location_stock AS (
           SELECT p.location_id, p.on_hand, p.reserved, p.available
             FROM (${planningStockSql('$1', (column) => `${column} = $2`)}) p
            WHERE p.on_hand <> 0 OR p.reserved <> 0
         )
         SELECT l.id, l.code, l.name, l.type, l.responsible_ref_id AS "responsibleRefId",
                s.on_hand::numeric(20, 2)::text AS "onHand",
                s.reserved::numeric(20, 2)::text AS "reserved",
                s.available::numeric(20, 2)::text AS "available",
                (s.on_hand - s.reserved - s.available)::numeric(20, 2)::text AS "unavailable",
                SUM(s.on_hand) OVER ()::numeric(20, 2)::text AS "totalOnHand",
                SUM(s.reserved) OVER ()::numeric(20, 2)::text AS "totalReserved",
                SUM(s.available) OVER ()::numeric(20, 2)::text AS "totalAvailable",
                SUM(s.on_hand - s.reserved - s.available) OVER ()::numeric(20, 2)::text
                  AS "totalUnavailable"
           FROM location_stock s
           JOIN stock_locations l ON l.tenant_id = $1 AND l.id = s.location_id
          ORDER BY l.name, l.id`,
        [tenantId, itemId],
      );

      return {
        itemId,
        onHand: rows[0]?.totalOnHand ?? '0.00',
        reserved: rows[0]?.totalReserved ?? '0.00',
        available: rows[0]?.totalAvailable ?? '0.00',
        unavailable: rows[0]?.totalUnavailable ?? '0.00',
        locations: rows.map(
          ({ totalOnHand, totalReserved, totalAvailable, totalUnavailable, ...row }) => ({
            ...row,
            group: STOCK_LOCATION_GROUP_BY_TYPE[row.type],
          }),
        ),
      };
    });
  }

  async getCustodySummary(query: ListCustodySummaryQuery): Promise<CustodySummaryResponse> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const { page, limit } = clampPage(query.page, query.limit);
    const cte = `
      WITH serial AS (
        SELECT a.current_location_id AS location_id, COUNT(*)::int AS units
          FROM serialized_assets a
         WHERE a.tenant_id = $1 AND a.current_status NOT IN (${GONE_ASSET_STATUSES})
         GROUP BY a.current_location_id
      ),
      held AS (
        SELECT b.location_id, b.item_id
          FROM stock_balances b
          JOIN inventory_items i
            ON i.tenant_id = $1 AND i.id = b.item_id AND i.tracking_mode NOT IN (${SERIAL_TRACKING})
         WHERE b.tenant_id = $1
         GROUP BY b.location_id, b.item_id
        HAVING SUM(b.quantity_on_hand) > 0
      ),
      bulk AS (
        SELECT location_id, COUNT(*)::int AS products FROM held GROUP BY location_id
      ),
      custody AS (
        SELECT l.id, l.name, l.type, l.responsible_ref_id,
               COALESCE(s.units, 0) AS units, COALESCE(k.products, 0) AS products
          FROM stock_locations l
          LEFT JOIN serial s ON s.location_id = l.id
          LEFT JOIN bulk k ON k.location_id = l.id
         WHERE l.tenant_id = $1
           AND l.status = '${StockLocationStatus.ACTIVE}'
           AND l.type IN (${MOBILE_TYPES})
           AND (s.units > 0 OR k.products > 0)
      )`;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const [{ total }] = await qr.manager.query(
        `${cte} SELECT COUNT(*)::int AS total FROM custody`,
        [tenantId],
      );
      const rows: CustodyRow[] = await qr.manager.query(
        `${cte}
         SELECT id AS "locationId", name, type, responsible_ref_id AS "responsibleRefId",
                units AS "serializedUnits", products AS "quantityProducts"
           FROM custody
          ORDER BY LOWER(name), id
          LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
        [tenantId],
      );
      const oldest = await loadOldestSince(
        qr.manager,
        tenantId,
        rows.map((row) => row.locationId),
      );

      return {
        data: rows.map((row) => ({ ...row, oldestSince: oldest.get(row.locationId) ?? null })),
        meta: buildPageMeta({ total, page, limit }),
      };
    });
  }
}
