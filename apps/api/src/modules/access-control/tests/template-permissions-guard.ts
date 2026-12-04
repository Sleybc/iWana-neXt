import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import type { AccessPermissionKey, UserRole } from '@iwana/shared';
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
    if (!required.every((key) => granted.has(key))) {
      throw new ForbiddenException('No tiene permisos para ejecutar esta accion.');
    }
    return true;
  }
}
