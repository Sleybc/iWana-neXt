import { CallHandler, ExecutionContext } from '@nestjs/common';
import { AccessPermissionKey } from '@iwana/shared';
import { lastValueFrom, of } from 'rxjs';
import {
  BillingBuyerDocumentAccessInterceptor,
  maskBillingBuyerDocument,
} from './billing-buyer-document-access.interceptor';

// Valor sintético, no corresponde a ninguna persona.
const documentNumber = '1000000001';
const masked = '••••••0001';
const document = {
  id: 'doc-1',
  buyerSnapshot: { displayName: 'Titular de prueba', documentType: 'CC', documentNumber },
};

describe('maskBillingBuyerDocument (SEC-2)', () => {
  it('con el permiso devuelve el documento sin tocarlo', () => {
    expect(maskBillingBuyerDocument(document, true)).toBe(document);
  });

  it('sin el permiso enmascara solo el número, sin mutar el original', () => {
    expect(maskBillingBuyerDocument(document, false)).toEqual({
      id: 'doc-1',
      buyerSnapshot: {
        displayName: 'Titular de prueba',
        documentType: 'CC',
        documentNumber: masked,
      },
    });
    expect(document.buyerSnapshot.documentNumber).toBe(documentNumber);
  });

  it.each([
    ['sin snapshot', { id: 'doc-2', buyerSnapshot: null }],
    ['documento nulo', { id: 'doc-3', buyerSnapshot: { displayName: 'X', documentNumber: null } }],
    ['agrupado por cliente', { subscriberId: 'sub-1', displayName: null }],
    ['valor que no es objeto', null],
  ])('deja igual el caso %s', (_label, value) => {
    expect(maskBillingBuyerDocument(value, false)).toBe(value);
  });
});

describe('BillingBuyerDocumentAccessInterceptor (SEC-2)', () => {
  const contextWith = (request: Record<string, unknown>) =>
    ({ switchToHttp: () => ({ getRequest: () => request }) }) as unknown as ExecutionContext;
  const handlerReturning = (value: unknown): CallHandler => ({ handle: () => of(value) });
  const run = (request: Record<string, unknown>, value: unknown) =>
    lastValueFrom(
      new BillingBuyerDocumentAccessInterceptor().intercept(
        contextWith(request),
        handlerReturning(value),
      ),
    );

  it('decide con los permisos que dejó el guard: con el de documento, completo', async () => {
    const response = { data: document };
    const result = await run(
      { effectivePermissions: [AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ] },
      response,
    );
    expect(result).toBe(response);
  });

  it('sin el permiso enmascara el detalle y cada elemento de una lista', async () => {
    const granted = { effectivePermissions: [AccessPermissionKey.BILLING_INVOICES_READ] };
    expect(await run(granted, { data: document })).toEqual({
      data: { ...document, buyerSnapshot: { ...document.buyerSnapshot, documentNumber: masked } },
    });
    const listed = (await run(granted, { data: [document, document], meta: { total: 2 } })) as {
      data: Array<typeof document>;
      meta: unknown;
    };
    expect(listed.meta).toEqual({ total: 2 });
    expect(listed.data.map((item) => item.buyerSnapshot.documentNumber)).toEqual([masked, masked]);
  });

  it('sin permisos en el request (plataforma o ruta sin @Permissions) enmascara', async () => {
    expect(await run({}, { data: document })).toEqual({
      data: { ...document, buyerSnapshot: { ...document.buyerSnapshot, documentNumber: masked } },
    });
  });

  it('enmascara documentos incrustados en cualquier forma de respuesta', async () => {
    const nested = {
      data: { groups: [{ subscriberId: 'sub-1', documents: [document] }], document },
      meta: { createdAt: new Date(0) },
    };
    const result = (await run({}, nested)) as typeof nested;
    expect(JSON.stringify(result)).not.toContain(documentNumber);
    expect(result.data.groups[0]?.documents[0]?.buyerSnapshot.documentNumber).toBe(masked);
    expect(result.data.document.buyerSnapshot.documentNumber).toBe(masked);
    expect(result.meta.createdAt).toBeInstanceOf(Date);
  });

  it('una respuesta sin data (PDF con @Res, 204) pasa igual', async () => {
    expect(await run({}, undefined)).toBeUndefined();
    const buffer = Buffer.from('%PDF-fixture');
    expect(await run({}, buffer)).toBe(buffer);
  });
});
