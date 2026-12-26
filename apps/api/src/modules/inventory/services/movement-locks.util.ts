import { EntityManager, In } from 'typeorm';
import { SerializedAsset } from '@iwana/db';
import { StockBalanceCondition } from '@iwana/shared';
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
 * Antes de validar un movimiento: primero los saldos que toca (el mismo lock que toma cada delta)
 * y después las filas de sus equipos, cada grupo en orden fijo. Así dos operaciones sobre el mismo
 * equipo se atienden una tras otra y la segunda valida lo que dejó la primera.
 */
export async function lockMovementTargetsWithManager(
  manager: EntityManager,
  tenantId: string,
  targets: MovementLockTarget[],
): Promise<void> {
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
