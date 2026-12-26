// apps/portal/src/components/inventory/inventory-costs.test-double.ts
// Permisos simulados para las pruebas de costos. El objeto es siempre el mismo; `setCanReadCosts`
// cambia su contenido. Trae también la lectura de compras para no restringir nombres de proveedor.
import { AccessPermissionKey } from '@iwana/shared';

const granted = new Set<AccessPermissionKey>();

export function setCanReadCosts(value: boolean): void {
  granted.add(AccessPermissionKey.INVENTORY_PURCHASING_READ);
  if (value) granted.add(AccessPermissionKey.INVENTORY_COSTS_READ);
  else granted.delete(AccessPermissionKey.INVENTORY_COSTS_READ);
}

setCanReadCosts(true);

const permissions = {
  status: 'ready' as const,
  effectivePermissions: granted,
  hasPermission: (key: AccessPermissionKey) => granted.has(key),
  hasAnyPermission: (keys: readonly AccessPermissionKey[]) => keys.some((key) => granted.has(key)),
  retry: () => undefined,
};

export const permissionsContextDouble = () => ({ usePermissions: () => permissions });
