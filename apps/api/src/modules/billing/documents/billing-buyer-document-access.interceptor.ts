import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { AccessPermissionKey } from '@iwana/shared';
import { Observable, map } from 'rxjs';
import { maskDocumentNumber } from '../../../common/crypto/fiscal-document.util';
import { RequestWithEffectivePermissions } from '../../access-control/guards/permissions.guard';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Documento del adquirente con la regla de `crm.subscribers.document.read` (SEC-2, como S-13):
 * sin el permiso, `buyerSnapshot.documentNumber` sale enmascarado. Lo demás no cambia.
 */
export function maskBillingBuyerDocument<T>(document: T, canReadDocument: boolean): T {
  if (canReadDocument || !isRecord(document) || !isRecord(document['buyerSnapshot'])) {
    return document;
  }
  const buyer = document['buyerSnapshot'];
  if (typeof buyer['documentNumber'] !== 'string') return document;
  return {
    ...document,
    buyerSnapshot: { ...buyer, documentNumber: maskDocumentNumber(buyer['documentNumber']) },
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Enmascara cada documento que aparezca en la respuesta, a cualquier profundidad: así un handler
 * con otra forma (`data`, lista, resumen que incrusta facturas) no se escapa. Solo recorre
 * objetos planos y listas; `Buffer`, `Date` y demás instancias pasan intactas.
 */
export function maskBillingBuyerDocuments(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(maskBillingBuyerDocuments);
  if (!isPlainRecord(value)) return value;
  const masked = maskBillingBuyerDocument(value, false);
  return Object.fromEntries(
    Object.entries(masked).map(([key, entry]) => [key, maskBillingBuyerDocuments(entry)]),
  );
}

/**
 * SEC-2: aplica `maskBillingBuyerDocuments` a toda respuesta JSON del controlador. Decide con los
 * permisos que `PermissionsGuard` dejó en el request (ADR-120 D4); sin ellos (con sede, token de
 * plataforma, ruta sin `@Permissions`) enmascara. El PDF responde con `@Res()` y no pasa por
 * aquí: conserva el documento completo.
 */
@Injectable()
export class BillingBuyerDocumentAccessInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<RequestWithEffectivePermissions>();
    const canReadDocument = (request.effectivePermissions ?? []).includes(
      AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
    );
    if (canReadDocument) return next.handle();
    return next.handle().pipe(map(maskBillingBuyerDocuments));
  }
}
