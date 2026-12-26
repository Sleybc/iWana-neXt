import { AUDIT_CRITICAL_UPDATE_FIELDS, AUDIT_MEDIUM_UPDATE_FIELDS } from '@iwana/shared';
import { auditChanges } from './computeDiff';

/** Configuración de la empresa: parte de los campos medios, con menos prioridad que la identidad. */
const CONFIG_FIELDS = ['slug', 'schemaName', 'plan'];

/** Campos de mayor prioridad para identificar el cambio clave en un UPDATE */
const PRIORITY_GROUPS: readonly (readonly string[])[] = [
  AUDIT_CRITICAL_UPDATE_FIELDS,
  AUDIT_MEDIUM_UPDATE_FIELDS.filter((field) => !CONFIG_FIELDS.includes(field)),
  CONFIG_FIELDS,
];

/** Campos de auditoría interna / internos de producto que no se muestran como cambio clave */
const SKIP_FIELDS = new Set(['updatedAt', 'createdAt', 'lastLoginAt', 'id', 'slug', 'schemaName']);

/** Campos de identidad para CREATE/DELETE */
const IDENTITY_FIELDS = ['email', 'name', 'firstName'];

export interface KeyChange {
  field: string;
  oldVal: unknown;
  newVal: unknown;
  /** Cantidad de cambios adicionales en el mismo evento */
  extraCount: number;
  /** Viene de la lista del servidor: un valor `undefined` no llegó. */
  listed?: boolean;
}

/** Elige el cambio por jerarquía (seguridad → identidad → config → primero). */
function mostRelevant(diffs: ReturnType<typeof auditChanges>): KeyChange | null {
  const match =
    PRIORITY_GROUPS.map((group) => diffs.find((d) => group.includes(d.field))).find(Boolean) ??
    diffs[0];
  if (!match) return null;
  return { field: match.field, oldVal: match.old, newVal: match.new, extraCount: diffs.length - 1 };
}

/**
 * Selecciona el cambio más relevante de un evento de auditoría para mostrarlo
 * en la fila básica. Usa jerarquía: seguridad → identidad → config → primer diff.
 */
export function pickKeyChange(
  oldValue: Record<string, unknown> | null,
  newValue: Record<string, unknown> | null,
  action: string,
  changedFields?: readonly string[] | null,
): KeyChange | null {
  if (action === 'UPDATE' && changedFields) {
    const listed = mostRelevant(
      auditChanges(oldValue, newValue, changedFields).filter((d) => !SKIP_FIELDS.has(d.field)),
    );
    return listed ? { ...listed, listed: true } : null;
  }
  if (!oldValue && !newValue) return null;

  if (action === 'UPDATE' && oldValue && newValue) {
    const allDiffs: Array<{ field: string; old: unknown; new: unknown }> = [];
    const allKeys = new Set([...Object.keys(oldValue), ...Object.keys(newValue)]);

    for (const key of allKeys) {
      if (SKIP_FIELDS.has(key)) continue;
      if (JSON.stringify(oldValue[key]) !== JSON.stringify(newValue[key])) {
        allDiffs.push({ field: key, old: oldValue[key], new: newValue[key] });
      }
    }

    return mostRelevant(allDiffs);
  }

  if (action === 'CREATE' && newValue) {
    const field = IDENTITY_FIELDS.find((k) => k in newValue && Boolean(newValue[k]));
    if (field) {
      return { field, oldVal: null, newVal: newValue[field], extraCount: 0 };
    }
  }

  if (action === 'DELETE' && oldValue) {
    const field = IDENTITY_FIELDS.find((k) => k in oldValue && Boolean(oldValue[k]));
    if (field) {
      return { field, oldVal: oldValue[field], newVal: null, extraCount: 0 };
    }
  }

  return null;
}
