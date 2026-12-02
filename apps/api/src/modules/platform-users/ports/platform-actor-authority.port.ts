/**
 * Puerto de lectura de Usuarios de plataforma para otros módulos (ADR-120 SEC-1): confirma que
 * un actor que dice venir de la plataforma es de verdad un `SYSTEM_ADMIN` activo, sin exponer la
 * entidad ni su tabla.
 */
export abstract class PlatformActorAuthorityPort {
  abstract isActiveSystemAdmin(platformUserId: string): Promise<boolean>;
}
