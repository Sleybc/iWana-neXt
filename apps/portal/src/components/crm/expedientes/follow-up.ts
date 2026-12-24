import { addCivilDays } from '@iwana/shared';
import { dayKeyOf, formatCivilDay, formatInstant, toZonedIso } from '@/lib/agenda-time';

/**
 * Textos y reglas de fecha de «Seguimiento» (spec MOD05 2026-12-24). Todo instante se lee en la
 * zona de la empresa; la pestaña se pinta solo en el cliente.
 */

export const CONTACT_CHANNELS = [
  { value: 'TELEFONO', label: 'Llamada' },
  { value: 'WHATSAPP', label: 'WhatsApp' },
  { value: 'EMAIL', label: 'Correo' },
  { value: 'PRESENCIAL', label: 'Presencial' },
  { value: 'SMS', label: 'SMS' },
  { value: 'OTRO', label: 'Otro' },
] as const;

export const CONTACT_RESULTS = [
  { value: 'EXITOSO', label: 'Exitoso' },
  { value: 'NO_CONTESTA', label: 'No contesta' },
  { value: 'BUZON', label: 'Buzón de voz' },
  { value: 'OCUPADO', label: 'Ocupado' },
  { value: 'REPROGRAMADO', label: 'Reprogramado' },
  { value: 'RECHAZADO', label: 'Rechazado' },
  { value: 'NUMERO_INVALIDO', label: 'Número inválido' },
] as const;

export const formatContactChannel = (value: string): string =>
  CONTACT_CHANNELS.find((item) => item.value === value)?.label ?? 'Otro';

export const formatContactResult = (value: string): string =>
  CONTACT_RESULTS.find((item) => item.value === value)?.label ?? 'Sin resultado';

export function contactResultBadgeVariant(result: string): 'success' | 'error' | 'neutral' {
  if (result === 'EXITOSO') return 'success';
  return result === 'RECHAZADO' || result === 'NUMERO_INVALIDO' ? 'error' : 'neutral';
}

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase('es-CO') + text.slice(1);
const plain = (text: string) => text.replace(/[.,]/g, '').replace(/ de (?!\d)/g, ' ');

/** «Hoy», «Ayer», «Mañana» o `null` si el día es otro. */
function relativeDay(dayKey: string, today: string): string | null {
  if (dayKey === today) return 'Hoy';
  if (dayKey === addCivilDays(today, -1)) return 'Ayer';
  return dayKey === addCivilDays(today, 1) ? 'Mañana' : null;
}

const yearOptions = (dayKey: string, today: string): Intl.DateTimeFormatOptions =>
  dayKey.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' };

/** Encabezado de grupo del historial: «Hoy», «Ayer», «Sábado 8 de agosto». */
export function formatDayHeading(dayKey: string, today: string): string {
  const relative = relativeDay(dayKey, today);
  if (relative) return relative;
  const text = formatCivilDay(dayKey, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...yearOptions(dayKey, today),
  });
  return capitalize(text.replace(',', ''));
}

/** «5 de agosto» del día de la empresa. */
export function formatDayMonth(value: string, timeZone: string, now = new Date()): string {
  const dayKey = dayKeyOf(value, timeZone);
  return formatCivilDay(dayKey, {
    day: 'numeric',
    month: 'long',
    ...yearOptions(dayKey, dayKeyOf(now, timeZone)),
  });
}

export const formatClock = (value: string, timeZone: string): string =>
  formatInstant(value, timeZone, { hour: 'numeric', minute: '2-digit' });

/** «Hoy, 3:00 p. m.» o «Mié 5 ago, 3:00 p. m.». */
export function formatWhen(value: string, timeZone: string, now = new Date()): string {
  const dayKey = dayKeyOf(value, timeZone);
  const today = dayKeyOf(now, timeZone);
  const day =
    relativeDay(dayKey, today) ??
    capitalize(
      plain(
        formatCivilDay(dayKey, {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          ...yearOptions(dayKey, today),
        }),
      ),
    );
  return `${day}, ${formatClock(value, timeZone)}`;
}

export const DEFAULT_CONTACT_TIME = '09:00';

export type NextContactChoice = '' | 'keep' | 'none' | 'd1' | 'd2' | 'd7' | 'other';

export interface NextContactDraft {
  choice: NextContactChoice;
  /** `AAAA-MM-DD`, solo con «Otra fecha». */
  date: string;
  time: string;
}

export const emptyNextContact = (choice: NextContactChoice = ''): NextContactDraft => ({
  choice,
  date: '',
  time: DEFAULT_CONTACT_TIME,
});

const OFFSETS = [
  ['d1', 1, 'Mañana'],
  ['d2', 2, 'En 2 días'],
  ['d7', 7, 'En una semana'],
] as const;

/** Atajos de fecha con su día: «Mañana, jue 13». */
export function dateShortcuts(timeZone: string, now = new Date()) {
  const today = dayKeyOf(now, timeZone);
  return OFFSETS.map(([value, days, label]) => ({
    value,
    label: `${label}, ${plain(
      formatCivilDay(addCivilDays(today, days), { weekday: 'short', day: 'numeric' }),
    )}`,
  }));
}

export const needsDateAndTime = (choice: NextContactChoice) =>
  choice === 'd1' || choice === 'd2' || choice === 'd7' || choice === 'other';

export type NextContactResolution =
  /** `value`: `undefined` conserva lo guardado, `null` lo quita. */
  | { ok: true; value: string | null | undefined }
  | { ok: false; field: 'choice' | 'date' | 'time'; message: string };

export function resolveNextContact(
  draft: NextContactDraft,
  timeZone: string,
  now = new Date(),
): NextContactResolution {
  if (draft.choice === 'keep') return { ok: true, value: undefined };
  if (draft.choice === 'none') return { ok: true, value: null };
  if (!draft.choice) return { ok: false, field: 'choice', message: 'Elige la nueva fecha.' };
  const offset = OFFSETS.find(([value]) => value === draft.choice)?.[1];
  const date = offset ? addCivilDays(dayKeyOf(now, timeZone), offset) : draft.date;
  if (!date) return { ok: false, field: 'date', message: 'Elige la fecha.' };
  if (!draft.time) return { ok: false, field: 'time', message: 'Elige la hora.' };
  const iso = toZonedIso(date, draft.time, timeZone);
  if (!iso || new Date(iso) <= now) {
    return {
      ok: false,
      field: draft.choice === 'other' ? 'date' : 'time',
      message: 'Elige un momento futuro.',
    };
  }
  return { ok: true, value: iso };
}
