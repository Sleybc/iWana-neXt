import { MiddlewareConsumer, RequestMethod } from '@nestjs/common';
import { TenantMiddleware } from './tenant.middleware';

/**
 * Registra `TenantMiddleware` (fuente única; la usa `AppModule` y la prueba HTTP de cableado).
 *
 * - `/tenants` y `/tenants/**` son administración de plataforma (schema público): sin contexto.
 * - `/tenants/me` y `/tenants/me/**` son self-service del tenant autenticado: SÍ pasan por el
 *   middleware, porque desde la ola 7 de ADR-120 llevan `PermissionsGuard`, que calcula los
 *   permisos efectivos con `TenantContext` (sin él, `getOrThrow()` terminaba en un 400).
 *   El contexto sale del JWT verificado, nunca de `X-Tenant-Slug`. Sin esa cabecera un token de
 *   plataforma no abre contexto; con ella abre uno `public-header`, que no da acceso porque
 *   `AudienceGuard` rechaza el token de plataforma.
 * - `/health` queda fuera.
 *
 * Dos `apply` y no un `exclude` con excepción: Nest no admite «excluir salvo».
 */
export function applyTenantMiddleware(consumer: MiddlewareConsumer): void {
  consumer
    .apply(TenantMiddleware)
    .exclude(
      { path: 'tenants', method: RequestMethod.ALL },
      { path: 'tenants/*path', method: RequestMethod.ALL },
      { path: 'health', method: RequestMethod.GET },
    )
    .forRoutes({ path: '*path', method: RequestMethod.ALL });

  consumer
    .apply(TenantMiddleware)
    .forRoutes(
      { path: 'tenants/me', method: RequestMethod.ALL },
      { path: 'tenants/me/*path', method: RequestMethod.ALL },
    );
}
