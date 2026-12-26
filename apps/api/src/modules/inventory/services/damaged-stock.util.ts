import { BadRequestException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { SerializedAsset } from '@iwana/db';
import { PLANNING_UNUSABLE_CONDITIONS, type StockBalanceCondition } from '@iwana/shared';
import { PLANNING_HELD_ASSET_STATUSES, sqlList, usableConditionSql } from './planning-availability';

/** Lo dañado no se entrega hasta repararse (ADR-055). Termina la frase «El equipo X …». */
export const DAMAGED_ASSET_MESSAGE = 'está dañado: envíalo a reparación o solicita su baja.';
const DAMAGED_MATERIAL_MESSAGE =
  'Este material está dañado: pásalo a reacondicionado o solicita su baja antes de entregarlo.';

export const isUnusableCondition = (condition?: StockBalanceCondition | null): boolean =>
  condition != null && PLANNING_UNUSABLE_CONDITIONS.includes(condition);

export function assertDeliverableMaterial(condition?: StockBalanceCondition | null): void {
  if (isUnusableCondition(condition)) {
    throw new BadRequestException(DAMAGED_MATERIAL_MESSAGE);
  }
}

/**
 * Existencia, dañada o utilizable, donde puede estar el equipo (su ubicación; su lote o sin lote)
 * que no lleva otro equipo de condición conocida. Lo que está en pruebas o en reparación sin
 * condición guardada entró por una devolución, como utilizable.
 */
function unidentifiedUnitsSql(asset: string, tenant: string, kind: 'damaged' | 'usable'): string {
  const usable = kind === 'usable';
  const owned = usable
    ? `(${usableConditionSql('other')} OR (other.condition IS NULL
         AND other.current_status IN (${sqlList(PLANNING_HELD_ASSET_STATUSES)})))`
    : `NOT (${usableConditionSql('other')})`;
  return `(
    (SELECT COALESCE(SUM(stock.quantity_on_hand), 0)
       FROM stock_balances stock
      WHERE stock.tenant_id = ${tenant}
        AND stock.item_id = ${asset}.inventory_item_id
        AND stock.location_id = ${asset}.current_location_id
        AND (${asset}.lot_id IS NULL OR stock.lot_id IS NULL OR stock.lot_id = ${asset}.lot_id)
        AND ${usable ? '' : 'NOT '}(${usableConditionSql('stock')}))
    - (SELECT COUNT(*)
         FROM serialized_assets other
        WHERE other.tenant_id = ${tenant}
          AND other.inventory_item_id = ${asset}.inventory_item_id
          AND other.current_location_id = ${asset}.current_location_id
          AND other.id <> ${asset}.id
          AND (${asset}.lot_id IS NULL OR other.lot_id IS NULL OR other.lot_id = ${asset}.lot_id)
          AND ${owned})
  )`;
}

/**
 * Equipo dañado, sobre el alias de `serialized_assets`; `tenant` es un parámetro. Sin condición
 * guardada manda el saldo: es dañado si donde está queda alguna unidad dañada sin identificar y
 * ninguna utilizable. Si quedan de las dos no se bloquea: el saldo utilizable limita cuántos salen
 * y el último ya no pasa.
 */
export function damagedAssetSql(asset: string, tenant: string): string {
  return `(CASE WHEN ${asset}.condition IS NOT NULL
    THEN NOT (${usableConditionSql(asset)})
    ELSE ${unidentifiedUnitsSql(asset, tenant, 'damaged')} >= 1
     AND ${unidentifiedUnitsSql(asset, tenant, 'usable')} < 1 END)`;
}

/** Ids de los equipos dañados; solo consulta por los que no guardan su condición. */
export async function findDamagedAssets(
  manager: EntityManager,
  tenantId: string,
  assets: Array<Pick<SerializedAsset, 'id' | 'condition'>>,
): Promise<Set<string>> {
  const damaged = new Set(
    assets.filter((asset) => isUnusableCondition(asset.condition)).map((asset) => asset.id),
  );
  const unknown = assets.filter((asset) => asset.condition === null).map((asset) => asset.id);
  if (unknown.length > 0) {
    const rows: Array<{ id: string }> = await manager.query(
      `SELECT a.id FROM serialized_assets a
        WHERE a.tenant_id = $1 AND a.id = ANY($2::uuid[]) AND ${damagedAssetSql('a', '$1')}`,
      [tenantId, unknown],
    );
    rows.forEach((row) => damaged.add(row.id));
  }
  return damaged;
}

/** Sin condición guardada: queda una unidad dañada sin identificar que puede ser este equipo. */
export async function mayBeDamagedAsset(
  manager: EntityManager,
  tenantId: string,
  assetId: string,
): Promise<boolean> {
  const rows: unknown[] = await manager.query(
    `SELECT 1 FROM serialized_assets a
      WHERE a.tenant_id = $1 AND a.id = $2 AND a.condition IS NULL
        AND ${unidentifiedUnitsSql('a', '$1', 'damaged')} >= 1`,
    [tenantId, assetId],
  );
  return rows.length > 0;
}
