import { BusinessHoursWeekday } from '../enums/wfm/business-hours-weekday.enum';
import { isPqrSaturdayBusinessDay } from './pqr-business-days';

const saturday = (isOpen: boolean, opensAt: string | null, closesAt: string | null) => ({
  weekday: BusinessHoursWeekday.SATURDAY,
  isOpen,
  opensAt,
  closesAt,
});

describe('isPqrSaturdayBusinessDay (spec 2026-11-29 §3.7)', () => {
  it('es hábil si el sábado está abierto con horas válidas', () => {
    expect(isPqrSaturdayBusinessDay([saturday(true, '08:00:00', '12:00:00')])).toBe(true);
  });

  it('no es hábil sin fila de sábado, cerrado o con horas inválidas', () => {
    expect(isPqrSaturdayBusinessDay([])).toBe(false);
    expect(
      isPqrSaturdayBusinessDay([
        { weekday: BusinessHoursWeekday.FRIDAY, isOpen: true, opensAt: '08:00', closesAt: '17:00' },
      ]),
    ).toBe(false);
    expect(isPqrSaturdayBusinessDay([saturday(false, null, null)])).toBe(false);
    expect(isPqrSaturdayBusinessDay([saturday(true, null, '12:00:00')])).toBe(false);
    expect(isPqrSaturdayBusinessDay([saturday(true, '12:00:00', '08:00:00')])).toBe(false);
  });
});
