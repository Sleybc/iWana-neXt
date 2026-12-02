import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AUDIENCE_KEY, type RouteAudience } from '../decorators/audience.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import type { JwtPayload } from '../interfaces/jwt-payload.interface';

function forbidden(): ForbiddenException {
  // Mensaje genérico, como RolesGuard: no revela qué audiencia falta.
  return new ForbiddenException({
    code: 'FORBIDDEN',
    message: 'No tienes autorización para esta operación.',
  });
}

/**
 * Guard de audiencia (ADR-120 D1, RF-ACC-31, SR-3): separa tenant de plataforma con denegación
 * por defecto, porque `PermissionsGuard` deja pasar cualquier token de plataforma.
 *
 * - Va en `@UseGuards` de cada controlador del tenant, inmediatamente después de `JwtAuthGuard`;
 *   nunca como `APP_GUARD`, que correría antes de autenticar. El gate de arquitectura lo exige.
 * - Ruta sin `@TenantAudience`/`@PlatformAudience` → 403. Sin usuario autenticado → 403.
 * - Token del tenant → pasa si la ruta admite el tenant. Token de plataforma → pasa solo si su rol
 *   está en el conjunto declarado. El tipo sale del token verificado, nunca del rol (SR-4).
 * - Rutas `@Public()`: no hay token que clasificar; las decide `JwtAuthGuard`.
 */
@Injectable()
export class AudienceGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;

    const audience = this.reflector.getAllAndOverride<RouteAudience | undefined>(
      AUDIENCE_KEY,
      targets,
    );
    const user = context.switchToHttp().getRequest<{ user?: JwtPayload }>().user;
    if (!audience || !user) throw forbidden();

    if (user.type === 'tenant' && audience.tenant) return true;
    if (
      user.type === 'platform' &&
      (audience.platformRoles as readonly string[]).includes(user.role)
    ) {
      return true;
    }
    throw forbidden();
  }
}
