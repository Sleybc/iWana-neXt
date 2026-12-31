import type { MobileUnitContentLine } from '@iwana/shared';
import { parseTypedNumber, typedNumberError } from '../decimal-cents';
import { quantityText } from './mobile-unit-utils';

/** Lo contado vale mientras la línea siga diciendo lo mismo. */
export type Counts = Record<string, { expected: string; value: string }>;

export const lineName = (line: MobileUnitContentLine) =>
  line.isVehicle ? `${line.itemName} (vehículo)` : line.itemName;

export function countError(line: MobileUnitContentLine, value: string): string | undefined {
  if (!value || line.serializedAssetId) return undefined;
  return (
    typedNumberError(value) ??
    (parseTypedNumber(value) > Number(line.quantity)
      ? `No puede ser más de lo que figura (${quantityText(line.quantity, line.unitOfMeasure)}).`
      : undefined)
  );
}

export function missingText(line: MobileUnitContentLine, value: string): string | null {
  if (line.serializedAssetId) {
    return value === 'missing' ? `${lineName(line)} · ${line.serialNumber}` : null;
  }
  const missing = Number(line.quantity) - parseTypedNumber(value);
  return value && !countError(line, value) && missing > 0
    ? `${line.itemName} · ${quantityText(missing.toFixed(2), line.unitOfMeasure)}`
    : null;
}
