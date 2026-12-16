import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import type { AccessPermissionKey, UserRole } from '@iwana/shared';
import { ANY_OF_PERMISSIONS_KEY } from '../decorators/any-of-permissions.decorator';
import {
  READ_SCOPE_PERMISSIONS_KEY,
  resolveReadAccessScope,
  type ReadScopePermissionsInput,
} from '../decorators/read-scope-permissions.decorator';
import {
  SITE_SCOPED_PERMISSIONS_KEY,
  type SiteScopeInput,
} from '../decorators/site-scoped-permissions.decorator';
import { categoryKeys } from './category-keys';

/**
 * Doble de `PermissionsGuard` para specs HTTP de rutas sin techo de roles (ADR-120 ola 3): exige
 * TODAS las claves del handler con las de la plantilla estándar de la categoría del usuario. Así
 * los 403 por categoría siguen probándose sin levantar `EffectivePermissionsService`.
 */
export class TemplatePermissionsGuard {
  canActivate(context: ExecutionContext): boolean {
    const required =
      (Reflect.getMetadata('permissions', context.getHandler()) as AccessPermissionKey[]) ??
      (Reflect.getMetadata('permissions', context.getClass()) as AccessPermissionKey[]) ??
      [];
    const user = context
      .switchToHttp()
      .getRequest<{ user?: { role: UserRole; type?: string } }>().user;
    if (required.length === 0) return true;
    // Como el guard real: un token de plataforma no pasa por permisos de tenant (lo limita la audiencia).
    if (user?.type === 'platform') return true;
    const granted = user ? categoryKeys(user.role) : new Set<AccessPermissionKey>();
    // Como el guard real: con «cualquiera de» (`@ReadScopePermissions`) basta una de sus claves.
    const readScope = (Reflect.getMetadata(READ_SCOPE_PERMISSIONS_KEY, context.getHandler()) ??
      Reflect.getMetadata(READ_SCOPE_PERMISSIONS_KEY, context.getClass())) as
      | ReadScopePermissionsInput
      | undefined;
    const anyOf = Reflect.getMetadata(ANY_OF_PERMISSIONS_KEY, context.getHandler()) === true;
    const allowed = readScope
      ? resolveReadAccessScope(granted, readScope) !== null
      : anyOf
        ? required.some((key) => granted.has(key))
        : required.every((key) => granted.has(key));
    if (!allowed) {
      throw new ForbiddenException('No tiene permisos para ejecutar esta accion.');
    }
    return true;
  }
}

/**
 * Igual que `TemplatePermissionsGuard`, y además deja en el request los permisos de la plantilla
 * como el guard real (ADR-120 ola 8): `effectivePermissions` cuando decide sin sede, y
 * `tenantEffectivePermissions` solo en handlers con `@SiteScopedPermissions`. Con sede presente
 * no hay `effectivePermissions`, porque el guard real decidió con los de esa sede.
 */
export class RequestTemplatePermissionsGuard extends TemplatePermissionsGuard {
  override canActivate(context: ExecutionContext): boolean {
    const allowed = super.canActivate(context);
    const request = context.switchToHttp().getRequest<{
      user?: { role: UserRole; type?: string };
      params?: Record<string, unknown>;
      query?: Record<string, unknown>;
      body?: Record<string, unknown>;
      effectivePermissions?: AccessPermissionKey[];
      tenantEffectivePermissions?: AccessPermissionKey[];
    }>();
    if (!request.user || request.user.type === 'platform') return allowed;
    const keys = [...categoryKeys(request.user.role)];
    const siteScope = (Reflect.getMetadata(SITE_SCOPED_PERMISSIONS_KEY, context.getHandler()) ??
      Reflect.getMetadata(SITE_SCOPED_PERMISSIONS_KEY, context.getClass())) as
      | SiteScopeInput
      | undefined;
    const site: unknown = siteScope ? request[siteScope.from]?.[siteScope.key] : undefined;
    if (!(typeof site === 'string' && site.length > 0)) request.effectivePermissions = keys;
    if (siteScope) request.tenantEffectivePermissions = keys;
    return allowed;
  }
}
