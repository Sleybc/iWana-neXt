import { ForbiddenException, INestApplication, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import request from 'supertest';
import { TenantContext } from '@iwana/db';
import * as IwanaDatabase from '@iwana/db';
import { AccessPermissionKey, AuditAction, ExpedienteStatus, UserRole } from '@iwana/shared';
import { IS_PUBLIC_KEY } from '../../auth/decorators/public.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { EffectivePermissionsService } from '../../access-control/services/effective-permissions.service';
import { AuditService } from '../../audit/audit.service';
import { PersonalIdentifierLookupLimiter } from '../../../common/personal-identifier-lookup-limiter';
import { SubscriberAccessMonitor } from '../subscribers/access/subscriber-access-monitor.service';
import { ExpedientesController } from './expedientes.controller';
import { ExpedienteService } from './expediente.service';
import { StatusTransitionService } from './status-transition.service';
import { CompletenessCalculator } from './completeness-calculator.service';
import { PipelineRecommendationService } from './pipeline-recommendation.service';
import { ExpedienteDetailBootstrapService } from './expediente-detail-bootstrap.service';
import { ExpedienteActivationRetryService } from './expediente-activation-retry.service';
import { ExpedientesBlockedTitularGuard } from './guards/expedientes-blocked-titular.guard';

jest.mock('../../auth/guards/jwt-auth.guard', () => ({
  JwtAuthGuard: class JwtAuthGuard {
    canActivate(context: any): boolean {
      const handler = context.getHandler() as object;
      const classRef = context.getClass() as object;
      const isPublic =
        Reflect.getMetadata(IS_PUBLIC_KEY, handler) ?? Reflect.getMetadata(IS_PUBLIC_KEY, classRef);
      if (isPublic) return true;
      const req = context.switchToHttp().getRequest();
      const h = req.headers.authorization;
      const map: Record<string, any> = {
        'Bearer auditor-token': {
          sub: 'auditor-001',
          role: UserRole.AUDITOR,
          tenantId: 't-001',
          schemaName: 't_001',
          type: 'tenant',
        },
        'Bearer sales-token': {
          sub: 'sales-001',
          role: UserRole.SALES,
          tenantId: 't-001',
          schemaName: 't_001',
          type: 'tenant',
        },
        'Bearer support-token': {
          sub: 'support-001',
          role: UserRole.SUPPORT,
          tenantId: 't-001',
          schemaName: 't_001',
          type: 'tenant',
        },
        'Bearer admin-token': {
          sub: 'admin-001',
          role: UserRole.ADMIN,
          tenantId: 't-001',
          schemaName: 't_001',
          type: 'tenant',
        },
        'Bearer technician-token': {
          sub: 'technician-001',
          role: UserRole.TECHNICIAN,
          tenantId: 't-001',
          schemaName: 't_001',
          type: 'tenant',
        },
        'Bearer accountant-token': {
          sub: 'accountant-001',
          role: UserRole.ACCOUNTANT,
          tenantId: 't-001',
          schemaName: 't_001',
          type: 'tenant',
        },
      };
      if (h && map[h]) {
        req.user = map[h];
        return true;
      }
      throw new UnauthorizedException('Token inválido');
    }
  },
}));
jest.mock('../../auth/guards/roles.guard', () => ({
  RolesGuard: class RolesGuard {
    canActivate(context: any): boolean {
      const req = context.switchToHttp().getRequest();
      const user: any = req.user;
      const required: string[] =
        Reflect.getMetadata('roles', context.getHandler() as object) ??
        Reflect.getMetadata('roles', context.getClass() as object) ??
        [];
      if (required.length === 0) return true;
      if (!user || !required.includes(user.role)) throw new ForbiddenException('No tiene permisos');
      return true;
    }
  },
}));

describe('ExpedientesController Fase2', () => {
  let app: INestApplication;
  // El soporte vive bajo un directorio con punto: la descarga no debe depender de que la
  // ruta de almacenamiento (p. ej. `.claude/worktrees/`, `~/.local/`) no tenga uno.
  const supportFixtureRoot = mkdtempSync(join(tmpdir(), 'iwana-expediente-'));
  const supportFixturePath = join(supportFixtureRoot, '.almacen', 'fixture.txt');
  mkdirSync(join(supportFixtureRoot, '.almacen'));
  writeFileSync(supportFixturePath, 'soporte de prueba');
  const permsMock = { getEffectivePermissionsForUser: jest.fn() };
  const findByIdMock = jest.fn().mockResolvedValue({ id: '1' });
  const expedienteServiceMock = {
    findAll: jest.fn().mockResolvedValue({ data: [], meta: {} }),
    create: jest.fn().mockResolvedValue({ id: '1' }),
    findById: findByIdMock,
    // Los controles de privacidad leen lo mínimo; aquí responde lo mismo que `findById`.
    findPrivacyState: jest.fn(
      (id: string): Promise<unknown> => findByIdMock(id) as Promise<unknown>,
    ),
    updateSection: jest.fn().mockResolvedValue({ id: '1' }),
    getPrivacyMarksForExpediente: jest.fn().mockResolvedValue([]),
    retryConversionEvent: jest.fn().mockResolvedValue({ retried: true, resolved: true }),
    transitionStatus: jest.fn(),
    reactivate: jest.fn(),
    getTimelineSummary: jest.fn().mockResolvedValue({ changes: [], activities: [], metadata: {} }),
    getTimelinePage: jest.fn().mockResolvedValue({ data: [], meta: { totalItems: 0 } }),
    getDocumentSupports: jest.fn().mockResolvedValue([]),
    getDocumentSupportFile: jest.fn().mockResolvedValue({
      filePath: supportFixturePath,
      fileName: 'fixture.txt',
      mimeType: 'text/plain',
    }),
    uploadDocumentSupport: jest.fn().mockResolvedValue({}),
    updateDocumentSupportStatus: jest.fn().mockResolvedValue({}),
    deleteDocumentSupport: jest.fn().mockResolvedValue({}),
    createContactAttempt: jest.fn().mockResolvedValue({}),
    listContactAttempts: jest.fn().mockResolvedValue([]),
    createConsent: jest.fn().mockResolvedValue({}),
    listConsents: jest.fn().mockResolvedValue([]),
    revokeConsent: jest.fn().mockResolvedValue({}),
    createCoverageCheck: jest.fn().mockResolvedValue({}),
    listCoverageChecks: jest.fn().mockResolvedValue([]),
  };
  const auditMock = {
    log: jest.fn().mockResolvedValue(undefined),
    logWithin: jest.fn().mockResolvedValue(undefined),
  };
  const queryRunnerMock = {
    connect: jest.fn().mockResolvedValue(undefined),
    startTransaction: jest.fn().mockResolvedValue(undefined),
    query: jest.fn().mockResolvedValue(undefined),
    commitTransaction: jest.fn().mockResolvedValue(undefined),
    rollbackTransaction: jest.fn().mockResolvedValue(undefined),
    release: jest.fn().mockResolvedValue(undefined),
    manager: {},
  };
  const limiterMock = { consume: jest.fn() };
  const monitorMock = { lookup: jest.fn().mockResolvedValue(undefined) };
  const dataSourceMock = { createQueryRunner: jest.fn(() => queryRunnerMock) };
  let tenantContextSpy: jest.SpyInstance;
  let runInTenantSchemaSpy: jest.SpyInstance;
  const statusMock = { validateTransition: jest.fn().mockResolvedValue({ valid: true }) };
  const completenessMock = {
    calculate: jest.fn().mockResolvedValue({
      sectionCompleteness: {},
      installationReadiness: {},
      missingRequirements: [],
    }),
  };
  const pipelineMock = { getRecommendation: jest.fn().mockResolvedValue(null) };
  const bootstrapMock = { getDetailBootstrap: jest.fn().mockResolvedValue({}) };
  const activationRetryMock = { retryPendingActivation: jest.fn().mockResolvedValue(undefined) };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [ExpedientesController],
      providers: [
        { provide: ExpedienteService, useValue: expedienteServiceMock },
        { provide: StatusTransitionService, useValue: statusMock },
        { provide: CompletenessCalculator, useValue: completenessMock },
        { provide: PipelineRecommendationService, useValue: pipelineMock },
        { provide: ExpedienteDetailBootstrapService, useValue: bootstrapMock },
        { provide: EffectivePermissionsService, useValue: permsMock },
        { provide: AuditService, useValue: auditMock },
        { provide: getDataSourceToken(), useValue: dataSourceMock },
        { provide: PersonalIdentifierLookupLimiter, useValue: limiterMock },
        { provide: SubscriberAccessMonitor, useValue: monitorMock },
        { provide: ExpedienteActivationRetryService, useValue: activationRetryMock },
        ExpedientesBlockedTitularGuard,
        Reflector,
        PermissionsGuard,
        JwtAuthGuard,
        RolesGuard,
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });
  afterAll(async () => {
    await app.close();
    rmSync(supportFixtureRoot, { recursive: true, force: true });
  });
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    tenantContextSpy = jest.spyOn(TenantContext, 'getOrThrow').mockReturnValue({
      tenantId: 'tenant-001',
      schemaName: 'tenant_001',
      tenantSlug: 'tenant-001',
    });
    runInTenantSchemaSpy = jest
      .spyOn(IwanaDatabase, 'runInTenantSchema')
      .mockImplementation((_dataSource, _schemaName, callback) =>
        callback(queryRunnerMock as never),
      );
    permsMock.getEffectivePermissionsForUser.mockReset();
  });

  it('GET lista — AUDITOR con permiso 200', async () => {
    permsMock.getEffectivePermissionsForUser.mockResolvedValue([
      AccessPermissionKey.CRM_EXPEDIENTES_LIST,
    ]);
    await request(app.getHttpServer())
      .get('/api/v1/crm/expedientes')
      .set('Authorization', 'Bearer auditor-token')
      .expect(200);
  });
  describe('GET lista con documentNumber (D-8bis, RF-ACC-33)', () => {
    const list = (token = 'auditor-token') =>
      request(app.getHttpServer())
        .get('/api/v1/crm/expedientes?documentNumber=1000000001')
        .set('Authorization', `Bearer ${token}`);

    beforeEach(() => {
      limiterMock.consume.mockReset().mockResolvedValue({ allowed: true });
      monitorMock.lookup.mockClear();
    });

    it('sin crm.subscribers.lookup responde 403 y no compara ni consume el contador', async () => {
      permsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_EXPEDIENTES_LIST,
      ]);
      await list().expect(403);
      expect(expedienteServiceMock.findAll).not.toHaveBeenCalled();
      expect(limiterMock.consume).not.toHaveBeenCalled();
      expect(auditMock.logWithin).not.toHaveBeenCalled();
    });

    it('con lookup (AUDITOR): compara, audita la consulta y suma al aviso, también sin resultados', async () => {
      permsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_EXPEDIENTES_LIST,
        AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP,
      ]);
      expedienteServiceMock.findAll.mockResolvedValueOnce({ data: [], meta: {} });
      await list().expect(200);
      expect(expedienteServiceMock.findAll).toHaveBeenCalledWith(
        expect.objectContaining({ documentNumber: '1000000001' }),
      );
      expect(limiterMock.consume).toHaveBeenCalledWith('tenant-001', 'auditor-001');
      const entry = auditMock.logWithin.mock.calls.map(([logged]) => logged)[0];
      expect(entry).toMatchObject({
        action: AuditAction.LIST_ACCESS,
        entityType: 'SubscriberLookup',
        userId: 'auditor-001',
        newValue: {
          surface: 'crm.expedientes.search',
          identifierKinds: ['documentNumber'],
          resultCount: 0,
          expedienteIds: [],
        },
      });
      expect(JSON.stringify(entry)).not.toContain('1000000001');
      expect(monitorMock.lookup).toHaveBeenCalledWith('auditor-001');
    });

    it('con lookup y coincidencias registra los ids', async () => {
      permsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_EXPEDIENTES_LIST,
        AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP,
      ]);
      expedienteServiceMock.findAll.mockResolvedValueOnce({
        data: [{ id: 'exp-1', privacyMarks: [], anonymizedAt: null }],
        meta: {},
      });
      await list('sales-token').expect(200);
      expect(auditMock.logWithin.mock.calls[0]?.[0]).toMatchObject({
        newValue: { resultCount: 1, expedienteIds: ['exp-1'] },
      });
    });

    it('con el contador agotado responde 429 sin consultar', async () => {
      permsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_EXPEDIENTES_LIST,
        AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP,
      ]);
      limiterMock.consume.mockResolvedValue({ allowed: false, retryAfterSeconds: 60 });
      await list().expect(429);
      expect(expedienteServiceMock.findAll).not.toHaveBeenCalled();
    });

    it('si la auditoría no se escribe responde 503', async () => {
      permsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_EXPEDIENTES_LIST,
        AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP,
      ]);
      auditMock.logWithin.mockRejectedValueOnce(new Error('sin auditoría'));
      await list().expect(503);
    });

    it('sin documentNumber la lista no exige lookup ni toca el contador', async () => {
      permsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_EXPEDIENTES_LIST,
      ]);
      await request(app.getHttpServer())
        .get('/api/v1/crm/expedientes?search=ana')
        .set('Authorization', 'Bearer auditor-token')
        .expect(200);
      expect(limiterMock.consume).not.toHaveBeenCalled();
    });
  });

  it('GET lista — AUDITOR sin permiso 403', async () => {
    permsMock.getEffectivePermissionsForUser.mockResolvedValue([]);
    await request(app.getHttpServer())
      .get('/api/v1/crm/expedientes')
      .set('Authorization', 'Bearer auditor-token')
      .expect(403);
  });
  it('POST — sin permiso 403 aunque rol pase', async () => {
    permsMock.getEffectivePermissionsForUser.mockResolvedValue([]);
    await request(app.getHttpServer())
      .post('/api/v1/crm/expedientes')
      .set('Authorization', 'Bearer sales-token')
      .send({ name: 'Test', channel: 'WEB' })
      .expect(403);
  });

  it.each([
    ['SALES', 'sales-token'],
    ['SUPPORT', 'support-token'],
  ])(
    'POST reintento de conversión — %s sin CRM_EXPEDIENTES_RETRY_CONVERSION recibe 403',
    async (_role, token) => {
      permsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_EXPEDIENTES_MANAGE,
      ]);
      await request(app.getHttpServer())
        .post('/api/v1/crm/expedientes/00000000-0000-4000-8000-000000000001/retry-conversion')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      expect(expedienteServiceMock.retryConversionEvent).not.toHaveBeenCalled();
    },
  );

  it('POST reintento de conversión — ADMIN con CRM_EXPEDIENTES_RETRY_CONVERSION pasa', async () => {
    permsMock.getEffectivePermissionsForUser.mockResolvedValue([
      AccessPermissionKey.CRM_EXPEDIENTES_RETRY_CONVERSION,
    ]);
    await request(app.getHttpServer())
      .post('/api/v1/crm/expedientes/00000000-0000-4000-8000-000000000001/retry-conversion')
      .set('Authorization', 'Bearer admin-token')
      .expect(201)
      .expect({ data: { retried: true, resolved: true } });
    expect(expedienteServiceMock.retryConversionEvent).toHaveBeenCalledWith(
      '00000000-0000-4000-8000-000000000001',
      'admin-001',
    );
    // H8: el reintento manual también pone al día el estado comercial del servicio.
    expect(activationRetryMock.retryPendingActivation).toHaveBeenCalledWith(
      '00000000-0000-4000-8000-000000000001',
      'admin-001',
    );
  });

  describe('cierre manual a CLIENTE_ACTIVO como excepción (ADR-027, enmienda 2026-12-21)', () => {
    const expedienteId = '00000000-0000-4000-8000-000000000001';
    const transition = (body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .patch(`/api/v1/crm/expedientes/${expedienteId}/status`)
        .set('Authorization', 'Bearer sales-token')
        .send(body);

    beforeEach(() => {
      expedienteServiceMock.transitionStatus.mockResolvedValue({ id: expedienteId });
    });

    it('sin crm.expedientes.close_exception responde 403 con código propio y no transiciona', async () => {
      permsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_EXPEDIENTES_TRANSITION,
      ]);
      const response = await transition({
        targetStatus: ExpedienteStatus.CLIENTE_ACTIVO,
        reason: 'Venta sin instalación',
      }).expect(403);
      expect(response.body).toMatchObject({ code: 'EXPEDIENTE_CLOSE_EXCEPTION_FORBIDDEN' });
      expect(statusMock.validateTransition).not.toHaveBeenCalled();
      expect(expedienteServiceMock.transitionStatus).not.toHaveBeenCalled();
    });

    it('con el permiso delega el cierre marcado como excepción', async () => {
      permsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_EXPEDIENTES_TRANSITION,
        AccessPermissionKey.CRM_EXPEDIENTES_CLOSE_EXCEPTION,
      ]);
      await transition({
        targetStatus: ExpedienteStatus.CLIENTE_ACTIVO,
        reason: 'Venta sin instalación',
      }).expect(200);
      expect(expedienteServiceMock.transitionStatus).toHaveBeenCalledWith(
        expedienteId,
        { targetStatus: ExpedienteStatus.CLIENTE_ACTIVO, reason: 'Venta sin instalación' },
        'sales-001',
        { closeException: true },
      );
    });

    it('las demás etapas no exigen el permiso nuevo', async () => {
      permsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_EXPEDIENTES_TRANSITION,
      ]);
      await transition({ targetStatus: ExpedienteStatus.EN_COTIZACION }).expect(200);
      expect(expedienteServiceMock.transitionStatus).toHaveBeenCalledWith(
        expedienteId,
        { targetStatus: ExpedienteStatus.EN_COTIZACION },
        'sales-001',
        { closeException: false },
      );
    });

    it.each([
      [[AccessPermissionKey.CRM_EXPEDIENTES_READ], false],
      [
        [
          AccessPermissionKey.CRM_EXPEDIENTES_READ,
          AccessPermissionKey.CRM_EXPEDIENTES_TRANSITION,
          AccessPermissionKey.CRM_EXPEDIENTES_CLOSE_EXCEPTION,
        ],
        true,
      ],
    ])('F5: reactivar con %j pasa canCloseByException=%s al servicio', async (keys, expected) => {
      permsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_EXPEDIENTES_TRANSITION,
        ...keys.filter((key) => key === AccessPermissionKey.CRM_EXPEDIENTES_CLOSE_EXCEPTION),
      ]);
      expedienteServiceMock.reactivate.mockResolvedValueOnce({ id: expedienteId });
      await request(app.getHttpServer())
        .post(`/api/v1/crm/expedientes/${expedienteId}/reactivate`)
        .set('Authorization', 'Bearer sales-token')
        .expect(201);
      expect(expedienteServiceMock.reactivate).toHaveBeenCalledWith(expedienteId, 'sales-001', {
        canCloseByException: expected,
      });
    });

    it('F5: el 403 del servicio al reactivar a CLIENTE_ACTIVO llega con su código', async () => {
      permsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_EXPEDIENTES_TRANSITION,
      ]);
      expedienteServiceMock.reactivate.mockRejectedValueOnce(
        new ForbiddenException({
          code: 'EXPEDIENTE_CLOSE_EXCEPTION_FORBIDDEN',
          message:
            'No tienes permiso para marcar la oportunidad como cliente activo sin la instalación.',
        }),
      );
      const response = await request(app.getHttpServer())
        .post(`/api/v1/crm/expedientes/${expedienteId}/reactivate`)
        .set('Authorization', 'Bearer sales-token')
        .expect(403);
      expect(response.body).toMatchObject({ code: 'EXPEDIENTE_CLOSE_EXCEPTION_FORBIDDEN' });
    });

    it.each([
      [[AccessPermissionKey.CRM_EXPEDIENTES_READ], false],
      [
        [
          AccessPermissionKey.CRM_EXPEDIENTES_READ,
          AccessPermissionKey.CRM_EXPEDIENTES_TRANSITION,
          AccessPermissionKey.CRM_EXPEDIENTES_CLOSE_EXCEPTION,
        ],
        true,
      ],
    ])('el bootstrap informa canCloseByException con %j → %s', async (keys, expected) => {
      permsMock.getEffectivePermissionsForUser.mockResolvedValue(keys);
      bootstrapMock.getDetailBootstrap.mockResolvedValueOnce({
        expediente: { id: expedienteId, anonymizedAt: null },
      });
      const response = await request(app.getHttpServer())
        .get(`/api/v1/crm/expedientes/${expedienteId}/bootstrap`)
        .set('Authorization', 'Bearer sales-token')
        .expect(200);
      expect(response.body.data.canCloseByException).toBe(expected);
    });
  });

  const blockedReadRoutes = [
    {
      name: 'timeline',
      key: AccessPermissionKey.CRM_EXPEDIENTES_READ,
      path: '/timeline',
      method: () => expedienteServiceMock.getTimelineSummary,
      action: AuditAction.LIST_ACCESS,
      grantedBy: 'list' as const,
    },
    {
      name: 'soportes',
      key: AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ,
      path: '/document-supports',
      method: () => expedienteServiceMock.getDocumentSupports,
      action: AuditAction.LIST_ACCESS,
      grantedBy: 'list' as const,
    },
    {
      name: 'archivo de soporte',
      key: AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ,
      path: '/document-supports/DOCUMENTO/version-fixture/file',
      method: () => expedienteServiceMock.getDocumentSupportFile,
      action: AuditAction.RECORD_ACCESS,
      grantedBy: 'record' as const,
    },
    {
      name: 'intentos de contacto',
      key: AccessPermissionKey.CRM_EXPEDIENTES_READ,
      path: '/contact-attempts',
      method: () => expedienteServiceMock.listContactAttempts,
      action: AuditAction.LIST_ACCESS,
      grantedBy: 'list' as const,
    },
    {
      name: 'consentimientos',
      key: AccessPermissionKey.CRM_EXPEDIENTES_READ,
      path: '/consents',
      method: () => expedienteServiceMock.listConsents,
      action: AuditAction.LIST_ACCESS,
      grantedBy: 'list' as const,
    },
    {
      name: 'verificaciones de cobertura',
      key: AccessPermissionKey.CRM_EXPEDIENTES_COVERAGE_READ,
      path: '/coverage-checks',
      method: () => expedienteServiceMock.listCoverageChecks,
      action: AuditAction.LIST_ACCESS,
      grantedBy: 'list' as const,
    },
  ];
  // H3: como antes de la ola 5, TECHNICIAN y ACCOUNTANT con `crm.blocked-data.read` leen un titular
  // bloqueado aunque su plantilla no tenga la clave de la ruta (`@BlockedDataReadAlternative`).
  const blockedReadActors = [
    { role: 'SALES', token: 'sales-token' },
    { role: 'SUPPORT', token: 'support-token' },
    { role: 'AUDITOR', token: 'auditor-token' },
    { role: 'TECHNICIAN', token: 'technician-token' },
    { role: 'ACCOUNTANT', token: 'accountant-token' },
  ];
  const keylessActors = [
    { role: 'TECHNICIAN', token: 'technician-token' },
    { role: 'ACCOUNTANT', token: 'accountant-token' },
  ];
  const blockedReadPermissions = [
    { permission: AccessPermissionKey.CRM_BLOCKED_DATA_READ, grantedBy: 'CRM_BLOCKED_DATA_READ' },
    { permission: AccessPermissionKey.PRIVACY_READ, grantedBy: 'PRIVACY_READ' },
  ];

  for (const route of blockedReadRoutes) {
    it.each(blockedReadActors)(
      `GET ${route.name} — $role sin permiso de datos bloqueados devuelve 403`,
      async ({ token }) => {
        permsMock.getEffectivePermissionsForUser.mockResolvedValue([route.key]);
        expedienteServiceMock.getPrivacyMarksForExpediente.mockResolvedValue(['DATOS_BLOQUEADOS']);

        await request(app.getHttpServer())
          .get(`/api/v1/crm/expedientes/00000000-0000-4000-8000-000000000001${route.path}`)
          .set('Authorization', `Bearer ${token}`)
          .expect(403)
          .expect(({ body }) => expect(body.code).toBe('PRIVACY_DATA_BLOCKED'));

        expect(route.method()).not.toHaveBeenCalled();
        expect(auditMock.log).not.toHaveBeenCalled();
        expect(auditMock.logWithin).not.toHaveBeenCalled();
      },
    );

    // H3: sin la clave de la ruta solo se lee un titular bloqueado, con la clave de datos bloqueados.
    it.each(keylessActors)(
      `GET ${route.name} — $role sin la clave de la ruta ni datos bloqueados recibe 403`,
      async ({ token }) => {
        permsMock.getEffectivePermissionsForUser.mockResolvedValue([]);
        await request(app.getHttpServer())
          .get(`/api/v1/crm/expedientes/00000000-0000-4000-8000-000000000001${route.path}`)
          .set('Authorization', `Bearer ${token}`)
          .expect(403)
          .expect(({ body }) => expect(body.code).toBe('FORBIDDEN'));
        expect(route.method()).not.toHaveBeenCalled();
      },
    );

    it.each(keylessActors)(
      `GET ${route.name} — $role con datos bloqueados sobre un titular no bloqueado recibe 403`,
      async ({ token }) => {
        permsMock.getEffectivePermissionsForUser.mockResolvedValue([
          AccessPermissionKey.CRM_BLOCKED_DATA_READ,
        ]);
        expedienteServiceMock.getPrivacyMarksForExpediente.mockResolvedValue([]);
        await request(app.getHttpServer())
          .get(`/api/v1/crm/expedientes/00000000-0000-4000-8000-000000000001${route.path}`)
          .set('Authorization', `Bearer ${token}`)
          .expect(403)
          .expect(({ body }) => expect(body.code).toBe('CRM_EXPEDIENTES_READ_REQUIRED'));
        expect(route.method()).not.toHaveBeenCalled();
      },
    );

    it.each(keylessActors)(
      `GET ${route.name} — $role con datos bloqueados sobre un titular bloqueado recibe 200 y auditoría`,
      async ({ token, role }) => {
        permsMock.getEffectivePermissionsForUser.mockResolvedValue([
          AccessPermissionKey.CRM_BLOCKED_DATA_READ,
        ]);
        expedienteServiceMock.findById.mockResolvedValue({
          id: '00000000-0000-4000-8000-000000000001',
          anonymizedAt: null,
        });
        expedienteServiceMock.getPrivacyMarksForExpediente.mockResolvedValue(['DATOS_BLOQUEADOS']);
        await request(app.getHttpServer())
          .get(`/api/v1/crm/expedientes/00000000-0000-4000-8000-000000000001${route.path}`)
          .set('Authorization', `Bearer ${token}`)
          .expect(200);
        expect(route.method()).toHaveBeenCalled();
        expect(auditMock.logWithin).toHaveBeenCalledWith(
          expect.objectContaining({
            action: route.action,
            newValue: expect.objectContaining({
              role,
              privacyMark: 'DATOS_BLOQUEADOS',
              grantedBy: 'CRM_BLOCKED_DATA_READ',
            }),
          }),
          queryRunnerMock.manager,
        );
      },
    );

    for (const access of blockedReadPermissions) {
      it.each(blockedReadActors)(
        `GET ${route.name} — $role con ${access.grantedBy} obtiene 200 y auditoría`,
        async ({ token, role }) => {
          permsMock.getEffectivePermissionsForUser.mockResolvedValue([
            route.key,
            access.permission,
          ]);
          expedienteServiceMock.findById.mockResolvedValue({
            id: '00000000-0000-4000-8000-000000000001',
            anonymizedAt: null,
          });
          expedienteServiceMock.getPrivacyMarksForExpediente.mockResolvedValue([
            'DATOS_BLOQUEADOS',
          ]);

          await request(app.getHttpServer())
            .get(`/api/v1/crm/expedientes/00000000-0000-4000-8000-000000000001${route.path}`)
            .set('Authorization', `Bearer ${token}`)
            .expect(200);

          expect(route.method()).toHaveBeenCalled();
          expect(tenantContextSpy).toHaveBeenCalled();
          expect(runInTenantSchemaSpy).toHaveBeenCalledWith(
            dataSourceMock,
            'tenant_001',
            expect.any(Function),
          );
          expect(auditMock.logWithin).toHaveBeenCalledWith(
            expect.objectContaining({
              action: route.action,
              newValue: expect.objectContaining({
                role,
                privacyMark: 'DATOS_BLOQUEADOS',
                grantedBy: access.grantedBy,
                ...(route.grantedBy === 'list' ? { blockedServed: expect.any(Number) } : {}),
              }),
            }),
            queryRunnerMock.manager,
          );
          expect(auditMock.log).not.toHaveBeenCalled();
        },
      );
    }
  }

  // SR5-07: el recibo de servicio público lleva la dirección del predio.
  const utilityBillPath =
    '/api/v1/crm/expedientes/00000000-0000-4000-8000-000000000001/document-supports/utility_bill/version-fixture/file';

  it('GET archivo del recibo de servicio — con soportes pero sin address.read recibe 403', async () => {
    permsMock.getEffectivePermissionsForUser.mockResolvedValue([
      AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ,
    ]);
    await request(app.getHttpServer())
      .get(utilityBillPath)
      .set('Authorization', 'Bearer sales-token')
      .expect(403)
      .expect(({ body }) => expect(body.code).toBe('CRM_ADDRESS_READ_REQUIRED'));
    expect(expedienteServiceMock.getDocumentSupportFile).not.toHaveBeenCalled();
  });

  it('GET archivo del recibo de servicio — con soportes y address.read recibe 200', async () => {
    permsMock.getEffectivePermissionsForUser.mockResolvedValue([
      AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ,
      AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ,
      AccessPermissionKey.CRM_EXPEDIENTES_READ,
    ]);
    expedienteServiceMock.findById.mockResolvedValue({
      id: '00000000-0000-4000-8000-000000000001',
      anonymizedAt: null,
    });
    expedienteServiceMock.getPrivacyMarksForExpediente.mockResolvedValue([]);
    await request(app.getHttpServer())
      .get(utilityBillPath)
      .set('Authorization', 'Bearer sales-token')
      .expect(200);
    expect(expedienteServiceMock.getDocumentSupportFile).toHaveBeenCalled();
  });

  // B-17: los soportes de identidad y `fileName`/`note` exigen `crm.subscribers.document.read`.
  const supportsBase =
    '/api/v1/crm/expedientes/00000000-0000-4000-8000-000000000001/document-supports';
  const supportVersion = {
    id: 'version-fixture',
    fileName: 'nombre-del-titular.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 10,
    uploadedAt: '2026-12-01T00:00:00.000Z',
    uploadedBy: 'Equipo interno',
    status: 'UPLOADED',
    note: 'Observación',
    downloadUrl: '/x',
  };
  const supportsResponse = () => ({
    personType: 'NATURAL',
    items: [
      { key: 'identity_document', label: 'Identidad', hint: '', versions: [supportVersion] },
      { key: 'utility_bill', label: 'Recibo', hint: '', versions: [supportVersion] },
    ],
    summary: { requiredCount: 2, uploadedCount: 2, approvedCount: 0, blockStatus: 'EN_REVISION' },
  });
  const readableExpediente = () => {
    expedienteServiceMock.findById.mockResolvedValue({
      id: '00000000-0000-4000-8000-000000000001',
      anonymizedAt: null,
    });
    expedienteServiceMock.getPrivacyMarksForExpediente.mockResolvedValue([]);
  };

  it('GET soportes — sin document.read oculta las versiones de identidad y el nombre y la nota del resto', async () => {
    permsMock.getEffectivePermissionsForUser.mockResolvedValue([
      AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ,
    ]);
    readableExpediente();
    expedienteServiceMock.getDocumentSupports.mockResolvedValue(supportsResponse());

    const { body } = await request(app.getHttpServer())
      .get(supportsBase)
      .set('Authorization', 'Bearer auditor-token')
      .expect(200);

    expect(body.data.items[0]).toMatchObject({
      key: 'identity_document',
      versions: [],
      restricted: true,
      requiredPermission: 'crm.subscribers.document.read',
    });
    expect(body.data.items[1].versions[0]).toMatchObject({ fileName: null, note: null });
    expect(JSON.stringify(body)).not.toContain('nombre-del-titular');
  });

  it('GET soportes — con document.read devuelve las versiones completas', async () => {
    permsMock.getEffectivePermissionsForUser.mockResolvedValue([
      AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ,
      AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
    ]);
    readableExpediente();
    expedienteServiceMock.getDocumentSupports.mockResolvedValue(supportsResponse());

    const { body } = await request(app.getHttpServer())
      .get(supportsBase)
      .set('Authorization', 'Bearer auditor-token')
      .expect(200);

    expect(body.data.items[0].versions[0].fileName).toBe('nombre-del-titular.pdf');
    expect(body.data.items[0].restricted).toBeUndefined();
  });

  it.each(['identity_document', 'legal_representative_id'])(
    'GET archivo de %s — sin document.read recibe 403 y no toca el servicio',
    async (documentKey) => {
      permsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ,
        AccessPermissionKey.CRM_EXPEDIENTES_READ,
      ]);
      readableExpediente();
      expedienteServiceMock.getDocumentSupportFile.mockClear();

      await request(app.getHttpServer())
        .get(`${supportsBase}/${documentKey}/version-fixture/file`)
        .set('Authorization', 'Bearer auditor-token')
        .expect(403)
        .expect(({ body }) => expect(body.code).toBe('CRM_DOCUMENT_READ_REQUIRED'));
      expect(expedienteServiceMock.getDocumentSupportFile).not.toHaveBeenCalled();
    },
  );

  // SECD3-01: la ficha y el listado solo cuentan versiones; nunca id, nombre, nota ni autor.
  const rawSupports = () => ({
    identity_document: {
      versions: [
        {
          id: 'version-secreta',
          fileName: 'cedula-titular.pdf',
          storedFileName: 'almacenado-secreto.pdf',
          uploadedByUserId: 'user-secreto',
          uploadedByName: 'Autor Secreto',
          status: 'UPLOADED',
          note: 'nota-secreta',
        },
      ],
    },
    utility_bill: { versions: [] },
  });

  it.each([
    ['auditor-token', 'AUDITOR'],
    ['support-token', 'NOC/SUPPORT sin claves de soporte'],
  ])('GET ficha y listado — %s ve solo el estado de las versiones de soporte', async (token) => {
    permsMock.getEffectivePermissionsForUser.mockResolvedValue([
      AccessPermissionKey.CRM_EXPEDIENTES_READ,
      AccessPermissionKey.CRM_EXPEDIENTES_LIST,
    ]);
    const id = '00000000-0000-4000-8000-000000000001';
    expedienteServiceMock.findById.mockResolvedValue({
      id,
      anonymizedAt: null,
      documentSupports: rawSupports(),
    });
    expedienteServiceMock.getPrivacyMarksForExpediente.mockResolvedValue([]);
    expedienteServiceMock.findAll.mockResolvedValueOnce({
      data: [{ id, anonymizedAt: null, documentSupports: rawSupports() }],
      meta: {},
    });

    const ficha = await request(app.getHttpServer())
      .get(`/api/v1/crm/expedientes/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const lista = await request(app.getHttpServer())
      .get('/api/v1/crm/expedientes')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    for (const supports of [
      ficha.body.data.documentSupports,
      lista.body.data[0].documentSupports,
    ]) {
      expect(supports).toEqual({
        identity_document: { versions: [{ status: 'UPLOADED' }] },
        utility_bill: { versions: [] },
      });
    }
    const serialized = JSON.stringify([ficha.body, lista.body]);
    for (const secret of [
      'version-secreta',
      'cedula-titular',
      'almacenado',
      'Autor Secreto',
      'nota-secreta',
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it.each([
    ['PATCH', 'identity_document', 'status'],
    ['PATCH', 'legal_representative_id', 'status'],
    ['DELETE', 'identity_document', ''],
    ['DELETE', 'legal_representative_id', ''],
  ])(
    '%s de %s sin document.read responde 403 antes de tocar el servicio',
    async (method, documentKey, suffix) => {
      permsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_EXPEDIENTES_MANAGE,
      ]);
      readableExpediente();
      expedienteServiceMock.updateDocumentSupportStatus.mockClear();
      expedienteServiceMock.deleteDocumentSupport.mockClear();
      const url = `${supportsBase}/${documentKey}/version-fixture${suffix ? `/${suffix}` : ''}`;
      const call =
        method === 'PATCH'
          ? request(app.getHttpServer()).patch(url).send({ status: 'APPROVED' })
          : request(app.getHttpServer()).delete(url);

      await call
        .set('Authorization', 'Bearer sales-token')
        .expect(403)
        .expect(({ body }) => expect(body.code).toBe('CRM_DOCUMENT_READ_REQUIRED'));
      expect(expedienteServiceMock.updateDocumentSupportStatus).not.toHaveBeenCalled();
      expect(expedienteServiceMock.deleteDocumentSupport).not.toHaveBeenCalled();
    },
  );

  it('PATCH y DELETE de identidad con document.read llegan al servicio', async () => {
    permsMock.getEffectivePermissionsForUser.mockResolvedValue([
      AccessPermissionKey.CRM_EXPEDIENTES_MANAGE,
      AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
    ]);
    readableExpediente();
    await request(app.getHttpServer())
      .patch(`${supportsBase}/identity_document/version-fixture/status`)
      .set('Authorization', 'Bearer sales-token')
      .send({ status: 'APPROVED' })
      .expect(200);
    await request(app.getHttpServer())
      .delete(`${supportsBase}/identity_document/version-fixture`)
      .set('Authorization', 'Bearer sales-token')
      .expect(200);
    expect(expedienteServiceMock.updateDocumentSupportStatus).toHaveBeenCalled();
    expect(expedienteServiceMock.deleteDocumentSupport).toHaveBeenCalled();
  });

  it('GET archivo de identidad — con document.read se descarga con su nombre', async () => {
    permsMock.getEffectivePermissionsForUser.mockResolvedValue([
      AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ,
      AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
    ]);
    readableExpediente();

    const response = await request(app.getHttpServer())
      .get(`${supportsBase}/identity_document/version-fixture/file`)
      .set('Authorization', 'Bearer auditor-token')
      .expect(200);

    expect(response.headers['content-disposition']).toContain('fixture.txt');
  });

  it('GET archivo de otro soporte — sin document.read no filtra el nombre original en el encabezado', async () => {
    permsMock.getEffectivePermissionsForUser.mockResolvedValue([
      AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ,
      AccessPermissionKey.CRM_EXPEDIENTES_READ,
    ]);
    readableExpediente();

    const response = await request(app.getHttpServer())
      .get(`${supportsBase}/rut/version-fixture/file`)
      .set('Authorization', 'Bearer auditor-token')
      .expect(200);

    expect(response.headers['content-disposition']).toContain('rut.txt');
    expect(response.headers['content-disposition']).not.toContain('fixture');
  });

  it('GET subrecurso bloqueado — SALES con CRM_EXPEDIENTES_READ pero sin permiso especial recibe PRIVACY_DATA_BLOCKED', async () => {
    permsMock.getEffectivePermissionsForUser.mockResolvedValue([
      AccessPermissionKey.CRM_EXPEDIENTES_READ,
    ]);
    expedienteServiceMock.getPrivacyMarksForExpediente.mockResolvedValue(['DATOS_BLOQUEADOS']);

    await request(app.getHttpServer())
      .get('/api/v1/crm/expedientes/00000000-0000-4000-8000-000000000001/timeline')
      .set('Authorization', 'Bearer sales-token')
      .expect(403)
      .expect(({ body }) => expect(body.code).toBe('PRIVACY_DATA_BLOCKED'));
  });

  it('GET bootstrap bloqueado — sin permiso especial no entrega contactos ni próximo contacto', async () => {
    permsMock.getEffectivePermissionsForUser.mockResolvedValue([
      AccessPermissionKey.CRM_EXPEDIENTES_READ,
    ]);
    expedienteServiceMock.getPrivacyMarksForExpediente.mockResolvedValue(['DATOS_BLOQUEADOS']);
    bootstrapMock.getDetailBootstrap.mockResolvedValueOnce({
      expediente: { id: '00000000-0000-4000-8000-000000000001', anonymizedAt: null },
      contactSummary: {
        lastContact: {
          attemptedAt: new Date('2026-12-01T10:00:00Z'),
          channel: 'TELEFONO',
          result: 'EXITOSO',
        },
        nextContactAt: new Date('2027-01-05T14:00:00Z'),
      },
    });

    await request(app.getHttpServer())
      .get('/api/v1/crm/expedientes/00000000-0000-4000-8000-000000000001/bootstrap')
      .set('Authorization', 'Bearer sales-token')
      .expect(200)
      .expect(({ body }) => expect(body.data.contactSummary).toBeNull());
  });

  it.each([
    {
      name: 'cargar soporte',
      method: 'POST',
      path: '/document-supports/DOCUMENTO/upload',
      body: undefined,
    },
    {
      name: 'cambiar estado de soporte',
      method: 'PATCH',
      path: '/document-supports/DOCUMENTO/version-fixture/status',
      body: { status: 'APPROVED' },
    },
    {
      name: 'eliminar soporte',
      method: 'DELETE',
      path: '/document-supports/DOCUMENTO/version-fixture',
      body: undefined,
    },
    {
      name: 'registrar intento de contacto',
      method: 'POST',
      path: '/contact-attempts',
      body: { channel: 'TELEFONO', result: 'NO_CONTESTA' },
    },
    {
      name: 'registrar consentimiento',
      method: 'POST',
      path: '/consents',
      body: { consentType: 'TRATAMIENTO_DATOS', status: 'ACEPTADO', channel: 'EMAIL' },
    },
    {
      name: 'revocar consentimiento',
      method: 'PATCH',
      path: '/consents/00000000-0000-4000-8000-000000000002/revoke',
      body: { reason: 'fixture' },
      token: 'admin-token',
    },
    {
      name: 'registrar verificación de cobertura',
      method: 'POST',
      path: '/coverage-checks',
      body: { addressUsed: 'Dirección sintética', result: 'VIABLE' },
    },
  ])('mutación $name — titular bloqueado devuelve 409', async ({ method, path, body, token }) => {
    permsMock.getEffectivePermissionsForUser.mockResolvedValue([
      AccessPermissionKey.CRM_EXPEDIENTES_MANAGE,
      AccessPermissionKey.CRM_EXPEDIENTES_CONSENTS_MANAGE,
      AccessPermissionKey.CRM_EXPEDIENTES_CONSENTS_REVOKE,
      AccessPermissionKey.CRM_EXPEDIENTES_COVERAGE_CHECK,
    ]);
    expedienteServiceMock.findById.mockResolvedValue({
      id: '00000000-0000-4000-8000-000000000001',
      anonymizedAt: null,
    });
    expedienteServiceMock.getPrivacyMarksForExpediente.mockResolvedValue(['DATOS_BLOQUEADOS']);
    const url = `/api/v1/crm/expedientes/00000000-0000-4000-8000-000000000001${path}`;
    const client = request(app.getHttpServer());
    const route =
      method === 'POST'
        ? client.post(url)
        : method === 'PATCH'
          ? client.patch(url)
          : client.delete(url);
    route.set('Authorization', `Bearer ${token ?? 'sales-token'}`);
    if (body) route.send(body);

    await route.expect(409).expect(({ body: responseBody }) => {
      expect(responseBody.code).toBe('PRIVACY_DATA_BLOCKED');
    });
  });

  describe('documento según crm.subscribers.document.read (S-13)', () => {
    const id = '00000000-0000-4000-8000-000000000013';
    const stored = {
      id,
      anonymizedAt: null,
      documentNumber: '12345678',
      fiscalDocument: '12345678',
    };
    const grant = (withDocument: boolean) =>
      permsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_EXPEDIENTES_LIST,
        AccessPermissionKey.CRM_EXPEDIENTES_READ,
        AccessPermissionKey.CRM_EXPEDIENTES_MANAGE,
        ...(withDocument ? [AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ] : []),
      ]);
    const patchSection = (data: Record<string, unknown>) =>
      request(app.getHttpServer())
        .patch(`/api/v1/crm/expedientes/${id}/sections/identification`)
        .set('Authorization', 'Bearer sales-token')
        .send({ data });

    beforeEach(() => {
      expedienteServiceMock.findById.mockResolvedValue({ ...stored });
      expedienteServiceMock.getPrivacyMarksForExpediente.mockResolvedValue([]);
      expedienteServiceMock.updateSection.mockResolvedValue({ ...stored });
    });

    it('GET :id — sin el permiso enmascara documento y documento fiscal', async () => {
      grant(false);
      const response = await request(app.getHttpServer())
        .get(`/api/v1/crm/expedientes/${id}`)
        .set('Authorization', 'Bearer sales-token')
        .expect(200);

      expect(response.body.data).toMatchObject({
        documentNumber: '••••5678',
        fiscalDocument: '••••5678',
        documentNumberRestricted: true,
      });
      expect(JSON.stringify(response.body)).not.toContain('12345678');
    });

    it('GET :id — con el permiso los entrega completos', async () => {
      grant(true);
      const response = await request(app.getHttpServer())
        .get(`/api/v1/crm/expedientes/${id}`)
        .set('Authorization', 'Bearer sales-token')
        .expect(200);

      expect(response.body.data).toMatchObject({
        documentNumber: '12345678',
        fiscalDocument: '12345678',
        documentNumberRestricted: false,
      });
    });

    it.each([false, true])(
      'GET :id — nunca devuelve el cifrado ni la huella del documento (permiso: %s)',
      async (withDocument) => {
        grant(withDocument);
        expedienteServiceMock.findById.mockResolvedValue({
          ...stored,
          documentNumberEncrypted: 'cipher-sintetico',
          documentNumberHash: 'hash-sintetico',
        });
        const response = await request(app.getHttpServer())
          .get(`/api/v1/crm/expedientes/${id}`)
          .set('Authorization', 'Bearer sales-token')
          .expect(200);

        expect(response.body.data).not.toHaveProperty('documentNumberEncrypted');
        expect(response.body.data).not.toHaveProperty('documentNumberHash');
      },
    );

    it('GET lista — sin el permiso y sin document.list el documento fiscal no sale (D-3)', async () => {
      grant(false);
      expedienteServiceMock.findAll.mockResolvedValue({
        data: [{ id, fiscalDocument: '12345678', privacyMarks: [] }],
        total: 1,
        meta: {},
      });
      const response = await request(app.getHttpServer())
        .get('/api/v1/crm/expedientes')
        .set('Authorization', 'Bearer sales-token')
        .expect(200);

      expect(response.body.data[0].fiscalDocument).toBeNull();
    });

    it('GET lista — sin el permiso enmascara el documento fiscal', async () => {
      permsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_EXPEDIENTES_LIST,
        AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_LIST,
      ]);
      expedienteServiceMock.findAll.mockResolvedValue({
        data: [{ id, fiscalDocument: '12345678', privacyMarks: [] }],
        total: 1,
        meta: {},
      });
      const response = await request(app.getHttpServer())
        .get('/api/v1/crm/expedientes')
        .set('Authorization', 'Bearer sales-token')
        .expect(200);

      expect(response.body.data[0].fiscalDocument).toBe('••••5678');
    });

    it.each([{ documentNumber: '••••5678' }, { fiscalDocument: '87654321' }])(
      'PATCH sección — sin el permiso rechaza escribir %j',
      async (data) => {
        grant(false);
        const response = await patchSection({ personType: 'PERSONA_NATURAL', ...data });

        expect(response.status).toBe(403);
        expect(response.body.code).toBe('SUBSCRIBER_DOCUMENT_WRITE_FORBIDDEN');
        expect(expedienteServiceMock.updateSection).not.toHaveBeenCalled();
      },
    );

    it('PATCH sección — sin el permiso guarda sin el documento y responde enmascarado', async () => {
      grant(false);
      const response = await patchSection({ personType: 'PERSONA_NATURAL', firstName: 'Lucía' });

      expect(response.status).toBe(200);
      expect(response.body.data.documentNumber).toBe('••••5678');
      expect(expedienteServiceMock.updateSection).toHaveBeenCalled();
    });

    // SEC5-04: el formulario reenvía en null lo que la ficha le entregó vacío; no debe borrar lo guardado.
    it('PATCH sección — manage sin contact.read ni address.read no escribe esos campos', async () => {
      grant(false);
      await patchSection({
        firstName: 'Lucía',
        altContactName: null,
        latitude: null,
        longitude: null,
      });

      const data = expedienteServiceMock.updateSection.mock.calls[0]?.[1]?.data as Record<
        string,
        unknown
      >;
      expect(data).toEqual({ firstName: 'Lucía' });
    });

    it('PATCH sección — con contact.read y address.read escribe esos campos', async () => {
      permsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_EXPEDIENTES_MANAGE,
        AccessPermissionKey.CRM_EXPEDIENTES_READ,
        AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_READ,
        AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ,
      ]);
      await patchSection({ altContactName: null, latitude: 4.6, longitude: -74.1 });

      const data = expedienteServiceMock.updateSection.mock.calls[0]?.[1]?.data as Record<
        string,
        unknown
      >;
      expect(data).toEqual({ altContactName: null, latitude: 4.6, longitude: -74.1 });
    });

    it('PATCH sección — con el permiso escribe el documento', async () => {
      grant(true);
      const response = await patchSection({ documentNumber: '87654321' });

      expect(response.status).toBe(200);
      expect(response.body.data.documentNumber).toBe('12345678');
    });
  });
});
