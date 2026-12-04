import { AccessPermissionKey } from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { isRestrictedValue } from '@/components/scheduling/visit-request-field-access';

/** Texto de un nombre de proveedor que la API no entrega sin `inventory.purchasing.read` (ADR-120 B-19). */
export const SUPPLIER_NAME_RESTRICTED_LABEL = 'Restringido';
export const NO_SUPPLIER_LABEL = 'Sin proveedor';

/** Con permisos sin resolver (carga, degradado, conjunto vacío) no se declara restringido nada. */
export function useCanReadSupplierNames(): boolean {
  const { status, effectivePermissions, hasPermission } = usePermissions();
  const resolved = status === 'ready' && effectivePermissions.size > 0;
  return !resolved || hasPermission(AccessPermissionKey.INVENTORY_PURCHASING_READ);
}

/**
 * `hasSupplier` = la fila sí tiene un proveedor asociado (id o referencia). Con proveedor y sin
 * nombre: sin la clave es restringido (B-19); con la clave, el nombre no se pudo resolver.
 */
export function supplierNameLabel(
  name: string | null | undefined,
  hasSupplier: boolean,
  canRead: boolean,
): string {
  const trimmed = name?.trim();
  if (trimmed) return trimmed;
  if (!hasSupplier) return NO_SUPPLIER_LABEL;
  return isRestrictedValue(null, canRead)
    ? SUPPLIER_NAME_RESTRICTED_LABEL
    : 'Proveedor no identificado';
}
