import { StockBalanceCondition } from '@iwana/shared';
import type { StockBalanceRecord } from '@/lib/api-client';
import { parseTypedNumber } from './decimal-cents';

function toNumber(value: string | number | null | undefined): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }

  return parseDecimalAmount(value);
}

/**
 * Cantidad decimal desde texto del formulario o del contrato (fuente única
 * DRY S2.1: la usan el composer, el borrador y las utilidades de línea en vez
 * de repetir el parseo en cada archivo).
 */
export function parseDecimalAmount(value: string | null | undefined): number {
  if (value == null || value === '') {
    return 0;
  }

  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Disponible canónico de un saldo: existencia menos lo reservado. El backend rechaza salidas y traslados por encima del
 * disponible, así que la UI nunca debe ofrecer material ya comprometido.
 */
export function getAvailableQtyFromBalance(
  balance: Pick<StockBalanceRecord, 'quantityOnHand' | 'quantityReserved'>,
): number {
  return toNumber(balance.quantityOnHand) - toNumber(balance.quantityReserved);
}

export function isRequestedQtyExceedingAvailable(
  requestedQty: string | number,
  availableQty: number,
): boolean {
  const requested =
    typeof requestedQty === 'number' ? requestedQty : parseTypedNumber(requestedQty);
  if (!Number.isFinite(requested) || requested <= 0) {
    return false;
  }

  return requested > availableQty;
}
