import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AccessPermissionKey } from '@iwana/shared';
import type { RequestWithEffectivePermissions } from '../guards/permissions.guard';

/**
 * Permisos efectivos con que el `PermissionsGuard` dejó pasar el request (ADR-120 D4, H-4): quien
 * decide con ellos no vuelve a leer la caché. `undefined` con sede, en tokens de plataforma y en
 * rutas sin `@Permissions`; quien los recibe así los trata como ninguno (SR-09).
 */
export const RequestPermissions = createParamDecorator(
  (_data: unknown, context: ExecutionContext): readonly AccessPermissionKey[] | undefined =>
    context.switchToHttp().getRequest<RequestWithEffectivePermissions>().effectivePermissions,
);

/**
 * Permisos de empresa (sin sede) de un handler con `@SiteScopedPermissions` (SR8-02): para lo que
 * no debe decidir un perfil de sede. `undefined` fuera de esos handlers y en tokens de plataforma.
 */
export const RequestTenantPermissions = createParamDecorator(
  (_data: unknown, context: ExecutionContext): readonly AccessPermissionKey[] | undefined =>
    context.switchToHttp().getRequest<RequestWithEffectivePermissions>().tenantEffectivePermissions,
);
