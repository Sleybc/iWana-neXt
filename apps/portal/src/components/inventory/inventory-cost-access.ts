// apps/portal/src/components/inventory/inventory-cost-access.ts
import { AccessPermissionKey } from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';

/**
 * Sin `inventory.costs.read` no se muestra ni se envía ningún costo (PRD MOD12, adenda 2026-12-25).
 * Cierra ante la duda: sin permisos resueltos no hay costos. Los precios de compra no dependen de esto.
 */
export function useCanReadInventoryCosts(): boolean {
  return usePermissions().hasPermission(AccessPermissionKey.INVENTORY_COSTS_READ);
}
