import { CanActivate, ExecutionContext, INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { getDataSourceToken } from '@nestjs/typeorm';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import * as IwanaDatabase from '@iwana/db';
import { TenantContext } from '@iwana/db';
import { AccessPermissionKey } from '@iwana/shared';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { EffectivePermissionsService } from '../../access-control/services/effective-permissions.service';
import { AuditService } from '../../audit/audit.service';
import { AttributionsController } from '../attributions/attributions.controller';
import { AttributionsService } from '../attributions/attributions.service';
import { ResponsibilitiesController } from '../responsibilities/responsibilities.controller';
import { ResponsibilitiesService } from '../responsibilities/responsibilities.service';
import { ExpedienteService } from '../expedientes/expediente.service';
import { ExpedienteSubresourceAccess } from '../expedientes/expediente-subresource-access';

const ID = '7b9c5f44-4fc7-4d10-94f0-6af63c2e15bb';
const NOTE = 'Texto libre sintético';
const K = AccessPermissionKey;
const READ = [K.CRM_EXPEDIENTES_ATTRIBUTION_READ, K.CRM_EXPEDIENTES_RESPONSIBILITY_READ];
const ROUTES = [
  '/attribution',
  '/attribution/history',
  '/responsibility',
  '/responsibility/history',
];

class JwtStub implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    context.switchToHttp().getRequest().user = { sub: 'actor-1', role: 'SALES', type: 'tenant' };
    return true;
  }
}

describe('Lecturas de origen y responsable: datos bloqueados y texto libre', () => {
  let app: INestApplication;
  let marks: string[] = [];
  const permissions = { getEffectivePermissionsForUser: jest.fn() };
  const audit = { log: jest.fn(), logWithin: jest.fn() };
  const attribution = {
    id: 'attr-1',
    attributionRole: 'ORIGINATOR',
    notes: NOTE,
    revokedReason: NOTE,
  };
  const attributions = {
    getCurrentAttribution: jest.fn().mockResolvedValue({ id: 'attr-1' }),
    getAttributionHistory: jest.fn().mockResolvedValue([attribution]),
    revokeAttribution: jest.fn().mockResolvedValue(attribution),
  };
  const responsibilities = {
    getResponsibility: jest.fn().mockResolvedValue({ expedienteId: ID }),
    getResponsibilityHistory: jest
      .fn()
      .mockResolvedValue({ data: [{ id: 'h1', notes: NOTE }], total: 1 }),
  };

  beforeAll(async () => {
    jest.spyOn(TenantContext, 'getOrThrow').mockReturnValue({
      tenantId: 'tenant-1',
      schemaName: 'tenant_1',
      tenantSlug: 'tenant-1',
    });
    jest
      .spyOn(IwanaDatabase, 'runInTenantSchema')
      .mockImplementation((_ds, _schema, callback) => callback({ manager: {} } as never));
    const moduleRef = await Test.createTestingModule({
      controllers: [AttributionsController, ResponsibilitiesController],
      providers: [
        Reflector,
        ExpedienteSubresourceAccess,
        { provide: AttributionsService, useValue: attributions },
        { provide: ResponsibilitiesService, useValue: responsibilities },
        {
          provide: ExpedienteService,
          useValue: {
            findPrivacyState: jest.fn().mockResolvedValue({ id: ID, anonymizedAt: null }),
            getPrivacyMarksForExpediente: jest.fn(async () => marks),
          },
        },
        { provide: EffectivePermissionsService, useValue: permissions },
        { provide: AuditService, useValue: audit },
        { provide: getDataSourceToken(), useValue: {} },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(JwtStub)
      .overrideGuard(AudienceGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(PermissionsGuard)
      .useClass(PermissionsGuard)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    marks = [];
    audit.log.mockClear();
    audit.logWithin.mockClear();
  });

  const as = (...keys: AccessPermissionKey[]) =>
    permissions.getEffectivePermissionsForUser.mockResolvedValue(keys);
  const get = (path: string) => request(app.getHttpServer()).get(`/crm/expedientes/${ID}${path}`);

  it.each(ROUTES)(
    'GET %s de un titular bloqueado responde 403 sin permiso especial',
    async (path) => {
      as(...READ);
      marks = ['DATOS_BLOQUEADOS'];
      const response = await get(path);
      expect([response.status, response.body.code]).toEqual([403, 'PRIVACY_DATA_BLOCKED']);
    },
  );

  it.each(ROUTES)('GET %s de un titular bloqueado se audita con permiso especial', async (path) => {
    as(K.PRIVACY_READ);
    marks = ['DATOS_BLOQUEADOS'];
    await get(path).expect(200);
    expect(audit.logWithin).toHaveBeenCalledWith(
      expect.objectContaining({
        entityId: ID,
        newValue: expect.objectContaining({ grantedBy: 'PRIVACY_READ' }),
      }),
      expect.anything(),
    );
  });

  it.each(['/attribution/history', '/responsibility/history'])(
    'GET %s entrega el texto libre solo con personal.read',
    async (path) => {
      as(...READ);
      const denied = await get(path).expect(200);
      expect(JSON.stringify(denied.body)).not.toContain(NOTE);

      as(...READ, K.CRM_SUBSCRIBERS_PERSONAL_READ);
      const allowed = await get(path).expect(200);
      expect(JSON.stringify(allowed.body)).toContain(NOTE);
    },
  );

  it('la respuesta de revocar no devuelve las notas sin personal.read', async () => {
    as(K.CRM_EXPEDIENTES_ATTRIBUTION_MANAGE);
    const response = await request(app.getHttpServer())
      .delete(`/crm/expedientes/${ID}/attribution`)
      .send({ reason: 'Motivo sintético' })
      .expect(200);
    expect(JSON.stringify(response.body)).not.toContain(NOTE);
  });
});
