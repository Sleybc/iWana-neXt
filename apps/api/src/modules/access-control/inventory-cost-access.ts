import { AccessPermissionKey } from '@iwana/shared';

/**
 * Único punto que decide quién ve costos de inventario (PRD MOD12, adenda 2026-12-25). Vive aquí
 * porque lo aplican inventario, auditoría y facturación. Cierra ante duda: sin permisos resueltos
 * (rol de sede, otra audiencia) no hay costos. No cubre los precios de compra, que siguen con
 * `inventory.purchasing.read`, ni los cálculos internos.
 */
export function canReadInventoryCosts(permissions: readonly string[] | undefined): boolean {
  return permissions?.includes(AccessPermissionKey.INVENTORY_COSTS_READ) === true;
}
