import { TASK_LIST_ERROR_CODES, TASK_SEARCH_ERROR_CODES } from '@iwana/shared';
import { ApiError } from '@/lib/api-client';
import { mapOperationsError } from './execution-order-requirements';

const TASK_ERROR_TEXTS: Record<string, string> = {
  [TASK_SEARCH_ERROR_CODES.TOO_BROAD]:
    'Hay demasiadas coincidencias. Escribe un texto más preciso.',
  [TASK_SEARCH_ERROR_CODES.HOLDER_CHECK_UNAVAILABLE]:
    'No pudimos comprobar los datos de los clientes y por eso no completamos la búsqueda. Inténtalo de nuevo en unos minutos.',
  [TASK_SEARCH_ERROR_CODES.TIMEOUT]:
    'La búsqueda tardó demasiado. Escribe un texto más preciso o inténtalo de nuevo.',
  [TASK_SEARCH_ERROR_CODES.FAILED]: 'No pudimos completar la búsqueda. Inténtalo de nuevo.',
  [TASK_LIST_ERROR_CODES.TIMEZONE_UNAVAILABLE]:
    'No pudimos leer la zona horaria de la empresa y sin ella no se calculan los vencimientos. Inténtalo de nuevo o avisa a un administrador.',
  RATE_LIMIT_EXCEEDED: 'Hiciste muchas consultas seguidas. Espera un momento e inténtalo de nuevo.',
};

/** Texto propio de un error con código; `null` si no lo es. Nunca repite el mensaje de la API. */
export function mapTaskCodeError(error: unknown): string | null {
  return error instanceof ApiError ? (TASK_ERROR_TEXTS[error.code] ?? null) : null;
}

/** Repetir la misma petición daría el mismo fallo. */
export function isRetryableTaskError(error: unknown): boolean {
  return !(error instanceof ApiError && error.code === TASK_SEARCH_ERROR_CODES.TOO_BROAD);
}

/** Un 400 se traduce con el texto de la pantalla; el resto usa el mapeo de Operaciones. */
export function mapTaskActionError(error: unknown, invalidMessage: string): string {
  if (error instanceof ApiError && error.status === 400) return invalidMessage;
  return mapTaskCodeError(error) ?? mapOperationsError(error);
}
