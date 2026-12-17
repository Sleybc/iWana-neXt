/**
 * Vigencia de promociones y combos: el día que se elige, se lee y se lista es el de la empresa,
 * con inicio a las 00:00:00 y fin a las 23:59:59 de esa zona, nunca el del navegador ni el UTC.
 */
import {
  COMMERCIAL_EXPIRING_WINDOW_DAYS,
  COMMERCIAL_NEAR_USE_RATIO,
  COMMERCIAL_NEAR_USE_REMAINING,
} from '@iwana/shared';
import { civilDayEndIso, civilDayStartIso, dayKeyOf } from '@/lib/agenda-time';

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

export type ValidityState = 'inactive' | 'expired' | 'scheduled' | 'expiring' | 'valid';

export interface DerivedValidity {
  state: ValidityState;
  /** Texto de la insignia, con el género del sustantivo («Vencida» / «Vencido»). */
  label: string;
  /** Texto de apoyo bajo la insignia; `null` si no lleva. */
  support: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_UNAVAILABLE = 'Fecha no disponible';

const LABELS: Record<ValidityState, readonly [masculine: string, feminine: string]> = {
  inactive: ['Inactivo', 'Inactiva'],
  expired: ['Vencido', 'Vencida'],
  scheduled: ['Programado', 'Programada'],
  expiring: ['Por vencer', 'Por vencer'],
  valid: ['Vigente', 'Vigente'],
};

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** «30 nov 2026» del día de la empresa; a mano porque el formato medio de `Intl` varía con el ICU. */
export function formatInstantDate(iso: string, timeZone: string): string {
  const [year, month, day] = dayKeyOf(iso, timeZone).split('-');
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

/** Días civiles entre dos `AAAA-MM-DD`; no depende de ninguna zona. */
function civilDaysBetween(fromKey: string, toKey: string): number {
  return Math.round(
    (Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / DAY_MS,
  );
}

/**
 * Vigencia de una oferta derivada de sus fechas (contrato DS §3.40 «Ola 3»): una sola función para
 * combos y promociones. El estado sale de **instantes** (el mismo criterio que la API: «por vencer»
 * es `validTo` dentro de `COMMERCIAL_EXPIRING_WINDOW_DAYS` × 24 h desde ahora, ambos extremos
 * inclusive); los días y fechas del apoyo son civiles de la zona de la empresa. Sin zona el estado
 * sale igual y el apoyo con fecha pasa a «Fecha no disponible»; nunca la del navegador ni UTC.
 */
export function deriveValidity({
  isActive,
  validFrom,
  validTo,
  timeZone,
  feminine = false,
  now = new Date(),
}: {
  isActive: boolean;
  validFrom: string;
  validTo: string | null;
  timeZone: string | null;
  feminine?: boolean;
  now?: Date;
}): DerivedValidity {
  const at = now.getTime();
  const end = validTo ? new Date(validTo).getTime() : null;
  const start = new Date(validFrom).getTime();
  const dated = (text: (zone: string) => string) => (timeZone ? text(timeZone) : DATE_UNAVAILABLE);

  let state: ValidityState = 'valid';
  if (!isActive) state = 'inactive';
  else if (end !== null && end < at) state = 'expired';
  else if (start > at) state = 'scheduled';
  else if (end !== null && end <= at + COMMERCIAL_EXPIRING_WINDOW_DAYS * DAY_MS) state = 'expiring';

  const label = LABELS[state][feminine ? 1 : 0];
  let support: string | null = null;
  if (state === 'expired')
    support = dated((zone) => `Venció el ${formatInstantDate(validTo!, zone)}`);
  else if (state === 'scheduled')
    support = dated((zone) => `Desde el ${formatInstantDate(validFrom, zone)}`);
  else if (state === 'expiring') {
    support = dated((zone) => {
      const days = civilDaysBetween(dayKeyOf(now, zone), dayKeyOf(validTo!, zone));
      return days <= 0 ? 'Vence hoy' : days === 1 ? 'Vence mañana' : `Vence en ${days} días`;
    });
  } else if (state === 'valid') {
    support = validTo
      ? dated((zone) => `Hasta el ${formatInstantDate(validTo, zone)}`)
      : 'Sin vencimiento';
  }
  return { state, label, support };
}

/**
 * «Cerca del límite» de una promoción (regla de la API, umbrales de `@iwana/shared`): rige hoy,
 * tiene límite, le quedan usos y gastó al menos el 80 % o le quedan 2 o menos.
 */
export function isNearUseLimit(
  promotion: { maxUses: number | null; currentUses: number },
  state: ValidityState,
): boolean {
  const { maxUses, currentUses } = promotion;
  if ((state !== 'expiring' && state !== 'valid') || maxUses == null || currentUses >= maxUses) {
    return false;
  }
  return (
    currentUses / maxUses >= COMMERCIAL_NEAR_USE_RATIO ||
    maxUses - currentUses <= COMMERCIAL_NEAR_USE_REMAINING
  );
}
