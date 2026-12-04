import { RESTRICTED_BY_PERMISSIONS_LABEL } from '@/components/scheduling/visit-request-field-access';

/** Soporte de identidad que la API no entrega sin `crm.subscribers.document.read` (ADR-120 B-17). */
export const DOCUMENT_SUPPORT_RESTRICTED_LABEL = RESTRICTED_BY_PERMISSIONS_LABEL;

/** `fileName` llega null cuando la API lo retira por permisos (B-17). */
export const DOCUMENT_FILE_NAME_FALLBACK = 'Nombre no disponible';

export function documentFileLabel(fileName: string | null | undefined): string {
  return fileName?.trim() || DOCUMENT_FILE_NAME_FALLBACK;
}
