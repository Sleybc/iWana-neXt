import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  INestApplication,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { PlatformRole, AccessPermissionKey, UserRole, UserStatus } from '@iwana/shared';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { EffectivePermissionsService } from '../access-control/services/effective-permissions.service';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { IS_PUBLIC_KEY } from '../auth/decorators/public.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { buildCursorMeta } from '../../common/pagination';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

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

      if (authHeader === 'Bearer noc-token') {
        request.user = {
          sub: 'usr-noc',
          email: 'hash-noc',
          role: UserRole.NOC,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-noc',
          type: 'tenant',
        };
        return true;
      }

      if (authHeader === 'Bearer noc-reader-token') {
        request.user = {
          sub: 'usr-noc-reader',
          email: 'hash-noc-reader',
          role: UserRole.NOC,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-noc-reader',
          type: 'tenant',
        };
        return true;
      }

      if (authHeader === 'Bearer restricted-admin-token') {
        request.user = {
          sub: 'usr-admin-restricted',
          email: 'hash-admin-restricted',
          role: UserRole.ADMIN,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-admin-restricted',
          type: 'tenant',
        };
        return true;
      }

      if (authHeader === 'Bearer data-manager-token') {
        request.user = {
          sub: 'usr-data-manager',
          email: 'hash-data-manager',
          role: UserRole.ADMIN,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-data-manager',
          type: 'tenant',
        };
        return true;
      }

      if (authHeader === 'Bearer system-admin-token') {
        request.user = {
          sub: 'usr-system-admin',
          email: 'hash-system-admin',
          role: PlatformRole.SYSTEM_ADMIN,
          tenantId: null,
          schemaName: null,
          jti: 'jti-system-admin',
          type: 'platform',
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
        return false;
      }

      return true;
    }
  },
}));

describe('UsersController HTTP', () => {
  let app: INestApplication;
  const effectivePermissionsServiceMock = {
    getEffectivePermissionsForUser: jest.fn(),
  };

  const usersServiceMock = {
    findAll: jest.fn(),
    searchForPicker: jest.fn(),
    exportUsers: jest.fn(),
    create: jest.fn(),
    findMe: jest.fn(),
    updateMe: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    updateProfileData: jest.fn(),
    changeLoginEmail: jest.fn(),
    changeLoginEmailAsAdmin: jest.fn(),
    resetPassword: jest.fn(),
    remove: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        { provide: UsersService, useValue: usersServiceMock },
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
      async (userId: string) => {
        // ADR-120 ola 7: sin techo de roles, la clave decide. La plantilla NOC no trae las lecturas.
        if (userId === 'usr-admin-restricted' || userId === 'usr-noc') {
          return [];
        }

        if (userId === 'usr-noc-reader') {
          return [AccessPermissionKey.USERS_READ];
        }

        if (userId === 'usr-data-manager') {
          return [AccessPermissionKey.USERS_DATA_MANAGE];
        }
        return [
          AccessPermissionKey.USERS_MANAGE,
          AccessPermissionKey.USERS_READ,
          AccessPermissionKey.USERS_EXPORT,
          AccessPermissionKey.USERS_SECURITY_READ,
          AccessPermissionKey.USERS_DATA_MANAGE,
        ];
      },
    );
  });

  it('GET /api/v1/users retorna 200 con lista paginada', async () => {
    usersServiceMock.findAll.mockResolvedValue({
      data: [],
      meta: buildCursorMeta({ nextCursor: null, total: 0, limit: 50 }),
    });

    await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', 'Bearer admin-token')
      .expect(200)
      .expect(({ body }) => {
        expect(body.data.data).toBeInstanceOf(Array);
        expect(body.data.meta.total).toBe(0);
        expect(body.data.meta.capabilities.randomAccess).toBe(false);
        expect(body.data.meta.mode).toBe('cursor');
        expect(body.data.meta.limit).toBe(50);
        expect(body.data.meta.hasMore).toBe(false);
      });
  });

  it('H-07: GET /api/v1/users exige USERS_READ', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', 'Bearer restricted-admin-token')
      .expect(403);
  });

  it('H-16: GET /api/v1/users?limit=abc retorna 400', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/users?limit=abc')
      .set('Authorization', 'Bearer admin-token')
      .expect(400);
  });

  it('GET /api/v1/users propaga filtros status, role y search', async () => {
    usersServiceMock.findAll.mockResolvedValue({
      data: [],
      meta: buildCursorMeta({ nextCursor: null, total: 0, limit: 50 }),
    });

    await request(app.getHttpServer())
      .get('/api/v1/users?status=ACTIVE&role=ADMIN&search=ana')
      .set('Authorization', 'Bearer admin-token')
      .expect(200);

    expect(usersServiceMock.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        status: UserStatus.ACTIVE,
        role: UserRole.ADMIN,
        search: 'ana',
      }),
      expect.objectContaining({ userId: 'usr-admin', platform: false }),
    );
  });

  it.each(['page=0', 'page=2&cursor=00000000-0000-4000-8000-000000000001'])(
    'GET /api/v1/users rechaza paginación inválida %s',
    async (query) => {
      await request(app.getHttpServer())
        .get(`/api/v1/users?${query}`)
        .set('Authorization', 'Bearer admin-token')
        .expect(400);
    },
  );

  it('GET /api/v1/users retorna 401 sin JWT', async () => {
    await request(app.getHttpServer()).get('/api/v1/users').expect(401);
  });

  it.each(['sortBy=role&sortDir=desc', 'page=1&sortBy=email&sortDir=asc', 'page=1&sortBy=user'])(
    'GET /api/v1/users rechaza un orden inválido %s',
    async (query) => {
      await request(app.getHttpServer())
        .get(`/api/v1/users?${query}`)
        .set('Authorization', 'Bearer admin-token')
        .expect(400);
    },
  );

  it('GET /api/v1/users/export propaga filtros y el actor sin chocar con /:id', async () => {
    usersServiceMock.exportUsers.mockResolvedValue({
      data: [],
      meta: { total: 0, exported: 0, truncated: false, maxRows: 5000 },
    });

    await request(app.getHttpServer())
      .get('/api/v1/users/export?status=ACTIVE&role=SUPPORT&search=ana')
      .set('Authorization', 'Bearer admin-token')
      .expect(200)
      .expect(({ body }) => {
        expect(body.data.meta).toEqual({ total: 0, exported: 0, truncated: false, maxRows: 5000 });
      });

    expect(usersServiceMock.findOne).not.toHaveBeenCalled();
    expect(usersServiceMock.exportUsers).toHaveBeenCalledWith(
      { status: UserStatus.ACTIVE, role: UserRole.SUPPORT, search: 'ana' },
      'usr-admin',
      expect.objectContaining({ userId: 'usr-admin', platform: false }),
    );
  });

  it.each([
    ['sin users.export', 'restricted-admin-token', 403],
    ['con una categoría sin la clave', 'noc-token', 403],
  ])('GET /api/v1/users/export rechaza %s', async (_caso, token, status) => {
    await request(app.getHttpServer())
      .get('/api/v1/users/export')
      .set('Authorization', `Bearer ${token}`)
      .expect(status);
    expect(usersServiceMock.exportUsers).not.toHaveBeenCalled();
  });

  it('GET /api/v1/users/export retorna 401 sin JWT', async () => {
    await request(app.getHttpServer()).get('/api/v1/users/export').expect(401);
  });

  it.each(['status=BORRADO', 'role=ROOT'])(
    'GET /api/v1/users/export rechaza un filtro inválido %s',
    async (query) => {
      await request(app.getHttpServer())
        .get(`/api/v1/users/export?${query}`)
        .set('Authorization', 'Bearer admin-token')
        .expect(400);
      expect(usersServiceMock.exportUsers).not.toHaveBeenCalled();
    },
  );

  it('GET /api/v1/users retorna 403 a una categoría sin users.read (NOC estándar)', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', 'Bearer noc-token')
      .expect(403);
  });

  it('GET /api/v1/users retorna 200 a una categoría que no es ADMIN con users.read en un perfil propio', async () => {
    usersServiceMock.findAll.mockResolvedValue({
      data: [],
      meta: buildCursorMeta({ nextCursor: null, total: 0, limit: 50 }),
    });

    await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', 'Bearer noc-reader-token')
      .expect(200);
    // Con la lectura no entra a exportar ni a gobernar: cada una tiene su clave.
    await request(app.getHttpServer())
      .get('/api/v1/users/export')
      .set('Authorization', 'Bearer noc-reader-token')
      .expect(403);
    await request(app.getHttpServer())
      .patch('/api/v1/users/00000000-0000-4000-8000-000000000001')
      .set('Authorization', 'Bearer noc-reader-token')
      .set('Idempotency-Key', 'idem-noc')
      .send({ firstName: 'Ana' })
      .expect(403);
  });

  it('GET /api/v1/users retorna 200 al SYSTEM_ADMIN: la plataforma entra por audiencia, sin clave', async () => {
    usersServiceMock.findAll.mockResolvedValue({
      data: [],
      meta: buildCursorMeta({ nextCursor: null, total: 0, limit: 50 }),
    });

    await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', 'Bearer system-admin-token')
      .expect(200);
  });

  it('POST /api/v1/users retorna 201 con password temporal', async () => {
    usersServiceMock.create.mockResolvedValue({
      id: 'usr-1',
      temporaryPassword: 'temp1234567890abcdef',
    });

    await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', 'Bearer admin-token')
      .set('Idempotency-Key', 'idem-1')
      .send({ email: 'usuario@empresa.com', role: UserRole.NOC })
      .expect(201)
      .expect(({ body }) => {
        expect(body.data.temporaryPassword).toBeDefined();
      });

    expect(usersServiceMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'usuario@empresa.com', role: UserRole.NOC }),
      'usr-admin',
      '::ffff:127.0.0.1',
      'idem-1',
      { actorType: 'tenant', reader: expect.objectContaining({ userId: 'usr-admin' }) },
    );
  });

  it('POST /api/v1/users retorna 403 cuando ADMIN no tiene users.manage', async () => {
    usersServiceMock.create.mockResolvedValue({
      id: 'usr-1',
      temporaryPassword: 'temp1234567890abcdef',
    });

    await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', 'Bearer restricted-admin-token')
      .set('Idempotency-Key', 'idem-1-perm')
      .send({ email: 'usuario@empresa.com', role: UserRole.NOC })
      .expect(403);
  });

  it('POST /api/v1/users retorna 201 para SYSTEM_ADMIN aunque no tenga permisos tenant', async () => {
    usersServiceMock.create.mockResolvedValue({
      id: 'usr-system-created',
      temporaryPassword: 'temp1234567890abcdef',
    });

    await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', 'Bearer system-admin-token')
      .set('Idempotency-Key', 'idem-1-platform')
      .send({ email: 'usuario@empresa.com', role: UserRole.NOC })
      .expect(201);
  });

  it('POST /api/v1/users retorna 400 sin Idempotency-Key', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', 'Bearer admin-token')
      .send({ email: 'usuario@empresa.com', role: UserRole.NOC })
      .expect(400);
  });

  it('POST /api/v1/users retorna 400 con email invalido', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', 'Bearer admin-token')
      .set('Idempotency-Key', 'idem-1b')
      .send({ email: 'correo-invalido', role: UserRole.NOC })
      .expect(400);
  });

  it('POST /api/v1/users retorna 409 cuando el servicio reporta duplicado', async () => {
    usersServiceMock.create.mockRejectedValue(new ConflictException('duplicado'));

    await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', 'Bearer admin-token')
      .set('Idempotency-Key', 'idem-1c')
      .send({ email: 'usuario@empresa.com', role: UserRole.NOC })
      .expect(409);
  });

  it('GET /api/v1/users/me retorna 200 con perfil del actor', async () => {
    usersServiceMock.findMe.mockResolvedValue({ id: 'usr-admin' });

    await request(app.getHttpServer())
      .get('/api/v1/users/me')
      .set('Authorization', 'Bearer admin-token')
      .expect(200)
      .expect(({ body }) => {
        expect(body.data.id).toBe('usr-admin');
      });
  });

  it('GET /api/v1/users/me retorna 401 sin JWT', async () => {
    await request(app.getHttpServer()).get('/api/v1/users/me').expect(401);
  });

  it('PATCH /api/v1/users/me retorna 200 al actualizar perfil propio', async () => {
    usersServiceMock.updateMe.mockResolvedValue({ id: 'usr-admin', firstName: 'Nuevo' });

    await request(app.getHttpServer())
      .patch('/api/v1/users/me')
      .set('Authorization', 'Bearer admin-token')
      .set('Idempotency-Key', 'idem-2')
      .send({ firstName: 'Nuevo' })
      .expect(200)
      .expect(({ body }) => {
        expect(body.data.firstName).toBe('Nuevo');
      });
  });

  it('PATCH /api/v1/users/me retorna 400 sin Idempotency-Key', async () => {
    await request(app.getHttpServer())
      .patch('/api/v1/users/me')
      .set('Authorization', 'Bearer admin-token')
      .send({ firstName: 'Nuevo' })
      .expect(400);
  });

  it('GET /api/v1/users/:id retorna 200 para admin', async () => {
    usersServiceMock.findOne.mockResolvedValue({ id: 'usr-target' });

    await request(app.getHttpServer())
      .get('/api/v1/users/00000000-0000-4000-a000-000000000001')
      .set('Authorization', 'Bearer admin-token')
      .expect(200);

    expect(usersServiceMock.findOne).toHaveBeenCalledWith(
      '00000000-0000-4000-a000-000000000001',
      expect.objectContaining({ userId: 'usr-admin', platform: false }),
    );
  });

  it('SR7-01: la plataforma lee la ficha de otro usuario con un lector de plataforma', async () => {
    usersServiceMock.findOne.mockResolvedValue({ id: 'usr-target' });

    await request(app.getHttpServer())
      .get('/api/v1/users/00000000-0000-4000-a000-000000000001')
      .set('Authorization', 'Bearer system-admin-token')
      .expect(200);

    expect(usersServiceMock.findOne).toHaveBeenCalledWith(
      '00000000-0000-4000-a000-000000000001',
      expect.objectContaining({ userId: 'usr-system-admin', platform: true }),
    );
  });

  describe('PATCH /api/v1/users/:id/profile (D-2)', () => {
    const URL = '/api/v1/users/00000000-0000-4000-a000-000000000001/profile';

    it('con users.data.manage pasa los datos, el actor y su clave de idempotencia al servicio', async () => {
      usersServiceMock.updateProfileData.mockResolvedValue({ id: 'usr-target' });

      await request(app.getHttpServer())
        .patch(URL)
        .set('Authorization', 'Bearer data-manager-token')
        .set('Idempotency-Key', 'idem-1')
        .send({ firstName: 'Ana', phone: null })
        .expect(200);

      expect(usersServiceMock.updateProfileData).toHaveBeenCalledWith(
        '00000000-0000-4000-a000-000000000001',
        { firstName: 'Ana', phone: null },
        { id: 'usr-data-manager', type: 'tenant' },
        expect.objectContaining({ userId: 'usr-data-manager', platform: false }),
        'idem-1',
      );
    });

    it('sin users.data.manage responde 403 y no llega al servicio', async () => {
      await request(app.getHttpServer())
        .patch(URL)
        .set('Authorization', 'Bearer restricted-admin-token')
        .set('Idempotency-Key', 'idem-1')
        .send({ firstName: 'Ana' })
        .expect(403);

      expect(usersServiceMock.updateProfileData).not.toHaveBeenCalled();
    });

    it.each([
      ['role en null', { role: null }],
      ['status en null', { status: null }],
      ['isOperationalResource', { isOperationalResource: true }],
      ['mfaRequired', { mfaRequired: false }],
      ['email', { email: 'otro@empresa.com' }],
      ['un campo de datos mezclado con uno de gobierno', { firstName: 'Ana', role: 'ADMIN' }],
    ])(
      'SR7-02: %s responde 403 USER_GOVERNANCE_FIELD_FORBIDDEN sin escribir',
      async (_caso, body) => {
        await request(app.getHttpServer())
          .patch(URL)
          .set('Authorization', 'Bearer data-manager-token')
          .set('Idempotency-Key', 'idem-1')
          .send(body)
          .expect(403)
          .expect(({ body: res }) => {
            expect(res.code).toBe('USER_GOVERNANCE_FIELD_FORBIDDEN');
          });

        expect(usersServiceMock.updateProfileData).not.toHaveBeenCalled();
      },
    );

    it('un valor inválido de un campo de datos responde 400', async () => {
      await request(app.getHttpServer())
        .patch(URL)
        .set('Authorization', 'Bearer data-manager-token')
        .set('Idempotency-Key', 'idem-1')
        .send({ phone: '3001234567' })
        .expect(400);

      expect(usersServiceMock.updateProfileData).not.toHaveBeenCalled();
    });

    it('exige Idempotency-Key', async () => {
      await request(app.getHttpServer())
        .patch(URL)
        .set('Authorization', 'Bearer data-manager-token')
        .send({ firstName: 'Ana' })
        .expect(400);

      expect(usersServiceMock.updateProfileData).not.toHaveBeenCalled();
    });
  });

  it('H-07: GET /api/v1/users/:id exige USERS_READ', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/users/00000000-0000-4000-a000-000000000001')
      .set('Authorization', 'Bearer restricted-admin-token')
      .expect(403);
  });

  it('PATCH /api/v1/users/:id retorna 200 con actualización', async () => {
    usersServiceMock.update.mockResolvedValue({ id: 'usr-target', status: UserStatus.ACTIVE });

    await request(app.getHttpServer())
      .patch('/api/v1/users/00000000-0000-4000-a000-000000000001')
      .set('Authorization', 'Bearer admin-token')
      .set('Idempotency-Key', 'idem-4')
      .send({ status: UserStatus.ACTIVE })
      .expect(200);
  });

  it('PATCH /api/v1/users/:id/login-email retorna 403 si el actor intenta cambiar un id distinto al suyo', async () => {
    usersServiceMock.changeLoginEmail.mockRejectedValue(
      new ForbiddenException('Solo puedes cambiar tu propio email de acceso.'),
    );

    await request(app.getHttpServer())
      .patch('/api/v1/users/00000000-0000-4000-a000-000000000099/login-email')
      .set('Authorization', 'Bearer admin-token')
      .send({ email: 'nuevo@empresa.com', currentPassword: 'Passw0rd!Segura' })
      .expect(403);
  });

  it('PATCH /api/v1/users/:id/login-email retorna 200 con companyContactSync FAILED en data', async () => {
    usersServiceMock.changeLoginEmail.mockResolvedValue({
      id: '00000000-0000-4000-a000-000000000001',
      email: 'nuevo@empresa.com',
      companyContactSync: 'FAILED',
    });

    await request(app.getHttpServer())
      .patch('/api/v1/users/00000000-0000-4000-a000-000000000001/login-email')
      .set('Authorization', 'Bearer admin-token')
      .send({ email: 'nuevo@empresa.com', currentPassword: 'Passw0rd!Segura' })
      .expect(200)
      .expect(({ body }) => {
        expect(body.data.companyContactSync).toBe('FAILED');
      });
  });

  it('OpenAPI: el 200 del cambio de correo propio declara companyContactSync obligatorio', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('users').setVersion('1').build(),
    );

    expect(
      JSON.stringify(document.paths['/api/v1/users/{id}/login-email']?.patch?.responses['200']),
    ).toContain('#/components/schemas/ChangeLoginEmailResponseDto');
    expect(document.components?.schemas?.['ChangeLoginEmailResponseDto']).toMatchObject({
      required: expect.arrayContaining(['companyContactSync']),
      properties: { companyContactSync: { enum: ['SYNCED', 'FAILED', 'NOT_APPLICABLE'] } },
    });
  });

  it('PATCH /api/v1/users/:id/login-email/admin retorna 200 en cambio administrativo exitoso', async () => {
    usersServiceMock.changeLoginEmailAsAdmin.mockResolvedValue({
      id: '00000000-0000-4000-a000-000000000001',
      email: 'nuevo.admin@empresa.com',
    });

    await request(app.getHttpServer())
      .patch('/api/v1/users/00000000-0000-4000-a000-000000000001/login-email/admin')
      .set('Authorization', 'Bearer admin-token')
      .set('Idempotency-Key', 'idem-login-email-admin-1')
      .send({ email: 'nuevo.admin@empresa.com' })
      .expect(200)
      .expect(({ body }) => {
        expect(body.data.email).toBe('nuevo.admin@empresa.com');
      });
  });

  it('PATCH /api/v1/users/:id/login-email/admin retorna 400 sin Idempotency-Key', async () => {
    await request(app.getHttpServer())
      .patch('/api/v1/users/00000000-0000-4000-a000-000000000001/login-email/admin')
      .set('Authorization', 'Bearer admin-token')
      .send({ email: 'nuevo.admin@empresa.com' })
      .expect(400);
  });

  it('PATCH /api/v1/users/:id/login-email/admin retorna 403 cuando el servicio rechaza el cambio', async () => {
    usersServiceMock.changeLoginEmailAsAdmin.mockRejectedValue(new ForbiddenException('forbidden'));

    await request(app.getHttpServer())
      .patch('/api/v1/users/00000000-0000-4000-a000-000000000001/login-email/admin')
      .set('Authorization', 'Bearer admin-token')
      .set('Idempotency-Key', 'idem-login-email-admin-2')
      .send({ email: 'nuevo.admin@empresa.com' })
      .expect(403);
  });

  it('PATCH /api/v1/users/:id/password retorna 200 con password temporal', async () => {
    usersServiceMock.resetPassword.mockResolvedValue({ temporaryPassword: 'temp1234567890abcdef' });

    await request(app.getHttpServer())
      .patch('/api/v1/users/00000000-0000-4000-a000-000000000001/password')
      .set('Authorization', 'Bearer admin-token')
      .set('Idempotency-Key', 'idem-3')
      .send({})
      .expect(200)
      .expect(({ body }) => {
        expect(body.data.temporaryPassword).toBeDefined();
      });
  });

  it('PATCH /api/v1/users/:id/password devuelve el vencimiento al administrador de plataforma', async () => {
    const result = {
      temporaryPassword: 'temporal-de-prueba',
      expiresAt: '2026-12-02T12:00:00.000Z',
    };
    usersServiceMock.resetPassword.mockResolvedValue(result);

    await request(app.getHttpServer())
      .patch('/api/v1/users/00000000-0000-4000-a000-000000000001/password')
      .set('Authorization', 'Bearer system-admin-token')
      .set('Idempotency-Key', 'idem-platform-password')
      .send({})
      .expect('Cache-Control', 'private, no-store')
      .expect(200, { data: result });
  });

  it('PATCH /api/v1/users/:id/password retorna 400 sin Idempotency-Key', async () => {
    await request(app.getHttpServer())
      .patch('/api/v1/users/00000000-0000-4000-a000-000000000001/password')
      .set('Authorization', 'Bearer admin-token')
      .send({})
      .expect(400);
  });

  it('PATCH /api/v1/users/:id/password retorna 403 cuando el servicio rechaza ADMIN -> SYSTEM_ADMIN', async () => {
    usersServiceMock.resetPassword.mockRejectedValue(new ForbiddenException('forbidden'));

    await request(app.getHttpServer())
      .patch('/api/v1/users/00000000-0000-4000-a000-000000000001/password')
      .set('Authorization', 'Bearer admin-token')
      .set('Idempotency-Key', 'idem-5')
      .send({})
      .expect(403);
  });

  it('DELETE /api/v1/users/:id retorna 204 en soft delete exitoso', async () => {
    usersServiceMock.remove.mockResolvedValue(undefined);

    await request(app.getHttpServer())
      .delete('/api/v1/users/00000000-0000-4000-a000-000000000001')
      .set('Authorization', 'Bearer admin-token')
      .expect(204);
  });

  it('DELETE /api/v1/users/:id retorna 400 en auto-eliminacion', async () => {
    usersServiceMock.remove.mockRejectedValue(new BadRequestException('self-delete'));

    await request(app.getHttpServer())
      .delete('/api/v1/users/00000000-0000-4000-a000-000000000001')
      .set('Authorization', 'Bearer admin-token')
      .expect(400);
  });

  it('DELETE /api/v1/users/:id retorna 403 cuando ADMIN intenta eliminar ADMIN', async () => {
    usersServiceMock.remove.mockRejectedValue(new ForbiddenException('forbidden'));

    await request(app.getHttpServer())
      .delete('/api/v1/users/00000000-0000-4000-a000-000000000001')
      .set('Authorization', 'Bearer admin-token')
      .expect(403);
  });

  it('OpenAPI: alta y edición declaran el 403 USER_ROLE_ADMIN_WRITE_FORBIDDEN (ADR-120 B8-8)', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('users').setVersion('1').build(),
    );
    const create = document.paths['/api/v1/users']?.post;
    const update = document.paths['/api/v1/users/{id}']?.patch;
    for (const operation of [create, update]) {
      expect(JSON.stringify(operation?.responses['403'])).toContain(
        'USER_ROLE_ADMIN_WRITE_FORBIDDEN',
      );
    }
  });
});
