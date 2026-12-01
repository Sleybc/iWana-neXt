import { Injectable } from '@nestjs/common';
import { DocumentFieldsAccessInterceptor, isRecord } from '../document-fields-access.interceptor';

/**
 * S-13 en expedientes: número de documento y documento fiscal; las secciones llegan en `data`.
 * El cifrado y la huella del documento no salen nunca.
 */
@Injectable()
export class ExpedienteDocumentAccessInterceptor extends DocumentFieldsAccessInterceptor {
  protected readonly fields = ['documentNumber', 'fiscalDocument'] as const;
  protected override readonly omittedFields = ['documentNumberEncrypted', 'documentNumberHash'];

  protected override writtenFields(body: Record<string, unknown>): Record<string, unknown> {
    return isRecord(body['data']) ? body['data'] : body;
  }
}
