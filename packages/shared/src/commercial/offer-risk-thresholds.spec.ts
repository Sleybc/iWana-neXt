import {
  COMMERCIAL_EXPIRING_WINDOW_DAYS,
  COMMERCIAL_NEAR_USE_RATIO,
  COMMERCIAL_NEAR_USE_REMAINING,
} from './index';

describe('umbrales de ofertas en riesgo', () => {
  it('se exportan por el índice de commercial con los valores del contrato', () => {
    expect(COMMERCIAL_EXPIRING_WINDOW_DAYS).toBe(7);
    expect(COMMERCIAL_NEAR_USE_RATIO).toBe(0.8);
    expect(COMMERCIAL_NEAR_USE_REMAINING).toBe(2);
  });
});
