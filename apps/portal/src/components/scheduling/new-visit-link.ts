/**
 * Enlace a «Nueva visita» (`/dashboard/scheduling/agenda/new`, spec 2026-12-13 §5.4). Los parámetros
 * de la URL son entrada no confiable: cada uno se valida y el inválido se descarta en silencio, salvo
 * un `expedienteId` malformado, que la página avisa. Fecha y hora son las de la pared de la empresa.
 */
import { WfmWorkType } from '@iwana/shared';
import { dateTimeLocalToExactZonedIso, isCivilDayKey } from '@/lib/agenda-time';
import { mergeUrlSearchParams, withSearchParams } from '@/lib/merge-url-search-params';
import { resolveReturnTo, splitPathAndQuery } from '@/components/shared/return-to';
import { AGENDA_EVENT_PARAM, AGENDA_PATH } from './agenda-event-link';

export const NEW_VISIT_PATH = `${AGENDA_PATH}/new`;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;
const MIN_DURATION_MINUTES = 15;
const MAX_DURATION_MINUTES = 720;

/** «Cancelar» y el éxito vuelven a la agenda (con sus filtros en la query); otro destino se descarta. */
export function resolveVisitReturnTo(value: string | null | undefined): string {
  return resolveReturnTo(value, [AGENDA_PATH]) ?? AGENDA_PATH;
}

export interface NewVisitParams {
  date: string | null;
  start: string | null;
  durationMinutes: number | null;
  technicianId: string | null;
  /** Solo `INSTALLATION` con un `expedienteId` válido abre el flujo de instalación desde CRM. */
  expedienteId: string | null;
  /** Hubo `type=INSTALLATION&expedienteId=` pero el identificador no es un UUID. */
  expedienteInvalid: boolean;
  returnTo: string;
}

export function parseNewVisitParams(params: URLSearchParams, timeZone: string): NewVisitParams {
  const rawDate = params.get('date');
  const rawStart = params.get('start');
  const rawDuration = params.get('duration');
  const rawTechnician = params.get('technicianId');
  const rawExpediente = params.get('expedienteId')?.trim() ?? '';
  const isInstallation = params.get('type') === WfmWorkType.INSTALLATION;

  const date = isCivilDayKey(rawDate) ? rawDate : null;
  // Una hora que el cambio de horario salta no existe: se descarta junto con el resto.
  const start =
    rawStart &&
    TIME_PATTERN.test(rawStart) &&
    (!date || dateTimeLocalToExactZonedIso(`${date}T${rawStart}`, timeZone))
      ? rawStart
      : null;
  const duration = rawDuration && /^\d{1,4}$/u.test(rawDuration) ? Number(rawDuration) : null;

  return {
    date,
    start,
    durationMinutes:
      duration !== null && duration >= MIN_DURATION_MINUTES && duration <= MAX_DURATION_MINUTES
        ? duration
        : null,
    technicianId: rawTechnician && UUID_PATTERN.test(rawTechnician) ? rawTechnician : null,
    expedienteId: isInstallation && UUID_PATTERN.test(rawExpediente) ? rawExpediente : null,
    expedienteInvalid: isInstallation && rawExpediente !== '' && !UUID_PATTERN.test(rawExpediente),
    returnTo: resolveVisitReturnTo(params.get('returnTo')),
  };
}

/** Agenda con el evento creado abierto: `returnTo` conserva su vista y sus filtros. */
export function buildAgendaWithEventHref(returnTo: string, eventId: string): string {
  const { path, query } = splitPathAndQuery(returnTo);
  return withSearchParams(path, mergeUrlSearchParams(query, { [AGENDA_EVENT_PARAM]: eventId }));
}

export interface NewVisitHrefInput {
  /** Query vigente de la agenda: viaja como `returnTo` para volver a la misma vista. */
  agendaQuery: string;
  date?: string;
  start?: string;
  durationMinutes?: number;
  technicianId?: string;
}

export function buildNewVisitHref(input: NewVisitHrefInput): string {
  const returnTo = withSearchParams(
    AGENDA_PATH,
    mergeUrlSearchParams(input.agendaQuery, { [AGENDA_EVENT_PARAM]: null }),
  );
  return withSearchParams(
    NEW_VISIT_PATH,
    mergeUrlSearchParams('', {
      date: input.date,
      start: input.start,
      duration: input.durationMinutes ? String(input.durationMinutes) : undefined,
      technicianId: input.technicianId,
      returnTo,
    }),
  );
}

/**
 * Enlaces antiguos `…?open=create[&type=&expedienteId=]` (CRM, Inicio, Mesa de ayuda): la ruta de
 * destino conserva `type` y `expedienteId` tal como llegaron; la página los valida.
 */
export function buildNewVisitRedirect(
  searchParams: Record<string, string | string[] | undefined>,
): string | null {
  const first = (key: string) => {
    const value = searchParams[key];
    return Array.isArray(value) ? value[0] : value;
  };
  if (first('open') !== 'create') return null;
  return withSearchParams(
    NEW_VISIT_PATH,
    mergeUrlSearchParams('', { type: first('type'), expedienteId: first('expedienteId') }),
  );
}
