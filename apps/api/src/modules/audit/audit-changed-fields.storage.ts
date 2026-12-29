/**
 * Almacenamiento interno de la lista de campos cambiados: va dentro de `new_value` bajo
 * {@link AUDIT_CHANGED_FIELDS_KEY} (sin columna propia) y la lectura la separa. Solo lo usa `audit`.
 */
import { AuditAction } from '@iwana/shared';
import { changedFieldsBetween, normalizeAuditFieldNames } from './audit-changed-fields';
import { sanitizeAuditPayload } from './audit-sanitize.policy';
import type { AuditEntryInput } from './interfaces/audit-entry.interface';

/** Empieza por `_`: ni un cuerpo de petición ni una entidad producen esta clave. */
export const AUDIT_CHANGED_FIELDS_KEY = '_auditChangedFields';

/** `new_value` a persistir: ignora cualquier clave reservada entrante y añade la lista propia. */
export function withChangedFields(
  newValue: Record<string, unknown> | null,
  changedFields: readonly string[] | undefined,
): Record<string, unknown> | null {
  const { newValue: clean } = splitChangedFields(newValue);
  if (!changedFields) return clean;
  return { ...clean, [AUDIT_CHANGED_FIELDS_KEY]: normalizeAuditFieldNames(changedFields) };
}

/** Identificador normalizado de la entidad; lo que no es UUID se guarda igual. */
export function storedEntityId(entityId: string): string {
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(entityId)
    ? entityId.toLowerCase()
    : entityId;
}

/** `new_value` saneado de una entrada, con la lista de campos cambiados si es un `UPDATE`. */
export function storedNewValue(entry: AuditEntryInput): Record<string, unknown> | null {
  const { oldValue, newValue } = entry;
  const changed =
    entry.action !== AuditAction.UPDATE
      ? undefined
      : (entry.changedFields ??
        (oldValue && newValue ? changedFieldsBetween(oldValue, newValue) : undefined));
  return withChangedFields(sanitizeAuditPayload(newValue ?? null), changed);
}

/** Separa la clave reservada de `new_value` para devolverla como propiedad aparte. */
export function splitChangedFields(stored: Record<string, unknown> | null): {
  newValue: Record<string, unknown> | null;
  changedFields: string[] | null;
} {
  if (!stored || !(AUDIT_CHANGED_FIELDS_KEY in stored)) {
    return { newValue: stored, changedFields: null };
  }
  const { [AUDIT_CHANGED_FIELDS_KEY]: list, ...rest } = stored;
  return {
    newValue: Object.keys(rest).length > 0 ? rest : null,
    changedFields: Array.isArray(list)
      ? list.filter((n): n is string => typeof n === 'string')
      : null,
  };
}
