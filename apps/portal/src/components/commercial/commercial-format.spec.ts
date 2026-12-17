import { formatGroupedNumber, formatTaxRatePercent } from './commercial-format';

describe('commercial-format', () => {
  it('agrupa miles al estilo es-CO', () => {
    expect(formatGroupedNumber(1234567)).toBe('1.234.567');
  });

  it('la tasa lleva siempre dos decimales, venga como número o como texto', () => {
    expect(formatTaxRatePercent(19)).toBe('19,00');
    expect(formatTaxRatePercent('5.5')).toBe('5,50');
  });

  it('un valor que no es número se muestra como raya, no como NaN', () => {
    expect(formatTaxRatePercent('abc')).toBe('—');
    expect(formatTaxRatePercent(Number.NaN)).toBe('—');
  });
});
