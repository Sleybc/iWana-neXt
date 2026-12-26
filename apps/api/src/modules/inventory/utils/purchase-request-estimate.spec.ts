import { resolvePurchaseRequestEstimate } from './purchase-request-estimate';

const quote = (amount: string, shippingCost = '0.00', currency = 'COP') => ({
  amount,
  shippingCost,
  currency,
});
const award = (awardedQuantity: string, unitCost: string | null) => ({
  purchaseRequestLineId: 'line',
  supplierQuoteId: 'quote',
  awardedQuantity,
  unitCost,
});

describe('resolvePurchaseRequestEstimate', () => {
  it('sin ofertas es cero', () => {
    expect(resolvePurchaseRequestEstimate([])).toBe(0);
  });

  it('toma la oferta más alta con su envío, sin sumar las demás', () => {
    expect(resolvePurchaseRequestEstimate([quote('100.10', '20.20'), quote('110.00')])).toBe(120.3);
  });

  it('con adjudicaciones es lo adjudicado, sin mirar las demás ofertas', () => {
    expect(
      resolvePurchaseRequestEstimate([quote('900.00')], [award('6.00', '10.50'), award('4', '10')]),
    ).toBe(103);
  });

  it('una adjudicación sin costo guardado usa el de su línea de cotización', () => {
    const quoteLine = { purchaseRequestLineId: 'line', supplierQuoteId: 'quote', unitCost: '7.00' };
    expect(resolvePurchaseRequestEstimate([], [award('2.00', null)], [quoteLine])).toBe(14);
    expect(resolvePurchaseRequestEstimate([], [award('2.00', null)])).toBe(0);
  });

  it('no compara ofertas de monedas distintas: conserva la suma sin convertir', () => {
    expect(resolvePurchaseRequestEstimate([quote('100.00'), quote('50.00', '5.00', 'USD')])).toBe(
      155,
    );
  });
});
