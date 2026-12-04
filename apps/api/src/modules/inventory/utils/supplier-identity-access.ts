import { AccessPermissionKey, PartyType } from '@iwana/shared';
import type { SupplierPartySummary } from '../ports/supplier-party.port';

/**
 * B-19: el nombre de un proveedor persona natural es un dato personal con finalidad de compras.
 * Las superficies de existencias (`inventory.stock.read`) lo muestran solo a quien también tiene
 * `inventory.purchasing.read`; el de una organización no es dato personal y sale siempre.
 */
export function canReadNaturalSupplierIdentity(
  permissions: readonly AccessPermissionKey[] | undefined,
): boolean {
  return permissions?.includes(AccessPermissionKey.INVENTORY_PURCHASING_READ) === true;
}

/** Null si no hay tercero o si no es una organización (cierra ante duda) y quien consulta no puede leer su identidad. */
export function visibleSupplierName(
  summary: Pick<SupplierPartySummary, 'displayName' | 'partyType'> | null | undefined,
  canReadNatural: boolean,
): string | null {
  if (!summary) return null;
  return summary.partyType !== PartyType.ORGANIZATION && !canReadNatural
    ? null
    : summary.displayName;
}
