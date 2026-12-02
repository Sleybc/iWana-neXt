import { bogotaCivilDate } from './civil-date';

describe('bogotaCivilDate', () => {
  it('usa la fecha de Bogotá, no la de UTC, en la franja en que difieren', () => {
    expect(bogotaCivilDate(new Date('2026-12-02T03:30:00Z'))).toBe('2026-12-01');
    expect(bogotaCivilDate(new Date('2026-12-02T05:00:00Z'))).toBe('2026-12-02');
    expect(bogotaCivilDate(new Date('2026-12-01T12:00:00Z'))).toBe('2026-12-01');
  });
});
