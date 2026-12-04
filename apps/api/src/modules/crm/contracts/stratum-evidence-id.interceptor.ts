import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { AccessPermissionKey } from '@iwana/shared';
import { Observable, map } from 'rxjs';
import type { RequestWithEffectivePermissions } from '../../access-control/guards/permissions.guard';
import { isRecord } from '../document-fields-access.interceptor';

/**
 * SECD3-02: el id del soporte de estrato apunta a un recibo con la dirección del predio. Sin
 * `crm.subscribers.address.read` sale en null; `hasStratumEvidence` conserva la señal (F-15).
 * Sin permisos en el request (plataforma, ruta sin `@Permissions`) se trata como ninguno (SR-09).
 */
@Injectable()
export class StratumEvidenceIdInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<RequestWithEffectivePermissions>();
    if (request.effectivePermissions?.includes(AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ)) {
      return next.handle();
    }
    const hide = (item: unknown): unknown =>
      isRecord(item) && 'stratumEvidenceMediaId' in item
        ? { ...item, stratumEvidenceMediaId: null }
        : item;
    return next.handle().pipe(
      map((response) => {
        if (!isRecord(response) || !('data' in response)) return response;
        const { data } = response;
        return { ...response, data: Array.isArray(data) ? data.map(hide) : hide(data) };
      }),
    );
  }
}
