import { ApiError } from '@/lib/api-client';

/** Texto de usuario para un error de la agenda (la causa técnica no se muestra). */
export function mapSchedulingError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Tu sesión expiró. Inicia sesión nuevamente para continuar.';
    if (error.status === 403) return 'No tienes permisos para consultar esta vista del portal.';
    if (error.status === 404) return 'El registro solicitado ya no está disponible.';
    if (error.code === 'IDEMPOTENCY_CONFLICT') {
      return 'La tarea ya se creó en un intento anterior y no se creará otra. Revísala en Tareas.';
    }
    return error.message;
  }

  return 'No fue posible completar la operación. Intenta de nuevo.';
}
