import { deriveAuditSeverity, type AuditSeverity } from '@iwana/shared';
import type { Tone } from '@iwana/ui';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';

/** Nivel de criticidad de un evento de auditoría */
export type Severity = AuditSeverity;

/** Misma regla con la que el servidor cuenta y filtra el historial. */
export function deriveSeverity(
  action: string,
  _entityType: string,
  diff: Array<{ field: string }> = [],
): Severity {
  return deriveAuditSeverity(
    action,
    diff.map((d) => d.field),
  );
}

/** Tono del DS de una severidad: lo consumen el `Badge` y el punto de la fila. */
export function severityTone(severity: Severity): Tone {
  switch (severity) {
    case 'critical':
      return 'error';
    case 'medium':
      return 'warning';
    case 'info':
    default:
      return 'neutral';
  }
}

/** Retorna la etiqueta legible para una severidad */
export function severityLabel(severity: Severity): string {
  switch (severity) {
    case 'critical':
      return PLATFORM_UI_COPY.audit.severityCritical;
    case 'medium':
      return PLATFORM_UI_COPY.audit.severityMedium;
    case 'info':
    default:
      return PLATFORM_UI_COPY.audit.severityNormal;
  }
}
