import { bogotaYear, composePqrCun, isValidPqrOperatorCode } from './pqr-cun';

describe('CUN de la PQR (Circular SIC 5 de 2022, 3.1.1)', () => {
  it('compone IO (4) + AA (2) + CR (10) = 16 dígitos', () => {
    expect(composePqrCun('1234', 2026, 7)).toBe('1234260000000007');
  });

  it('rechaza un IO que no tenga 4 dígitos', () => {
    expect(isValidPqrOperatorCode('123')).toBe(false);
    expect(isValidPqrOperatorCode('12a4')).toBe(false);
    expect(isValidPqrOperatorCode('0042')).toBe(true);
    expect(() => composePqrCun('12', 2026, 1)).toThrow(/IO/u);
  });

  it('rechaza un consecutivo fuera de 1..9999999999', () => {
    expect(() => composePqrCun('1234', 2026, 0)).toThrow(/consecutivo/iu);
    expect(() => composePqrCun('1234', 2026, 10_000_000_000)).toThrow(/consecutivo/iu);
  });

  it('toma el año en America/Bogota, no en UTC', () => {
    // 2027-01-01T03:00Z es todavía 31 de diciembre de 2026 en Bogotá (UTC-5).
    expect(bogotaYear(new Date('2027-01-01T03:00:00Z'))).toBe(2026);
    expect(bogotaYear(new Date('2027-01-01T05:00:00Z'))).toBe(2027);
  });
});
