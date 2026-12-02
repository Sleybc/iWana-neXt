import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { AccessPermissionKey } from '@iwana/shared';
import { Observable, map } from 'rxjs';
import type { RequestWithEffectivePermissions } from '../access-control/guards/permissions.guard';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { maskDocumentNumber } from './subscribers/subscriber-projection';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * S-13: campos de documento con la regla de `crm.subscribers.document.read` en todo un
 * controlador. Sin el permiso, la respuesta los entrega enmascarados en `data` (objeto o
 * lista) y escribirlos responde 403, igual que `documentNumber` del suscriptor: así un valor
 * enmascarado nunca se guarda. Plataforma conserva la escritura, como en el alta del suscriptor.
 *
 * Decide con los permisos que el `PermissionsGuard` dejó en el request (ADR-120 D4, H-4); sin
 * ellos (token de plataforma, ruta sin `@Permissions`) enmascara, como
 * `BillingBuyerDocumentAccessInterceptor`. Ninguna ruta de estos controladores es de sede.
 */
@Injectable()
export abstract class DocumentFieldsAccessInterceptor implements NestInterceptor {
  protected abstract readonly fields: readonly string[];
  /** Campos que nunca salen, tenga o no el permiso (cifrado y huella del documento). */
  protected readonly omittedFields: readonly string[] = [];

  /** Registro del body donde llegan los campos que se escriben. */
  protected writtenFields(body: Record<string, unknown>): Record<string, unknown> {
    return body;
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context
      .switchToHttp()
      .getRequest<RequestWithEffectivePermissions & { user?: JwtPayload; body?: unknown }>();
    const user = request.user;
    const canReadDocument = (request.effectivePermissions ?? []).includes(
      AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
    );

    if (!canReadDocument && user?.type !== 'platform' && isRecord(request.body)) {
      const written = this.writtenFields(request.body);
      if (this.fields.some((field) => written[field] !== undefined)) {
        throw new ForbiddenException({
          code: 'SUBSCRIBER_DOCUMENT_WRITE_FORBIDDEN',
          message: 'No tienes autorización para registrar o cambiar el número de documento.',
        });
      }
    }

    if (canReadDocument && this.omittedFields.length === 0) return next.handle();

    return next.handle().pipe(
      map((response) => {
        if (!isRecord(response) || !('data' in response)) return response;
        const { data } = response;
        const project = (item: unknown) => this.project(item, canReadDocument);
        return { ...response, data: Array.isArray(data) ? data.map(project) : project(data) };
      }),
    );
  }

  private project(item: unknown, canReadDocument: boolean): unknown {
    const touched = [...this.omittedFields, ...(canReadDocument ? [] : this.fields)];
    if (!isRecord(item) || !touched.some((field) => field in item)) return item;
    const projected: Record<string, unknown> = { ...item };
    for (const field of this.omittedFields) delete projected[field];
    if (!canReadDocument) {
      for (const field of this.fields) {
        const value = projected[field];
        if (typeof value === 'string') projected[field] = maskDocumentNumber(value);
      }
    }
    return projected;
  }
}
