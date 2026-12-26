import { formatInt } from './format-int';
import type { ReactNode } from 'react';
import { addCivilDays, zonedParts } from '@iwana/shared';

/**
 * Modelo y cálculo de las piezas del calendario (contrato DS 2026-12-08 §3.19 y §3.41.14).
 * Toda hora sale de `zonedParts` con la zona que reciben las piezas: ninguna lee `getHours`,
 * `getMinutes` ni `getDate` locales, así que el resultado no depende del navegador (riesgo 39).
 */

export type CalendarEventState =
  | 'scheduled'
  | 'enRoute'
  | 'inProgress'
  | 'completed'
  | 'cancelled'
  | 'rescheduled'
  | 'draft'
  | 'noShow'
  | 'overdue';

export interface CalendarEvent {
  id: string;
  /** Lo que se lee como nombre del bloque: el cliente o el título de la visita. */
  title: string;
  /** Instante ISO de inicio y fin; se leen en la zona de la empresa. */
  start: string;
  end: string;
  state: CalendarEventState;
  /** Fila de Día (técnico). Sin él la visita no se pinta en Día. */
  resourceId?: string | undefined;
  technician?: { initials: string; name: string } | undefined;
  typeLabel?: string | undefined;
  /** Icono del tipo (decorativo); Día lo muestra desde los 60 min. */
  typeIcon?: ReactNode;
}

/** Tramo de una visita dentro de un día civil de la zona (una visita que cruza la medianoche se corta). */
export interface DaySlice {
  event: CalendarEvent;
  date: string;
  startMin: number;
  endMin: number;
  /**
   * Solo en una visita que toca más de un día: `startMin` y `endMin` van recortados a `date`, pero
   * la hora que se lee es la real. `continued` marca los días posteriores al de inicio.
   */
  span?: { continued: boolean; start: string; end: string; from: string; to: string };
}

export const MINUTES_PER_DAY = 1440;
export const SLOT_MINUTES = 30;
/** Horas visibles por defecto en Día y Semana (§3.19). */
export const DEFAULT_START_HOUR = 7;
export const DEFAULT_END_HOUR = 19;
/** Capacidad diaria de un técnico (§3.19). */
export const CAPACITY_HOURS = 8;

export function sliceForDay(event: CalendarEvent, date: string, timeZone: string): DaySlice | null {
  const start = zonedParts(event.start, timeZone);
  const end = zonedParts(event.end, timeZone);
  if (date < start.date || date > end.date) return null;
  const startMin = date === start.date ? start.minutes : 0;
  const endMin = date === end.date ? end.minutes : MINUTES_PER_DAY;
  if (endMin <= startMin) return null;
  // Terminar a las 00:00 no alcanza el día siguiente.
  const lastDate = end.minutes === 0 ? addCivilDays(end.date, -1) : end.date;
  if (lastDate <= start.date) return { event, date, startMin, endMin };
  const span = {
    continued: date !== start.date,
    start: formatClock(start.minutes),
    end: formatClock(end.minutes),
    from: start.date,
    to: lastDate,
  };
  return { event, date, startMin, endMin, span };
}

/** Tramos del día ordenados por inicio; a igual inicio, la más larga y luego el `id` menor. */
export function slicesOfDay(
  events: readonly CalendarEvent[],
  date: string,
  timeZone: string,
): DaySlice[] {
  return events
    .map((event) => sliceForDay(event, date, timeZone))
    .filter((slice): slice is DaySlice => slice !== null)
    .sort(
      (a, b) =>
        a.startMin - b.startMin ||
        b.endMin - b.startMin - (a.endMin - a.startMin) ||
        a.event.id.localeCompare(b.event.id),
    );
}

export interface ShownSlice {
  slice: DaySlice;
  /** Visitas ocultas que coinciden con ésta (cada una cuenta una sola vez). */
  hidden: DaySlice[];
  /** Franja de «+N»: del inicio de la mostrada al fin más tardío de las ocultas, recortada. */
  stripEndMin: number;
  /** Inicio más temprano y fin más tardío de las ocultas (sin recorte), para el nombre accesible. */
  hiddenFromMin: number;
  hiddenToMin: number;
}

/**
 * Carril visible de Semana (§3.41.14, v2.43): recorre por inicio y muestra cada visita que no se
 * solapa con la última mostrada; la que se solapa queda oculta y suma al «+N» de esa. Dos
 * visitas contiguas (fin = inicio) no se solapan. mostradas + Σ«+N» = total del día.
 */
export function visibleLane(slices: readonly DaySlice[]): ShownSlice[] {
  const shown: ShownSlice[] = [];
  let last: ShownSlice | null = null;
  for (const slice of slices) {
    if (last && slice.startMin < last.slice.endMin) {
      last.hidden.push(slice);
    } else {
      last = {
        slice,
        hidden: [],
        stripEndMin: slice.endMin,
        hiddenFromMin: 0,
        hiddenToMin: 0,
      };
      shown.push(last);
    }
  }
  shown.forEach((entry, index) => {
    if (entry.hidden.length === 0) return;
    entry.hiddenFromMin = Math.min(...entry.hidden.map((h) => h.startMin));
    entry.hiddenToMin = Math.max(...entry.hidden.map((h) => h.endMin));
    const next = shown[index + 1];
    entry.stripEndMin = next ? Math.min(entry.hiddenToMin, next.slice.startMin) : entry.hiddenToMin;
  });
  return shown;
}

/** Total del día: mostradas más la suma de «+N». */
export function laneTotal(lane: readonly ShownSlice[]): number {
  return lane.reduce((sum, entry) => sum + 1 + entry.hidden.length, 0);
}

/** Carriles de Día: cada visita va al primer carril libre. */
export function assignLanes(slices: readonly DaySlice[]): {
  items: Array<{ slice: DaySlice; lane: number }>;
  laneCount: number;
} {
  const laneEnds: number[] = [];
  const items = slices.map((slice) => {
    let lane = laneEnds.findIndex((end) => end <= slice.startMin);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = slice.endMin;
    return { slice, lane };
  });
  return { items, laneCount: Math.max(1, laneEnds.length) };
}

const pad = (value: number) => String(value).padStart(2, '0');

/** `HH:mm` de unos minutos del día; el fin de un tramo a medianoche (1440) se escribe `00:00`. */
export function formatClock(minutes: number): string {
  const day = minutes % MINUTES_PER_DAY;
  return `${pad(Math.floor(day / 60))}:${pad(day % 60)}`;
}

/** Hora de inicio y fin de un tramo, como las muestran los bloques. */
export function sliceTime(slice: DaySlice): { start: string; end: string } {
  const { start, end } = slice.span ?? {
    start: formatClock(slice.startMin),
    end: formatClock(slice.endMin),
  };
  return { start, end };
}

/**
 * Horas visibles: las de defecto, ampliadas a las horas completas que contienen todo evento
 * (ninguno desaparece, §3.41.14). Devuelve minutos del día.
 */
export function visibleRange(
  slices: readonly DaySlice[],
  startHour = DEFAULT_START_HOUR,
  endHour = DEFAULT_END_HOUR,
): { startMin: number; endMin: number } {
  let startMin = startHour * 60;
  let endMin = endHour * 60;
  for (const slice of slices) {
    startMin = Math.min(startMin, Math.floor(slice.startMin / 60) * 60);
    endMin = Math.max(endMin, Math.ceil(slice.endMin / 60) * 60);
  }
  return { startMin, endMin };
}

/** Horas de carga de un técnico: las canceladas no cuentan. */
export function loadHours(slices: readonly DaySlice[]): number {
  return (
    slices
      .filter((slice) => slice.event.state !== 'cancelled')
      .reduce((sum, slice) => sum + (slice.endMin - slice.startMin), 0) / 60
  );
}

/** Nombre accesible de «+N» (§3.41.14, v2.43). */
export function hiddenEventsLabel(entry: ShownSlice, date: string): string {
  const count = entry.hidden.length;
  return `+${count}: ${count} ${count === 1 ? 'visita oculta' : 'visitas ocultas'} el ${civilDayLabel(date)}, entre ${formatClock(entry.hiddenFromMin)} y ${formatClock(entry.hiddenToMin)}. Abre el día`;
}

/** Fecha civil de «hoy» en la zona de la empresa. */
export function todayKey(now: Date, timeZone: string): string {
  return zonedParts(now, timeZone).date;
}

/** `n` fechas civiles consecutivas desde `start`. */
export function civilRange(start: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => addCivilDays(start, index));
}

// La fecha civil no tiene zona: se formatea como mediodía UTC para que ninguna zona la mueva.
const dayFormatters = new Map<string, Intl.DateTimeFormat>();
function civilFormatter(key: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let formatter = dayFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('es-CO', { ...options, timeZone: 'UTC' });
    dayFormatters.set(key, formatter);
  }
  return formatter;
}
function civilNoon(date: string): Date {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, day, 12));
}

/** «martes 15 de diciembre» (armado por partes: el ICU a veces pone una coma tras el día). */
export function civilDayLabel(date: string): string {
  const parts = civilFormatter('full', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).formatToParts(civilNoon(date));
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('weekday')} ${part('day')} de ${part('month')}`;
}

/** «mar». */
export function civilWeekdayShort(date: string): string {
  return civilFormatter('short', { weekday: 'short' }).format(civilNoon(date)).replace('.', '');
}

/** Día del mes (1 a 31) de una fecha civil. */
export function civilDayNumber(date: string): number {
  return Number(date.slice(8, 10));
}

/** Lunes = 0 … domingo = 6. */
export function civilWeekdayIndex(date: string): number {
  return (civilNoon(date).getUTCDay() + 6) % 7;
}

/** Rejilla de 6 × 7 del mes de `anchor` (lunes primero): 42 fechas civiles. */
export function monthMatrix(anchor: string): string[][] {
  const first = `${anchor.slice(0, 7)}-01`;
  const gridStart = addCivilDays(first, -civilWeekdayIndex(first));
  return Array.from({ length: 6 }, (_, week) => civilRange(addCivilDays(gridStart, week * 7), 7));
}

/** «23 visitas», «1 visita» o «Sin visitas» (total de la cabecera de Semana, §3.41.14). */
export function eventCountLabel(total: number): string {
  if (total === 0) return 'Sin visitas';
  return total === 1 ? '1 visita' : `${formatInt(total)} visitas`;
}

/** Horas de carga con coma decimal: «6,5». */
export function formatHours(hours: number): string {
  return (Math.round(hours * 10) / 10).toFixed(1).replace('.', ',');
}
