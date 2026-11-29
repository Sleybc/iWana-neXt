import { UispApiError, type UispApiClient, type UispApiConnection } from './uisp-api.client';
import { uispUserNumber } from '../uisp/uisp-staged-user-refs';

/**
 * Lectura por id de tareas y de la actividad de los tickets de UISP (ola D, ADR-110 v1.5 D18;
 * spec 2026-11-28 «tareas y órdenes de trabajo» D-D2, anexo ola 0 §9).
 *
 * - Solo `GET`, por `UispApiClient.getJson` (mismo filtro SSRF, TLS fijado, límite de bytes).
 * - El id sale del ZIP y NO es confiable: se valida (`^[0-9]{1,18}$`) antes de armar la ruta;
 *   uno inválido se descarta sin petición y cuenta como fallido.
 * - Secuencial y con tope por lote (`max`): lo que excede no se pide y se devuelve como
 *   `truncated`. Un 404 o cualquier error de un id lo deja en `failed` sin abortar el lote;
 *   si la clave o el destino se rechazan, el resto se marca fallido sin insistir.
 * - Se copian SOLO los campos que la importación necesita; nunca título, descripción,
 *   dirección, GPS, etiquetas de pasos, cuerpo de comentarios ni nombres (texto libre con PII).
 * - No registra nada: el cliente ya deja ruta y motivo, nunca el cuerpo.
 */
export const UISP_JOB_PATH = '/crm/api/v1.0/scheduling/jobs';
export const UISP_TICKET_PATH = '/crm/api/v1.0/ticketing/tickets';

/** Tope por lote de tareas leídas (plan E5). */
export const MAX_JOBS_READ_PER_BATCH = 500;
/** Tope por lote de tickets de los que se lee la actividad (plan E5). */
export const MAX_TICKETS_ACTIVITY_READ_PER_BATCH = 500;

/** Presupuesto de tiempo total por lote para las lecturas por API (M-1): pasado ese tiempo no se pide más. */
export const UISP_READS_TIME_BUDGET_MS = 10 * 60_000;
/** Tras tantos fallos consecutivos de red o tiempo agotado se corta la lectura (UISP caído o inalcanzable). */
export const MAX_CONSECUTIVE_NETWORK_FAILURES = 5;
/** Tope de entradas de actividad (no comentario) que se conservan por ticket (I-2). */
export const MAX_ACTIVITY_ENTRIES_PER_TICKET = 1_000;

const API_ID = /^[0-9]{1,18}$/u;
const SAFE_ACTIVITY_ID = /^[A-Za-z0-9._-]{1,64}$/u;
const SAFE_TYPE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/u;

/** Tarea de `scheduling/jobs/{id}` reducida a lo que la importación usa. */
export interface UispJobRead {
  id: string;
  /** `2` = cerrada (único valor visto en la sonda); cualquier otro se trata como abierta. */
  status: number | null;
  /** ISO con zona de la visita; es el inicio (`startedAt`). */
  date: string | null;
  /** Minutos; el cierre se aproxima con `date + duration`. */
  duration: number | null;
  assignedUserId: number | null;
  clientId: number | null;
}

/** Entrada de `activity[]` que no es comentario, sin texto libre. */
export interface UispActivityEntry {
  id: string | null;
  createdAt: string | null;
  userId: number | null;
  type: string;
  statusChange?: { previousStatus: number | null; status: number | null };
  assignment?: { assignedUserId: number | null; type: string | null };
  jobAssignment?: { assignedJobId: string | null; type: string | null };
}

export interface UispJobsRead {
  jobs: Map<string, UispJobRead>;
  failed: string[];
  truncated: string[];
}

export interface UispTicketActivityRead {
  activity: Map<string, UispActivityEntry[]>;
  failed: string[];
  truncated: string[];
}

/** Lo leído en una simulación (jobs y actividad por id de UISP) más cuántos ids quedaron por el tope. */
export interface UispApiReads {
  jobs: ReadonlyMap<string, UispJobRead>;
  /** Actividad no comentario por id del ticket en UISP. */
  activity: ReadonlyMap<string, readonly UispActivityEntry[]>;
  /** Ids no leídos por el tope por lote (tareas más tickets). */
  truncated: number;
}

/** Límite de tiempo compartido por todas las lecturas de un lote; `now` es inyectable en pruebas. */
export interface UispReadBudget {
  /** Marca de tiempo (misma base que `now`) a partir de la cual no se pide más. */
  deadlineAt: number;
  now?: () => number;
}

interface ReadOptions {
  max: number;
  budget?: UispReadBudget;
}

type Reader = Pick<UispApiClient, 'getJson'>;
type RecordLike = Record<string, unknown>;

const isRecord = (value: unknown): value is RecordLike =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function integerOrNull(value: unknown): number | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : null;
  if (typeof value === 'string' && /^-?[0-9]{1,15}$/u.test(value.trim())) {
    return Number(value.trim());
  }
  return null;
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 40) return null;
  return Number.isNaN(Date.parse(value)) ? null : value;
}

function typeOrNull(value: unknown): string | null {
  return typeof value === 'string' && SAFE_TYPE.test(value) ? value : null;
}

/** Tarea → solo `{id,status,date,duration,assignedUserId,clientId}`; `null` si no es la pedida. */
export function normalizeJob(body: unknown, requestedId: string): UispJobRead | null {
  if (!isRecord(body) || String(body['id']) !== requestedId) return null;
  const duration = integerOrNull(body['duration']);
  const clientId = integerOrNull(body['clientId']);
  return {
    id: requestedId,
    status: integerOrNull(body['status']),
    date: isoOrNull(body['date']),
    duration: duration !== null && duration >= 0 ? duration : null,
    assignedUserId: uispUserNumber(body['assignedUserId']),
    clientId: clientId !== null && clientId > 0 ? clientId : null,
  };
}

/** Entrada de actividad → solo identificadores y cambios; `null` para comentarios o basura. */
export function normalizeActivityEntry(entry: unknown): UispActivityEntry | null {
  if (!isRecord(entry)) return null;
  const type = typeOrNull(entry['type']);
  if (type === null || type === 'comment') return null;
  const id = entry['id'];
  const result: UispActivityEntry = {
    id:
      (typeof id === 'string' || typeof id === 'number') && SAFE_ACTIVITY_ID.test(String(id))
        ? String(id)
        : null,
    createdAt: isoOrNull(entry['createdAt']),
    userId: uispUserNumber(entry['userId']),
    type,
  };
  const statusChange = entry['statusChange'];
  if (isRecord(statusChange)) {
    result.statusChange = {
      previousStatus: integerOrNull(statusChange['previousStatus']),
      status: integerOrNull(statusChange['status']),
    };
  }
  const assignment = entry['assignment'];
  if (isRecord(assignment)) {
    result.assignment = {
      assignedUserId: uispUserNumber(assignment['assignedUserId']),
      type: typeOrNull(assignment['type']),
    };
  }
  const jobAssignment = entry['jobAssignment'];
  if (isRecord(jobAssignment)) {
    const jobId = jobAssignment['assignedJobId'];
    result.jobAssignment = {
      assignedJobId:
        (typeof jobId === 'string' || typeof jobId === 'number') && API_ID.test(String(jobId))
          ? String(jobId)
          : null,
      type: typeOrNull(jobAssignment['type']),
    };
  }
  return result;
}

/** Fallo de transporte (sin respuesta del servidor): lo que cuenta para cortar por UISP inalcanzable. */
function isNetworkFailure(error: unknown): boolean {
  return (
    error instanceof UispApiError &&
    error.kind === 'UNREACHABLE' &&
    (error.reason === 'RED' || error.reason === 'TIEMPO_AGOTADO')
  );
}

/** Errores tras los que insistir con el resto de los ids no tiene sentido. */
function isFatalForTheRun(error: unknown): boolean {
  if (!(error instanceof UispApiError)) return false;
  return (
    error.kind === 'UNAUTHORIZED' ||
    error.reason === 'CERTIFICADO_NO_COINCIDE' ||
    error.reason === 'CERTIFICADO_NO_CONFIABLE' ||
    error.reason === 'DESTINO_NO_PERMITIDO'
  );
}

interface ReadOutcome<T> {
  items: Map<string, T>;
  failed: string[];
  truncated: string[];
}

async function readById<T>(
  client: Reader,
  connection: UispApiConnection,
  ids: ReadonlyArray<string | number>,
  options: ReadOptions,
  pathPrefix: string,
  parse: (body: unknown, id: string) => T | null,
): Promise<ReadOutcome<T>> {
  const outcome: ReadOutcome<T> = { items: new Map(), failed: [], truncated: [] };
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const raw of ids) {
    const id = String(raw);
    if (seen.has(id)) continue;
    seen.add(id);
    // Validación ANTES de construir la ruta: un id del ZIP nunca se concatena sin validar.
    if (API_ID.test(id)) valid.push(id);
    else outcome.failed.push(id);
  }
  const limit = Math.max(0, Math.trunc(options.max));
  const toRead = valid.slice(0, limit);
  outcome.truncated.push(...valid.slice(limit));
  const now = options.budget?.now ?? Date.now;
  let consecutiveNetworkFailures = 0;
  for (let index = 0; index < toRead.length; index += 1) {
    const id = toRead[index]!;
    // Presupuesto agotado o UISP inalcanzable: lo no leído queda truncado (sin fuente), sin insistir.
    if (
      (options.budget && now() >= options.budget.deadlineAt) ||
      consecutiveNetworkFailures >= MAX_CONSECUTIVE_NETWORK_FAILURES
    ) {
      outcome.truncated.push(...toRead.slice(index));
      break;
    }
    try {
      const parsed = parse(await client.getJson(connection, `${pathPrefix}/${id}`), id);
      consecutiveNetworkFailures = 0;
      if (parsed === null) outcome.failed.push(id);
      else outcome.items.set(id, parsed);
    } catch (error) {
      outcome.failed.push(id);
      consecutiveNetworkFailures = isNetworkFailure(error) ? consecutiveNetworkFailures + 1 : 0;
      if (isFatalForTheRun(error)) {
        outcome.failed.push(...toRead.slice(index + 1));
        break;
      }
    }
  }
  return outcome;
}

/** `GET scheduling/jobs/{id}` por cada id (secuencial, con tope). */
export async function readJobsById(
  client: Reader,
  connection: UispApiConnection,
  ids: ReadonlyArray<string | number>,
  opts: ReadOptions,
): Promise<UispJobsRead> {
  const { items, failed, truncated } = await readById(
    client,
    connection,
    ids,
    opts,
    UISP_JOB_PATH,
    normalizeJob,
  );
  return { jobs: items, failed, truncated };
}

/** `GET ticketing/tickets/{id}` por cada id: solo su actividad que no es comentario. */
export async function readTicketActivity(
  client: Reader,
  connection: UispApiConnection,
  ticketIds: ReadonlyArray<string | number>,
  opts: ReadOptions,
): Promise<UispTicketActivityRead> {
  const oversized: string[] = [];
  const { items, failed, truncated } = await readById(
    client,
    connection,
    ticketIds,
    opts,
    UISP_TICKET_PATH,
    (body, id): UispActivityEntry[] | null => {
      if (!isRecord(body) || String(body['id']) !== id || !Array.isArray(body['activity'])) {
        return null;
      }
      const entries = (body['activity'] as unknown[]).flatMap((entry) => {
        const normalized = normalizeActivityEntry(entry);
        return normalized ? [normalized] : [];
      });
      if (entries.length <= MAX_ACTIVITY_ENTRIES_PER_TICKET) return entries;
      // I-2: se conservan las primeras entradas y el ticket se cuenta como lectura incompleta.
      oversized.push(id);
      return entries.slice(0, MAX_ACTIVITY_ENTRIES_PER_TICKET);
    },
  );
  return { activity: items, failed, truncated: [...truncated, ...oversized] };
}
