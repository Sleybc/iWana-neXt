import { BusinessHoursWeekday } from '../enums/wfm/business-hours-weekday.enum';

export interface PqrBusinessHoursEntry {
  weekday: string;
  isOpen: boolean;
  opensAt: string | null;
  closesAt: string | null;
}

/**
 * El sábado es hábil para la PQR si el horario de atención de la empresa lo tiene abierto con
 * horas válidas (spec 2026-11-29 §3.7). Única regla para API y portal.
 */
export function isPqrSaturdayBusinessDay(hours: ReadonlyArray<PqrBusinessHoursEntry>): boolean {
  const saturday = hours.find((entry) => entry.weekday === BusinessHoursWeekday.SATURDAY);
  return Boolean(
    saturday?.isOpen &&
    saturday.opensAt &&
    saturday.closesAt &&
    saturday.opensAt < saturday.closesAt,
  );
}
