import type { ApiError } from '@/lib/api-client';

const FORBIDDEN_FALLBACK = 'No tienes permisos para gestionar usuarios.';

/**
 * Un 403 del API trae su motivo real (p. ej. no reiniciar la contraseña de otro
 * administrador); el genérico queda solo de respaldo cuando el mensaje viene vacío.
 */
export function getForbiddenUsersMessage(error: ApiError): string {
  return error.message.trim() || FORBIDDEN_FALLBACK;
}
