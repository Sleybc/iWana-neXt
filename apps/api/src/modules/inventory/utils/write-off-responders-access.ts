import { AccessPermissionKey } from '@iwana/shared';

/** Quiénes integran una unidad móvil son datos de personal (ADR-123 D8). */
export const canReadResponders = (
  permissions: readonly AccessPermissionKey[] | undefined,
): boolean =>
  permissions?.some(
    (key) =>
      key === AccessPermissionKey.INVENTORY_MOBILE_UNITS_MANAGE ||
      key === AccessPermissionKey.INVENTORY_STOCK_ADJUST,
  ) === true;
