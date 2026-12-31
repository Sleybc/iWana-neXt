import { EntityManager, In } from 'typeorm';
import { SerializedAsset } from '@iwana/db';
import { StockBalanceCondition, StockLocationType } from '@iwana/shared';
import { buildInventoryItemCostingLockKey } from './inventory-costing.service';
import { acquireTransactionAdvisoryLock } from './inventory-postgres.util';
import { buildStockBalanceLocationLockKey } from './stock-balance.service';

export interface MovementLockTarget {
  itemId?: string | null | undefined;
  serializedAssetId?: string | null | undefined;
  normalizedSerialNumber?: string | null | undefined;
  locationIds: Array<string | null | undefined>;
  condition?: StockBalanceCondition | null | undefined;
}

/**
 * Las unidades móviles van antes que costos, saldos y equipos (ADR-123 D12): así un movimiento no
 * se cruza con un cambio de la unidad, que toma esta misma fila.
 */
export async function lockMobileUnitsWithManager(
  manager: EntityManager,
  tenantId: string,
  locationIds: ReadonlyArray<string | null | undefined>,
): Promise<void> {
  const ids = [...new Set(locationIds)].filter(Boolean);
  if (ids.length === 0) return;
  await manager.query(
    `SELECT id FROM stock_locations
      WHERE tenant_id = $1 AND id = ANY($2::uuid[])
        AND type IN ('${StockLocationType.MOBILE_TECHNICIAN}', '${StockLocationType.MOBILE_CREW}')
      ORDER BY id FOR UPDATE`,
    [tenantId, ids],
  );
}

/** Después de las unidades y en orden fijo (ADR-123 D12): nadie cambia de unidad por dos vías. */
export async function lockMobileUnitPeopleWithManager(
  manager: EntityManager,
  tenantId: string,
  userIds: readonly string[],
): Promise<void> {
  for (const id of [...new Set(userIds)].sort()) {
    await acquireTransactionAdvisoryLock(manager, `mobile-unit-person:${tenantId}:${id}`);
  }
}

/**
 * Antes de validar un movimiento: primero las unidades móviles, después los saldos que toca (el
 * mismo lock que toma cada delta) y las filas de sus equipos, cada grupo en orden fijo. Así dos
 * operaciones sobre el mismo equipo se atienden una tras otra y la segunda valida lo que dejó la
 * primera.
 */
export async function lockMovementTargetsWithManager(
  manager: EntityManager,
  tenantId: string,
  targets: MovementLockTarget[],
): Promise<void> {
  await lockMobileUnitsWithManager(
    manager,
    tenantId,
    targets.flatMap(({ locationIds }) => locationIds),
  );

  const balanceKeys = new Set<string>();
  const assetIds = new Set<string>();

  for (const target of targets) {
    const { serializedAssetId, normalizedSerialNumber } = target;
    const asset =
      serializedAssetId || normalizedSerialNumber
        ? await manager.findOne(SerializedAsset, {
            where: serializedAssetId
              ? { tenantId, id: serializedAssetId }
              : { tenantId, normalizedSerialNumber: normalizedSerialNumber! },
          })
        : null;
    if (asset) {
      assetIds.add(asset.id);
    }

    const itemId = target.itemId ?? asset?.inventoryItemId;
    for (const locationId of target.locationIds) {
      if (itemId && locationId) {
        balanceKeys.add(
          buildStockBalanceLocationLockKey({
            tenantId,
            itemId,
            locationId,
            condition: target.condition ?? StockBalanceCondition.NEW,
          }),
        );
      }
    }
  }

  for (const key of [...balanceKeys].sort()) {
    await acquireTransactionAdvisoryLock(manager, key);
  }

  if (assetIds.size > 0) {
    await manager.find(SerializedAsset, {
      where: { tenantId, id: In([...assetIds]) },
      order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });
  }
}

/**
 * Antes del primer cambio de una entrada de compra: la unidad que la recibe, el costo de cada
 * producto y después sus saldos, cada grupo en orden fijo. El cierre de conteo toma los saldos en
 * ese mismo orden.
 */
export async function lockPurchaseEntryWithManager(
  manager: EntityManager,
  tenantId: string,
  locationId: string,
  lines: Array<{ itemId: string; condition?: StockBalanceCondition }>,
): Promise<void> {
  await lockMobileUnitsWithManager(manager, tenantId, [locationId]);
  for (const itemId of [...new Set(lines.map((line) => line.itemId))].sort()) {
    await acquireTransactionAdvisoryLock(
      manager,
      buildInventoryItemCostingLockKey(tenantId, itemId),
    );
  }
  await lockMovementTargetsWithManager(
    manager,
    tenantId,
    lines.map(({ itemId, condition }) => ({ itemId, condition, locationIds: [locationId] })),
  );
}
