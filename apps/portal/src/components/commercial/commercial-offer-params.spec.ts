import {
  applyOfferAtRisk,
  applyOfferState,
  parseOfferAtRisk,
  parseOfferState,
} from './commercial-offer-params';

describe('parámetros de Combos y Promociones', () => {
  it('state ausente o desconocido es «todos»', () => {
    expect(parseOfferState(null)).toBe('all');
    expect(parseOfferState('ACTIVE')).toBe('all');
    expect(parseOfferState('active')).toBe('active');
    expect(parseOfferState('inactive')).toBe('inactive');
  });

  it('«todos» quita state de la URL', () => {
    const params = new URLSearchParams('tab=bundles&state=active');
    applyOfferState(params, 'all');
    expect(params.toString()).toBe('tab=bundles');
    applyOfferState(params, 'inactive');
    expect(params.get('state')).toBe('inactive');
  });

  it('«En riesgo» lee status y el offerStatus anterior; al escribir deja solo status', () => {
    expect(parseOfferAtRisk(new URLSearchParams('status=expiring'))).toBe(true);
    expect(parseOfferAtRisk(new URLSearchParams('offerStatus=expiring'))).toBe(true);
    expect(parseOfferAtRisk(new URLSearchParams('status=ACTIVE'))).toBe(false);

    const params = new URLSearchParams('offerStatus=expiring&tab=promotions');
    applyOfferAtRisk(params, true);
    expect(params.toString()).toBe('tab=promotions&status=expiring');
    applyOfferAtRisk(params, false);
    expect(params.toString()).toBe('tab=promotions');
  });
});
