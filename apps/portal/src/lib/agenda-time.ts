/**
 * Hora de la Agenda: todo se pinta, posiciona, filtra y guarda en la zona de la empresa, nunca en
 * la del navegador (riesgo 39). Envuelve `zoned-time` de `@iwana/shared`; no hay otra lógica de zona.
 *
 * `timeZone` es obligatoria en cada función y no tiene valor por defecto: un olvido no compila.
 * Un «día» es una fecha civil `YYYY-MM-DD` (cadena), nunca un `Date` a medianoche local.
 */
import {
  addCivilDays,
  startOfZonedDay,
  TENANT_TIME_ZONES,
  zonedInstant,
  zonedParts,
} from '@iwana/shared';

/** Texto cuando la zona de la empresa no llegó: nunca se pinta con la hora del navegador. */
export const TIME_UNAVAILABLE_LABEL = 'Hora no disponible';

const LOCALE = 'es-CO';
const MINUTE_MS = 60_000;

/** Ciudad de la zona: la del catálogo o el último segmento IANA con espacios. */
export function timeZoneCity(timeZone: string): string {
  const known = TENANT_TIME_ZONES.find((zone) => zone.value === timeZone);
  if (known) return known.city;
  return (timeZone.split('/').pop() ?? timeZone).replace(/_/g, ' ');
}

/** Rótulo bajo el título de la Agenda y en el detalle: «Hora de Bogotá». */
export function agendaZoneLabel(timeZone: string): string {
  return `Hora de ${timeZoneCity(timeZone)}`;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${timeZone}|${JSON.stringify(options)}`;
  let formatter = formatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(LOCALE, { ...options, timeZone });
    formatterCache.set(key, formatter);
  }
  return formatter;
}

/** Desfase `UTC−5` o `UTC+1` de la zona en el instante dado, para el `title` del rótulo. */
export function zoneOffsetLabel(timeZone: string, instant: Date = new Date()): string {
  const name = formatterFor(timeZone, { timeZoneName: 'longOffset' })
    .formatToParts(instant)
    .find((part) => part.type === 'timeZoneName')?.value;
  const match = /^GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(name ?? '');
  if (!match) return 'UTC';
  if (!match[1] || (Number(match[2]) === 0 && (match[3] ?? '00') === '00')) return 'UTC';
  const sign = match[1] === '-' ? '−' : '+';
  return `UTC${sign}${Number(match[2])}${match[3] && match[3] !== '00' ? `:${match[3]}` : ''}`;
}

/** Día civil de la zona en el que cae el instante. */
export function dayKeyOf(instant: Date | string | number, timeZone: string): string {
  return zonedParts(instant, timeZone).date;
}

/** Minutos desde la medianoche de la zona (0 a 1439) del instante. */
export function minutesOfDay(instant: Date | string | number, timeZone: string): number {
  return zonedParts(instant, timeZone).minutes;
}

const pad = (value: number) => String(value).padStart(2, '0');

/** Hora `HH:mm` de la pared de la zona en el instante dado. */
export function timeOfDay(instant: Date | string | number, timeZone: string): string {
  const minutes = minutesOfDay(instant, timeZone);
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** «Hoy» de la zona. `now` solo se pasa en pruebas. */
export function todayKey(timeZone: string, now: Date = new Date()): string {
  return dayKeyOf(now, timeZone);
}

/** `YYYY-MM-DD` válido y real (rechaza 2026-02-31); no depende de ninguna zona. */
export function isCivilDayKey(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    return addCivilDays(value, 0) === value;
  } catch {
    return false;
  }
}

/** Día de la semana de una fecha civil: 0 domingo a 6 sábado. */
export function civilWeekday(dayKey: string): number {
  return new Date(`${addCivilDays(dayKey, 0)}T12:00:00Z`).getUTCDay();
}

/** Número del día del mes de una fecha civil. */
export function civilDayOfMonth(dayKey: string): number {
  return Number(dayKey.slice(8, 10));
}

/** Primer día del mes de la fecha civil. */
export function startOfCivilMonth(dayKey: string): string {
  return `${dayKey.slice(0, 8)}01`;
}

/** Suma `months` meses a la fecha civil y devuelve el día 1 del mes resultante. */
export function addCivilMonths(dayKey: string, months: number): string {
  const total = Number(dayKey.slice(0, 4)) * 12 + (Number(dayKey.slice(5, 7)) - 1) + months;
  return `${pad(Math.floor(total / 12)).padStart(4, '0')}-${pad((total % 12) + 1)}-01`;
}

/** Último día del mes de la fecha civil. */
export function endOfCivilMonth(dayKey: string): string {
  return addCivilDays(addCivilMonths(dayKey, 1), -1);
}

/** Mismo mes civil. */
export function isSameCivilMonth(left: string, right: string): boolean {
  return left.slice(0, 7) === right.slice(0, 7);
}

/** Cada día civil de `fromKey` a `toKey`, ambos incluidos. */
export function listCivilDays(fromKey: string, toKey: string): string[] {
  const days: string[] = [];
  for (let cursor = fromKey; cursor <= toKey; cursor = addCivilDays(cursor, 1)) days.push(cursor);
  return days;
}

/**
 * Instante de inicio y fin que la API recibe para un rango de días de la empresa:
 * `from` es el inicio del primer día y `to` el último milisegundo del último.
 */
export function dayRangeInstants(
  fromKey: string,
  toKey: string,
  timeZone: string,
): { from: Date; to: Date } {
  return {
    from: startOfZonedDay(fromKey, timeZone),
    to: new Date(startOfZonedDay(addCivilDays(toKey, 1), timeZone).getTime() - 1),
  };
}

/** Instante en que la pared de la empresa marca la fecha y hora; `null` si alguna es inválida. */
export function zonedInstantOrNull(date: string, time: string, timeZone: string): Date | null {
  if (!date || !time) return null;
  try {
    return zonedInstant(date, time, timeZone);
  } catch {
    return null;
  }
}

/** Instante ISO de la fecha y hora de la pared de la empresa; `undefined` si falta o es inválida. */
export function toZonedIso(
  date: string | undefined,
  time: string | undefined,
  timeZone: string,
): string | undefined {
  return zonedInstantOrNull(date ?? '', time ?? '', timeZone)?.toISOString();
}

/** Aviso cuando la fecha y hora escritas no existen en la zona de la empresa. */
export const NONEXISTENT_TIME_MESSAGE =
  'Esa fecha y hora no existen en la zona de la empresa, por ejemplo por el cambio de horario. Elige otra.';

/** `AAAA-MM-DDTHH:mm` de un `datetime-local` como instante ISO de la pared de la empresa. */
export function dateTimeLocalToZonedIso(
  value: string | null | undefined,
  timeZone: string,
): string | undefined {
  const [date, time] = (value ?? '').trim().split('T');
  return toZonedIso(date, time, timeZone);
}

/**
 * Como `dateTimeLocalToZonedIso`, pero `undefined` también si la hora cae en el salto del cambio de
 * horario: la política de `zonedInstant` la correría en silencio y quien guarda debe elegir otra.
 */
export function dateTimeLocalToExactZonedIso(
  value: string | null | undefined,
  timeZone: string,
): string | undefined {
  const iso = dateTimeLocalToZonedIso(value, timeZone);
  if (!iso) return undefined;
  const typed = (value ?? '').trim().slice(0, 16);
  return zonedIsoToDateTimeLocal(iso, timeZone) === typed ? iso : undefined;
}

/** Inverso de `dateTimeLocalToZonedIso`: el instante como `AAAA-MM-DDTHH:mm` de la pared de la empresa. */
export function zonedIsoToDateTimeLocal(value: string | Date, timeZone: string): string {
  return `${dayKeyOf(value, timeZone)}T${timeOfDay(value, timeZone)}`;
}

/** Primer instante del día civil de la empresa (00:00:00); `undefined` si el día no es válido. */
export function civilDayStartIso(dayKey: string, timeZone: string): string | undefined {
  return toZonedIso(dayKey, '00:00:00', timeZone);
}

/** Fin del día civil de la empresa (23:59:59); `undefined` si el día no es válido. */
export function civilDayEndIso(dayKey: string, timeZone: string): string | undefined {
  return toZonedIso(dayKey, '23:59:59', timeZone);
}

/**
 * Ventana de una visita desde la pared de la empresa. El fin es inicio + duración en
 * milisegundos, sin pasar por texto, así un día de 23 o 25 h no lo desplaza.
 */
export function buildZonedWindow(
  date: string,
  time: string,
  durationMinutes: number,
  timeZone: string,
): { startAt: Date; endAt: Date } | null {
  if (!Number.isFinite(durationMinutes)) return null;
  const startAt = zonedInstantOrNull(date, time, timeZone);
  if (!startAt) return null;
  return { startAt, endAt: new Date(startAt.getTime() + durationMinutes * MINUTE_MS) };
}

const DATE_TIME = { dateStyle: 'medium', timeStyle: 'short' } as const;
const DAY_LONG = { weekday: 'long', day: 'numeric', month: 'long' } as const;
const DAY_SHORT = { weekday: 'short', day: 'numeric', month: 'short' } as const;
const CLOCK = { hour: '2-digit', minute: '2-digit' } as const;

function instantOf(value: string | Date): Date {
  return new Date(value);
}

/** El instante con el formato dado, en la zona de la empresa (para formatos que no cubren los demás). */
export function formatInstant(
  value: string | Date,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
): string {
  return formatterFor(timeZone, options).format(instantOf(value));
}

/** «15 dic 2026, 9:00 a. m.» en la zona de la empresa. */
export function formatInstantDateTime(value: string | Date, timeZone: string): string {
  return formatterFor(timeZone, DATE_TIME).format(instantOf(value));
}

/** «15 dic 2026» del día de la empresa en que cae el instante. */
export function formatInstantDate(value: string | Date, timeZone: string): string {
  return formatterFor(timeZone, { dateStyle: 'medium' }).format(instantOf(value));
}

/** Hora del instante en la zona de la empresa. */
export function formatInstantTime(value: string | Date, timeZone: string): string {
  return formatterFor(timeZone, CLOCK).format(instantOf(value));
}

/** «martes, 15 de diciembre» del día de la empresa en que cae el instante. */
export function formatInstantDayLong(value: string | Date, timeZone: string): string {
  return formatterFor(timeZone, DAY_LONG).format(instantOf(value));
}

/** Formatea una fecha civil sin que el día se corra por la zona del navegador. */
export function formatCivilDay(dayKey: string, options: Intl.DateTimeFormatOptions): string {
  const noon = new Date(`${addCivilDays(dayKey, 0)}T12:00:00Z`);
  return formatterFor('UTC', options).format(noon);
}

export const formatCivilDayLong = (dayKey: string) => formatCivilDay(dayKey, DAY_LONG);
export const formatCivilDayShort = (dayKey: string) => formatCivilDay(dayKey, DAY_SHORT);

/** «diciembre de 2026» del mes de la fecha civil. */
export const formatCivilDayMonthYear = (dayKey: string) =>
  formatCivilDay(dayKey, { month: 'long', year: 'numeric' });

/** «15 dic» de la fecha civil, para los extremos de un rango. */
export const formatCivilDayRange = (dayKey: string) =>
  formatCivilDay(dayKey, { day: 'numeric', month: 'short' });
