import { ApiError } from '@/lib/api-client';

export function getSafeCrmErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) {
    return fallback;
  }

  switch (error.code) {
    case 'VALIDATION_ERROR':
      return 'Revisa la información indicada e inténtalo de nuevo.';
    case 'FORBIDDEN':
    case 'INSUFFICIENT_PERMISSIONS':
      return 'No tienes permisos para completar esta acción.';
    case 'EXPEDIENTE_INSTALLATION_VISIT_REQUIRED':
      return 'Para pasar a Instalación agendada, primero agenda la visita de instalación en Programación.';
    case 'EXPEDIENTE_STAGE_CLOSED':
    case 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED':
      // El texto de la API dice por qué está cerrada la etapa o qué autorización falta, y qué hacer.
      return error.message;
    case 'CONSENT_ALREADY_ACCEPTED':
      return 'Esta autorización ya está registrada como aceptada.';
    case 'CONSENT_NOT_REVOCABLE':
      return 'No hay una aceptación vigente que revocar. Actualiza la página para ver el estado actual.';
    case 'CONSENT_MANAGED_BY_SUBSCRIBER':
      return 'El retiro de esta autorización se gestiona como solicitud del titular en Cumplimiento del suscriptor.';
    case 'PRIVACY_DATA_BLOCKED':
      return 'Los datos del titular están bloqueados. No es posible hacer este cambio.';
    case 'PRIVACY_TITULAR_ANONYMIZED':
      return 'Los datos del titular fueron anonimizados y ya no se pueden modificar.';
    case 'NOT_FOUND':
      return 'La oportunidad ya no está disponible.';
    default:
      return fallback;
  }
}

/** Faltantes que la API devuelve en `details.missingFields` al rechazar una transición. */
export function readMissingFields(error: unknown): string[] {
  const missing =
    error instanceof ApiError
      ? (error.details as { missingFields?: unknown } | undefined)?.missingFields
      : undefined;
  return Array.isArray(missing)
    ? missing.filter((field): field is string => typeof field === 'string')
    : [];
}

export function formatMissingFieldsMessage(missing: string[], limit = 3): string {
  const preview = missing.slice(0, limit).join(', ');
  const extra = missing.length > limit ? ` y ${missing.length - limit} más` : '';
  return `No es posible avanzar al estado seleccionado. Faltantes: ${preview}${extra}.`;
}

/** La API rechaza descartar con una visita de instalación vigente; comparte el 409 con `EXPEDIENTE_CHANGED`, se distingue por `code`. */
export function isDiscardVisitActiveError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 409 &&
    error.code === 'EXPEDIENTE_DISCARD_VISIT_ACTIVE'
  );
}
