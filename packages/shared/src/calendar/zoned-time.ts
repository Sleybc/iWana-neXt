/**
 * Hora por zona IANA, sin dependencias y sin leer la zona del proceso ni la del navegador.
 * Único lugar donde se convierte entre instante y fecha civil de una zona (riesgo 39, BZ1).
 *
 * Política de cambio de horario al pasar de pared a instante (`zonedInstant`):
 * - Hora inexistente (salto adelante, p. ej. 02:30 del 2027-03-14 en Nueva York): se toma el
 *   desfase vigente antes del salto, y el resultado cae justo después del hueco (03:30 allí).
 * - Hora repetida (retroceso, p. ej. 01:30 del 2026-11-01 en Nueva York): gana la primera
 *   ocurrencia, la del desfase de verano.
 */

export interface ZonedParts {
  /** Fecha civil `YYYY-MM-DD` en la zona. */
  date: string;
  /** Minutos desde la medianoche civil, 0 a 1439. */
  minutes: number;
}

const DAY_MS = 86_400_000;
const CIVIL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLOCK = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  // Sin zona, Intl usaría la del navegador o del proceso: justo lo que este módulo evita.
  if (typeof timeZone !== 'string' || timeZone.trim() === '') {
    throw new RangeError('La zona horaria es obligatoria.');
  }
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Pared de la zona en `instantMs`, expresada como milisegundos UTC y como partes. */
function wallAt(instantMs: number, timeZone: string) {
  const values: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(instantMs)) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  const wallMs = Date.UTC(
    values['year']!,
    values['month']! - 1,
    values['day']!,
    values['hour']!,
    values['minute']!,
    values['second']!,
  );
  return { wallMs, values };
}

/** Desfase de la zona respecto a UTC en `instantMs` (milisegundos; negativo al oeste). */
function offsetAt(instantMs: number, timeZone: string): number {
  return wallAt(instantMs, timeZone).wallMs - Math.floor(instantMs / 1000) * 1000;
}

const pad = (value: number, size = 2) => String(value).padStart(size, '0');

/** `true` si `timeZone` es un identificador IANA que el motor reconoce. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    formatterFor(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** Fecha civil y minutos del día que tiene la zona en el instante dado. */
export function zonedParts(instant: Date | string | number, timeZone: string): ZonedParts {
  const instantMs = new Date(instant).getTime();
  if (Number.isNaN(instantMs)) throw new RangeError('El instante no es válido.');
  const { values } = wallAt(instantMs, timeZone);
  return {
    date: `${pad(values['year']!, 4)}-${pad(values['month']!)}-${pad(values['day']!)}`,
    minutes: values['hour']! * 60 + values['minute']!,
  };
}

/** Suma `days` días civiles (negativos restan) a una fecha `YYYY-MM-DD`; no depende de la zona. */
export function addCivilDays(date: string, days: number): string {
  return civilToUtcMs(date, 0, 0, 0, 0, days).iso;
}

function civilToUtcMs(
  date: string,
  hours: number,
  minutes: number,
  seconds: number,
  millis: number,
  addDays = 0,
) {
  const match = CIVIL_DATE.exec(date);
  if (!match) throw new RangeError('La fecha civil debe ser YYYY-MM-DD.');
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const ms = Date.UTC(year, month - 1, day + addDays, hours, minutes, seconds, millis);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    throw new RangeError('La fecha civil no existe.');
  }
  const shifted = new Date(ms);
  return {
    ms,
    iso: `${pad(shifted.getUTCFullYear(), 4)}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`,
  };
}

/**
 * Instante en que la pared de `timeZone` marca `date` y `time` (`HH:mm`, `HH:mm:ss` o
 * `HH:mm:ss.SSS`). Aplica la política de hora inexistente y repetida del encabezado.
 */
export function zonedInstant(date: string, time: string, timeZone: string): Date {
  const clock = CLOCK.exec(time);
  if (!clock) throw new RangeError('La hora debe ser HH:mm, HH:mm:ss o HH:mm:ss.SSS.');
  const [hours, minutes, seconds, millis] = [
    Number(clock[1]),
    Number(clock[2]),
    Number(clock[3] ?? 0),
    Number((clock[4] ?? '0').padEnd(3, '0')),
  ];
  if (hours > 23 || minutes > 59 || seconds > 59) throw new RangeError('La hora no es válida.');
  const { ms: wallMs } = civilToUtcMs(date, hours, minutes, seconds, millis);
  // Los desfases de uno y otro lado de un cambio cercano; el que reproduce la pared es válido.
  const before = offsetAt(wallMs - DAY_MS, timeZone);
  const after = offsetAt(wallMs + DAY_MS, timeZone);
  const valid = [...new Set([before, after])]
    .map((offset) => wallMs - offset)
    .filter((candidate) => offsetAt(candidate, timeZone) === wallMs - candidate);
  // atajo: asume a lo sumo un cambio de desfase en 48 h; ninguna zona de la lista de la empresa tiene dos.
  return new Date(valid.length > 0 ? Math.min(...valid) : wallMs - before);
}

/** Primer instante del día civil `date` en la zona (el posterior al hueco si la medianoche no existe). */
export function startOfZonedDay(date: string, timeZone: string): Date {
  return zonedInstant(date, '00:00', timeZone);
}
