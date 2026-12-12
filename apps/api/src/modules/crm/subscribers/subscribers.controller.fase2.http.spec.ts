import { ForbiddenException, INestApplication, UnauthorizedException } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { TenantContext } from '@iwana/db';
import * as IwanaDatabase from '@iwana/db';
import {
  AccessPermissionKey,
  CustomerSegment,
  DocumentType,
  PersonType,
  PlatformRole,
  SubscriberStatus,
  UserRole,
  VatTreatment,
  VatResponsibility,
} from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { IS_PUBLIC_KEY } from '../../auth/decorators/public.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { EffectivePermissionsService } from '../../access-control/services/effective-permissions.service';
import { getDataSourceToken } from '@nestjs/typeorm';
import { SubscribersController } from './subscribers.controller';
import { SubscribersService } from './subscribers.service';
import { SubscriberLifecycleService } from './subscriber-lifecycle.service';
import { AuditService } from '../../audit/audit.service';
import { Subscriber } from './entities/subscriber.entity';
import { IPrivacyMarksReadPort } from '../../privacy/ports/privacy-marks-read.port';
import { PersonalIdentifierLookupLimiter } from '../../../common/personal-identifier-lookup-limiter';
import {
  ADMIN_FULL_ACCESS_PERMISSIONS,
  MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES,
} from '../../access-control/access-control.constants';

/**
 * Equivalentes de `crm.subscribers.read` y `crm.subscribers.manage` anteriores a la migración 228
 * (ADR-120 ola 1): las pruebas conservan su sentido con las claves divididas.
 */
const OLD_READ_EQUIVALENT = [
  AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
  AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP,
  AccessPermissionKey.CRM_SUBSCRIBERS_READ,
  AccessPermissionKey.CRM_SUBSCRIBERS_LIFECYCLE_READ,
  // B2: los grupos de campos de ADMIN (la categoría de `admin-token`) tras la 228.
  AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_READ,
  AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ,
  AccessPermissionKey.CRM_SUBSCRIBERS_PERSONAL_READ,
  AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_LIST,
  AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_EMAIL_LIST,
  AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_LIST,
  AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_LIST,
];

/** Claves de la plantilla estándar de cada categoría (ADR-120 D7.2), como en la foto congelada. */
function templateKeysOf(role: UserRole): AccessPermissionKey[] {
  if (role === UserRole.ADMIN) return [...ADMIN_FULL_ACCESS_PERMISSIONS];
  return [
    ...(MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find((t) => t.baseRoleConstraint === role)
      ?.permissionKeys ?? []),
  ];
}
const OLD_MANAGE_EQUIVALENT = [
  AccessPermissionKey.CRM_SUBSCRIBERS_CREATE,
  AccessPermissionKey.CRM_SUBSCRIBERS_DELETE,
  AccessPermissionKey.CRM_SUBSCRIBERS_STATUS_MANAGE,
  AccessPermissionKey.CRM_SUBSCRIBERS_ANNOTATE,
  AccessPermissionKey.CRM_SUBSCRIBERS_TAX_MANAGE,
  AccessPermissionKey.CRM_SUBSCRIBERS_LIFECYCLE_NOTE_READ,
];

jest.mock('../../auth/guards/jwt-auth.guard', () => ({
  JwtAuthGuard: class JwtAuthGuard {
    canActivate(context: {
      getHandler: () => unknown;
      getClass: () => unknown;
      switchToHttp: () => {
        getRequest: () => { headers: Record<string, string | undefined>; user?: JwtPayload };
      };
    }): boolean {
      const handler = context.getHandler() as object;
      const classRef = context.getClass() as object;
      const isPublic =
        Reflect.getMetadata(IS_PUBLIC_KEY, handler) ?? Reflect.getMetadata(IS_PUBLIC_KEY, classRef);
      if (isPublic) return true;
      const req = context.switchToHttp().getRequest();
      const h = req.headers.authorization;
      if (h === 'Bearer admin-token') {
        req.user = {
          sub: 'admin-001',
          role: UserRole.ADMIN,
          tenantId: 'tenant-001',
          schemaName: 'tenant_001',
          type: 'tenant',
        } as JwtPayload;
        return true;
      }
      if (h === 'Bearer platform-admin-token' || h === 'Bearer platform-support-token') {
        req.user = {
          sub: 'platform-001',
          role:
            h === 'Bearer platform-admin-token'
              ? PlatformRole.SYSTEM_ADMIN
              : PlatformRole.IWANA_SUPPORT,
          type: 'platform',
        } as JwtPayload;
        return true;
      }
      if (h === 'Bearer tech-token') {
        req.user = {
          sub: 'tech-001',
          role: UserRole.TECHNICIAN,
          tenantId: 'tenant-001',
          schemaName: 'tenant_001',
          type: 'tenant',
        } as JwtPayload;
        return true;
      }
      if (h === 'Bearer auditor-token') {
        req.user = {
          sub: 'auditor-001',
          role: UserRole.AUDITOR,
          tenantId: 'tenant-001',
          schemaName: 'tenant_001',
          type: 'tenant',
        } as JwtPayload;
        return true;
      }
      if (h === 'Bearer support-token') {
        req.user = {
          sub: 'support-001',
          role: UserRole.SUPPORT,
          tenantId: 'tenant-001',
          schemaName: 'tenant_001',
          type: 'tenant',
        } as JwtPayload;
        return true;
      }
      if (h === 'Bearer sales-token') {
        req.user = {
          sub: 'sales-001',
          role: UserRole.SALES,
          tenantId: 'tenant-001',
          schemaName: 'tenant_001',
          type: 'tenant',
        } as JwtPayload;
        return true;
      }
      if (h === 'Bearer noc-token') {
        req.user = {
          sub: 'noc-001',
          role: UserRole.NOC,
          tenantId: 'tenant-001',
          schemaName: 'tenant_001',
          type: 'tenant',
        } as JwtPayload;
        return true;
      }
      if (h === 'Bearer accountant-token') {
        req.user = {
          sub: 'accountant-001',
          role: UserRole.ACCOUNTANT,
          tenantId: 'tenant-001',
          schemaName: 'tenant_001',
          type: 'tenant',
        } as JwtPayload;
        return true;
      }
      throw new UnauthorizedException('Token inválido');
    }
  },
}));

jest.mock('../../auth/guards/roles.guard', () => ({
  RolesGuard: class RolesGuard {
    canActivate(context: {
      switchToHttp: () => { getRequest: () => { user?: JwtPayload } };
      getHandler: () => unknown;
      getClass: () => unknown;
    }): boolean {
      const req = context.switchToHttp().getRequest();
      const user = req.user;
      const required: string[] =
        Reflect.getMetadata('roles', context.getHandler() as object) ??
        Reflect.getMetadata('roles', context.getClass() as object) ??
        [];
      if (required.length === 0) return true;
      if (!user || !required.includes(user.role))
        throw new ForbiddenException('No tiene permisos para ejecutar esta acción.');
      return true;
    }
  },
}));

describe('SubscribersController Fase 2 — doble guard', () => {
  let app: INestApplication;
  const listSubscriber = {
    id: 'sub-001',
    tenantId: 'tenant-001',
    partyId: 'party-001',
    userId: null,
    personType: PersonType.NATURAL,
    customerSegment: CustomerSegment.RESIDENTIAL,
    vatTreatment: VatTreatment.STANDARD,
    documentType: DocumentType.CC,
    documentNumber: '12345678',
    documentNumberEncrypted: 'cipher-doc',
    documentNumberHash: 'hash-doc',
    firstName: 'Ana',
    lastName: 'Prueba',
    stratum: 3,
    birthDate: null,
    nit: '900123456-7',
    nitVerificationDigit: '7',
    businessName: null,
    commercialName: null,
    legalRepresentativeId: null,
    email: 'ana@example.invalid',
    emailEncrypted: 'cipher-email',
    emailHash: 'hash-email',
    phone: '3001234567',
    phoneEncrypted: 'cipher-phone',
    phoneHash: 'hash-phone',
    altContactPhone: '3009876543',
    altContactPhoneEncrypted: 'cipher-alt-phone',
    whatsapp: '3001112233',
    whatsappEncrypted: null,
    address: 'Dirección privada 1',
    neighborhood: 'Barrio privado',
    city: 'Bogotá',
    department: 'Cundinamarca',
    postalCode: null,
    latitude: 4.6,
    longitude: -74.1,
    coverageNodeId: null,
    expedienteId: null,
    convertedAt: null,
    activatedAt: null,
    manualOverrideReason: 'razón privada',
    status: SubscriberStatus.ACTIVE,
    externalId: 'external-private',
    createdBy: 'user-001',
    createdAt: new Date('2026-10-12T12:00:00.000Z'),
    updatedAt: new Date('2026-10-12T12:00:00.000Z'),
    deletedAt: null,
  } as unknown as Subscriber;
  const subscribersServiceMock = {
    findAll: jest
      .fn()
      .mockResolvedValue({ data: [], total: 0, meta: { page: 1, limit: 20, total: 0 } }),
    search: jest.fn().mockResolvedValue([]),
    findById: jest.fn().mockResolvedValue({ id: 'sub-001' }),
    create: jest.fn().mockResolvedValue({ ...listSubscriber }),
    update: jest.fn().mockResolvedValue({ id: 'sub-001' }),
    remove: jest.fn().mockResolvedValue(undefined),
    transitionStatus: jest.fn().mockResolvedValue({ id: 'sub-001' }),
    get360View: jest.fn().mockResolvedValue({ subscriber: { id: 'sub-001' } }),
    updateSection: jest.fn().mockResolvedValue({ id: 'sub-001' }),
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
  const effectivePermissionsMock = { getEffectivePermissionsForUser: jest.fn() };
  const privacyMarksReadPortMock = {
    activeMarks: jest.fn().mockResolvedValue({}),
    partyIdsWithActiveMark: jest.fn().mockResolvedValue([]),
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [SubscribersController],
      providers: [
        { provide: SubscribersService, useValue: subscribersServiceMock },
        { provide: SubscriberLifecycleService, useValue: {} },
        { provide: AuditService, useValue: auditMock },
        { provide: EffectivePermissionsService, useValue: effectivePermissionsMock },
        { provide: IPrivacyMarksReadPort, useValue: privacyMarksReadPortMock },
        {
          provide: getDataSourceToken(),
          useValue: { createQueryRunner: jest.fn(() => queryRunnerMock) },
        },
        // Contador por hora de la búsqueda por identificador (ADR-120 SR-12).
        {
          provide: PersonalIdentifierLookupLimiter,
          useValue: { consume: jest.fn().mockResolvedValue({ allowed: true }) },
        },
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
  });

  beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    privacyMarksReadPortMock.activeMarks.mockResolvedValue({});
    privacyMarksReadPortMock.partyIdsWithActiveMark.mockResolvedValue([]);
    subscribersServiceMock.findAll.mockResolvedValue({
      data: [],
      total: 0,
      meta: { page: 1, limit: 20, total: 0 },
    });
  });

  // CA-S404-10 invertido (ADR-120 ola 1): ya no hay techo de roles. TECHNICIAN y AUDITOR siguen
  // sin listado porque su plantilla no trae `crm.subscribers.list`; quien lo tenga por un perfil
  // propio lo ve, y quien no, 403 aunque su categoría fuera antes de las admitidas.
  const DENIED_CATEGORIES = [
    { role: UserRole.TECHNICIAN, token: 'tech-token' },
    { role: UserRole.AUDITOR, token: 'auditor-token' },
  ];

  it.each(DENIED_CATEGORIES)(
    'GET /crm/subscribers — 403 para $role con la plantilla de su categoría (sin crm.subscribers.list)',
    async ({ role, token }) => {
      effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue(
        templateKeysOf(role),
      );
      await request(app.getHttpServer())
        .get('/api/v1/crm/subscribers')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
    },
  );

  it.each(DENIED_CATEGORIES)(
    'GET /crm/subscribers — $role sin permisos recibe 403',
    async ({ token }) => {
      effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([]);
      await request(app.getHttpServer())
        .get('/api/v1/crm/subscribers')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
    },
  );

  it.each(DENIED_CATEGORIES)(
    'GET /crm/subscribers — $role con crm.subscribers.list de un perfil propio recibe 200: el permiso decide, no la categoría',
    async ({ token }) => {
      effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
      ]);
      await request(app.getHttpServer())
        .get('/api/v1/crm/subscribers')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
    },
  );

  it.each(DENIED_CATEGORIES)(
    'POST /crm/subscribers/search — $role: 403 con su plantilla y 200 con crm.subscribers.list',
    async ({ role, token }) => {
      effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue(
        templateKeysOf(role),
      );
      await request(app.getHttpServer())
        .post('/api/v1/crm/subscribers/search')
        .set('Authorization', `Bearer ${token}`)
        .send({ search: 'Ana Prueba' })
        .expect(403);

      effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
      ]);
      await request(app.getHttpServer())
        .post('/api/v1/crm/subscribers/search')
        .set('Authorization', `Bearer ${token}`)
        .send({ search: 'Ana Prueba' })
        .expect(200);
    },
  );

  it('GET /crm/subscribers/search — responde 404 tras retirar el GET legacy', async () => {
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
      ...OLD_READ_EQUIVALENT,
    ]);

    await request(app.getHttpServer())
      .get('/api/v1/crm/subscribers/search?email=persona%40ejemplo.invalid')
      .set('Authorization', 'Bearer admin-token')
      .expect(404);
    expect(subscribersServiceMock.search).not.toHaveBeenCalled();
  });

  it('POST /crm/subscribers/search — busca libremente en body y responde proyección paginada', async () => {
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
      ...OLD_READ_EQUIVALENT,
    ]);
    subscribersServiceMock.findAll.mockResolvedValue({
      data: [listSubscriber],
      total: 1,
      meta: { page: 1, limit: 20, total: 1 },
    });

    const response = await request(app.getHttpServer())
      .post('/api/v1/crm/subscribers/search?status=ACTIVE&page=1&limit=20')
      .set('Authorization', 'Bearer admin-token')
      .send({ search: 'Ana Prueba' })
      .expect(200);

    expect(subscribersServiceMock.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        status: SubscriberStatus.ACTIVE,
        page: 1,
        limit: 20,
        search: 'Ana Prueba',
      }),
    );
    expect(response.body).toMatchObject({
      total: 1,
      data: [
        {
          id: 'sub-001',
          firstName: 'Ana',
          email: 'ana@example.invalid',
          phone: '3001234567',
          address: 'Dirección privada 1',
        },
      ],
    });
    expect(response.body.data[0]).toHaveProperty('tenantId', 'tenant-001');
    expect(response.body.data[0]).not.toHaveProperty('birthDate');
    const auditPayload = JSON.stringify(auditMock.log.mock.calls.at(-1)?.[0]);
    expect(auditPayload).toContain('(aplicado)');
    expect(auditPayload).not.toContain('Ana Prueba');
  });

  // ADR-120 RF-ACC-33: por identificador responde solo id y nombre, tenga o no `document.read`.
  it('POST /crm/subscribers/search — por documento responde solo id y nombre, sin el documento', async () => {
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
      ...OLD_READ_EQUIVALENT,
    ]);
    subscribersServiceMock.search.mockResolvedValue([listSubscriber]);
    jest.spyOn(TenantContext, 'getOrThrow').mockReturnValue({
      tenantId: 'tenant-001',
      schemaName: 'tenant_t001',
      tenantSlug: 'tenant-001',
    });

    const response = await request(app.getHttpServer())
      .post('/api/v1/crm/subscribers/search')
      .set('Authorization', 'Bearer admin-token')
      .send({ documentNumber: '12345678' })
      .expect(200);

    expect(response.body).toEqual({ data: [{ id: 'sub-001', displayName: 'Ana Prueba' }] });
    expect(JSON.stringify(response.body)).not.toContain('5678');
  });

  it('POST /crm/subscribers/search — criterios exactos llegan solo en el body', async () => {
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
      ...OLD_READ_EQUIVALENT,
      AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
    ]);
    subscribersServiceMock.search.mockResolvedValue([listSubscriber]);
    jest.spyOn(TenantContext, 'getOrThrow').mockReturnValue({
      tenantId: 'tenant-001',
      schemaName: 'tenant_t001',
      tenantSlug: 'tenant-001',
    });

    const response = await request(app.getHttpServer())
      .post('/api/v1/crm/subscribers/search')
      .set('Authorization', 'Bearer admin-token')
      .send({ documentNumber: '12345678' })
      .expect(200);

    expect(subscribersServiceMock.search).toHaveBeenCalledWith({
      documentNumber: '12345678',
      excludeBlocked: true,
      canSeeBlocked: false,
    });
    expect(response.body.data[0]).not.toHaveProperty('documentNumber');
    // SEC-03: la auditoría de la búsqueda va en su propia transacción, sin el término.
    expect(auditMock.logWithin).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: 'SubscriberLookup' }),
      expect.any(Object),
    );
    expect(JSON.stringify(auditMock.logWithin.mock.calls)).not.toContain('12345678');
  });

  it('GET /crm/subscribers/:id — devuelve una proyección redactada sin permiso especial', async () => {
    const id = '00000000-0000-4000-a000-000000000001';
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
      ...OLD_READ_EQUIVALENT,
    ]);
    subscribersServiceMock.findById.mockResolvedValue({ ...listSubscriber, id });
    privacyMarksReadPortMock.activeMarks.mockResolvedValue({
      'party-001': ['DATOS_BLOQUEADOS'],
    });

    const response = await request(app.getHttpServer())
      .get(`/api/v1/crm/subscribers/${id}`)
      .set('Authorization', 'Bearer admin-token')
      .expect(200);

    expect(response.body.data).toMatchObject({
      id,
      privacyRestricted: true,
      firstName: null,
      documentNumber: null,
      email: null,
      address: null,
    });
  });

  it('GET /crm/subscribers/:id — permite y audita el permiso crm.blocked_data.read', async () => {
    const id = '00000000-0000-4000-a000-000000000002';
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
      ...OLD_READ_EQUIVALENT,
      AccessPermissionKey.CRM_BLOCKED_DATA_READ,
      AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
    ]);
    subscribersServiceMock.findById.mockResolvedValue({ ...listSubscriber, id });
    privacyMarksReadPortMock.activeMarks.mockResolvedValue({
      'party-001': ['DATOS_BLOQUEADOS'],
    });
    const tenantContextSpy = jest.spyOn(TenantContext, 'getOrThrow').mockReturnValue({
      tenantId: 'tenant-001',
      schemaName: 'tenant_001',
      tenantSlug: 'tenant-001',
    });
    const runInTenantSchemaSpy = jest
      .spyOn(IwanaDatabase, 'runInTenantSchema')
      .mockImplementation((_dataSource, _schemaName, callback) =>
        callback(queryRunnerMock as never),
      );

    const response = await request(app.getHttpServer())
      .get(`/api/v1/crm/subscribers/${id}`)
      .set('Authorization', 'Bearer accountant-token');

    expect(tenantContextSpy).toHaveBeenCalled();
    expect(runInTenantSchemaSpy).toHaveBeenCalledWith(
      expect.any(Object),
      'tenant_001',
      expect.any(Function),
    );
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      id,
      privacyRestricted: false,
      firstName: 'Ana',
      documentNumber: '12345678',
    });
    expect(auditMock.logWithin).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'RECORD_ACCESS',
        newValue: expect.objectContaining({
          privacyMark: 'DATOS_BLOQUEADOS',
          grantedBy: 'CRM_BLOCKED_DATA_READ',
        }),
      }),
      expect.any(Object),
    );
  });

  describe('NIT de persona natural según crm.subscribers.document.read (S-13)', () => {
    const id = '00000000-0000-4000-a000-000000000013';
    // Persona natural con RUT: el NIT coincide con la cédula.
    const naturalWithRut = {
      ...listSubscriber,
      id,
      nit: '12345678',
      nitVerificationDigit: '9',
    } as Subscriber;
    const grant = (withDocument: boolean) =>
      effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
        ...OLD_READ_EQUIVALENT,
        ...(withDocument ? [AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ] : []),
      ]);

    it('GET /crm/subscribers/:id — sin el permiso enmascara el NIT y su dígito', async () => {
      grant(false);
      subscribersServiceMock.findById.mockResolvedValue({ ...naturalWithRut });

      const response = await request(app.getHttpServer())
        .get(`/api/v1/crm/subscribers/${id}`)
        .set('Authorization', 'Bearer admin-token')
        .expect(200);

      expect(response.body.data).toMatchObject({
        documentNumber: '••••5678',
        nit: '••••5678',
        nitVerificationDigit: '•',
        documentNumberRestricted: true,
      });
      expect(JSON.stringify(response.body)).not.toContain('12345678');
    });

    it('GET /crm/subscribers/:id — con el permiso entrega el NIT completo', async () => {
      grant(true);
      subscribersServiceMock.findById.mockResolvedValue({ ...naturalWithRut });

      const response = await request(app.getHttpServer())
        .get(`/api/v1/crm/subscribers/${id}`)
        .set('Authorization', 'Bearer admin-token')
        .expect(200);

      expect(response.body.data).toMatchObject({ nit: '12345678', nitVerificationDigit: '9' });
    });

    it('GET /crm/subscribers — sin el permiso el listado enmascara el NIT', async () => {
      grant(false);
      subscribersServiceMock.findAll.mockResolvedValue({
        data: [{ ...naturalWithRut }],
        total: 1,
        meta: { page: 1, limit: 20, total: 1 },
      });

      const response = await request(app.getHttpServer())
        .get('/api/v1/crm/subscribers')
        .set('Authorization', 'Bearer accountant-token')
        .expect(200);

      expect(response.body.data[0]).toMatchObject({ nit: '••••5678', nitVerificationDigit: '•' });
      expect(JSON.stringify(response.body)).not.toContain('12345678');
    });

    it('GET /crm/subscribers — con el permiso el listado entrega el NIT completo', async () => {
      grant(true);
      subscribersServiceMock.findAll.mockResolvedValue({
        data: [{ ...naturalWithRut }],
        total: 1,
        meta: { page: 1, limit: 20, total: 1 },
      });

      const response = await request(app.getHttpServer())
        .get('/api/v1/crm/subscribers')
        .set('Authorization', 'Bearer accountant-token')
        .expect(200);

      expect(response.body.data[0]).toMatchObject({ nit: '12345678', nitVerificationDigit: '9' });
    });

    it('GET /crm/subscribers/:id — el NIT de persona jurídica viaja completo sin el permiso', async () => {
      grant(false);
      subscribersServiceMock.findById.mockResolvedValue({
        ...naturalWithRut,
        personType: PersonType.JURIDICA,
        nit: '900111222',
        nitVerificationDigit: '3',
      });

      const response = await request(app.getHttpServer())
        .get(`/api/v1/crm/subscribers/${id}`)
        .set('Authorization', 'Bearer admin-token')
        .expect(200);

      expect(response.body.data).toMatchObject({ nit: '900111222', nitVerificationDigit: '3' });
    });
  });

  it('PATCH /crm/subscribers/:id — responde 409 y no ejecuta la edición si está bloqueado', async () => {
    const id = '00000000-0000-4000-a000-000000000003';
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
      ...OLD_MANAGE_EQUIVALENT,
    ]);
    subscribersServiceMock.findById.mockResolvedValue({ ...listSubscriber, id });
    privacyMarksReadPortMock.activeMarks.mockResolvedValue({
      'party-001': ['DATOS_BLOQUEADOS'],
    });

    const response = await request(app.getHttpServer())
      .patch(`/api/v1/crm/subscribers/${id}`)
      .set('Authorization', 'Bearer sales-token')
      .send({ city: 'Municipio sintético' })
      .expect(409);

    expect(response.body).toMatchObject({ code: 'PRIVACY_DATA_BLOCKED' });
    expect(subscribersServiceMock.update).not.toHaveBeenCalled();
  });

  it('PATCH /crm/subscribers/:id/section/:section — devuelve 409 sin datos para un titular bloqueado', async () => {
    const id = '00000000-0000-4000-a000-000000000004';
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
      ...OLD_MANAGE_EQUIVALENT,
    ]);
    subscribersServiceMock.findById.mockResolvedValue({ id, partyId: 'party-001' });
    privacyMarksReadPortMock.activeMarks.mockResolvedValue({
      'party-001': ['DATOS_BLOQUEADOS'],
    });

    const response = await request(app.getHttpServer())
      .patch(`/api/v1/crm/subscribers/${id}/section/contact`)
      .set('Authorization', 'Bearer sales-token')
      .send({})
      .expect(409);

    expect(response.body).toMatchObject({ code: 'PRIVACY_DATA_BLOCKED' });
    expect(response.body).not.toHaveProperty('data');
    expect(response.body).not.toHaveProperty('firstName');
    expect(response.body).not.toHaveProperty('documentNumber');
    expect(subscribersServiceMock.updateSection).not.toHaveBeenCalled();
  });

  // ADR-120 B2: cada categoría con las claves de su plantilla; los campos coinciden con el mapa.
  it.each([
    {
      role: 'ADMIN',
      token: 'admin-token',
      allowed: [
        'documentNumber',
        'nit',
        'nitVerificationDigit',
        'phone',
        'altContactPhone',
        'whatsapp',
        'email',
        'address',
        'neighborhood',
        'city',
        'department',
      ],
    },
    { role: 'NOC', token: 'noc-token', allowed: [] },
    { role: 'SALES', token: 'sales-token', allowed: [] },
    {
      role: 'SUPPORT',
      token: 'support-token',
      allowed: [
        'documentNumber',
        'nit',
        'nitVerificationDigit',
        'phone',
        'altContactPhone',
        'whatsapp',
        'address',
        'neighborhood',
        'city',
        'department',
      ],
    },
    {
      role: 'ACCOUNTANT',
      token: 'accountant-token',
      allowed: ['documentNumber', 'nit', 'nitVerificationDigit'],
    },
  ])(
    'POST /crm/subscribers/search — $role recibe solo los campos permitidos',
    async ({ role, token, allowed }) => {
      effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue(
        templateKeysOf(role as UserRole),
      );
      subscribersServiceMock.findAll.mockResolvedValue({
        data: [listSubscriber],
        total: 1,
        meta: { page: 1, limit: 20, total: 1 },
      });

      const response = await request(app.getHttpServer())
        .post('/api/v1/crm/subscribers/search')
        .set('Authorization', `Bearer ${token}`)
        .send({ search: 'Ana' })
        .expect(200);
      const item = response.body.data[0] as Record<string, unknown>;
      const restrictedFields = [
        'documentNumber',
        'nit',
        'nitVerificationDigit',
        'phone',
        'altContactPhone',
        'whatsapp',
        'email',
        'address',
        'neighborhood',
        'city',
        'department',
        'latitude',
        'longitude',
      ];

      expect(item).toHaveProperty('vatTreatment', VatTreatment.STANDARD);
      for (const field of restrictedFields) {
        if (allowed.includes(field)) expect(item).toHaveProperty(field);
        else expect(item).not.toHaveProperty(field);
      }
    },
  );

  it('POST /crm/subscribers/search — rechaza filtros de listado junto con criterios exactos', async () => {
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
      ...OLD_READ_EQUIVALENT,
    ]);

    await request(app.getHttpServer())
      .post('/api/v1/crm/subscribers/search?page=1')
      .set('Authorization', 'Bearer admin-token')
      .send({ documentNumber: '12345678' })
      .expect(400);
    expect(subscribersServiceMock.search).not.toHaveBeenCalled();
  });

  it('GET list ignora query personal y ningún @Query declara campos personales', async () => {
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
      ...OLD_READ_EQUIVALENT,
    ]);

    await request(app.getHttpServer())
      .get(
        '/api/v1/crm/subscribers?search=Ana%20Prueba&documentNumber=12345678&email=ana%40example.invalid',
      )
      .set('Authorization', 'Bearer admin-token')
      .expect(200);

    expect(subscribersServiceMock.findAll).toHaveBeenCalledWith(
      expect.not.objectContaining({
        search: expect.anything(),
        documentNumber: expect.anything(),
        email: expect.anything(),
      }),
    );

    for (const method of ['findAll', 'search', 'retiredGetSearch']) {
      const routeArgs = Reflect.getMetadata(
        ROUTE_ARGS_METADATA,
        SubscribersController,
        method,
      ) as Record<string, { data?: unknown }>;
      const queryArgs = Object.entries(routeArgs ?? {})
        .filter(([key]) => key.startsWith('4:'))
        .map(([, metadata]) => metadata.data);
      expect(queryArgs).not.toEqual(
        expect.arrayContaining(['search', 'documentNumber', 'nit', 'email', 'phone']),
      );
    }
  });

  it('espera LIST_ACCESS antes de responder el listado', async () => {
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
      ...OLD_READ_EQUIVALENT,
    ]);
    let releaseAudit: (() => void) | undefined;
    let responseSettled = false;
    auditMock.log.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseAudit = resolve;
        }),
    );

    const responsePromise = request(app.getHttpServer())
      .get('/api/v1/crm/subscribers')
      .set('Authorization', 'Bearer admin-token')
      .then((response) => {
        responseSettled = true;
        return response;
      });

    // R6: sincronización determinista — espera hasta que el controlador invoque
    // la auditoría en lugar de una ventana fija de 10 ms sensible a la carga.
    const deadline = Date.now() + 5000;
    while (
      !auditMock.log.mock.calls.some(
        (call: unknown[]) => (call[0] as { action?: string } | undefined)?.action === 'LIST_ACCESS',
      )
    ) {
      if (Date.now() > deadline) break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(auditMock.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'LIST_ACCESS' }));
    expect(responseSettled).toBe(false);
    releaseAudit?.();
    const response = await responsePromise;
    expect(response.status).toBe(200);
  });

  it('GET /crm/subscribers — SUPPORT: 200 con crm.subscribers.list y 403 sin permisos', async () => {
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
      ...OLD_READ_EQUIVALENT,
    ]);
    await request(app.getHttpServer())
      .get('/api/v1/crm/subscribers')
      .set('Authorization', 'Bearer support-token')
      .expect(200);
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([]);
    await request(app.getHttpServer())
      .get('/api/v1/crm/subscribers')
      .set('Authorization', 'Bearer support-token')
      .expect(403);
  });

  it('POST /crm/subscribers — 403 SUBSCRIBER_DOCUMENT_WRITE_FORBIDDEN sin el permiso del documento', async () => {
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
      ...OLD_MANAGE_EQUIVALENT,
    ]);
    const response = await request(app.getHttpServer())
      .post('/api/v1/crm/subscribers')
      .set('Authorization', 'Bearer sales-token')
      .send({
        personType: 'NATURAL',
        customerSegment: 'RESIDENTIAL',
        documentType: 'CC',
        documentNumber: '123456789',
        firstName: 'Test',
        lastName: 'User',
        stratum: 3,
        vatResponsibility: VatResponsibility.RESPONSABLE,
        rutResponsibilities: ['O-13'],
        email: 'test@example.com',
        phone: '3001234567',
        address: 'Calle 123',
      })
      .expect(403);
    expect(response.body).toMatchObject({ code: 'SUBSCRIBER_DOCUMENT_WRITE_FORBIDDEN' });
    expect(subscribersServiceMock.create).not.toHaveBeenCalled();
  });

  it.each([
    { permissions: [], canWriteDocument: false },
    { permissions: [AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ], canWriteDocument: true },
  ])(
    'PATCH /crm/subscribers/:id/section/:section — pasa canWriteDocument=$canWriteDocument al servicio',
    async ({ permissions, canWriteDocument }) => {
      effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
        ...OLD_MANAGE_EQUIVALENT,
        ...permissions,
      ]);
      subscribersServiceMock.updateSection.mockResolvedValue({ ...listSubscriber });

      await request(app.getHttpServer())
        .patch(
          '/api/v1/crm/subscribers/00000000-0000-4000-a000-000000000014/section/identification',
        )
        .set('Authorization', 'Bearer sales-token')
        .send({ nit: '12345678', nitVerificationDigit: '9' })
        .expect(200);

      expect(subscribersServiceMock.updateSection).toHaveBeenCalledWith(
        '00000000-0000-4000-a000-000000000014',
        'identification',
        { nit: '12345678', nitVerificationDigit: '9' },
        'sales-001',
        { canWriteDocument, canManageContracts: false },
      );
    },
  );

  it.each([
    { permissions: [], canManageContracts: false },
    { permissions: [AccessPermissionKey.CRM_CONTRACTS_MANAGE], canManageContracts: true },
  ])(
    'PATCH /crm/subscribers/:id — pasa canManageContracts=$canManageContracts al servicio (N-1)',
    async ({ permissions, canManageContracts }) => {
      effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
        ...OLD_MANAGE_EQUIVALENT,
        ...permissions,
      ]);
      subscribersServiceMock.update.mockResolvedValue({ ...listSubscriber });

      await request(app.getHttpServer())
        .patch('/api/v1/crm/subscribers/00000000-0000-4000-a000-000000000014')
        .set('Authorization', 'Bearer sales-token')
        .send({ customerSegment: 'PYME' })
        .expect(200);

      expect(subscribersServiceMock.update).toHaveBeenCalledWith(
        '00000000-0000-4000-a000-000000000014',
        { customerSegment: 'PYME' },
        'sales-001',
        { canWriteDocument: false, canManageContracts },
      );
    },
  );

  it.each([
    { token: 'platform-admin-token', canManageContracts: true },
    { token: 'platform-support-token', canManageContracts: false },
  ])(
    'PATCH /crm/subscribers/:id/section/:section — plataforma ($token) pasa canManageContracts=$canManageContracts (N-1b)',
    async ({ token, canManageContracts }) => {
      subscribersServiceMock.updateSection.mockResolvedValue({ ...listSubscriber });

      await request(app.getHttpServer())
        .patch('/api/v1/crm/subscribers/00000000-0000-4000-a000-000000000014/section/segmentFiscal')
        .set('Authorization', `Bearer ${token}`)
        .send({ customerSegment: 'PYME' })
        .expect(200);

      expect(subscribersServiceMock.updateSection).toHaveBeenCalledWith(
        '00000000-0000-4000-a000-000000000014',
        'segmentFiscal',
        { customerSegment: 'PYME' },
        'platform-001',
        { canWriteDocument: true, canManageContracts },
      );
    },
  );

  it('PATCH /crm/subscribers/:id — 403 con el código propio cuando el servicio lo rechaza (N-1)', async () => {
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
      ...OLD_MANAGE_EQUIVALENT,
    ]);
    subscribersServiceMock.update.mockRejectedValue(
      new ForbiddenException({ code: 'SUBSCRIBER_SEGMENT_REQUIRES_CONTRACTS_MANAGE' }),
    );

    const response = await request(app.getHttpServer())
      .patch('/api/v1/crm/subscribers/00000000-0000-4000-a000-000000000014')
      .set('Authorization', 'Bearer sales-token')
      .send({ customerSegment: 'PYME' })
      .expect(403);
    expect(response.body).toMatchObject({ code: 'SUBSCRIBER_SEGMENT_REQUIRES_CONTRACTS_MANAGE' });
  });

  it('POST /crm/subscribers — 201 con crm.subscribers.create y document.read (SALES)', async () => {
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
      ...OLD_MANAGE_EQUIVALENT,
      AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
    ]);
    await request(app.getHttpServer())
      .post('/api/v1/crm/subscribers')
      .set('Authorization', 'Bearer sales-token')
      .send({
        personType: 'NATURAL',
        customerSegment: 'RESIDENTIAL',
        documentType: 'CC',
        documentNumber: '123456789',
        firstName: 'Test',
        lastName: 'User',
        stratum: 3,
        vatResponsibility: VatResponsibility.RESPONSABLE,
        rutResponsibilities: ['O-13'],
        email: 'test@example.com',
        phone: '3001234567',
        address: 'Calle 123',
      })
      .expect(201);
  });

  it('POST /crm/subscribers — 400 si se envían autorizaciones sin medio', async () => {
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
      ...OLD_MANAGE_EQUIVALENT,
    ]);
    await request(app.getHttpServer())
      .post('/api/v1/crm/subscribers')
      .set('Authorization', 'Bearer sales-token')
      .send({
        personType: 'NATURAL',
        customerSegment: 'RESIDENTIAL',
        documentType: 'CC',
        documentNumber: '123456789',
        firstName: 'Test',
        lastName: 'User',
        stratum: 3,
        vatResponsibility: VatResponsibility.RESPONSABLE,
        rutResponsibilities: ['O-13'],
        email: 'test@example.com',
        phone: '3001234567',
        address: 'Calle 123',
        authorizations: [
          {
            purpose: 'TRATAMIENTO_CONTRACTUAL',
            granted: true,
            legalTextId: '00000000-0000-4000-8000-000000000099',
          },
        ],
      })
      .expect(400);
  });

  it('POST /crm/subscribers — 403 sin permiso aunque rol pase', async () => {
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([]);
    await request(app.getHttpServer())
      .post('/api/v1/crm/subscribers')
      .set('Authorization', 'Bearer sales-token')
      .send({
        personType: 'NATURAL',
        customerSegment: 'RESIDENTIAL',
        documentType: 'CC',
        documentNumber: '123456789',
        firstName: 'Test',
        lastName: 'User',
        stratum: 3,
        vatResponsibility: VatResponsibility.RESPONSABLE,
        rutResponsibilities: ['O-13'],
        email: 'test@example.com',
        phone: '3001234567',
        address: 'Calle 123',
      })
      .expect(403);
  });

  const NEW_SUBSCRIBER = {
    personType: 'NATURAL',
    customerSegment: 'RESIDENTIAL',
    documentType: 'CC',
    documentNumber: '123456789',
    firstName: 'Test',
    lastName: 'User',
    stratum: 3,
    vatResponsibility: VatResponsibility.RESPONSABLE,
    rutResponsibilities: ['O-13'],
    email: 'test@example.com',
    phone: '3001234567',
    address: 'Calle 123',
  };

  // Escritura sin techo de roles: la plantilla del técnico no trae `create`; con la clave de un
  // perfil propio el alta pasa, porque el permiso es la única autoridad.
  it('POST /crm/subscribers — TECHNICIAN: 403 con su plantilla y 201 con crm.subscribers.create', async () => {
    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue(
      templateKeysOf(UserRole.TECHNICIAN),
    );
    await request(app.getHttpServer())
      .post('/api/v1/crm/subscribers')
      .set('Authorization', 'Bearer tech-token')
      .send(NEW_SUBSCRIBER)
      .expect(403);

    effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
      AccessPermissionKey.CRM_SUBSCRIBERS_CREATE,
      AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
    ]);
    await request(app.getHttpServer())
      .post('/api/v1/crm/subscribers')
      .set('Authorization', 'Bearer tech-token')
      .send(NEW_SUBSCRIBER)
      .expect(201);
  });
});
