import { restrictCatalogUpdate } from './catalog-access';

const payload = { name: 'Plan', isActive: true, basePrice: 100, installationFee: 5 };

describe('restrictCatalogUpdate', () => {
  it('con solo estructura no envía precio', () => {
    expect(restrictCatalogUpdate(payload, { structure: true, price: false })).toEqual({
      name: 'Plan',
      isActive: true,
    });
  });

  it('con solo precio no envía estructura', () => {
    expect(restrictCatalogUpdate(payload, { structure: false, price: true })).toEqual({
      basePrice: 100,
      installationFee: 5,
    });
  });

  it('sin permisos no envía nada y conserva null y descarta undefined', () => {
    expect(restrictCatalogUpdate(payload, { structure: false, price: false })).toEqual({});
    expect(
      restrictCatalogUpdate({ a: null, b: undefined } as never, { structure: true, price: true }),
    ).toEqual({ a: null });
  });
});
