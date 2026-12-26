import { AUDIT_AUTH_ACTIONS, AUDIT_SECURITY_ACTIONS, AUDIT_TENANT_ACTIONS } from '@iwana/shared';
import { describePlatformActionLabel } from '@/lib/platform-audit-vocabulary';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';

function lookupVerb(action: string): string {
  const key = action.toLowerCase() as keyof typeof PLATFORM_UI_COPY.audit.actionVerbs;
  return PLATFORM_UI_COPY.audit.actionVerbs[key] ?? 'registró un cambio en';
}

/** Retorna el verbo en pasado para una acción del historial */
export function actionVerb(action: string): string {
  return lookupVerb(action);
}

/** Retorna la etiqueta legible para una acción del historial */
export function actionLabel(action: string): string {
  return describePlatformActionLabel(action);
}

/** Conjunto de acciones relacionadas con autenticación */
export const AUTH_ACTIONS = new Set<string>(AUDIT_AUTH_ACTIONS);

/** Conjunto de acciones relacionadas con permisos y seguridad */
export const SECURITY_ACTIONS = new Set<string>(AUDIT_SECURITY_ACTIONS);

/** Conjunto de acciones relacionadas con cambios de empresa */
export const TENANT_ACTIONS = new Set<string>(AUDIT_TENANT_ACTIONS);

/** Variante de `Badge` de una acción: una sola fuente para las filas de Lectura y de Detalle. */
export function actionBadgeVariant(
  action: string,
): 'success' | 'warning' | 'error' | 'primary' | 'neutral' {
  if (action === 'CREATE') return 'success';
  if (action === 'UPDATE') return 'warning';
  if (action === 'DELETE') return 'error';
  if (AUTH_ACTIONS.has(action)) return 'primary';
  return 'neutral';
}
