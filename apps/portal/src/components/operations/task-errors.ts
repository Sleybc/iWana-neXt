import { ApiError } from '@/lib/api-client';
import { mapOperationsError } from './execution-order-requirements';

/** Un 400 se traduce con el texto de la pantalla; el resto usa el mapeo de Operaciones. */
export function mapTaskActionError(error: unknown, invalidMessage: string): string {
  if (error instanceof ApiError && error.status === 400) return invalidMessage;
  return mapOperationsError(error);
}
