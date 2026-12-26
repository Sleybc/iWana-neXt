import { InventoryItemKind, InventoryTrackingMode } from '@iwana/shared';
import type { InventoryItemRecord } from '@/lib/api-client';

/** Los serializados no admiten ajuste manual; el operador debe usar retorno o baja. */
export function isStockAdjustableItem(
  item: Pick<InventoryItemRecord, 'trackingMode' | 'itemKind'>,
): boolean {
  return (
    item.trackingMode !== InventoryTrackingMode.SERIALIZED &&
    item.itemKind !== InventoryItemKind.SERIALIZED
  );
}
