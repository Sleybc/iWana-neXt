import { AuditAction } from './audit-action.enum';

/**
 * Clasificación del historial de cambios: única fuente para las tarjetas de la consola, el filtro
 * `group` / `part` (listados y exportaciones) y los resúmenes (`GET …/summary`).
 */

/** Acciones de acceso (grupo `access`). */
export const AUDIT_AUTH_ACTIONS = [
  AuditAction.LOGIN,
  AuditAction.LOGOUT,
  AuditAction.LOGIN_FAILED,
  AuditAction.REFRESH,
  AuditAction.ACCOUNT_LOCKED,
  AuditAction.EMAIL_VERIFIED,
] as const;

/** Acciones de permisos y seguridad. */
export const AUDIT_SECURITY_ACTIONS = [
  AuditAction.PASSWORD_CHANGED,
  AuditAction.PASSWORD_RESET_REQUESTED,
  AuditAction.PASSWORD_RESET_COMPLETED,
  AuditAction.MFA_ENABLED,
  AuditAction.MFA_DISABLED,
  AuditAction.MFA_SETUP_INITIATED,
] as const;

/** Cambios de estado de una empresa. */
export const AUDIT_TENANT_ACTIONS = [
  AuditAction.TENANT_PROVISIONED,
  AuditAction.TENANT_SUSPENDED,
  AuditAction.TENANT_ACTIVATED,
] as const;

/** Acciones siempre críticas, sin mirar qué cambió. */
export const AUDIT_CRITICAL_ACTIONS = [
  AuditAction.DELETE,
  AuditAction.ACCOUNT_LOCKED,
  AuditAction.MFA_DISABLED,
  AuditAction.TENANT_SUSPENDED,
  AuditAction.LOGIN_FAILED,
] as const;

export const AUDIT_MEDIUM_ACTIONS = [
  AuditAction.MFA_ENABLED,
  AuditAction.MFA_SETUP_INITIATED,
  AuditAction.PASSWORD_CHANGED,
  AuditAction.PASSWORD_RESET_REQUESTED,
  AuditAction.PASSWORD_RESET_COMPLETED,
  AuditAction.TENANT_PROVISIONED,
] as const;

/** Campos que vuelven crítico un `UPDATE`. */
export const AUDIT_CRITICAL_UPDATE_FIELDS = [
  'role',
  'mfaEnabled',
  // Exigir o dejar de exigir la verificación en dos pasos: a un usuario o a toda la empresa.
  'mfaRequired',
  'mfa_required_all',
  'status',
  'isActive',
  'password',
  // Permisos de un rol de empresa y roles de empresa asignados a un usuario.
  'permissions',
  'accessProfiles',
] as const;

/** Campos que vuelven medio un `UPDATE` sin campos críticos. */
export const AUDIT_MEDIUM_UPDATE_FIELDS = [
  'email',
  'name',
  'firstName',
  'lastName',
  'slug',
  'schemaName',
  'plan',
] as const;

/** Propiedad aditiva de cada entrada en `GET /audit-logs` y `GET /platform-audit-logs`. */
export interface AuditChangedFields {
  /**
   * Nombres (nunca valores) de los campos que cambiaron en un `UPDATE`. `null` en las filas que no
   * la tienen: ahí se compara `oldValue` con `newValue`.
   */
  changedFields: string[] | null;
}

export type AuditSeverity = 'critical' | 'medium' | 'info';

const includes = (list: readonly string[], value: string): boolean => list.includes(value);

/**
 * Importancia de un evento; `changedFields` solo se mira en los `UPDATE`. Si la entrada trae
 * {@link AuditChangedFields.changedFields}, se pasa esa lista; si es `null`, la diferencia.
 */
export function deriveAuditSeverity(
  action: string,
  changedFields: readonly string[] = [],
): AuditSeverity {
  if (includes(AUDIT_CRITICAL_ACTIONS, action)) return 'critical';
  if (action === AuditAction.UPDATE) {
    if (changedFields.some((f) => includes(AUDIT_CRITICAL_UPDATE_FIELDS, f))) return 'critical';
    if (changedFields.some((f) => includes(AUDIT_MEDIUM_UPDATE_FIELDS, f))) return 'medium';
    return 'info';
  }
  return includes(AUDIT_MEDIUM_ACTIONS, action) ? 'medium' : 'info';
}

/** Grupos del historial. Se solapan: un acceso fallido está en `critical` y en `access`. */
export const AUDIT_HISTORY_GROUPS = ['critical', 'access', 'security'] as const;
export type AuditHistoryGroup = (typeof AUDIT_HISTORY_GROUPS)[number];

/** Partes excluyentes de cada grupo (suman el grupo); `total` reparte el historial por importancia. */
export const AUDIT_HISTORY_PARTS = {
  critical: ['failedLogins', 'deletions', 'sensitiveChanges', 'other'],
  access: ['successful', 'failed', 'other'],
  security: ['passwords', 'twoStep', 'companies'],
  total: ['critical', 'medium', 'normal'],
} as const;

export type AuditHistoryParts = typeof AUDIT_HISTORY_PARTS;
export type AuditHistoryPart = AuditHistoryParts[keyof AuditHistoryParts][number];

/** `part` sin `group` pertenece al reparto del total. */
export function isAuditHistoryFilter(group?: AuditHistoryGroup, part?: AuditHistoryPart): boolean {
  return part === undefined || includes(AUDIT_HISTORY_PARTS[group ?? 'total'], part);
}

/** Ventanas móviles del resumen. */
export const AUDIT_HISTORY_WINDOWS = ['24h', '7d'] as const;
export type AuditHistoryWindow = (typeof AUDIT_HISTORY_WINDOWS)[number];

export type AuditHistoryGroupCounts = Record<AuditHistoryGroup, number>;

export type AuditHistoryPartCounts = {
  [K in keyof AuditHistoryParts]: Record<AuditHistoryParts[K][number], number>;
};

/** Respuesta de `GET /platform-audit-logs/summary` y `GET /audit-logs/summary`. */
export interface AuditHistorySummary {
  /** ISO 8601, inclusivo. `null` si el rango no tiene inicio (solo `toDate`). */
  from: string | null;
  /** ISO 8601, inclusivo. */
  to: string;
  /** Inicio (inclusivo) del periodo anterior, que acaba justo antes de `from`. */
  previousFrom: string | null;
  total: number;
  groups: AuditHistoryGroupCounts;
  parts: AuditHistoryPartCounts;
  previous: (AuditHistoryGroupCounts & { total: number }) | null;
}
