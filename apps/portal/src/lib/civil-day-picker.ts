/**
 * Frontera con `DatePicker`, que entrega y recibe un `Date` a medianoche del navegador.
 * Es el único sitio de la Agenda donde se lee la fecha local del navegador, y solo para
 * traducir el día que el usuario marcó en el calendario; nunca para un instante ni una hora.
 */
const CIVIL_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `YYYY-MM-DD` → el `Date` que `DatePicker` espera, o `undefined` si no es una fecha real. */
export function civilDayToPickerDate(dayKey: string | undefined): Date | undefined {
  const match = dayKey ? CIVIL_DAY.exec(dayKey) : null;
  if (!match) return undefined;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  const isReal =
    date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  return isReal ? date : undefined;
}

/** El `Date` que entrega `DatePicker` → `YYYY-MM-DD` del día marcado. */
export function pickerDateToCivilDay(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
