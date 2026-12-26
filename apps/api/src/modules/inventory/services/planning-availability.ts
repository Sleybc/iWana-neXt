import type { EntityManager } from 'typeorm';
import {
  PLANNING_UNUSABLE_CONDITIONS,
  PLANNING_UNUSABLE_LOCATION_TYPES,
  SerializedAssetStatus,
  StockBalanceCondition,
} from '@iwana/shared';

/** Literales SQL de enums del código (nunca entrada del usuario). */
export function sqlList(values: readonly string[]): string {
  return values.map((value) => `'${value}'`).join(', ');
}

/** Equipos en existencia que todavía no se pueden entregar. */
export const PLANNING_HELD_ASSET_STATUSES: readonly SerializedAssetStatus[] = [
  SerializedAssetStatus.IN_TESTING,
  SerializedAssetStatus.IN_REPAIR,
];

/** Condiciones que cuentan como disponible; de ellas salen los equipos retenidos. */
export function usableConditionSql(balance: string): string {
  return `${balance}.condition NOT IN (${sqlList(PLANNING_UNUSABLE_CONDITIONS)})`;
}

/** Equipos retenidos, sobre el alias de `serialized_assets`. */
export function heldAssetSql(asset: string): string {
  return `${asset}.current_status IN (${sqlList(PLANNING_HELD_ASSET_STATUSES)})`;
}

/** Tope del descuento: lo utilizable que haya del producto en la ubicación. */
export function heldDeductionSql(units: string, usable: string): string {
  return `LEAST(COALESCE(${units}, 0), GREATEST(${usable}, 0))`;
}

/**
 * Saldo por producto y ubicación con su disponible de planeación (ADR-055, enmienda 1.1 y punto 9):
 * única definición para todos sus consumidores. No cuenta lo que está en una ubicación no
 * utilizable, lo dañado ni los equipos en pruebas o en reparación; estos se descuentan hasta lo utilizable
 * del producto en la ubicación. `tenant` es un parámetro o una columna y `onlyItems` acota los
 * productos; ambos salen del código, nunca del usuario.
 */
export function planningStockSql(
  tenant: string,
  onlyItems: (column: string) => string = () => 'TRUE',
): string {
  return `
    SELECT s.item_id, s.location_id, s.on_hand, s.reserved,
           s.usable - ${heldDeductionSql('t.units', 's.usable')} AS available
      FROM (
        SELECT b.item_id, b.location_id,
               SUM(b.quantity_on_hand) AS on_hand,
               SUM(b.quantity_reserved) AS reserved,
               COALESCE(SUM(b.quantity_on_hand - b.quantity_reserved) FILTER (
                 WHERE l.type NOT IN (${sqlList(PLANNING_UNUSABLE_LOCATION_TYPES)})
                   AND ${usableConditionSql('b')}
               ), 0) AS usable
          FROM stock_balances b
          JOIN stock_locations l ON l.tenant_id = b.tenant_id AND l.id = b.location_id
         WHERE b.tenant_id = ${tenant} AND ${onlyItems('b.item_id')}
         GROUP BY b.item_id, b.location_id
      ) s
      LEFT JOIN (
        SELECT a.inventory_item_id, a.current_location_id, COUNT(*) AS units
          FROM serialized_assets a
         WHERE a.tenant_id = ${tenant}
           AND ${heldAssetSql('a')}
           AND ${onlyItems('a.inventory_item_id')}
         GROUP BY a.inventory_item_id, a.current_location_id
      ) t ON t.inventory_item_id = s.item_id AND t.current_location_id = s.location_id`;
}

/** Disponible de planeación por producto; sin `itemIds`, el de todos los del tenant. */
export async function loadPlanningAvailability(
  manager: EntityManager,
  tenantId: string,
  itemIds?: string[],
): Promise<Map<string, number>> {
  const rows: Array<{ itemId: string; available: string }> = await manager.query(
    `SELECT p.item_id AS "itemId", SUM(p.available)::text AS "available"
       FROM (${planningStockSql('$1', (column) =>
         itemIds ? `${column} = ANY($2::uuid[])` : 'TRUE',
       )}) p
      GROUP BY p.item_id`,
    itemIds ? [tenantId, itemIds] : [tenantId],
  );
  return new Map(rows.map((row) => [row.itemId, Number(row.available)]));
}

/**
 * El mismo descuento y tope sobre los saldos de un producto en una ubicación, cuando se muestran
 * por lote y condición: cada equipo sale de su lote y lo que no se pueda atribuir, de lo nuevo
 * antes que de lo reacondicionado. Reduce `available` en las filas y devuelve lo descontado.
 */
export function deductHeldUnits(
  lots: Array<{ lotId: string; condition: StockBalanceCondition; available: number }>,
  conditions: Array<{ condition: StockBalanceCondition; available: number }>,
  held: Array<{ lotId: string | null; units: number }>,
): number {
  const usable = [StockBalanceCondition.NEW, StockBalanceCondition.REFURBISHED].filter(
    (condition) => !PLANNING_UNUSABLE_CONDITIONS.includes(condition),
  );
  const take = (row: { available: number } | undefined, units: number) => {
    const taken = Math.min(units, Math.max(row?.available ?? 0, 0));
    if (row && taken > 0) {
      row.available = Math.round((row.available - taken) * 100) / 100;
    }
    return taken;
  };
  const conditionRow = (condition: StockBalanceCondition) =>
    conditions.find((row) => row.condition === condition);

  let deducted = 0;
  let pending = 0;
  for (const { lotId, units } of held) {
    let left = units;
    for (const condition of usable) {
      const lot = lots.find((row) => row.lotId === lotId && row.condition === condition);
      const taken = take(lot, left);
      deducted += take(conditionRow(condition), taken);
      left -= taken;
    }
    pending += left;
  }
  for (const condition of usable) {
    const taken = take(conditionRow(condition), pending);
    deducted += taken;
    pending -= taken;
  }
  // Ningún lote ofrece más de lo que queda en su condición.
  for (const lot of lots) {
    take(lot, lot.available - Math.max(conditionRow(lot.condition)?.available ?? 0, 0));
  }
  return deducted;
}
