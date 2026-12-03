import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccessPermissionKey } from '@iwana/shared';
import { PERMISSIONS_KEY } from '../../access-control/decorators/permissions.decorator';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { NetworkAuthorizationFacade } from './network-authorization.facade';

export const SERVICE_AUTHORIZED_PERMISSIONS_KEY = 'serviceAuthorizedPermissions';

export interface ServiceAuthorizedPermissionsInput {
  keys: readonly AccessPermissionKey[];
  /** `allOf`: todas las claves; `anyOf`: basta una (SR2-01). */
  mode: 'allOf' | 'anyOf';
  /** Por qué decide el servicio y no `PermissionsGuard`, en una línea. */
  reason: string;
}

/**
 * Guard del marcador D-1 (SR2-03): exige la clave en algún alcance, de empresa o de cualquier sede,
 * antes del handler y sin bloqueos. La decisión por la sede del recurso la toma el servicio con
 * `NetworkAuthorizationFacade`. Sin marcador niega.
 */
@Injectable()
export class ServiceAuthorizedPermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authorization: NetworkAuthorizationFacade,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const input = this.reflector.get<ServiceAuthorizedPermissionsInput | undefined>(
      SERVICE_AUTHORIZED_PERMISSIONS_KEY,
      context.getHandler(),
    );
    const user = context.switchToHttp().getRequest<{ user?: JwtPayload }>().user;
    if (!input || input.keys.length === 0 || !user?.sub || user.type !== 'tenant') {
      throw this.forbidden();
    }
    let granted = 0;
    for (const key of input.keys) {
      if (await this.authorization.hasActionInAnyScope(user.sub, key)) granted += 1;
      else if (input.mode === 'allOf') throw this.forbidden();
    }
    if (granted === 0) throw this.forbidden();
    return true;
  }

  private forbidden(): ForbiddenException {
    return new ForbiddenException({
      code: 'FORBIDDEN',
      message: 'No tienes autorización para esta operación.',
    });
  }
}

/**
 * Marcador D-1 (ADR-120 ola 2): el servicio autoriza con la sede del recurso mediante
 * `NetworkAuthorizationFacade`, así que no lleva `PermissionsGuard` (le quitaría el acceso a un
 * perfil de sede). Declara también las claves en `@Permissions` para la foto y OpenAPI. La lista
 * de handlers marcados es cerrada: `permission-authority.arch.spec.ts`, regla 2.
 */
export const ServiceAuthorizedPermissions = (input: ServiceAuthorizedPermissionsInput) =>
  applyDecorators(
    SetMetadata(PERMISSIONS_KEY, [...input.keys]),
    SetMetadata(SERVICE_AUTHORIZED_PERMISSIONS_KEY, input),
    UseGuards(ServiceAuthorizedPermissionsGuard),
  );
