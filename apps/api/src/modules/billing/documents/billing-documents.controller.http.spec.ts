import { randomUUID } from 'node:crypto';
import { ExecutionContext, INestApplication, UnauthorizedException } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { EffectivePermissionsService } from '../../access-control/services/effective-permissions.service';
import { BillingDocumentsController } from './billing-documents.controller';
import { BillingDocumentsService } from './billing-documents.service';
import { BillingGenerationService } from '../generation/billing-generation.service';
import { BillingFirstChargeService } from '../generation/billing-first-charge.service';
import { renderBillingDocumentPdf } from './billing-documents.pdf';

jest.mock('./billing-documents.pdf', () => ({
  renderBillingDocumentPdf: jest.fn().mockResolvedValue(Buffer.from('%PDF-fixture')),
}));
describe('BR-2.13 HTTP documentos CA-FAC-11', () => {
  let app: INestApplication;
  const id = randomUUID(),
    actor = randomUUID();
  let grants: string[] = [];
  // Perfil de sede: lo que el servicio devuelve cuando el cliente envía `siteId`.
  let siteGrants: string[] = [];
  const documents = {
    list: jest.fn().mockResolvedValue({ data: [], meta: { total: 0 } }),
    listBySubscriber: jest.fn().mockResolvedValue({ data: [], meta: { total: 0 } }),
    findOne: jest.fn().mockResolvedValue({ id, status: 'EMITIDO' }),
    issue: jest.fn().mockResolvedValue([{ id }]),
    void: jest.fn(),
    discard: jest.fn(),
    pdfDocument: jest.fn().mockResolvedValue({ id, status: 'EMITIDO', number: 'DC-000001' }),
  };
  const generation = { generate: jest.fn().mockResolvedValue({ generated: 1, failed: 0 }) };
  const firstCharge = { generateFirstCharge: jest.fn() };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [BillingDocumentsController],
      providers: [
        { provide: BillingDocumentsService, useValue: documents },
        { provide: BillingGenerationService, useValue: generation },
        { provide: BillingFirstChargeService, useValue: firstCharge },
        {
          provide: EffectivePermissionsService,
          useValue: {
            getEffectivePermissionsForUser: async (_actor: string, siteId?: string) =>
              siteId ? siteGrants : grants,
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(ctx: ExecutionContext) {
          const req = ctx
            .switchToHttp()
            .getRequest<{ headers: Record<string, string>; user: unknown }>();
          if (!req.headers['x-test-role']) throw new UnauthorizedException();
          req.user = {
            sub: actor,
            role: req.headers['x-test-role'],
            type: req.headers['x-test-type'] ?? 'tenant',
          };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
  });
  beforeEach(() => {
    jest.clearAllMocks();
    siteGrants = [];
    grants = [
      AccessPermissionKey.BILLING_INVOICES_READ,
      AccessPermissionKey.BILLING_INVOICES_MANAGE,
    ];
  });
  it('requiere autenticación y permiso; lectura no concede escritura', async () => {
    await request(app.getHttpServer()).get('/api/v1/billing/documents').expect(401);
    grants = [];
    await request(app.getHttpServer())
      .get('/api/v1/billing/documents')
      .set('x-test-role', UserRole.ADMIN)
      .expect(403);
    grants = [AccessPermissionKey.BILLING_INVOICES_READ];
    await request(app.getHttpServer())
      .post('/api/v1/billing/documents/generate')
      .set('x-test-role', UserRole.ACCOUNTANT)
      .send({})
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/v1/billing/documents/generate')
      .set('x-test-role', UserRole.SUPPORT)
      .send({})
      .expect(403);
    expect(generation.generate).not.toHaveBeenCalled();
  });
  it('lista, detalle y PDF usan actor autenticado y validan identificadores', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/billing/documents?page=1&limit=25&status=EMITIDO')
      .set('x-test-role', UserRole.SUPPORT)
      .expect(200);
    // ADR-120 H-4: el servicio recibe los permisos del request, sin releerlos.
    expect(documents.list).toHaveBeenCalledWith(
      { page: 1, limit: 25, status: 'EMITIDO' },
      actor,
      expect.arrayContaining([AccessPermissionKey.BILLING_INVOICES_READ]),
    );
    await request(app.getHttpServer())
      .get('/api/v1/billing/documents?limit=101')
      .set('x-test-role', UserRole.ADMIN)
      .expect(400);
    await request(app.getHttpServer())
      .get('/api/v1/billing/documents/not-a-uuid')
      .set('x-test-role', UserRole.ADMIN)
      .expect(400);
    await request(app.getHttpServer())
      .get(`/api/v1/billing/documents/${id}`)
      .set('x-test-role', UserRole.SALES)
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/v1/billing/documents/${id}/pdf`)
      .set('x-test-role', UserRole.AUDITOR)
      .expect('Content-Type', /application\/pdf/)
      .expect(200);
    documents.pdfDocument.mockResolvedValueOnce({ id, status: 'BORRADOR', number: 'DC-000001' });
    await request(app.getHttpServer())
      .get(`/api/v1/billing/documents/${id}/pdf`)
      .set('x-test-role', UserRole.ADMIN)
      .expect(409);
  });
  it('genera, emite, anula y descarta con validación Zod y actor del JWT', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/billing/documents/generate')
      .set('x-test-role', UserRole.ADMIN)
      .send({ contractId: id, date: '2026-11-05' })
      .expect(200);
    expect(generation.generate).toHaveBeenCalledWith({
      contractId: id,
      date: '2026-11-05',
      actorId: actor,
    });
    await request(app.getHttpServer())
      .post('/api/v1/billing/documents/issue')
      .set('x-test-role', UserRole.ACCOUNTANT)
      .send({ documentIds: [id] })
      .expect(200);
    expect(documents.issue).toHaveBeenCalledWith([id], actor, grants);
    await request(app.getHttpServer())
      .post('/api/v1/billing/documents/issue')
      .set('x-test-role', UserRole.ADMIN)
      .send({ documentIds: [] })
      .expect(400);
    await request(app.getHttpServer())
      .post(`/api/v1/billing/documents/${id}/void`)
      .set('x-test-role', UserRole.ADMIN)
      .send({ reasonCode: 'ERROR_DE_VALOR' })
      .expect(200);
    expect(documents.void).toHaveBeenCalledWith(id, 'ERROR_DE_VALOR', undefined, actor);
    await request(app.getHttpServer())
      .delete(`/api/v1/billing/documents/${id}`)
      .set('x-test-role', UserRole.ADMIN)
      .expect(204);
    expect(documents.discard).toHaveBeenCalledWith(id, actor);
  });

  describe('SEC-2: documento del adquirente con crm.subscribers.document.read', () => {
    // Valor sintético, no corresponde a ninguna persona.
    const documentNumber = '1000000001';
    const masked = '••••••0001';
    const withBuyer = (overrides: Record<string, unknown> = {}) => ({
      id,
      status: 'EMITIDO',
      number: 'DC-000001',
      buyerSnapshot: {
        displayName: 'Titular de prueba',
        documentType: 'CC',
        documentNumber,
        rutResponsibilities: [],
      },
      ...overrides,
    });
    const readOnly = [AccessPermissionKey.BILLING_INVOICES_READ];
    const manage = [AccessPermissionKey.BILLING_INVOICES_MANAGE];
    const documentRead = AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ;

    it('el detalle entrega el documento completo con el permiso y enmascarado sin él', async () => {
      documents.findOne.mockResolvedValue(withBuyer());
      grants = [...readOnly, documentRead];
      const full = await request(app.getHttpServer())
        .get(`/api/v1/billing/documents/${id}`)
        .set('x-test-role', UserRole.ACCOUNTANT)
        .expect(200);
      expect(full.body.data.buyerSnapshot.documentNumber).toBe(documentNumber);

      grants = readOnly;
      const restricted = await request(app.getHttpServer())
        .get(`/api/v1/billing/documents/${id}`)
        .set('x-test-role', UserRole.AUDITOR)
        .expect(200);
      expect(restricted.body.data.buyerSnapshot).toMatchObject({
        displayName: 'Titular de prueba',
        documentType: 'CC',
        documentNumber: masked,
      });
      expect(JSON.stringify(restricted.body)).not.toContain(documentNumber);
    });

    it('emitir y anular responden el documento enmascarado sin el permiso y completo con él', async () => {
      documents.issue.mockResolvedValue([withBuyer(), withBuyer({ buyerSnapshot: null })]);
      documents.findOne.mockResolvedValue(withBuyer({ status: 'ANULADO' }));
      grants = manage;
      const issued = await request(app.getHttpServer())
        .post('/api/v1/billing/documents/issue')
        .set('x-test-role', UserRole.ACCOUNTANT)
        .send({ documentIds: [id] })
        .expect(200);
      expect(issued.body.data[0].buyerSnapshot.documentNumber).toBe(masked);
      expect(issued.body.data[1].buyerSnapshot).toBeNull();
      const voided = await request(app.getHttpServer())
        .post(`/api/v1/billing/documents/${id}/void`)
        .set('x-test-role', UserRole.ADMIN)
        .send({ reasonCode: 'ERROR_DE_VALOR' })
        .expect(200);
      expect(voided.body.data.buyerSnapshot.documentNumber).toBe(masked);

      grants = [...manage, documentRead];
      const issuedFull = await request(app.getHttpServer())
        .post('/api/v1/billing/documents/issue')
        .set('x-test-role', UserRole.ADMIN)
        .send({ documentIds: [id] })
        .expect(200);
      expect(issuedFull.body.data[0].buyerSnapshot.documentNumber).toBe(documentNumber);
      const voidedFull = await request(app.getHttpServer())
        .post(`/api/v1/billing/documents/${id}/void`)
        .set('x-test-role', UserRole.ADMIN)
        .send({ reasonCode: 'ERROR_DE_VALOR' })
        .expect(200);
      expect(voidedFull.body.data.buyerSnapshot.documentNumber).toBe(documentNumber);
    });

    it('la lista mantiene su forma y no expone el documento', async () => {
      documents.list.mockResolvedValue({
        data: [
          withBuyer({ buyerSnapshot: { ...withBuyer().buyerSnapshot, documentNumber: null } }),
        ],
        meta: { total: 1 },
        page: 1,
        total: 1,
        limit: 25,
      });
      grants = readOnly;
      const listed = await request(app.getHttpServer())
        .get('/api/v1/billing/documents')
        .set('x-test-role', UserRole.AUDITOR)
        .expect(200);
      expect(listed.body).toMatchObject({ meta: { total: 1 }, page: 1, total: 1, limit: 25 });
      expect(listed.body.data[0].buyerSnapshot.documentNumber).toBeNull();
    });

    it('el PDF lleva el documento completo con y sin el permiso', async () => {
      const render = jest.mocked(renderBillingDocumentPdf);
      documents.pdfDocument.mockResolvedValue(withBuyer());
      for (const granted of [readOnly, [...readOnly, documentRead]]) {
        grants = granted;
        render.mockClear();
        await request(app.getHttpServer())
          .get(`/api/v1/billing/documents/${id}/pdf`)
          .set('x-test-role', UserRole.AUDITOR)
          .expect('Content-Type', /application\/pdf/)
          .expect(200);
        expect(render).toHaveBeenCalledWith(
          expect.objectContaining({
            buyerSnapshot: expect.objectContaining({ documentNumber }),
          }),
        );
      }
    });

    it('un permiso de sede con ?siteId= no desenmascara facturas del tenant', async () => {
      documents.findOne.mockResolvedValue(withBuyer());
      grants = readOnly;
      siteGrants = [...readOnly, documentRead];
      const scoped = await request(app.getHttpServer())
        .get(`/api/v1/billing/documents/${id}?siteId=${randomUUID()}`)
        .set('x-test-role', UserRole.AUDITOR)
        .expect(200);
      expect(scoped.body.data.buyerSnapshot.documentNumber).toBe(masked);
      expect(JSON.stringify(scoped.body)).not.toContain(documentNumber);
    });

    it('ningún handler JSON del controlador devuelve el documento sin el permiso', async () => {
      // Formas variadas, incluidas facturas incrustadas, para que ninguna forma escape.
      documents.list.mockResolvedValue({ data: [withBuyer()], meta: { total: 1 } });
      documents.listBySubscriber.mockResolvedValue({
        data: [{ subscriberId: id, documents: [withBuyer()] }],
        meta: { total: 1 },
      });
      documents.findOne.mockResolvedValue(withBuyer());
      documents.issue.mockResolvedValue([withBuyer()]);
      generation.generate.mockResolvedValue({ generated: 1, documents: [withBuyer()] });
      firstCharge.generateFirstCharge.mockResolvedValue({
        status: 'created',
        document: withBuyer(),
      });
      grants = [...readOnly, ...manage];
      const json: Record<string, () => request.Test> = {
        generate: () =>
          request(app.getHttpServer())
            .post('/api/v1/billing/documents/generate')
            .send({ contractId: id }),
        generateFirstCharge: () =>
          request(app.getHttpServer())
            .post('/api/v1/billing/documents/generate-first-charge')
            .send({ contractId: id }),
        list: () => request(app.getHttpServer()).get('/api/v1/billing/documents'),
        listBySubscriber: () =>
          request(app.getHttpServer()).get('/api/v1/billing/documents/by-subscriber'),
        findOne: () => request(app.getHttpServer()).get(`/api/v1/billing/documents/${id}`),
        issue: () =>
          request(app.getHttpServer())
            .post('/api/v1/billing/documents/issue')
            .send({ documentIds: [id] }),
        void: () =>
          request(app.getHttpServer())
            .post(`/api/v1/billing/documents/${id}/void`)
            .send({ reasonCode: 'ERROR_DE_VALOR' }),
        discard: () => request(app.getHttpServer()).delete(`/api/v1/billing/documents/${id}`),
      };
      // Binario con @Res(): no es JSON y lleva el documento completo a propósito.
      const binary = ['pdf'];
      const prototype = BillingDocumentsController.prototype as unknown as Record<string, unknown>;
      const routes = Object.getOwnPropertyNames(prototype).filter((name) => {
        const handler = prototype[name];
        return (
          typeof handler === 'function' &&
          Reflect.getMetadata(PATH_METADATA, handler) !== undefined &&
          Reflect.getMetadata(METHOD_METADATA, handler) !== undefined
        );
      });
      // Un handler nuevo hace fallar la prueba hasta que se añada aquí.
      expect(routes.sort()).toEqual([...Object.keys(json), ...binary].sort());
      for (const [name, send] of Object.entries(json)) {
        const response = await send().set('x-test-role', UserRole.ADMIN);
        expect({ name, status: response.status }).toEqual({
          name,
          status: name === 'discard' ? 204 : 200,
        });
        expect({ name, leaked: JSON.stringify(response.body).includes(documentNumber) }).toEqual({
          name,
          leaked: false,
        });
      }
    });

    it('un token de plataforma sigue sin acceso a las facturas del tenant', async () => {
      documents.findOne.mockResolvedValue(withBuyer());
      await request(app.getHttpServer())
        .get(`/api/v1/billing/documents/${id}`)
        .set('x-test-role', 'SYSTEM_ADMIN')
        .set('x-test-type', 'platform')
        .expect(403);
      expect(documents.findOne).not.toHaveBeenCalled();
    });
  });
});
