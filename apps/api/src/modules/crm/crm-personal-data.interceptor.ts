import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, map } from 'rxjs';
import type { RequestWithEffectivePermissions } from '../access-control/guards/permissions.guard';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import {
  crmGroupAllowed,
  crmProjectionAccess,
  projectCrmPersonalData,
  stripDeniedWriteFields,
  type CrmSurfaceMode,
} from './crm-personal-projection';

const CRM_SURFACE_KEY = 'crmPersonalSurface';

/** Marca un handler de listado: sus campos personales salen por las claves `.list` (D-3). */
export const CrmListSurface = () => SetMetadata(CRM_SURFACE_KEY, 'list' satisfies CrmSurfaceMode);

/**
 * ADR-120 ola 5, D-3: proyecta por grupos los datos personales del titular que una respuesta de
 * CRM incrusta, en cualquier profundidad. Decide con los permisos que el `PermissionsGuard` dejó
 * en el request (H-4); sin ellos, la proyección mínima (SR-09). El documento sigue su regla de
 * S-13 en `DocumentFieldsAccessInterceptor`.
 */
@Injectable()
export class CrmPersonalDataInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context
      .switchToHttp()
      .getRequest<RequestWithEffectivePermissions & { user?: JwtPayload }>();
    const mode =
      this.reflector.get<CrmSurfaceMode | undefined>(CRM_SURFACE_KEY, context.getHandler()) ??
      'record';
    const allowed = crmGroupAllowed(
      crmProjectionAccess(request.effectivePermissions, request.user?.type === 'platform'),
      mode,
    );
    const writes = ['POST', 'PUT', 'PATCH'].includes(
      (context.switchToHttp().getRequest<{ method?: string }>().method ?? '').toUpperCase(),
    );
    // Sin permisos en el request (guard ausente) no hay con qué decidir qué se lee: el guard de la ruta
    // es quien autoriza la escritura y no se recorta nada.
    if (writes && request.effectivePermissions !== undefined) {
      stripDeniedWriteFields((request as { body?: unknown }).body, allowed);
    }
    return next.handle().pipe(map((response) => projectCrmPersonalData(response, allowed)));
  }
}
