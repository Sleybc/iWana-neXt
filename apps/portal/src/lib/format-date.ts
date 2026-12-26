/**
 * Formatea una fecha ISO (YYYY-MM-DD) como fecha corta en español de Colombia
 * (es-CO). El valor se parsea por partes para evitar el corrimiento UTC, y ante
 * cualquier valor no parseable se devuelve el valor crudo (fallback seguro).
 */
function parseDateOnly(value: string): Date | null {
  const [yearPart, monthPart, dayPart] = value.trim().split('-');
  if (!yearPart || !monthPart || !dayPart) return null;
  const year = Number(yearPart);
  const month = Number(monthPart);
  const day = Number(dayPart);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDateOnlyEsCo(value: string): string {
  const date = parseDateOnly(value);
  if (!date) return value;
  try {
    return date.toLocaleDateString('es-CO', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    return value;
  }
}

/** Fecha larga («2 de diciembre de 2026») de un `AAAA-MM-DD`; ante un valor no parseable, el crudo. */
export function formatDateOnlyLongEsCo(value: string): string {
  const date = parseDateOnly(value);
  return date
    ? date.toLocaleDateString('es-CO', { year: 'numeric', month: 'long', day: 'numeric' })
    : value;
}

/** Día de la semana y del mes («jue 18») de un `AAAA-MM-DD`; ante un valor no parseable, el crudo. */
export function formatDateOnlyWeekdayEsCo(value: string): string {
  const date = parseDateOnly(value);
  if (!date) return value;
  const parts = new Intl.DateTimeFormat('es-CO', {
    weekday: 'short',
    day: 'numeric',
  }).formatToParts(date);
  const part = (type: 'weekday' | 'day') => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('weekday')} ${part('day')}`;
}
