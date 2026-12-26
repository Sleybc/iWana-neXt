/**
 * Costos de inventario en la lectura del historial (PRD MOD12, adenda 2026-12-25). Se filtra al leer
 * para cubrir también los registros antiguos; lo guardado no cambia.
 */
import { AccessPermissionKey } from '@iwana/shared';
import { canReadInventoryCosts } from '../access-control/inventory-cost-access';

type Fields = Record<string, unknown>;

interface AuditValues {
  oldValue: Fields | null;
  newValue: Fields | null;
  changedFields: string[] | null;
}

/** Producto, líneas de movimiento y totales de una compra de mostrador. */
const INVENTORY_COSTS = new Set([
  'baseCost',
  'standardCost',
  'lastPurchaseCost',
  'averageCost',
  'unitCost',
  'baseAmount',
  'taxAmount',
  'payableAmount',
]);

/** Cotizaciones, adjudicaciones y órdenes. */
const PURCHASE_PRICES = new Set([
  'amount',
  'shippingCost',
  'payableAmount',
  'unitCost',
  'lineAmount',
  'baseAmount',
  'taxAmount',
]);

const isAverageCost = (item: unknown): boolean =>
  (item as Fields | null)?.['valueSource'] === 'COSTO_PROMEDIO';

type IsHidden = (key: string, owner: Fields) => boolean;

/**
 * Qué se oculta en cada `entityType` que escribe el interceptor; ninguno más lleva estos costos, y
 * otros módulos usan los mismos nombres para sus precios.
 */
const HIDDEN_WITHOUT_COSTS: Record<string, (canReadPurchasing: boolean) => IsHidden> = {
  Inventory: () => (key) => INVENTORY_COSTS.has(key),
  // La recepción devuelve líneas de movimiento (`movementId`): su costo ya es de inventario.
  Purchasing: (canReadPurchasing) => (key, owner) =>
    PURCHASE_PRICES.has(key) && (!canReadPurchasing || 'movementId' in owner),
  // Desglose de instalación de la factura anulada: `realValue` suma los costos y los revelaría.
  BillingDocuments: () => (key, owner) =>
    key === 'realValue'
      ? Array.isArray(owner['items']) && owner['items'].some(isAverageCost)
      : (key === 'unitReferenceValue' || key === 'referenceValue') && isAverageCost(owner),
};

function omitHidden(value: unknown, isHidden: IsHidden): unknown {
  if (Array.isArray(value)) return value.map((item) => omitHidden(item, isHidden));
  if (value === null || typeof value !== 'object') return value;
  const owner = value as Fields;
  return Object.fromEntries(
    Object.entries(owner)
      .filter(([key]) => !isHidden(key, owner))
      .map(([key, item]) => [key, omitHidden(item, isHidden)]),
  );
}

/** Los valores de una entrada sin los costos que `permissions` no deja ver: se omiten, no van en 0. */
export function hideInventoryCosts(
  entityType: string,
  values: AuditValues,
  permissions: readonly string[] | undefined,
): AuditValues {
  const rule = HIDDEN_WITHOUT_COSTS[entityType];
  if (!rule || canReadInventoryCosts(permissions)) return values;
  const isHidden = rule(
    permissions?.includes(AccessPermissionKey.INVENTORY_PURCHASING_READ) === true,
  );
  return {
    oldValue: omitHidden(values.oldValue, isHidden) as Fields | null,
    newValue: omitHidden(values.newValue, isHidden) as Fields | null,
    changedFields: values.changedFields?.filter((name) => !isHidden(name, {})) ?? null,
  };
}
