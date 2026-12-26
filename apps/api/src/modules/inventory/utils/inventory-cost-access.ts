import { ForbiddenException } from '@nestjs/common';

export { canReadInventoryCosts } from '../../access-control/inventory-cost-access';

const ITEM_COST_FIELDS = ['baseCost', 'standardCost', 'lastPurchaseCost', 'averageCost'] as const;

/** El costo, o `null` si quien consulta no puede verlo; nunca un cero. */
export function visibleCost<T>(cost: T, canReadCosts: boolean): T | null {
  return canReadCosts ? cost : null;
}

/** Copia del movimiento sin costos: el original lo comparten los eventos y el costeo. */
export function withVisibleLineCosts<
  L extends { unitCost: string | null },
  T extends { lines: L[] },
>(result: T, canReadCosts: boolean): T {
  return canReadCosts
    ? result
    : { ...result, lines: result.lines.map((line) => ({ ...line, unitCost: null })) };
}

/** Rechaza escribir costos del producto sin poder verlos; omitirlos es válido. */
export function assertCanWriteItemCosts(
  input: Partial<Record<(typeof ITEM_COST_FIELDS)[number], unknown>>,
  canReadCosts: boolean,
): void {
  if (canReadCosts || ITEM_COST_FIELDS.every((field) => input[field] === undefined)) return;
  throw new ForbiddenException({
    code: 'INVENTORY_COSTS_FORBIDDEN',
    message:
      'No tienes permiso para registrar costos de inventario. Guarda el producto sin los campos de costo.',
  });
}
