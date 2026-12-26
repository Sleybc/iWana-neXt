'use client';

import { inventoryApi, type InventoryItemRecord } from '@/lib/api-client';
import { isSerializedTrackingMode } from './stock-issue-line-utils';
import { useStockQuery } from './use-stock-query';
import { parseTypedNumber } from './decimal-cents';

/** `unknown`: sin producto o sin su detalle todavía; decide la API. */
export type SerialControl = 'required' | 'none' | 'unknown';

/** Si el producto elegido exige serial. La respuesta de un producto anterior no cuenta. */
export function useSerialControl(itemId: string): SerialControl {
  const item = useStockQuery<InventoryItemRecord | null>(
    () => (itemId ? inventoryApi.getItem(itemId) : Promise.resolve(null)),
    itemId,
  );

  if (!itemId || item.data?.id !== itemId) return 'unknown';
  return isSerializedTrackingMode(item.data.trackingMode) ? 'required' : 'none';
}

/** Lo que viaja de serial y cantidad según el control del producto. */
export function serialValues(control: SerialControl, serialNumber: string, quantity: string) {
  return {
    serialNumber: control === 'none' ? null : serialNumber.trim() || null,
    quantity: control === 'required' ? 1 : parseTypedNumber(quantity),
  };
}

/** Un equipo elegido para un producto o una bodega no sirve al cambiarlos por otros. */
export function keepUnlessReplaced(previous: string, next: string | null, value: string): string {
  return previous && previous !== next ? '' : value;
}
