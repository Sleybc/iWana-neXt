import { renderHook } from '@testing-library/react';
import { AccessPermissionKey as K } from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { useCommercialAccess, useRulesAccess } from './commercial-access';

jest.mock('@/components/access-control/permissions-context', () => ({ usePermissions: jest.fn() }));

function grant(keys: K[], status: 'loading' | 'ready' = 'ready') {
  (usePermissions as jest.Mock).mockReturnValue({
    status,
    hasPermission: (key: K) => keys.includes(key),
  });
}

describe('useCommercialAccess', () => {
  it('no cruza estructura, precio y ofertas entre sí', () => {
    grant([K.COMMERCIAL_CATALOG_MANAGE]);
    const { result: structure } = renderHook(() => useCommercialAccess());
    expect(structure.current).toMatchObject({
      canEditStructure: true,
      canEditPrice: false,
      canReadOffers: false,
    });

    grant([K.COMMERCIAL_PRICING_MANAGE]);
    const { result: price } = renderHook(() => useCommercialAccess());
    expect(price.current).toMatchObject({
      canEditStructure: false,
      canEditPrice: true,
      canReadOffers: false,
    });

    grant([K.COMMERCIAL_PRICES_READ]);
    const { result: prices } = renderHook(() => useCommercialAccess());
    expect(prices.current).toMatchObject({ canReadPrices: true, canEditPrice: false });

    grant([K.COMMERCIAL_OFFERS_READ, K.TAXATION_MANAGE, K.TAXATION_READ]);
    const { result: offers } = renderHook(() => useCommercialAccess());
    expect(offers.current).toMatchObject({
      canEditStructure: false,
      canEditPrice: false,
      canReadOffers: true,
    });
  });

  it('informa la carga de permisos', () => {
    grant([], 'loading');
    expect(renderHook(() => useCommercialAccess()).result.current.loading).toBe(true);
  });
});

describe('useRulesAccess', () => {
  it('cada bandera depende solo de su clave', () => {
    const cases: [K, keyof ReturnType<typeof useRulesAccess>][] = [
      [K.TAXATION_READ, 'canReadTax'],
      [K.TAXATION_SIMULATE, 'canSimulate'],
      [K.COMMERCIAL_COMPATIBILITY_READ, 'canReadCompatibility'],
      [K.TAXATION_MANAGE, 'canEditTax'],
      [K.TAXATION_DEFINITIONS_DELETE, 'canDeleteTaxDefinition'],
      [K.COMMERCIAL_CATALOG_MANAGE, 'canEditCompatibility'],
    ];
    for (const [key, flag] of cases) {
      grant([key]);
      const { result } = renderHook(() => useRulesAccess());
      const raised = Object.entries(result.current)
        .filter(([k, v]) => k !== 'loading' && v === true)
        .map(([k]) => k);
      expect(raised).toEqual([flag]);
    }
  });

  it('el precio comercial no abre la edición de compatibilidad', () => {
    grant([K.COMMERCIAL_PRICING_MANAGE]);
    expect(renderHook(() => useRulesAccess()).result.current.canEditCompatibility).toBe(false);
  });
});
