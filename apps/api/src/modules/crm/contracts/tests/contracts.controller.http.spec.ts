import {
  CanActivate,
  ExecutionContext,
  INestApplication,
  UnauthorizedException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import request from 'supertest';
import { AccessPermissionKey, CustomerSegment, UserRole } from '@iwana/shared';
import { JwtPayload } from '../../../auth/interfaces/jwt-payload.interface';
import { JwtAuthGuard } from '../../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../../auth/guards/roles.guard';
import { EffectivePermissionsService } from '../../../access-control/services/effective-permissions.service';
import { PermissionsGuard } from '../../../access-control/guards/permissions.guard';
import { ContractsController } from '../contracts.controller';
import { ContractsService } from '../contracts.service';
import { ContractsBlockedTitularGuard } from '../guards/contracts-blocked-titular.guard';
import { ContractStatus } from '../../enums/contract-status.enum';

const CONTRACT_ID = '7b9c5f44-4fc7-4d10-94f0-6af63c2e15bb';
const API_PREFIX = '/api/v1';

const lifecycleRequests = [
  {
    action: 'suspend',
    body: { reasonCode: 'MORA' },
    resultingStatus: ContractStatus.SUSPENDED,
  },
  {
    action: 'reactivate',
    body: { reasonCode: 'PAGO_REGISTRADO' },
    resultingStatus: ContractStatus.ACTIVE,
  },
  {
    action: 'terminate',
    body: { reasonCode: 'SOLICITUD_TITULAR' },
    resultingStatus: ContractStatus.TERMINATED,
  },
] as const;

interface HarnessRequest {
  headers: Record<string, string | undefined>;
  user?: JwtPayload;
}

class LifecycleHarnessJwtGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<HarnessRequest>();
    const authorization = req.headers.authorization;
    const userByToken: Record<string, Pick<JwtPayload, 'sub'>> = {
      'Bearer expedientes-only-token': { sub: 'user-expedientes-only' },
      'Bearer subscribers-manage-token': { sub: 'user-subscribers-manage' },
      'Bearer archive-admin-token': { sub: 'user-archive-admin' },
      'Bearer contracts-reader-token': { sub: 'user-contracts-reader' },
      'Bearer document-reader-token': { sub: 'user-document-reader' },
      'Bearer no-document-list-token': { sub: 'user-no-document-list' },
    };
    const matchedUser = authorization ? userByToken[authorization] : undefined;

    if (!matchedUser) {
      throw new UnauthorizedException('Token de prueba inválido.');
    }

    req.user = {
      ...matchedUser,
      email: 'test-user-hash',
      role: matchedUser.sub === 'user-archive-admin' ? UserRole.ADMIN : UserRole.SUPPORT,
      tenantId: 'tenant-test',
      schemaName: 'tenant_test',
      jti: 'jti-test',
      type: 'tenant',
    };
    return true;
  }
}

describe('ContractsController lifecycle permissions over HTTP (RF-LO-20)', () => {
  let app: INestApplication;

  const contractsServiceMock = {
    assertContractNotBlocked: jest.fn(),
    suspend: jest.fn(),
    reactivate: jest.fn(),
    terminate: jest.fn(),
    archive: jest.fn(),
    update: jest.fn(),
    changePlan: jest.fn(),
    findOneForRead: jest.fn(),
    findAll: jest.fn(),
    getPlanPriceForCreation: jest.fn(),
    getPlanPriceForChange: jest.fn(),
  };
  const effectivePermissionsServiceMock = {
    getEffectivePermissionsForUser: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [ContractsController],
      providers: [
        { provide: ContractsService, useValue: contractsServiceMock },
        { provide: EffectivePermissionsService, useValue: effectivePermissionsServiceMock },
        JwtAuthGuard,
        RolesGuard,
        PermissionsGuard,
        ContractsBlockedTitularGuard,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(LifecycleHarnessJwtGuard)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    effectivePermissionsServiceMock.getEffectivePermissionsForUser.mockImplementation(
      async (userId: string) => {
        if (userId === 'user-archive-admin') {
          return [
            AccessPermissionKey.CRM_CONTRACTS_MANAGE,
            AccessPermissionKey.CRM_CONTRACTS_OVERRIDE,
            AccessPermissionKey.CRM_SUBSCRIBERS_STATUS_MANAGE,
          ];
        }
        if (userId === 'user-contracts-reader' || userId === 'user-document-reader') {
          return [
            AccessPermissionKey.CRM_CONTRACTS_READ,
            AccessPermissionKey.CRM_CONTRACTS_MANAGE,
            // D-3: el listado entrega el documento (enmascarado o completo) solo con `document.list`.
            AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_LIST,
            ...(userId === 'user-document-reader'
              ? [AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ]
              : []),
          ];
        }
        if (userId === 'user-no-document-list') {
          return [AccessPermissionKey.CRM_CONTRACTS_READ, AccessPermissionKey.CRM_CONTRACTS_MANAGE];
        }
        if (userId === 'user-expedientes-only') {
          return [AccessPermissionKey.CRM_CONTRACTS_MANAGE];
        }
        return [AccessPermissionKey.CRM_SUBSCRIBERS_STATUS_MANAGE];
      },
    );
    contractsServiceMock.assertContractNotBlocked.mockResolvedValue(undefined);
    for (const { action, resultingStatus } of lifecycleRequests) {
      contractsServiceMock[action].mockResolvedValue({ id: CONTRACT_ID, status: resultingStatus });
    }
    contractsServiceMock.archive.mockResolvedValue({
      id: CONTRACT_ID,
      status: ContractStatus.ARCHIVED,
    });
    contractsServiceMock.update.mockResolvedValue({ id: CONTRACT_ID });
  });

  it.each(lifecycleRequests)(
    'responde 403 en $action si solo tiene CRM_CONTRACTS_MANAGE',
    async ({ action, body }) => {
      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/crm/contracts/${CONTRACT_ID}/${action}`)
        .set('Authorization', 'Bearer expedientes-only-token')
        .send(body);

      expect(response.status).toBe(403);
      expect(response.body.code).toBe('FORBIDDEN');
      expect(contractsServiceMock[action]).not.toHaveBeenCalled();
    },
  );

  describe('GET /crm/contracts/:id/plan-price (tarifa del cambio de plan)', () => {
    const PLAN_ID = '11111111-1111-4111-8111-111111111111';
    const quote = { planId: PLAN_ID, customerSegment: CustomerSegment.SOHO, monthlyPrice: 80000 };
    const get = (token = 'expedientes-only-token', query = `planId=${PLAN_ID}`) =>
      request(app.getHttpServer())
        .get(`${API_PREFIX}/crm/contracts/${CONTRACT_ID}/plan-price?${query}`)
        .set('Authorization', `Bearer ${token.replace(/^Bearer /u, '')}`);

    it('un rol con CRM_CONTRACTS_MANAGE y sin commercial.prices.read obtiene 200', async () => {
      contractsServiceMock.getPlanPriceForChange.mockResolvedValue(quote);
      const response = await get();
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ data: quote });
      expect(contractsServiceMock.getPlanPriceForChange).toHaveBeenCalledWith(CONTRACT_ID, PLAN_ID);
      expect(contractsServiceMock.assertContractNotBlocked).toHaveBeenCalledWith(CONTRACT_ID);
    });
    it('responde 403 sin CRM_CONTRACTS_MANAGE', async () => {
      const response = await get('subscribers-manage-token');
      expect(response.status).toBe(403);
      expect(contractsServiceMock.getPlanPriceForChange).not.toHaveBeenCalled();
    });
    it('responde 401 sin sesión', async () => {
      const response = await request(app.getHttpServer()).get(
        `${API_PREFIX}/crm/contracts/${CONTRACT_ID}/plan-price?planId=${PLAN_ID}`,
      );
      expect(response.status).toBe(401);
    });
    it.each(['', 'planId=', `planId=${PLAN_ID}&customerSegment=PYME`])(
      'responde 400 con la consulta inválida %j (el segmento no se acepta)',
      async (query) => {
        expect((await get('expedientes-only-token', query)).status).toBe(400);
        expect(contractsServiceMock.getPlanPriceForChange).not.toHaveBeenCalled();
      },
    );
    it('responde 400 con un id que no es UUID', async () => {
      const response = await request(app.getHttpServer())
        .get(`${API_PREFIX}/crm/contracts/no-uuid/plan-price?planId=${PLAN_ID}`)
        .set('Authorization', 'Bearer expedientes-only-token');
      expect(response.status).toBe(400);
    });
    it.each(['CUSTOMER_SEGMENT_REQUIRED', 'PLAN_UNAVAILABLE', 'PLAN_PRICE_REQUIRED'])(
      'propaga 422 %s',
      async (code) => {
        contractsServiceMock.getPlanPriceForChange.mockRejectedValueOnce(
          new UnprocessableEntityException({ code }),
        );
        const response = await get();
        expect(response.status).toBe(422);
        expect(response.body.code).toBe(code);
      },
    );
    it('propaga 404 si el contrato no existe', async () => {
      contractsServiceMock.getPlanPriceForChange.mockRejectedValueOnce(new NotFoundException());
      expect((await get()).status).toBe(404);
    });
    it('publica OpenAPI con 200 tipado y los errores del cambio', () => {
      const doc = SwaggerModule.createDocument(
        app,
        new DocumentBuilder().addBearerAuth(undefined, 'access-token').build(),
      );
      const operation = doc.paths['/api/v1/crm/contracts/{id}/plan-price']?.get;
      expect(operation?.responses['200']).toMatchObject({
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ContractPlanPriceResponseDto' },
          },
        },
      });
      expect(Object.keys(operation?.responses ?? {})).toEqual(
        expect.arrayContaining(['200', '400', '401', '403', '404', '409', '422']),
      );
      expect(operation?.security).toEqual([{ 'access-token': [] }]);
    });
  });

  describe('GET plan-price (tarifa del alta bajo CRM_CONTRACTS_MANAGE)', () => {
    const SUBSCRIBER_ID = '5a1f9d2e-3c4b-4e7a-8d6f-0a1b2c3d4e5f';
    const PLAN_ID = '11111111-1111-4111-8111-111111111111';
    const quote = { planId: PLAN_ID, customerSegment: CustomerSegment.PYME, monthlyPrice: 150000 };
    const get = (token = 'expedientes-only-token', query = `planId=${PLAN_ID}`) =>
      request(app.getHttpServer())
        .get(`${API_PREFIX}/crm/subscribers/${SUBSCRIBER_ID}/contracts/plan-price?${query}`)
        .set('Authorization', `Bearer ${token.replace(/^Bearer /u, '')}`);

    it('un SUPPORT con solo CRM_CONTRACTS_MANAGE obtiene 200 con la tarifa', async () => {
      contractsServiceMock.getPlanPriceForCreation.mockResolvedValue(quote);
      const response = await get();
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ data: quote });
      expect(contractsServiceMock.getPlanPriceForCreation).toHaveBeenCalledWith(
        SUBSCRIBER_ID,
        PLAN_ID,
      );
    });
    it('responde 400 si el cliente envía un segmento (siempre es el del titular)', async () => {
      const response = await get(
        'expedientes-only-token',
        `planId=${PLAN_ID}&customerSegment=PYME`,
      );
      expect(response.status).toBe(400);
      expect(contractsServiceMock.getPlanPriceForCreation).not.toHaveBeenCalled();
    });
    it('responde 403 sin CRM_CONTRACTS_MANAGE', async () => {
      const response = await get('subscribers-manage-token');
      expect(response.status).toBe(403);
      expect(contractsServiceMock.getPlanPriceForCreation).not.toHaveBeenCalled();
    });
    it('responde 401 sin sesión', async () => {
      const response = await request(app.getHttpServer()).get(
        `${API_PREFIX}/crm/subscribers/${SUBSCRIBER_ID}/contracts/plan-price?planId=${PLAN_ID}`,
      );
      expect(response.status).toBe(401);
    });
    it.each(['', 'planId=', `planId=${PLAN_ID}&customerSegment=NOPE`, `planId=${PLAN_ID}&x=1`])(
      'responde 400 con la consulta inválida %j',
      async (query) => {
        expect((await get('expedientes-only-token', query)).status).toBe(400);
        expect(contractsServiceMock.getPlanPriceForCreation).not.toHaveBeenCalled();
      },
    );
    it.each(['CUSTOMER_SEGMENT_REQUIRED', 'PLAN_UNAVAILABLE', 'PLAN_PRICE_REQUIRED'])(
      'propaga 422 %s',
      async (code) => {
        contractsServiceMock.getPlanPriceForCreation.mockRejectedValueOnce(
          new UnprocessableEntityException({ code }),
        );
        const response = await get();
        expect(response.status).toBe(422);
        expect(response.body.code).toBe(code);
      },
    );
    it('propaga 404 si el suscriptor no existe', async () => {
      contractsServiceMock.getPlanPriceForCreation.mockRejectedValueOnce(new NotFoundException());
      expect((await get()).status).toBe(404);
    });
    it('publica OpenAPI con 200 tipado y los errores del alta', () => {
      const doc = SwaggerModule.createDocument(
        app,
        new DocumentBuilder().addBearerAuth(undefined, 'access-token').build(),
      );
      const operation =
        doc.paths['/api/v1/crm/subscribers/{subscriberId}/contracts/plan-price']?.get;
      expect(operation?.responses['200']).toMatchObject({
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ContractPlanPriceResponseDto' },
          },
        },
      });
      expect(Object.keys(operation?.responses ?? {})).toEqual(
        expect.arrayContaining(['200', '400', '401', '403', '404', '422']),
      );
      expect(operation?.security).toEqual([{ 'access-token': [] }]);
    });
  });

  describe('POST plan-change', () => {
    const body = {
      planId: 'plan-new',
      expectedUpdatedAt: '2026-10-30T12:00:00.000Z',
      expectedMonthlyPrice: 80000,
    };
    const send = (payload: object = body) =>
      request(app.getHttpServer())
        .post(`${API_PREFIX}/crm/contracts/${CONTRACT_ID}/plan-change`)
        .set('Authorization', 'Bearer expedientes-only-token')
        .send(payload);

    it('responde 200 con envelope y actor mediante el permiso de edición', async () => {
      contractsServiceMock.changePlan.mockResolvedValue({ id: CONTRACT_ID, planId: 'plan-new' });
      const response = await send();
      expect(response.status).toBe(200);
      expect(response.body.data.planId).toBe('plan-new');
      expect(contractsServiceMock.changePlan).toHaveBeenCalledWith(
        CONTRACT_ID,
        body,
        'user-expedientes-only',
      );
      expect(contractsServiceMock.assertContractNotBlocked).toHaveBeenCalledWith(CONTRACT_ID);
    });
    it.each([
      { ...body, planSnapshotJson: {} },
      { ...body, planId: '' },
      { ...body, expectedUpdatedAt: 'ayer' },
      { planId: 'plan-new' },
      { ...body, expectedMonthlyPrice: -1 },
    ])('rechaza body inválido %j', async (payload) => {
      expect((await send(payload)).status).toBe(400);
      expect(contractsServiceMock.changePlan).not.toHaveBeenCalled();
    });
    it('requiere autenticación', async () => {
      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/crm/contracts/${CONTRACT_ID}/plan-change`)
        .send(body);
      expect(response.status).toBe(401);
    });
    it('requiere permiso de edición de contratos', async () => {
      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/crm/contracts/${CONTRACT_ID}/plan-change`)
        .set('Authorization', 'Bearer subscribers-manage-token')
        .send(body);
      expect(response.status).toBe(403);
      expect(contractsServiceMock.changePlan).not.toHaveBeenCalled();
    });
    it('propaga versión obsoleta y bloqueo del titular', async () => {
      contractsServiceMock.changePlan.mockRejectedValueOnce(
        new ConflictException({ code: 'CONTRACT_CHANGED' }),
      );
      expect((await send()).body.code).toBe('CONTRACT_CHANGED');
      contractsServiceMock.assertContractNotBlocked.mockRejectedValueOnce(
        new ConflictException({ code: 'PRIVACY_DATA_BLOCKED' }),
      );
      expect((await send()).body.code).toBe('PRIVACY_DATA_BLOCKED');
      expect(contractsServiceMock.changePlan).toHaveBeenCalledTimes(1);
    });
    it('publica OpenAPI con body estricto, precios confirmados y respuesta tipada', () => {
      const doc = SwaggerModule.createDocument(
        app,
        new DocumentBuilder().addBearerAuth(undefined, 'access-token').build(),
      );
      const operation = doc.paths['/api/v1/crm/contracts/{id}/plan-change']?.post;
      expect(operation?.requestBody).toMatchObject({
        content: {
          'application/json': {
            schema: {
              additionalProperties: false,
              required: ['planId', 'expectedUpdatedAt', 'expectedMonthlyPrice'],
            },
          },
        },
      });
      expect(operation?.responses['200']).toMatchObject({
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ContractResponseEnvelopeDto' },
          },
        },
      });
      expect(operation?.security).toEqual([{ 'access-token': [] }]);
    });
  });

  it.each(lifecycleRequests)(
    'permite $action por HTTP con CRM_SUBSCRIBERS_STATUS_MANAGE',
    async ({ action, body, resultingStatus }) => {
      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/crm/contracts/${CONTRACT_ID}/${action}`)
        .set('Authorization', 'Bearer subscribers-manage-token')
        .send(body);

      expect(response.status).toBe(200);
      expect(response.body.data).toMatchObject({ id: CONTRACT_ID, status: resultingStatus });
      expect(contractsServiceMock[action]).toHaveBeenCalledTimes(1);
    },
  );

  describe('POST archive para titular anonimizado', () => {
    const sendArchive = () =>
      request(app.getHttpServer())
        .post(`${API_PREFIX}/crm/contracts/${CONTRACT_ID}/archive`)
        .set('Authorization', 'Bearer archive-admin-token')
        .send({});

    it('permite llegar al servicio con la excepción explícita', async () => {
      const response = await sendArchive();

      expect(response.status).toBe(200);
      expect(contractsServiceMock.assertContractNotBlocked).toHaveBeenCalledWith(CONTRACT_ID, {
        allowAnonymized: true,
      });
      expect(contractsServiceMock.archive).toHaveBeenCalledWith(CONTRACT_ID, 'user-archive-admin');
    });

    it('sigue rechazando un titular DATOS_BLOQUEADOS', async () => {
      contractsServiceMock.assertContractNotBlocked.mockRejectedValueOnce(
        new ConflictException({ code: 'PRIVACY_DATA_BLOCKED' }),
      );

      const response = await sendArchive();

      expect(response.status).toBe(409);
      expect(response.body.code).toBe('PRIVACY_DATA_BLOCKED');
      expect(contractsServiceMock.archive).not.toHaveBeenCalled();
    });

    it('sigue rechazando con 409 otras transiciones sobre un titular anonimizado', async () => {
      contractsServiceMock.assertContractNotBlocked.mockRejectedValueOnce(
        new ConflictException({ code: 'PRIVACY_TITULAR_ANONYMIZED' }),
      );

      const response = await request(app.getHttpServer())
        .post(`${API_PREFIX}/crm/contracts/${CONTRACT_ID}/terminate`)
        .set('Authorization', 'Bearer archive-admin-token')
        .send({ reasonCode: 'SOLICITUD_TITULAR' });

      expect(response.status).toBe(409);
      expect(response.body.code).toBe('PRIVACY_TITULAR_ANONYMIZED');
      expect(contractsServiceMock.terminate).not.toHaveBeenCalled();
      expect(contractsServiceMock.assertContractNotBlocked).toHaveBeenCalledWith(CONTRACT_ID);
    });

    it('mantiene PATCH /crm/contracts/:id en 409 para un titular anonimizado', async () => {
      contractsServiceMock.assertContractNotBlocked.mockRejectedValueOnce(
        new ConflictException({ code: 'PRIVACY_TITULAR_ANONYMIZED' }),
      );

      const response = await request(app.getHttpServer())
        .patch(`${API_PREFIX}/crm/contracts/${CONTRACT_ID}`)
        .set('Authorization', 'Bearer archive-admin-token')
        .send({ alias: 'Intento de restaurar datos' });

      expect(response.status).toBe(409);
      expect(response.body.code).toBe('PRIVACY_TITULAR_ANONYMIZED');
      expect(contractsServiceMock.assertContractNotBlocked).toHaveBeenCalledWith(CONTRACT_ID);
      expect(contractsServiceMock.update).not.toHaveBeenCalled();
    });
  });

  describe('documento fiscal según crm.subscribers.document.read (S-13)', () => {
    const contract = { id: CONTRACT_ID, status: ContractStatus.ACTIVE, fiscalDocument: '12345678' };
    const get = (path: string, token: string) =>
      request(app.getHttpServer()).get(`${API_PREFIX}${path}`).set('Authorization', token);

    beforeEach(() => {
      contractsServiceMock.findOneForRead.mockResolvedValue({ ...contract });
      contractsServiceMock.findAll.mockResolvedValue({
        data: [{ ...contract }],
        meta: { page: 1, limit: 20, total: 1 },
      });
    });

    it('GET /crm/contracts/:id — sin el permiso enmascara el documento fiscal', async () => {
      const response = await get(`/crm/contracts/${CONTRACT_ID}`, 'Bearer contracts-reader-token');
      expect(response.status).toBe(200);
      expect(response.body.data.fiscalDocument).toBe('••••5678');
      expect(JSON.stringify(response.body)).not.toContain('12345678');
    });

    it('GET /crm/contracts/:id — con el permiso entrega el documento completo', async () => {
      const response = await get(`/crm/contracts/${CONTRACT_ID}`, 'Bearer document-reader-token');
      expect(response.status).toBe(200);
      expect(response.body.data.fiscalDocument).toBe('12345678');
    });

    it('GET /crm/contracts — sin el permiso el listado lo enmascara y conserva meta', async () => {
      const response = await get('/crm/contracts', 'Bearer contracts-reader-token');
      expect(response.status).toBe(200);
      expect(response.body.data[0].fiscalDocument).toBe('••••5678');
      expect(response.body.meta).toEqual({ page: 1, limit: 20, total: 1 });
    });

    it('GET /crm/contracts — con el permiso el listado lo entrega completo', async () => {
      const response = await get('/crm/contracts', 'Bearer document-reader-token');
      expect(response.body.data[0].fiscalDocument).toBe('12345678');
    });

    it('GET /crm/contracts — sin document.list el documento fiscal no sale (H6)', async () => {
      const response = await get('/crm/contracts', 'Bearer no-document-list-token');
      expect(response.status).toBe(200);
      expect(response.body.data[0].fiscalDocument).toBeNull();
    });

    // SEC5-04: el portal reenvía en null lo que la ficha le entregó vacío; no debe borrar lo guardado.
    it('PATCH /crm/contracts/:id — sin address.read no escribe la dirección de instalación', async () => {
      contractsServiceMock.update.mockResolvedValue({ ...contract });
      const response = await request(app.getHttpServer())
        .patch(`${API_PREFIX}/crm/contracts/${CONTRACT_ID}`)
        .set('Authorization', 'Bearer contracts-reader-token')
        .send({ fiscalName: 'Nombre fiscal', installationAddress: null, installationCity: null });
      expect(response.status).toBe(200);
      const dto = contractsServiceMock.update.mock.calls.at(-1)?.[1] as Record<string, unknown>;
      expect(dto['installationAddress']).toBeUndefined();
      expect(dto['installationCity']).toBeUndefined();
      expect(dto['fiscalName']).toBe('Nombre fiscal');
    });

    it('PATCH /crm/contracts/:id — sin el permiso rechaza cambiar el documento fiscal', async () => {
      const response = await request(app.getHttpServer())
        .patch(`${API_PREFIX}/crm/contracts/${CONTRACT_ID}`)
        .set('Authorization', 'Bearer contracts-reader-token')
        .send({ fiscalDocument: '••••5678' });
      expect(response.status).toBe(403);
      expect(response.body.code).toBe('SUBSCRIBER_DOCUMENT_WRITE_FORBIDDEN');
      expect(contractsServiceMock.update).not.toHaveBeenCalled();
    });

    it('PATCH /crm/contracts/:id — sin el permiso edita otros campos y responde enmascarado', async () => {
      contractsServiceMock.update.mockResolvedValue({ ...contract, fiscalName: 'Nombre fiscal' });
      const response = await request(app.getHttpServer())
        .patch(`${API_PREFIX}/crm/contracts/${CONTRACT_ID}`)
        .set('Authorization', 'Bearer contracts-reader-token')
        .send({ fiscalName: 'Nombre fiscal' });
      expect(response.status).toBe(200);
      expect(response.body.data.fiscalDocument).toBe('••••5678');
    });

    it('PATCH /crm/contracts/:id — con el permiso cambia el documento fiscal', async () => {
      contractsServiceMock.update.mockResolvedValue({ ...contract, fiscalDocument: '87654321' });
      const response = await request(app.getHttpServer())
        .patch(`${API_PREFIX}/crm/contracts/${CONTRACT_ID}`)
        .set('Authorization', 'Bearer document-reader-token')
        .send({ fiscalDocument: '87654321' });
      expect(response.status).toBe(200);
      expect(response.body.data.fiscalDocument).toBe('87654321');
    });
  });
});
