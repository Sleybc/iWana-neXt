/**
 * Vigencia de promociones y combos: el día que se elige, se lee y se lista es el de la empresa,
 * con inicio a las 00:00:00 y fin a las 23:59:59 de esa zona, nunca el del navegador ni el UTC.
 */
import { civilDayEndIso, civilDayStartIso, dayKeyOf, formatInstant } from '@/lib/agenda-time';

const DAY = { year: 'numeric', month: 'numeric', day: 'numeric' } as const;

/** Día de la empresa (`AAAA-MM-DD`) de una vigencia guardada; vacío si no hay, no es válida o falta la zona. */
export function validityDay(iso: string | null | undefined, timeZone: string | null): string {
  if (!iso || !timeZone) return '';
  return Number.isNaN(new Date(iso).getTime()) ? '' : dayKeyOf(iso, timeZone);
}

/**
 * Instante que se envía para el día elegido. Al editar, si el día no cambió respecto al guardado
 * devuelve `undefined`: el instante guardado pudo fijarse con la hora exacta de otra zona y
 * reenviarlo normalizado lo correría.
 */
export function validityBoundaryIso(
  day: string | undefined,
  saved: string | null | undefined,
  boundary: 'start' | 'end',
  timeZone: string,
): string | undefined {
  if (!day) return undefined;
  if (saved && validityDay(saved, timeZone) === day) return undefined;
  return boundary === 'start' ? civilDayStartIso(day, timeZone) : civilDayEndIso(day, timeZone);
}

/** «16/12/2026 - 31/12/2026» en la zona de la empresa; sin zona no se pinta fecha. */
export function formatValidityRange(
  validFrom: string,
  validTo: string | null,
  timeZone: string | null,
): string {
  if (!timeZone) return 'Fecha no disponible';
  const to = validTo ? formatInstant(validTo, timeZone, DAY) : 'Sin vencimiento';
  return `${formatInstant(validFrom, timeZone, DAY)} - ${to}`;
}
