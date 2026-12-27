/**
 * Vocabulario canónico de historial de cambios (action / entityType) en el portal.
 * Los nombres viven en `@iwana/shared`, que también usa la exportación CSV.
 * Nunca devolver el enum crudo ni un identificador.
 */
import { auditActionLabel, auditEntityTypeLabel } from '@iwana/shared';

export { auditActionLabel, auditEntityTypeLabel };

const AUDIT_SESSION_ACTIONS = new Set(['LOGIN', 'LOGOUT', 'REFRESH', 'LOGIN_FAILED']);

/** Línea visible para campana e historial: acción · entidad. Sin id ni comodín «registro». */
export function auditFeedSummary(action: string, entityType: string): string {
  const actionLabel = auditActionLabel(action);
  if (AUDIT_SESSION_ACTIONS.has(action.trim().toUpperCase())) {
    return actionLabel;
  }
  const entityLabel = auditEntityTypeLabel(entityType);
  if (!entityLabel) {
    return actionLabel;
  }
  return `${actionLabel} · ${entityLabel}`;
}
