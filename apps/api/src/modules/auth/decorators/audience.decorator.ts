import { SetMetadata } from '@nestjs/common';
import type { PlatformRole } from '@iwana/shared';

/** Clave de metadata de `AudienceGuard`. */
export const AUDIENCE_KEY = 'iwana:audience';

/** Audiencia de una ruta (ADR-120 D1, RF-ACC-31, SR-3). */
export interface RouteAudience {
  /** La atienden los tokens del tenant. */
  tenant: boolean;
  /** Roles de plataforma admitidos: el conjunto exacto que hoy admite su `@Roles` (P-5). */
  platformRoles: readonly PlatformRole[];
}

/**
 * Ruta del tenant. Sin argumentos, ningún token de plataforma pasa; con ellos, solo esos roles.
 * Se declara por controlador y, donde los handlers difieren, por handler (el handler manda).
 */
export const TenantAudience = (...platformRoles: PlatformRole[]) =>
  SetMetadata<string, RouteAudience>(AUDIENCE_KEY, { tenant: true, platformRoles });

/** Ruta solo de plataforma dentro de un controlador del tenant. */
export const PlatformAudience = (...platformRoles: PlatformRole[]) =>
  SetMetadata<string, RouteAudience>(AUDIENCE_KEY, { tenant: false, platformRoles });
