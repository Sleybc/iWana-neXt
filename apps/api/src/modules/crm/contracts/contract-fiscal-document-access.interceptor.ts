import { Injectable } from '@nestjs/common';
import { DocumentFieldsAccessInterceptor } from '../document-fields-access.interceptor';

/**
 * S-13 en contratos: `fiscalDocument` se enmascara sin mirar el tipo de persona (el contrato
 * no guarda `personType` y el campo suele llevar la cédula del titular).
 */
@Injectable()
export class ContractFiscalDocumentAccessInterceptor extends DocumentFieldsAccessInterceptor {
  protected readonly fields = ['fiscalDocument'] as const;
}
