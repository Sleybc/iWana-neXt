import {
  COMMERCIAL_EXPIRING_WINDOW_DAYS,
  COMMERCIAL_NEAR_USE_RATIO,
  COMMERCIAL_NEAR_USE_REMAINING,
} from '@iwana/shared';
import {
  BUNDLE_EXPIRING_SQL,
  bundleExpiringSql,
  commercialExpiringParams,
  commercialExpiringWindowEnd,
  offerActiveStateSql,
  PROMOTION_EXPIRING_SQL,
  promotionExpiringSql,
} from '../utils/commercial-offer-filters';

describe('commercial-offer-filters', () => {
  it('toma los umbrales de @iwana/shared: 7 días, ratio 0.8 y remaining 2', () => {
    expect(COMMERCIAL_EXPIRING_WINDOW_DAYS).toBe(7);
    expect(COMMERCIAL_NEAR_USE_RATIO).toBe(0.8);
    expect(COMMERCIAL_NEAR_USE_REMAINING).toBe(2);
  });

  it('calcula el fin de ventana a 7 días desde now', () => {
    const now = new Date('2026-08-14T12:00:00.000Z');
    const end = commercialExpiringWindowEnd(now);
    expect(end.getTime() - now.getTime()).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it('expone params de oferta alineados a las constantes', () => {
    const now = new Date('2026-08-14T00:00:00.000Z');
    expect(commercialExpiringParams(now)).toEqual({
      offerNow: now,
      offerWindowEnd: commercialExpiringWindowEnd(now),
      nearUseRatio: 0.8,
      nearUseRemaining: 2,
    });
  });

  it('incluye predicados SQL de vigencia y límite de usos, solo de ofertas activas', () => {
    expect(BUNDLE_EXPIRING_SQL).toContain('bundle.valid_to');
    expect(BUNDLE_EXPIRING_SQL).toContain('bundle.is_active = true');
    expect(PROMOTION_EXPIRING_SQL).toContain('nearUseRatio');
    expect(PROMOTION_EXPIRING_SQL).toContain('nearUseRemaining');
    expect(PROMOTION_EXPIRING_SQL.match(/promo\.is_active = true/gu)).toHaveLength(2);
  });

  it('una oferta aún no iniciada («Programada») no cuenta: cada cláusula exige valid_from <= ahora', () => {
    expect(BUNDLE_EXPIRING_SQL).toContain('bundle.valid_from <= :offerNow');
    expect(PROMOTION_EXPIRING_SQL.match(/promo\.valid_from <= :offerNow/gu)).toHaveLength(2);
  });

  it('la misma definición sirve con marcadores posicionales (resumen) y nombrados (listas)', () => {
    const positional = { now: '$2', windowEnd: '$3', nearUseRatio: '$4', nearUseRemaining: '$5' };
    expect(bundleExpiringSql('b', positional)).toContain('b.valid_to <= $3');
    expect(promotionExpiringSql('p', positional)).toContain('>= $4');
    expect(
      bundleExpiringSql('bundle', {
        now: ':offerNow',
        windowEnd: ':offerWindowEnd',
        nearUseRatio: ':nearUseRatio',
        nearUseRemaining: ':nearUseRemaining',
      }),
    ).toBe(BUNDLE_EXPIRING_SQL);
  });

  it.each([
    [undefined, 'x.is_active = true'],
    ['active', 'x.is_active = true'],
    ['inactive', 'x.is_active = false'],
    ['all', null],
  ] as const)('estado %p filtra con %p', (state, sql) => {
    expect(offerActiveStateSql('x', state)).toBe(sql);
  });
});
