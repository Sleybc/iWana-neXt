import { AccessPermissionKey, PartyType } from '@iwana/shared';
import { canReadNaturalSupplierIdentity, visibleSupplierName } from './supplier-identity-access';

describe('supplier-identity-access (B-19)', () => {
  it('solo inventory.purchasing.read levanta la restricción', () => {
    expect(canReadNaturalSupplierIdentity([AccessPermissionKey.INVENTORY_PURCHASING_READ])).toBe(
      true,
    );
    expect(canReadNaturalSupplierIdentity([AccessPermissionKey.INVENTORY_STOCK_READ])).toBe(false);
    expect(canReadNaturalSupplierIdentity(undefined)).toBe(false);
  });

  it('oculta el nombre de una persona natural sin la clave y conserva el de una organización', () => {
    const natural = { displayName: 'Persona Prueba', partyType: PartyType.NATURAL };
    const organization = { displayName: 'Proveedor SAS', partyType: PartyType.ORGANIZATION };
    expect(visibleSupplierName(natural, false)).toBeNull();
    expect(visibleSupplierName(natural, true)).toBe('Persona Prueba');
    expect(visibleSupplierName(organization, false)).toBe('Proveedor SAS');
    // Sin partyType cierra: no se asume que sea una organización.
    expect(visibleSupplierName({ displayName: 'Sin tipo' }, false)).toBeNull();
    expect(visibleSupplierName(null, true)).toBeNull();
  });
});
