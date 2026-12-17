import {
  COMMERCIAL_NAV_GROUPS,
  getCommercialNavGroups,
  resolveCommercialNavId,
} from './commercial-nav';

describe('commercial-nav', () => {
  it('expone el tablero y cinco destinos planos en catálogo y ofertas', () => {
    const ids = COMMERCIAL_NAV_GROUPS.flatMap((group) => group.items.map((item) => item.id));

    expect(COMMERCIAL_NAV_GROUPS.map((group) => group.label)).toEqual([
      'Tablero',
      'Catálogo',
      'Ofertas',
    ]);
    expect(ids).toEqual(['dashboard', 'plans', 'products', 'services', 'bundles', 'promotions']);
  });

  it('resuelve el id del rail desde el tab de catálogo', () => {
    expect(resolveCommercialNavId('dashboard', 'tax-catalog')).toBe('dashboard');
    expect(resolveCommercialNavId('plans', 'tax-catalog')).toBe('plans');
    expect(resolveCommercialNavId('taxation', 'tax-simulator')).toBe('plans');
  });

  it('usa labels canónicos sin el grupo Reglas', () => {
    const labels = COMMERCIAL_NAV_GROUPS.flatMap((group) => group.items.map((item) => item.label));

    expect(labels).toContain('Planes');
    expect(labels).toContain('Combos');
    expect(labels).not.toContain('Reemplazos');
    expect(labels).not.toContain('Impuestos');
    expect(labels).not.toContain('Simulador');
  });

  it('asigna un icono temático a cada destino', () => {
    const items = COMMERCIAL_NAV_GROUPS.flatMap((group) => group.items);

    expect(items).toHaveLength(6);
    expect(items.every((item) => item.icon)).toBe(true);
  });

  it('sin offers.read (p. ej. NOC) oculta el grupo Ofertas y deja el catálogo', () => {
    expect(getCommercialNavGroups(false).map((group) => group.label)).toEqual([
      'Tablero',
      'Catálogo',
    ]);
    expect(getCommercialNavGroups(true).map((group) => group.label)).toEqual([
      'Tablero',
      'Catálogo',
      'Ofertas',
    ]);
  });
});
