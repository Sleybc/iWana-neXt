import { ApiError } from '@/lib/api-client';

/** Máximo de chips visibles en una línea antes de resumir el resto con «+N». */
export const SUBSCRIBER_TAG_VISIBLE_MAX = 3;

/** Color sugerido al crear una etiqueta nueva. */
export const SUBSCRIBER_TAG_DEFAULT_COLOR = '#2563EB';

/** Mensaje visible para los errores del catálogo y de la asignación de etiquetas. */
export function subscriberTagErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'SUBSCRIBER_TAG_NAME_TAKEN':
        return 'Ya existe una etiqueta con ese nombre.';
      case 'SUBSCRIBER_TAG_CATALOG_FULL':
        return 'Llegaste al máximo de etiquetas. Elimina alguna que ya no uses para crear otra.';
      case 'SUBSCRIBER_TAG_NOT_FOUND':
        return 'Esa etiqueta ya no existe. Actualiza la lista.';
      case 'PRIVACY_TITULAR_ANONYMIZED':
        return 'Los datos de este suscriptor fueron anonimizados; no se pueden cambiar sus etiquetas.';
      case 'PRIVACY_DATA_BLOCKED':
        return 'Los datos de este suscriptor están bloqueados; no se pueden cambiar sus etiquetas.';
      case 'VALIDATION_ERROR':
        return 'Revisa el nombre y el color de la etiqueta.';
      default:
        break;
    }
    if (error.status === 403) return 'No tienes acceso para cambiar etiquetas.';
  }
  return 'No pudimos guardar el cambio. Reintenta en unos minutos.';
}
