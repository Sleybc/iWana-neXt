import {
  InventoryTrackingMode,
  areInventoryUnitsDimensionallyCompatible,
  convertPurchaseQuantityToBase,
  convertPurchaseUnitCostToBase,
  formatUomEquivalence,
  getInventoryBaseUnitCostScale,
} from '@iwana/shared';
import type { InventoryItemRecord } from '@/lib/api-client';
import { roundHalfUpToCents } from './quote-tax-calc';

// Seriales y equivalencias de compra a unidad base: la misma regla al recibir una orden
// y en la compra de mostrador.

/**
 * El backend solo exige seriales para items con unidad trazable
 * (SERIALIZED | FIXED_ASSET, un serial por unidad base); en consumibles el
 * dato se ignora por completo, así que el formulario no lo pide.
 */
export function isSerialTrackedItem(item: InventoryItemRecord | undefined): boolean {
  return (
    item?.trackingMode === InventoryTrackingMode.SERIALIZED ||
    item?.trackingMode === InventoryTrackingMode.FIXED_ASSET
  );
}

/** Seriales no vacíos que escribió el operador (separados por coma). */
export function countSerials(value: string): number {
  return value
    .split(',')
    .map((serial) => serial.trim())
    .filter(Boolean).length;
}

/**
 * Seriales esperados para la cantidad a recibir (paridad con el backend):
 * un serial por unidad BASE — con unidad de compra distinta se convierte con
 * el mismo criterio de `resolveLineEquivalence` (2 cajas × 100 = 200
 * seriales). null = no aplica o no es computable (el backend valida igual).
 */
export function resolveExpectedSerialCount(
  items: InventoryItemRecord[],
  itemId: string,
  purchaseQuantity: number,
): number | null {
  if (!(purchaseQuantity > 0)) {
    return null;
  }

  const item = items.find((entry) => entry.id === itemId);
  if (!item || !isSerialTrackedItem(item)) {
    return null;
  }

  const purchaseCode = item.purchaseUnitOfMeasure?.trim() || null;
  const baseCode = item.unitOfMeasure?.trim() || null;
  const factor = item.purchaseToBaseUomFactor == null ? NaN : Number(item.purchaseToBaseUomFactor);

  if (!purchaseCode || !baseCode || purchaseCode === baseCode) {
    return Number.isInteger(purchaseQuantity) ? purchaseQuantity : null;
  }

  if (!areInventoryUnitsDimensionallyCompatible(baseCode, purchaseCode)) {
    return null;
  }

  if (!Number.isFinite(factor) || factor <= 0) {
    return null;
  }

  const baseQuantity = convertPurchaseQuantityToBase(purchaseQuantity, factor);
  return Number.isInteger(baseQuantity) && baseQuantity > 0 ? baseQuantity : null;
}

/**
 * Equivalencia compra → base para mostrar ANTES de confirmar (ADR-085 D3 ·
 * F5b, CA-F5B-10). Guía visual: la conversión autoritativa ocurre en el
 * backend; si el backend rechaza (dimensión o factor), su mensaje en español
 * llega por `error` y se muestra en la alerta existente.
 */
export function resolveLineEquivalence(
  items: InventoryItemRecord[],
  itemId: string,
  purchaseQuantity: number,
): string | null {
  if (!(purchaseQuantity > 0)) {
    return null;
  }

  const item = items.find((entry) => entry.id === itemId);
  const purchaseCode = item?.purchaseUnitOfMeasure?.trim() || null;
  const baseCode = item?.unitOfMeasure?.trim() || null;
  const factor = item?.purchaseToBaseUomFactor == null ? NaN : Number(item.purchaseToBaseUomFactor);

  if (!purchaseCode || !baseCode || purchaseCode === baseCode) {
    return null;
  }

  // Misma guarda dimensional que el resolutor del backend: ante un maestro
  // legacy dimensionalmente inválido (p. ej. litro → metro con factor) no se
  // muestra una equivalencia que la recepción rechazará (regresión M-4).
  if (!areInventoryUnitsDimensionallyCompatible(baseCode, purchaseCode)) {
    return null;
  }

  if (!Number.isFinite(factor) || factor <= 0) {
    return null;
  }

  const baseQuantity = convertPurchaseQuantityToBase(purchaseQuantity, factor);
  return formatUomEquivalence(purchaseQuantity, purchaseCode, baseQuantity, baseCode);
}

/**
 * Subtotal de una línea como lo calcula el servidor: cantidad y costo por unidad base,
 * cada serial como un movimiento de una unidad. Solo para la vista previa.
 */
export function estimateLineSubtotal(
  item: InventoryItemRecord | undefined,
  quantity: number,
  unitCost: number,
): number {
  const purchaseCode = item?.purchaseUnitOfMeasure?.trim() || null;
  const baseCode = item?.unitOfMeasure?.trim() || null;
  const factor = Number(item?.purchaseToBaseUomFactor);
  const converts =
    purchaseCode !== null && baseCode !== null && purchaseCode !== baseCode && factor > 0;
  const baseQuantity = converts ? convertPurchaseQuantityToBase(quantity, factor) : quantity;
  const baseCost = converts
    ? convertPurchaseUnitCostToBase(
        unitCost,
        factor,
        getInventoryBaseUnitCostScale(baseCode, purchaseCode),
      )
    : unitCost;

  return isSerialTrackedItem(item)
    ? roundHalfUpToCents(baseQuantity * roundHalfUpToCents(baseCost))
    : roundHalfUpToCents(baseQuantity * baseCost);
}
