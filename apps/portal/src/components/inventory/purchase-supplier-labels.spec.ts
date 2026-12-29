import type { PurchaseRequestDetailRecord } from '@/lib/api-client';
import {
  collectPurchaseDetailSupplierIds,
  resolveMissingSupplierLabels,
  restrictedSupplierName,
  supplierOptionName,
  fetchSupplierSummary,
  seedSupplierLabelsFromDetail,
} from './purchase-supplier-labels';

jest.mock('@/lib/api-client', () => ({
  purchasingApi: {
    getProviderSummary: jest.fn(async (partyRefId: string) =>
      partyRefId.startsWith('blocked')
        ? { displayName: 'Datos bloqueados', privacyRestricted: true }
        : { displayName: `Nombre de ${partyRefId}` },
    ),
    getSupplier: jest.fn(async (partyRefId: string) => {
      if (partyRefId === 'blocked-sin-perfil') throw new Error('404');
      return { supplierCode: 'PROV-002' };
    }),
  },
}));

describe('purchase-supplier-labels', () => {
  it('recolecta IDs de órdenes, cotizaciones, awards e invitaciones', () => {
    const detail = {
      orders: [{ partyRefId: 'p-order' }],
      quotes: [{ partyRefId: 'p-quote' }],
      awards: [{ awardedPartyRefId: 'p-award' }],
      rfq: {
        invitations: [{ partyRefId: 'p-invite', displayName: 'Invitado SA' }],
      },
    } as unknown as PurchaseRequestDetailRecord;

    expect(collectPurchaseDetailSupplierIds(detail).sort()).toEqual(
      ['p-award', 'p-invite', 'p-order', 'p-quote'].sort(),
    );
    expect(seedSupplierLabelsFromDetail(detail)).toEqual({ 'p-invite': 'Invitado SA' });
  });

  it('resuelve solo IDs faltantes vía getProviderSummary', async () => {
    const resolved = await resolveMissingSupplierLabels(['known', 'missing'], {
      known: 'Ya conocido',
    });

    expect(resolved).toEqual({ missing: 'Nombre de missing' });
    expect(resolved).not.toHaveProperty('known');
  });
});

describe('proveedores con datos bloqueados', () => {
  it('nombra por el código de su perfil a quien llega sin ronda', async () => {
    await expect(resolveMissingSupplierLabels(['blocked-a', 'p-1'], {})).resolves.toEqual({
      'blocked-a': 'Datos bloqueados (PROV-002)',
      'p-1': 'Nombre de p-1',
    });
    // Una respuesta posterior sin código no le cambia el nombre.
    expect(restrictedSupplierName('blocked-a', 'Datos bloqueados')).toBe(
      'Datos bloqueados (PROV-002)',
    );
  });

  it('la ficha que se previsualiza ya trae el nombre distinguible', async () => {
    await expect(fetchSupplierSummary('blocked-preview')).resolves.toMatchObject({
      displayName: 'Datos bloqueados (PROV-002)',
    });
  });

  it('sin código le da un número propio y estable', async () => {
    const labels = await resolveMissingSupplierLabels(['blocked-sin-perfil'], {});
    const first = labels['blocked-sin-perfil'];
    expect(first).toMatch(/^Datos bloqueados \(\d+\)$/);
    expect(restrictedSupplierName('blocked-sin-perfil', 'Datos bloqueados')).toBe(first);
    expect(restrictedSupplierName('blocked-otro', 'Datos bloqueados')).not.toBe(first);
  });

  it('no toca a quien no está bloqueado', () => {
    expect(
      supplierOptionName({
        partyRefId: 'p-1',
        displayName: 'Proveedor Alfa',
        privacyRestricted: false,
        supplierCode: 'PROV-001',
      }),
    ).toBe('Proveedor Alfa');
  });

  it('deja la invitación bloqueada para resolverla con su código', () => {
    const detail = {
      rfq: {
        invitations: [
          { partyRefId: 'blocked-b', displayName: 'Datos bloqueados', privacyRestricted: true },
        ],
      },
    } as unknown as PurchaseRequestDetailRecord;

    expect(seedSupplierLabelsFromDetail(detail)).toEqual({});
  });
});
