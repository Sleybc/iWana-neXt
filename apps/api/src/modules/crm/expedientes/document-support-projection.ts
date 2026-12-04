import { AccessPermissionKey } from '@iwana/shared';
import {
  IDENTITY_DOCUMENT_SUPPORT_KEYS,
  type ExpedienteDocumentSupportResponseDto,
} from './document-support.types';

type Permissions = readonly AccessPermissionKey[] | undefined;

export function canReadSupportDocuments(permissions: Permissions): boolean {
  return permissions?.includes(AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ) === true;
}

/**
 * B-17: `fileName` y `note` son datos personales y salen solo con `crm.subscribers.document.read`.
 * Los soportes de identidad, además, no listan sus versiones sin esa clave. El resumen cuenta
 * estados y no lleva datos personales, así que se conserva.
 */
export function projectDocumentSupportsForRead(
  response: ExpedienteDocumentSupportResponseDto,
  permissions: Permissions,
): ExpedienteDocumentSupportResponseDto {
  // Cierra ante una forma inesperada: sin items no se devuelve nada.
  if (!Array.isArray(response?.items)) return { ...response, items: [] };
  if (canReadSupportDocuments(permissions)) return response;
  return {
    ...response,
    items: response.items.map((item) =>
      IDENTITY_DOCUMENT_SUPPORT_KEYS.includes(item.key)
        ? {
            ...item,
            versions: [],
            restricted: true,
            requiredPermission: AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
          }
        : {
            ...item,
            versions: item.versions.map((version) => ({ ...version, fileName: null, note: null })),
          },
    ),
  };
}

/**
 * SECD3-01: la ficha y el listado del expediente solo necesitan contar versiones. Se reduce cada
 * soporte a `{ versions: [{ status }] }`, sin id, nombre, nota, autor ni archivo almacenado.
 * Cierra ante una forma inesperada (no objeto: null; versiones que no son lista: vacías).
 */
export function reduceDocumentSupportsToStatus<T extends object>(record: T): T {
  const source = record as T & { documentSupports?: unknown };
  if (!('documentSupports' in source) || source.documentSupports == null) return record;
  const supports = source.documentSupports;
  if (typeof supports !== 'object' || Array.isArray(supports)) {
    return { ...record, documentSupports: null };
  }
  const reduced: Record<string, { versions: Array<{ status: unknown }> }> = {};
  for (const [key, item] of Object.entries(supports as Record<string, unknown>)) {
    const versions = (item as { versions?: unknown } | null)?.versions;
    reduced[key] = {
      versions: Array.isArray(versions)
        ? versions.map((version) => ({ status: (version as { status?: unknown } | null)?.status }))
        : [],
    };
  }
  return { ...record, documentSupports: reduced };
}
