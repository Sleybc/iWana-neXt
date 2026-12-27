import {
  ForbiddenException,
  INestApplication,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import {
  AccessPermissionKey,
  OrganizationSiteCapability,
  OrganizationSiteType,
  UserRole,
} from '@iwana/shared';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { IS_PUBLIC_KEY } from '../auth/decorators/public.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { EffectivePermissionsService } from '../access-control/services/effective-permissions.service';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { OrganizationController } from './organization.controller';
import { OrganizationService } from './organization.service';

jest.mock('../auth/guards/jwt-auth.guard', () => ({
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

      if (isPublic) {
        return true;
      }

      const request = context.switchToHttp().getRequest();
      const authHeader = request.headers.authorization;

      if (authHeader === 'Bearer support-token') {
        request.user = {
          sub: 'usr-support',
          email: 'hash-support',
          role: UserRole.SUPPORT,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-support',
          type: 'tenant',
        };
        return true;
      }

      if (authHeader === 'Bearer hours-only-token') {
        request.user = {
          sub: 'usr-hours-only',
          email: 'hash-hours-only',
          role: UserRole.SUPPORT,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-hours-only',
          type: 'tenant',
        };
        return true;
      }

      if (authHeader === 'Bearer admin-readonly-token') {
        request.user = {
          sub: 'usr-admin-readonly',
          email: 'hash-admin-readonly',
          role: UserRole.ADMIN,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-admin-readonly',
          type: 'tenant',
        };
        return true;
      }

      if (authHeader === 'Bearer admin-site-scoped-token') {
        request.user = {
          sub: 'usr-admin-site-scoped',
          email: 'hash-admin-site-scoped',
          role: UserRole.ADMIN,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-admin-site-scoped',
          type: 'tenant',
        };
        return true;
      }

      if (authHeader !== 'Bearer admin-token') {
        throw new UnauthorizedException('Token de acceso invalido o expirado.');
      }

      request.user = {
        sub: 'usr-admin',
        email: 'hash-admin',
        role: UserRole.ADMIN,
        tenantId: 'tenant-test',
        schemaName: 'tenant_test',
        jti: 'jti-admin',
        type: 'tenant',
      };
      return true;
    }
  },
}));

jest.mock('../auth/guards/roles.guard', () => ({
  RolesGuard: class RolesGuard {
    canActivate(context: {
      switchToHttp: () => { getRequest: () => { user?: JwtPayload } };
      getHandler: () => unknown;
      getClass: () => unknown;
    }): boolean {
      const request = context.switchToHttp().getRequest();
      const user = request.user;
      const requiredRoles: string[] =
        Reflect.getMetadata('roles', context.getHandler() as object) ??
        Reflect.getMetadata('roles', context.getClass() as object) ??
        [];

      if (requiredRoles.length === 0) {
        return true;
      }

      if (!user || !requiredRoles.includes(user.role)) {
        throw new ForbiddenException('No tiene permisos para ejecutar esta acción.');
      }

      return true;
    }
  },
}));

describe('OrganizationController HTTP', () => {
  let app: INestApplication;

  const organizationServiceMock = {
    findAll: jest.fn(),
    create: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    replaceBusinessHours: jest.fn(),
    replaceAssignments: jest.fn(),
    replaceResponsibilities: jest.fn(),
    getExceptions: jest.fn(),
    createException: jest.fn(),
    updateException: jest.fn(),
    deleteException: jest.fn(),
  };
  const effectivePermissionsServiceMock = {
    getEffectivePermissionsForUser: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [OrganizationController],
      providers: [
        { provide: OrganizationService, useValue: organizationServiceMock },
        { provide: EffectivePermissionsService, useValue: effectivePermissionsServiceMock },
        JwtAuthGuard,
        RolesGuard,
        PermissionsGuard,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    effectivePermissionsServiceMock.getEffectivePermissionsForUser.mockImplementation(
      async (userId: string, siteId?: string) => {
        if (userId === 'usr-support') {
          return [AccessPermissionKey.ORGANIZATION_SITES_READ];
        }

        if (userId === 'usr-hours-only') {
          return [AccessPermissionKey.ORGANIZATION_HOURS_MANAGE];
        }

        if (userId === 'usr-admin-readonly') {
          return [AccessPermissionKey.SETTINGS_READ];
        }

        if (userId === 'usr-admin-site-scoped') {
          return siteId === '243f5a18-4adc-4ca5-8cce-f55b70a3412e'
            ? [
                AccessPermissionKey.ORGANIZATION_SITES_READ,
                AccessPermissionKey.ORGANIZATION_HOURS_MANAGE,
              ]
            : [];
        }

        return [
          AccessPermissionKey.ORGANIZATION_SITES_READ,
          AccessPermissionKey.ORGANIZATION_SITES_MANAGE,
          AccessPermissionKey.ORGANIZATION_HOURS_MANAGE,
          AccessPermissionKey.ORGANIZATION_ASSIGNMENTS_MANAGE,
        ];
      },
    );
  });

  it('GET /api/v1/organization/sites retorna 200 para rol allowed', async () => {
    organizationServiceMock.findAll.mockResolvedValue({
      data: [],
      meta: {
        nextCursor: null,
        total: 0,
        totalIsEstimate: false,
        page: 1,
        limit: 20,
        totalPages: 0,
        hasMore: false,
        mode: 'page',
        capabilities: { randomAccess: true, sortableFields: [] },
        sort: null,
      },
    });

    await request(app.getHttpServer())
      .get('/api/v1/organization/sites')
      .set('Authorization', 'Bearer support-token')
      .expect(200)
      .expect(({ body }) => {
        expect(body.data).toEqual([]);
        expect(body.meta.mode).toBe('page');
      });
  });

  it('GET /api/v1/organization/sites expone el summary enriquecido en el contrato HTTP', async () => {
    organizationServiceMock.findAll.mockResolvedValue({
      data: [
        {
          id: '243f5a18-4adc-4ca5-8cce-f55b70a3412e',
          name: 'Sede centro',
          code: 'CENTRO',
          siteType: OrganizationSiteType.OFFICE,
          address: 'Cra 10 # 10-10',
          municipality: 'Bogotá',
          department: 'Cundinamarca',
          capabilities: [OrganizationSiteCapability.ADMIN_OFFICE],
          isActive: true,
        },
      ],
      meta: {
        nextCursor: null,
        total: 1,
        totalIsEstimate: false,
        page: 1,
        limit: 20,
        totalPages: 1,
        hasMore: false,
        mode: 'page',
        capabilities: { randomAccess: true, sortableFields: [] },
        sort: null,
      },
    });

    await request(app.getHttpServer())
      .get('/api/v1/organization/sites')
      .set('Authorization', 'Bearer support-token')
      .expect(200)
      .expect(({ body }) => {
        expect(body.data).toEqual([
          expect.objectContaining({
            id: '243f5a18-4adc-4ca5-8cce-f55b70a3412e',
            name: 'Sede centro',
            code: 'CENTRO',
            siteType: OrganizationSiteType.OFFICE,
            address: 'Cra 10 # 10-10',
            municipality: 'Bogotá',
            department: 'Cundinamarca',
            capabilities: [OrganizationSiteCapability.ADMIN_OFFICE],
            isActive: true,
          }),
        ]);
      });
  });

  describe('F-23: GET /organization/business-hours/sites para quien solo tiene hours.manage', () => {
    const url = '/api/v1/organization/business-hours/sites';

    it('responde 200 solo con id, nombre y estado, sin organization.sites.read', async () => {
      organizationServiceMock.findAll.mockResolvedValue({
        data: [
          {
            id: '243f5a18-4adc-4ca5-8cce-f55b70a3412e',
            name: 'Sede norte',
            code: 'NOR',
            address: 'Calle de prueba 1',
            capabilities: [],
            isActive: true,
          },
        ],
        meta: { page: 1, limit: 20, total: 1 },
      });

      await request(app.getHttpServer())
        .get(url)
        .set('Authorization', 'Bearer hours-only-token')
        .expect(200)
        .expect(({ body }) => {
          expect(body.data).toEqual([
            { id: '243f5a18-4adc-4ca5-8cce-f55b70a3412e', name: 'Sede norte', isActive: true },
          ]);
          expect(body.meta.total).toBe(1);
        });
    });

    it.each(['support-token', 'admin-site-scoped-token'])(
      'responde 403 con %s: solo sites.read, o hours.manage con alcance de sede',
      async (token) => {
        organizationServiceMock.findAll.mockClear();
        await request(app.getHttpServer())
          .get(`${url}?siteId=243f5a18-4adc-4ca5-8cce-f55b70a3412e`)
          .set('Authorization', `Bearer ${token}`)
          .expect(403);
        expect(organizationServiceMock.findAll).not.toHaveBeenCalled();
      },
    );
  });

  describe('F-23: GET /organization/business-hours/sites/:id', () => {
    const SITE = '243f5a18-4adc-4ca5-8cce-f55b70a3412e';
    const url = `/api/v1/organization/business-hours/sites/${SITE}`;

    it('responde 200 solo con id, nombre, estado y horario con hours.manage de empresa', async () => {
      organizationServiceMock.findOne.mockResolvedValue({
        id: SITE,
        name: 'Sede norte',
        code: 'NOR',
        address: 'Calle de prueba 1',
        isActive: true,
        businessHoursMode: 'OVERRIDE',
        businessHours: [{ dayOfWeek: 1, opensAt: '08:00', closesAt: '17:00' }],
        assignments: [],
      });

      await request(app.getHttpServer())
        .get(url)
        .set('Authorization', 'Bearer hours-only-token')
        .expect(200)
        .expect(({ body }) => {
          expect(body.data).toEqual({
            id: SITE,
            name: 'Sede norte',
            isActive: true,
            businessHoursMode: 'OVERRIDE',
            businessHours: [{ dayOfWeek: 1, opensAt: '08:00', closesAt: '17:00' }],
          });
        });
    });

    it.each(['support-token', 'admin-site-scoped-token'])(
      'responde 403 con %s: sin la clave, o con la clave solo de sede',
      async (token) => {
        organizationServiceMock.findOne.mockClear();
        await request(app.getHttpServer())
          .get(url)
          .set('Authorization', `Bearer ${token}`)
          .expect(403);
        expect(organizationServiceMock.findOne).not.toHaveBeenCalled();
      },
    );
  });

  it('GET /api/v1/organization/sites retorna 401 sin JWT', async () => {
    await request(app.getHttpServer()).get('/api/v1/organization/sites').expect(401);
  });

  it('POST /api/v1/organization/sites crea sede con payload válido', async () => {
    organizationServiceMock.create.mockResolvedValue({ id: 'site-1' });

    await request(app.getHttpServer())
      .post('/api/v1/organization/sites')
      .set('Authorization', 'Bearer admin-token')
      .send({
        name: 'Sede norte',
        code: 'NORTE',
        siteType: OrganizationSiteType.OFFICE,
        latitude: 4.6486259,
        longitude: -74.0651466,
        contactName: 'Mesa tecnica centro',
        contactPhone: '+573001112233',
      })
      .expect(201)
      .expect(({ body }) => {
        expect(body.data.id).toBe('site-1');
      });
  });

  it('POST /api/v1/organization/sites acepta capabilities opcional', async () => {
    organizationServiceMock.create.mockResolvedValue({
      id: 'site-1',
      capabilities: [OrganizationSiteCapability.NOC],
    });

    await request(app.getHttpServer())
      .post('/api/v1/organization/sites')
      .set('Authorization', 'Bearer admin-token')
      .send({
        name: 'Sede norte',
        code: 'NORTE',
        siteType: OrganizationSiteType.OFFICE,
        latitude: 4.6486259,
        longitude: -74.0651466,
        contactName: 'Mesa tecnica centro',
        contactPhone: '+573001112233',
        capabilities: [OrganizationSiteCapability.NOC],
      })
      .expect(201)
      .expect(({ body }) => {
        expect(body.data.capabilities).toEqual([OrganizationSiteCapability.NOC]);
        expect(organizationServiceMock.create).toHaveBeenCalledWith(
          expect.objectContaining({
            capabilities: [OrganizationSiteCapability.NOC],
          }),
          expect.any(Object),
        );
      });
  });

  it('POST /api/v1/organization/sites retorna 403 para ADMIN sin permiso granular', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/organization/sites')
      .set('Authorization', 'Bearer admin-readonly-token')
      .send({ name: 'Sede norte', code: 'NORTE', siteType: OrganizationSiteType.OFFICE })
      .expect(403);
  });

  it('POST /api/v1/organization/sites valida siteType inválido', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/organization/sites')
      .set('Authorization', 'Bearer admin-token')
      .send({ name: 'Sede norte', code: 'NORTE', siteType: 'INVALID' })
      .expect(400);
  });

  it('GET /api/v1/organization/sites/:id retorna 403 cuando el perfil scoped no cubre la sede solicitada', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/organization/sites/6fda9b27-8c1a-4a5f-b82b-44d7f7ff14d9')
      .set('Authorization', 'Bearer admin-site-scoped-token')
      .expect(403);
  });

  it('GET /api/v1/organization/sites/:id retorna 200 cuando el perfil scoped cubre la sede solicitada', async () => {
    organizationServiceMock.findOne.mockResolvedValue({
      id: '243f5a18-4adc-4ca5-8cce-f55b70a3412e',
    });

    await request(app.getHttpServer())
      .get('/api/v1/organization/sites/243f5a18-4adc-4ca5-8cce-f55b70a3412e')
      .set('Authorization', 'Bearer admin-site-scoped-token')
      .expect(200)
      .expect(({ body }) => {
        expect(body.data.id).toBe('243f5a18-4adc-4ca5-8cce-f55b70a3412e');
      });
  });

  describe('alcance por sede solo en handlers marcados (ADR-120 D4, S-10)', () => {
    const SITE_A = '243f5a18-4adc-4ca5-8cce-f55b70a3412e';

    it('ruta no marcada: el perfil de la sede A con ?siteId=A recibe 403', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/organization/sites?siteId=${SITE_A}`)
        .set('Authorization', 'Bearer admin-site-scoped-token')
        .expect(403);
      expect(organizationServiceMock.findAll).not.toHaveBeenCalled();
      expect(effectivePermissionsServiceMock.getEffectivePermissionsForUser).toHaveBeenCalledWith(
        'usr-admin-site-scoped',
        undefined,
      );
    });

    it('ruta marcada: el mismo perfil con ?siteId=A pasa y el servicio filtra por A', async () => {
      organizationServiceMock.getExceptions.mockResolvedValue([]);

      await request(app.getHttpServer())
        .get(`/api/v1/organization/business-hours/exceptions?siteId=${SITE_A}`)
        .set('Authorization', 'Bearer admin-site-scoped-token')
        .expect(200);
      expect(organizationServiceMock.getExceptions).toHaveBeenCalledWith(SITE_A);
    });

    it('ruta marcada: la sede en un campo que el servicio no usa no cuenta (403)', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/organization/business-hours/exceptions?organizationSiteId=${SITE_A}`)
        .set('Authorization', 'Bearer admin-site-scoped-token')
        .expect(403);
      expect(organizationServiceMock.getExceptions).not.toHaveBeenCalled();
    });

    describe('D-5(c): PATCH y DELETE de excepciones no son de sede', () => {
      const EXCEPTION_ID = '5c1d6a52-0b0e-4d3c-9d55-0d8f2f9d1a11';
      const url = `/api/v1/organization/business-hours/exceptions/${EXCEPTION_ID}`;

      it('PATCH: el perfil de la sede A recibe 403 aunque envíe la sede y el guard pide sin sede', async () => {
        await request(app.getHttpServer())
          .patch(`${url}?siteId=${SITE_A}`)
          .set('Authorization', 'Bearer admin-site-scoped-token')
          .send({ organizationSiteId: SITE_A })
          .expect(403);
        expect(organizationServiceMock.updateException).not.toHaveBeenCalled();
        expect(effectivePermissionsServiceMock.getEffectivePermissionsForUser).toHaveBeenCalledWith(
          'usr-admin-site-scoped',
          undefined,
        );
      });

      it('DELETE: el perfil de la sede A recibe 403 y el guard pide sin sede', async () => {
        await request(app.getHttpServer())
          .delete(`${url}?siteId=${SITE_A}`)
          .set('Authorization', 'Bearer admin-site-scoped-token')
          .expect(403);
        expect(organizationServiceMock.deleteException).not.toHaveBeenCalled();
        expect(effectivePermissionsServiceMock.getEffectivePermissionsForUser).toHaveBeenCalledWith(
          'usr-admin-site-scoped',
          undefined,
        );
      });

      it('DELETE: el perfil de empresa con la clave pasa', async () => {
        organizationServiceMock.deleteException.mockResolvedValue(undefined);
        await request(app.getHttpServer())
          .delete(url)
          .set('Authorization', 'Bearer admin-token')
          .expect(200);
        expect(organizationServiceMock.deleteException).toHaveBeenCalled();
      });

      it('contraste: createException con la sede en el cuerpo sí es de sede (el guard la pide)', async () => {
        organizationServiceMock.createException.mockResolvedValue({ id: 'x' });
        await request(app.getHttpServer())
          .post('/api/v1/organization/business-hours/exceptions')
          .set('Authorization', 'Bearer admin-site-scoped-token')
          .send({ organizationSiteId: SITE_A, date: '2027-01-01', isClosed: true })
          .then(() => undefined);
        expect(effectivePermissionsServiceMock.getEffectivePermissionsForUser).toHaveBeenCalledWith(
          'usr-admin-site-scoped',
          SITE_A,
        );
      });
    });

    it('ruta marcada: un siteId que no es UUID devuelve 400, nunca 500', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/organization/business-hours/exceptions?siteId=no-es-uuid')
        .set('Authorization', 'Bearer admin-token')
        .expect(400);
      expect(organizationServiceMock.getExceptions).not.toHaveBeenCalled();
    });

    it('sin siteId decide como hoy: el perfil sin sede pasa', async () => {
      organizationServiceMock.getExceptions.mockResolvedValue([]);

      await request(app.getHttpServer())
        .get('/api/v1/organization/business-hours/exceptions')
        .set('Authorization', 'Bearer admin-token')
        .expect(200);
      expect(effectivePermissionsServiceMock.getEffectivePermissionsForUser).toHaveBeenCalledWith(
        'usr-admin',
        undefined,
      );
    });
  });

  it('PATCH /api/v1/organization/sites/:id acepta capabilities vacío', async () => {
    organizationServiceMock.update.mockResolvedValue({
      id: '243f5a18-4adc-4ca5-8cce-f55b70a3412e',
      capabilities: [],
    });

    await request(app.getHttpServer())
      .patch('/api/v1/organization/sites/243f5a18-4adc-4ca5-8cce-f55b70a3412e')
      .set('Authorization', 'Bearer admin-token')
      .send({ capabilities: [], expectedUpdatedAt: '2026-05-23T00:00:00.000Z' })
      .expect(200)
      .expect(({ body }) => {
        expect(body.data.capabilities).toEqual([]);
        expect(organizationServiceMock.update).toHaveBeenCalledWith(
          '243f5a18-4adc-4ca5-8cce-f55b70a3412e',
          expect.objectContaining({ capabilities: [] }),
          expect.any(Object),
        );
      });
  });

  it('PATCH /api/v1/organization/sites/:id conserva capacidades si capabilities no se envía', async () => {
    organizationServiceMock.update.mockResolvedValue({
      id: '243f5a18-4adc-4ca5-8cce-f55b70a3412e',
      name: 'Sede centro actualizada',
      capabilities: [OrganizationSiteCapability.NOC],
    });

    await request(app.getHttpServer())
      .patch('/api/v1/organization/sites/243f5a18-4adc-4ca5-8cce-f55b70a3412e')
      .set('Authorization', 'Bearer admin-token')
      // PATCH de sede: la precondición es obligatoria desde la spec 2026-12-26 §15.
      .send({ name: 'Sede centro actualizada', expectedUpdatedAt: '2026-05-23T00:00:00.000Z' })
      .expect(200)
      .expect(({ body }) => {
        expect(body.data.capabilities).toEqual([OrganizationSiteCapability.NOC]);
        expect(organizationServiceMock.update).toHaveBeenCalledWith(
          '243f5a18-4adc-4ca5-8cce-f55b70a3412e',
          expect.not.objectContaining({ capabilities: expect.anything() }),
          expect.any(Object),
        );
      });
  });

  it('DELETE /api/v1/organization/sites/:id aplica baja lógica y el listado posterior ya no expone la sede', async () => {
    const emptyMeta = {
      nextCursor: null,
      total: 0,
      totalIsEstimate: false,
      page: 1,
      limit: 20,
      totalPages: 0,
      hasMore: false,
      mode: 'page' as const,
      capabilities: { randomAccess: true, sortableFields: [] as string[] },
      sort: null,
    };
    organizationServiceMock.findAll
      .mockResolvedValueOnce({
        data: [{ id: '243f5a18-4adc-4ca5-8cce-f55b70a3412e', name: 'Sede centro' }],
        meta: { ...emptyMeta, total: 1, totalPages: 1 },
      })
      .mockResolvedValueOnce({ data: [], meta: emptyMeta });

    await request(app.getHttpServer())
      .get('/api/v1/organization/sites')
      .set('Authorization', 'Bearer admin-token')
      .expect(200)
      .expect(({ body }) => {
        expect(body.data).toHaveLength(1);
      });

    await request(app.getHttpServer())
      .delete('/api/v1/organization/sites/243f5a18-4adc-4ca5-8cce-f55b70a3412e')
      .set('Authorization', 'Bearer admin-token')
      .expect(200)
      .expect(({ body }) => {
        expect(body.message).toBe('Sede eliminada');
      });

    await request(app.getHttpServer())
      .get('/api/v1/organization/sites')
      .set('Authorization', 'Bearer admin-token')
      .expect(200)
      .expect(({ body }) => {
        expect(body.data).toEqual([]);
      });
  });

  it('POST /api/v1/organization/sites acepta coordenadas y contacto requeridos', async () => {
    organizationServiceMock.create.mockResolvedValue({ id: 'site-1' });

    await request(app.getHttpServer())
      .post('/api/v1/organization/sites')
      .set('Authorization', 'Bearer admin-token')
      .send({
        name: 'Sede norte',
        code: 'NORTE',
        siteType: OrganizationSiteType.OFFICE,
        latitude: 4.6486259,
        longitude: -74.0651466,
        contactName: 'Mesa tecnica centro',
        contactPhone: '+573001112233',
      })
      .expect(201);
  });

  it('POST /api/v1/organization/sites retorna 400 cuando falta contactPhone', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/organization/sites')
      .set('Authorization', 'Bearer admin-token')
      .send({
        name: 'Sede norte',
        code: 'NORTE',
        siteType: OrganizationSiteType.OFFICE,
        latitude: 4.6486259,
        longitude: -74.0651466,
        contactName: 'Mesa tecnica centro',
      })
      .expect(400);
  });

  it('POST /api/v1/organization/sites retorna 400 cuando falta contactName', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/organization/sites')
      .set('Authorization', 'Bearer admin-token')
      .send({
        name: 'Sede norte',
        code: 'NORTE',
        siteType: OrganizationSiteType.OFFICE,
        latitude: 4.6486259,
        longitude: -74.0651466,
        contactPhone: '+573001112233',
      })
      .expect(400);
  });

  // --------------------------------------------------------------------------
  // DEF-2: cota de page en endpoint — cobertura de los 5 casos
  // --------------------------------------------------------------------------

  describe('DEF-2: cota de page en listados', () => {
    const baseMeta = {
      nextCursor: null,
      total: 0,
      totalIsEstimate: false,
      limit: 20,
      totalPages: 0,
      hasMore: false,
      mode: 'page' as const,
      capabilities: { randomAccess: true, sortableFields: [] as string[] },
      sort: null,
    };

    beforeEach(() => {
      organizationServiceMock.findAll.mockResolvedValue({ data: [], meta: baseMeta });
    });

    it('retorna 200 con page en el límite exacto (page=100, limit=100)', async () => {
      organizationServiceMock.findAll.mockResolvedValue({
        data: [],
        meta: { ...baseMeta, page: 100, limit: 100, totalPages: 0 },
      });

      await request(app.getHttpServer())
        .get('/api/v1/organization/sites?page=100&limit=100')
        .set('Authorization', 'Bearer admin-token')
        .expect(200);
    });

    it('retorna 400 con page justo por encima del límite (page=101, limit=100)', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/organization/sites?page=101&limit=100')
        .set('Authorization', 'Bearer admin-token')
        .expect(400);
    });

    it('retorna 400 con page no numérica', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/organization/sites?page=abc')
        .set('Authorization', 'Bearer admin-token')
        .expect(400);
    });

    it('retorna 400 con page negativa', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/organization/sites?page=-1&limit=20')
        .set('Authorization', 'Bearer admin-token')
        .expect(400);
    });

    it('retorna 400 con page=0', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/organization/sites?page=0&limit=20')
        .set('Authorization', 'Bearer admin-token')
        .expect(400);
    });
  });
});
