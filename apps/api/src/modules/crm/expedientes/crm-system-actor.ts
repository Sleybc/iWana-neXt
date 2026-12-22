/** Cierre automático al activar el servicio: listener de MOD13 (ADR-027). */
export const ACTIVATION_SYSTEM_ACTOR = 'network-worker';
/** Etapa que sigue a la visita de instalación (spec MOD05 2026-12-21, R6). */
export const INSTALLATION_STAGE_SYSTEM_ACTOR = 'installation-stage-sync';

/**
 * Autor de los cambios de etapa sin persona. `status_changes.changed_by` es uuid obligatorio; mismo
 * valor que el barrido de retención de privacidad (`RETENTION_EXPIRY_SYSTEM_ACTOR`).
 */
export const CRM_SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000';
export const CRM_SYSTEM_ACTOR_NAME = 'Sistema';

export function isCrmSystemActor(actorUserId: string): boolean {
  return actorUserId === ACTIVATION_SYSTEM_ACTOR || actorUserId === INSTALLATION_STAGE_SYSTEM_ACTOR;
}
