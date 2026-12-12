import { AuditAction } from './audit-action.enum';

/**
 * Acciones de sesión que el Centro de control oculta de «Actividad reciente».
 * `GET /api/v1/platform-audit-logs?excludeSessionEvents=true` las filtra en servidor
 * (contrato 2026-11-21, PROMPT-WEB-CENTRO-CONTROL-PULSO-FASE2-v1.0).
 */
export const AUDIT_SESSION_ACTIONS = [
  AuditAction.LOGIN,
  AuditAction.LOGOUT,
  AuditAction.LOGIN_FAILED,
  AuditAction.REFRESH,
] as const;

/**
 * Lecturas auditadas (p. ej. `GET tenants/usage`, ADR-114; consultas a datos personales): se
 * conservan en el historial, pero no son actividad. `excludeAccessEvents=true` las saca del feed
 * en las dos auditorías: `GET /api/v1/platform-audit-logs` y `GET /api/v1/audit-logs` (riesgo 100).
 */
export const AUDIT_ACCESS_ACTIONS = [AuditAction.LIST_ACCESS, AuditAction.RECORD_ACCESS] as const;
