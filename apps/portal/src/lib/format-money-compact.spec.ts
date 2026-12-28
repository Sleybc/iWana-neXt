import { formatMoneyCompact, isCompactMoney } from './format-money-compact';

/** El separador tras «$» y antes de «mil» o «M» es un espacio que no parte la línea. */
const plain = (value: number | null) => formatMoneyCompact(value)?.replace(/\u00a0/g, ' ') ?? null;

describe('formatMoneyCompact', () => {
  it.each([
    [0, '$ 0'],
    [99_999, '$ 99.999'],
    [99_999.4, '$ 99.999'],
    [99_999.6, '$ 100 mil'],
    [100_000, '$ 100 mil'],
    [999_499, '$ 999 mil'],
    [999_500, '$ 1 M'],
    [1_000_000, '$ 1 M'],
    [48_300_000, '$ 48,3 M'],
    [99_950_000, '$ 100 M'],
    [100_000_000, '$ 100 M'],
    [999_600_000, '$ 1.000 M'],
    [3_483_000_000, '$ 3.483 M'],
  ])('%p se muestra como %s', (value, expected) => {
    expect(plain(value)).toBe(expected);
  });

  it('un negativo no lleva decimal', () => {
    expect(plain(-48_300_000)).toBe('-$ 48 M');
    expect(plain(-250_400)).toBe('-$ 250 mil');
    expect(plain(-1_000)).toBe('-$ 1.000');
  });

  it('sin dato devuelve null, nunca un cero', () => {
    expect(formatMoneyCompact(null)).toBeNull();
    expect(formatMoneyCompact(undefined)).toBeNull();
    expect(formatMoneyCompact(Number.NaN)).toBeNull();
  });

  it('dice desde cuándo abrevia, ya redondeado', () => {
    expect(isCompactMoney(99_999.4)).toBe(false);
    expect(isCompactMoney(99_999.6)).toBe(true);
    expect(isCompactMoney(-100_000)).toBe(true);
  });
});
