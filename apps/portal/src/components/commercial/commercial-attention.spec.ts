import type { CommercialDashboardSummary } from '@/lib/api-client';
import { buildCommercialAttentionRows } from './commercial-attention';

function summary(overrides: Partial<CommercialDashboardSummary> = {}): CommercialDashboardSummary {
  return {
    missingPricePlansCount: 0,
    missingPriceProductsCount: 0,
    missingPriceServicesCount: 0,
    bundlesExpiringSoonCount: 0,
    promotionsExpiringSoonCount: 0,
    activeBundlesWithInactiveItemsCount: 0,
    taxRulesCoverageGapCount: 0,
    offersNearUseLimitCount: 0,
    attentionItems: [],
    ...overrides,
  } as CommercialDashboardSummary;
}

const all = { canReadOffers: true, canReadTax: true };
const byId = (rows: ReturnType<typeof buildCommercialAttentionRows>, id: string) =>
  rows.find((row) => row.id === id);

describe('buildCommercialAttentionRows', () => {
  it('sin pendientes no hay filas', () => {
    expect(buildCommercialAttentionRows(summary(), all)).toEqual([]);
  });

  it('una fila por tipo sin precio, con singular y destino en su pestaña', () => {
    const rows = buildCommercialAttentionRows(
      summary({
        missingPricePlansCount: 1,
        missingPriceProductsCount: 3,
        missingPriceServicesCount: 2,
      }),
      all,
    );

    expect(byId(rows, 'missing-price-plans')).toMatchObject({
      title: '1 plan sin precio vigente',
      actionLabel: 'Ver planes',
      href: '/dashboard/commercial?tab=plans&missingPrice=1',
    });
    expect(byId(rows, 'missing-price-products')).toMatchObject({
      title: '3 productos sin precio vigente',
      actionLabel: 'Ver productos',
      href: '/dashboard/commercial?tab=products',
    });
    expect(byId(rows, 'missing-price-services')).toMatchObject({
      title: '2 servicios sin precio vigente',
      href: '/dashboard/commercial?tab=services',
    });
  });

  it('combos y promociones por vencer van cada una a su pestaña con status=expiring', () => {
    const rows = buildCommercialAttentionRows(
      summary({ bundlesExpiringSoonCount: 1, promotionsExpiringSoonCount: 4 }),
      all,
    );

    expect(byId(rows, 'bundles-expiring')).toMatchObject({
      title: '1 combo por vencer',
      href: '/dashboard/commercial?tab=bundles&status=expiring',
    });
    expect(byId(rows, 'promotions-expiring')).toMatchObject({
      title: '4 promociones por vencer',
      href: '/dashboard/commercial?tab=promotions&status=expiring',
    });
  });

  it('combos con ítems inactivos, reglas incompletas y cerca del límite tienen su destino', () => {
    const rows = buildCommercialAttentionRows(
      summary({
        activeBundlesWithInactiveItemsCount: 2,
        taxRulesCoverageGapCount: 1,
        offersNearUseLimitCount: 1,
      }),
      all,
    );

    expect(byId(rows, 'bundle-inactive-items')?.href).toBe(
      '/dashboard/commercial?tab=bundles&state=active',
    );
    expect(byId(rows, 'tax-rules-gap')?.href).toContain('/dashboard/settings/rules');
    expect(byId(rows, 'offers-near-limit')).toMatchObject({
      title: '1 promoción cerca del límite de usos',
      href: '/dashboard/commercial?tab=promotions&status=expiring',
    });
  });

  it('sin offers.read ninguna fila nombra ofertas aunque lleguen los conteos', () => {
    const rows = buildCommercialAttentionRows(
      summary({
        activeBundlesWithInactiveItemsCount: 1,
        bundlesExpiringSoonCount: 2,
        promotionsExpiringSoonCount: 2,
        offersNearUseLimitCount: 2,
        missingPricePlansCount: 1,
      }),
      { canReadOffers: false, canReadTax: true },
    );
    expect(rows.map((row) => row.id)).toEqual(['missing-price-plans']);
  });

  it('sin taxation.read las reglas incompletas informan y no llevan destino', () => {
    const rows = buildCommercialAttentionRows(summary({ taxRulesCoverageGapCount: 1 }), {
      canReadOffers: true,
      canReadTax: false,
    });
    expect(rows[0]?.id).toBe('tax-rules-gap');
    expect(rows[0]?.href).toBeUndefined();
  });
});
