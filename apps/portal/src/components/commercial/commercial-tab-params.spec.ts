import {
  applyCommercialFocusToSearchParams,
  applyCommercialOfferStatusToSearchParams,
  buildCommercialTabQuery,
  isCommercialTabParam,
  needsCommercialUrlCanonicalization,
  parseCommercialFocusId,
  parseCommercialOfferStatus,
  parseCommercialOfferStatusFromSearchParams,
  hasCommercialListingParams,
  resolveCommercialRoute,
} from './commercial-tab-params';

describe('commercial-tab-params', () => {
  it('aterriza en el tablero cuando no hay tab ni parámetros de listado', () => {
    expect(resolveCommercialRoute(null, { hasListingParams: false })).toEqual({
      tab: 'dashboard',
      taxationSubTab: 'tax-catalog',
      status: null,
    });
  });

  it('un marcador antiguo sin tab pero con filtros de listado abre planes', () => {
    expect(resolveCommercialRoute(null, { hasListingParams: true }).tab).toBe('plans');
    expect(hasCommercialListingParams(new URLSearchParams('missingPrice=1&page=2'))).toBe(true);
    expect(hasCommercialListingParams(new URLSearchParams('tab=plans'))).toBe(false);
  });

  it('el deep link legacy de resumen y un tab desconocido abren planes', () => {
    expect(resolveCommercialRoute('summary').tab).toBe('plans');
    expect(resolveCommercialRoute('desconocido').tab).toBe('plans');
  });

  it('deja de reconocer summary como tab del modulo', () => {
    expect(isCommercialTabParam('summary')).toBe(false);
  });

  it('omite el parámetro tab solo en el tablero; planes lo escribe explícito', () => {
    expect(
      buildCommercialTabQuery({ tab: 'dashboard', taxationSubTab: 'tax-catalog', status: null }),
    ).toBeUndefined();
    expect(
      buildCommercialTabQuery({ tab: 'plans', taxationSubTab: 'tax-catalog', status: null }),
    ).toBe('plans');
  });

  it('detecta URL no canonica para summary y offers', () => {
    expect(
      needsCommercialUrlCanonicalization('summary', {
        tab: 'plans',
        taxationSubTab: 'tax-catalog',
        status: null,
      }),
    ).toBe(true);
    expect(
      needsCommercialUrlCanonicalization('offers', {
        tab: 'bundles',
        taxationSubTab: 'tax-catalog',
        status: null,
      }),
    ).toBe(true);
    expect(
      needsCommercialUrlCanonicalization(null, {
        tab: 'dashboard',
        taxationSubTab: 'tax-catalog',
        status: null,
      }),
    ).toBe(false);
    expect(
      needsCommercialUrlCanonicalization('products', {
        tab: 'products',
        taxationSubTab: 'tax-catalog',
        status: null,
      }),
    ).toBe(false);
  });

  it('resuelve subtab tributaria desde query', () => {
    expect(resolveCommercialRoute('taxation/tax-simulator')).toEqual({
      tab: 'taxation',
      taxationSubTab: 'tax-simulator',
      status: null,
    });
  });

  it('resuelve aliases legacy offers → tabs canónicos de Ofertas', () => {
    expect(resolveCommercialRoute('offers')).toEqual({
      tab: 'bundles',
      taxationSubTab: 'tax-catalog',
      status: null,
    });
    expect(resolveCommercialRoute('offers/bundles')).toEqual({
      tab: 'bundles',
      taxationSubTab: 'tax-catalog',
      status: null,
    });
    expect(resolveCommercialRoute('offers/promotions')).toEqual({
      tab: 'promotions',
      taxationSubTab: 'tax-catalog',
      status: null,
    });
  });

  it('resuelve tabs canónicos bundles y promotions', () => {
    expect(resolveCommercialRoute('bundles')).toEqual({
      tab: 'bundles',
      taxationSubTab: 'tax-catalog',
      status: null,
    });
    expect(resolveCommercialRoute('promotions')).toEqual({
      tab: 'promotions',
      taxationSubTab: 'tax-catalog',
      status: null,
    });
  });

  it('valida tabs comerciales soportados e aliases offers', () => {
    expect(isCommercialTabParam('plans')).toBe(true);
    expect(isCommercialTabParam('products')).toBe(true);
    expect(isCommercialTabParam('bundles')).toBe(true);
    expect(isCommercialTabParam('promotions')).toBe(true);
    expect(isCommercialTabParam('offers')).toBe(true);
    expect(isCommercialTabParam('offers/promotions')).toBe(true);
    expect(isCommercialTabParam('unknown')).toBe(false);
  });

  it('construye query canónica sin reescribir a offers', () => {
    expect(
      buildCommercialTabQuery({
        tab: 'products',
        taxationSubTab: 'tax-catalog',
      }),
    ).toBe('products');

    expect(
      buildCommercialTabQuery({
        tab: 'bundles',
        taxationSubTab: 'tax-catalog',
      }),
    ).toBe('bundles');

    expect(
      buildCommercialTabQuery({
        tab: 'promotions',
        taxationSubTab: 'tax-catalog',
      }),
    ).toBe('promotions');

    expect(
      buildCommercialTabQuery({
        tab: 'taxation',
        taxationSubTab: 'tax-simulator',
      }),
    ).toBe('taxation/tax-simulator');
  });

  it('parsea status=expiring y ignora valores de catálogo', () => {
    expect(parseCommercialOfferStatus('expiring')).toBe('expiring');
    expect(parseCommercialOfferStatus('ACTIVE')).toBeNull();
    expect(parseCommercialOfferStatus(undefined)).toBeNull();
  });

  it('parsea focus UUID y rechaza valores inválidos', () => {
    expect(parseCommercialFocusId('550e8400-e29b-41d4-a716-446655440000')).toBe(
      '550e8400-e29b-41d4-a716-446655440000',
    );
    expect(parseCommercialFocusId('no-uuid')).toBeNull();
    expect(parseCommercialFocusId(undefined)).toBeNull();
  });

  it('escribe y limpia focus en la query', () => {
    const params = new URLSearchParams('tab=plans');
    applyCommercialFocusToSearchParams(params, '550e8400-e29b-41d4-a716-446655440000');
    expect(params.get('focus')).toBe('550e8400-e29b-41d4-a716-446655440000');
    applyCommercialFocusToSearchParams(params, null);
    expect(params.has('focus')).toBe(false);
  });

  it('escribe status=expiring y retira el offerStatus anterior; sin riesgo no borra ACTIVE', () => {
    const withCatalog = new URLSearchParams('tab=products&status=ACTIVE');
    applyCommercialOfferStatusToSearchParams(withCatalog, null);
    expect(withCatalog.get('status')).toBe('ACTIVE');

    const params = new URLSearchParams('tab=bundles&offerStatus=expiring');
    applyCommercialOfferStatusToSearchParams(params, 'expiring');
    expect(params.get('status')).toBe('expiring');
    expect(params.has('offerStatus')).toBe(false);

    applyCommercialOfferStatusToSearchParams(params, null);
    expect(params.has('status')).toBe(false);
    expect(params.has('offerStatus')).toBe(false);
  });

  it('lee offerStatus canónico y status=expiring legacy', () => {
    expect(
      parseCommercialOfferStatusFromSearchParams(new URLSearchParams('offerStatus=expiring')),
    ).toBe('expiring');
    expect(parseCommercialOfferStatusFromSearchParams(new URLSearchParams('status=expiring'))).toBe(
      'expiring',
    );
    expect(
      parseCommercialOfferStatusFromSearchParams(new URLSearchParams('status=ACTIVE')),
    ).toBeNull();
  });
});
