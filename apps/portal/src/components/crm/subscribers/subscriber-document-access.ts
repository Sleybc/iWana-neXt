import { PersonType, type SubscriberListItem } from '@iwana/shared';
import { privacyErrorMessage } from '@/lib/privacy-error-message';

/**
 * Acceso al número de documento del titular (`crm.subscribers.document.read`).
 *
 * Sin el permiso la API entrega `documentNumber` ya enmascarado con
 * `documentNumberRestricted: true` y rechaza cualquier escritura del campo con 403
 * `SUBSCRIBER_DOCUMENT_WRITE_FORBIDDEN`. La UI muestra el valor tal cual llega
 * (nunca lo vuelve a enmascarar ni intenta reconstruirlo) y nunca lo envía al guardar.
 */
export const DOCUMENT_RESTRICTED_LABEL = 'Restringido por tu rol';

export const DOCUMENT_RESTRICTED_EDIT_HELP =
  'Restringido por tu rol: no puedes ver completo ni cambiar el número de documento.';

export const DOCUMENT_RESTRICTED_CREATE_HELP =
  'Restringido por tu rol: solo un perfil con acceso al documento puede registrarlo.';

export const DOCUMENT_RESTRICTED_CREATE_NATURAL_MESSAGE =
  'Tu perfil de acceso no permite registrar el número de documento. Pide a un administrador que cree este suscriptor.';

export const DOCUMENT_WRITE_FORBIDDEN_MESSAGE =
  'Tu perfil de acceso no permite registrar ni cambiar el número de documento. Pide a un administrador que lo haga.';

/** 403 de `PATCH /crm/subscribers/:id[/section/:section]`: cambiar el segmento exige `crm.contracts.manage` si hay servicios abiertos. */
export const SEGMENT_CHANGE_FORBIDDEN_MESSAGE =
  'No puedes cambiar el segmento: el cliente tiene servicios activos y tu perfil de acceso no permite gestionar servicios. Pide a un administrador que lo cambie.';

const DOCUMENT_WRITE_FORBIDDEN_CODE = 'SUBSCRIBER_DOCUMENT_WRITE_FORBIDDEN';
const SEGMENT_CHANGE_FORBIDDEN_CODE = 'SUBSCRIBER_SEGMENT_REQUIRES_CONTRACTS_MANAGE';

/** true cuando la API marcó el documento como restringido para quien lo lee. */
export function isDocumentNumberRestricted(
  subscriber: Pick<SubscriberListItem, 'documentNumberRestricted'> | null | undefined,
): boolean {
  return subscriber?.documentNumberRestricted === true;
}

/**
 * El indicador aplica al número de documento de persona natural; el NIT de persona
 * jurídica no viaja enmascarado.
 */
export function showsRestrictedDocument(
  subscriber: Pick<SubscriberListItem, 'documentNumberRestricted' | 'personType'>,
): boolean {
  return subscriber.personType !== PersonType.JURIDICA && isDocumentNumberRestricted(subscriber);
}

/** 403 de la API por intentar registrar o cambiar el documento sin el permiso. */
export function isDocumentWriteForbidden(error: unknown): boolean {
  return isForbiddenWithCode(error, DOCUMENT_WRITE_FORBIDDEN_CODE);
}

/** 403 de la API por cambiar el segmento de un cliente con servicios abiertos sin `crm.contracts.manage`. */
export function isSegmentChangeForbidden(error: unknown): boolean {
  return isForbiddenWithCode(error, SEGMENT_CHANGE_FORBIDDEN_CODE);
}

/** Alta o edición rechazada por protección de datos; `null` si es otro error. */
export function subscriberPrivacyMessage(error: unknown, editing = true): string | null {
  return editing
    ? privacyErrorMessage(
        error,
        'No se guardaron los cambios: los datos de este suscriptor o de su representante legal están bloqueados.',
        'Los datos de este suscriptor fueron anonimizados y ya no se pueden modificar.',
      )
    : privacyErrorMessage(
        error,
        'No se creó el suscriptor: los datos del titular o de su representante legal están bloqueados.',
        'No se creó el suscriptor: los datos de este titular fueron anonimizados.',
      );
}

/** Mensaje claro para los 403 de guardado que la API distingue por código; `null` si es otro error. */
export function saveForbiddenMessage(error: unknown): string | null {
  if (isDocumentWriteForbidden(error)) return DOCUMENT_WRITE_FORBIDDEN_MESSAGE;
  if (isSegmentChangeForbidden(error)) return SEGMENT_CHANGE_FORBIDDEN_MESSAGE;
  return null;
}

function isForbiddenWithCode(error: unknown, expected: string): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { status, code } = error as { status?: unknown; code?: unknown };
  return status === 403 && code === expected;
}
