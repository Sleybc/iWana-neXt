import {
  ForbiddenException,
  INestApplication,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { IS_PUBLIC_KEY } from '../auth/decorators/public.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AccessControlController } from './access-control.controller';
import { AccessControlService } from './access-control.service';
import { PermissionsGuard } from './guards/permissions.guard';
import { EffectivePermissionsService } from './services/effective-permissions.service';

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

      if (authHeader === 'Bearer support-reader-token') {
        request.user = {
          sub: 'usr-support-reader',
          email: 'hash-support-reader',
          role: UserRole.SUPPORT,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-support-reader',
          type: 'tenant',
        };
        return true;
      }

      if (authHeader === 'Bearer admin-security-token') {
        request.user = {
          sub: 'usr-admin-security',
          email: 'hash-admin-security',
          role: UserRole.ADMIN,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-admin-security',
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

      if (authHeader === 'Bearer admin-profiles-only-token') {
        request.user = {
          sub: 'usr-admin-profiles-only',
          email: 'hash-admin-profiles-only',
          role: UserRole.ADMIN,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-admin-profiles-only',
          type: 'tenant',
        };
        return true;
      }

      if (authHeader === 'Bearer admin-assignments-only-token') {
        request.user = {
          sub: 'usr-admin-assignments-only',
          email: 'hash-admin-assignments-only',
          role: UserRole.ADMIN,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-admin-assignments-only',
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

describe('AccessControlController HTTP', () => {
  let app: INestApplication;

  const accessControlServiceMock = {
    listPermissions: jest.fn(),
    listProfiles: jest.fn(),
    createProfile: jest.fn(),
    updateProfile: jest.fn(),
    removeProfile: jest.fn(),
    replaceProfilePermissions: jest.fn(),
    replaceUserProfiles: jest.fn(),
    getEffectivePermissionsSummary: jest.fn(),
  };
  const effectivePermissionsServiceMock = {
    getEffectivePermissionsForUser: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [AccessControlController],
      providers: [
        { provide: AccessControlService, useValue: accessControlServiceMock },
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
        // ADR-120 ola 7: sin techo de roles, decide la clave; la plantilla SUPPORT no trae lecturas.
        if (userId === 'usr-support') {
          return [];
        }

        if (userId === 'usr-support-reader') {
          return [AccessPermissionKey.ACCESS_PERMISSIONS_READ];
        }

        if (userId === 'usr-admin-security') {
          return [
            AccessPermissionKey.ACCESS_PROFILES_READ,
            AccessPermissionKey.USERS_SECURITY_READ,
          ];
        }

        if (userId === 'usr-admin-readonly') {
          return [AccessPermissionKey.SETTINGS_READ];
        }

        if (userId === 'usr-admin-profiles-only') {
          return [AccessPermissionKey.ACCESS_PROFILES_MANAGE];
        }

        if (userId === 'usr-admin-assignments-only') {
          return [AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE];
        }

        return [
          AccessPermissionKey.ACCESS_PERMISSIONS_READ,
          AccessPermissionKey.ACCESS_PROFILES_READ,
          AccessPermissionKey.ACCESS_PROFILES_MANAGE,
          AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
        ];
      },
    );
  });

  it('GET /api/v1/access-control/permissions retorna catálogo seeded', async () => {
    accessControlServiceMock.listPermissions.mockResolvedValue({
      version: 'MOD00_ACCESS_V2',
      permissions: [],
      compatibilityMatrix: {},
    });

    await request(app.getHttpServer())
      .get('/api/v1/access-control/permissions')
      .set('Authorization', 'Bearer admin-token')
      .expect(200)
      .expect(({ body }) => {
        expect(body.data.version).toBe('MOD00_ACCESS_V2');
      });
  });

  it('GET /api/v1/access-control/permissions retorna 403 sin la clave de lectura (SUPPORT sin perfil que la dé)', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/access-control/permissions')
      .set('Authorization', 'Bearer support-token')
      .expect(403);
  });

  it('GET /api/v1/access-control/permissions retorna 200 a una categoría que no es ADMIN con la clave (D-4)', async () => {
    accessControlServiceMock.listPermissions.mockResolvedValue({
      version: 'MOD00_ACCESS_V2',
      permissions: [],
      compatibilityMatrix: {},
    });

    await request(app.getHttpServer())
      .get('/api/v1/access-control/permissions')
      .set('Authorization', 'Bearer support-reader-token')
      .expect(200);
  });

  it('las escrituras de access-control siguen siendo ADMIN_ONLY: la clave sin @Roles(ADMIN) no basta', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/access-control/profiles')
      .set('Authorization', 'Bearer support-reader-token')
      .send({})
      .expect(403);
  });

  it('GET /api/v1/access-control/profiles retorna 403 para ADMIN sin permiso granular', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/access-control/profiles')
      .set('Authorization', 'Bearer admin-readonly-token')
      .expect(403);
  });

  it('GET /api/v1/access-control/profiles retorna plantillas iniciales del sistema', async () => {
    accessControlServiceMock.listProfiles.mockResolvedValue([
      {
        id: 'template-admin',
        name: 'Administrador general',
        description: 'Plantilla inicial para la administración general de la empresa.',
        baseRoleConstraint: UserRole.ADMIN,
        scopeSiteId: null,
        isSystem: true,
        isActive: true,
        permissions: [AccessPermissionKey.USERS_MANAGE],
        createdAt: new Date('2026-05-25T00:00:00.000Z'),
        updatedAt: new Date('2026-05-25T00:00:00.000Z'),
      },
    ]);

    await request(app.getHttpServer())
      .get('/api/v1/access-control/profiles')
      .set('Authorization', 'Bearer admin-token')
      .expect(200)
      .expect(({ body }) => {
        expect(body.data[0].isSystem).toBe(true);
        expect(body.data[0].name).toBe('Administrador general');
      });
  });

  it('POST /api/v1/access-control/profiles crea perfil válido', async () => {
    accessControlServiceMock.createProfile.mockResolvedValue({ id: 'profile-1' });

    await request(app.getHttpServer())
      .post('/api/v1/access-control/profiles')
      .set('Authorization', 'Bearer admin-token')
      .send({
        name: 'Perfil NOC lectura',
        baseRoleConstraint: UserRole.NOC,
        permissionKeys: [AccessPermissionKey.SETTINGS_READ],
      })
      .expect(201)
      .expect(({ body }) => {
        expect(body.data.id).toBe('profile-1');
      });
  });

  it('POST /api/v1/access-control/profiles acepta un rol de empresa sin categoría y con finalidad', async () => {
    accessControlServiceMock.createProfile.mockResolvedValue({ id: 'profile-2' });

    await request(app.getHttpServer())
      .post('/api/v1/access-control/profiles')
      .set('Authorization', 'Bearer admin-token')
      .send({
        name: 'Consulta de suscriptores',
        permissionKeys: [AccessPermissionKey.CRM_SUBSCRIBERS_READ],
        purpose: 'Consultar la ficha de los clientes que atiende la mesa',
      })
      .expect(201);

    expect(accessControlServiceMock.createProfile).toHaveBeenLastCalledWith(
      {
        name: 'Consulta de suscriptores',
        permissionKeys: [AccessPermissionKey.CRM_SUBSCRIBERS_READ],
        purpose: 'Consultar la ficha de los clientes que atiende la mesa',
      },
      expect.objectContaining({ userId: expect.any(String) }),
    );
  });

  it.each([
    ['una finalidad de menos de 20 caracteres', { name: 'Rol', purpose: 'muy corta' }],
    ['un campo fuera del contrato', { name: 'Rol', isSystem: true }],
    [
      'la clave de plantilla estándar, que es de solo lectura',
      { name: 'Rol', standardTemplateRole: 'NOC' },
    ],
    ['permisos repetidos', { name: 'Rol', permissionKeys: ['settings.read', 'settings.read'] }],
  ])('POST /api/v1/access-control/profiles rechaza %s con 400', async (_case, body) => {
    accessControlServiceMock.createProfile.mockClear();

    await request(app.getHttpServer())
      .post('/api/v1/access-control/profiles')
      .set('Authorization', 'Bearer admin-token')
      .send(body)
      .expect(400)
      .expect(({ body: response }) => {
        expect(response.code).toBe('VALIDATION_ERROR');
      });
    expect(accessControlServiceMock.createProfile).not.toHaveBeenCalled();
  });

  it('OpenAPI documenta la finalidad, la categoría opcional y los códigos nuevos', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Access control').setVersion('1.0').build(),
    );
    const create = document.paths['/api/v1/access-control/profiles']?.post;
    const body = create?.requestBody as { content: Record<string, { schema: { $ref: string } }> };
    const schemaName = body.content['application/json']?.schema.$ref.split('/').pop() ?? '';
    const schema = document.components?.schemas?.[schemaName] as {
      required?: string[];
      properties: Record<string, { minLength?: number; maxLength?: number }>;
    };

    expect(schema.required).toEqual(['name']);
    expect(schema.properties['purpose']).toMatchObject({ minLength: 20, maxLength: 500 });
    expect(JSON.stringify(create?.responses['400'])).toContain('ACCESS_PERMISSION_ADMIN_ONLY');
    expect(JSON.stringify(create?.responses['400'])).toContain('ACCESS_PROFILE_PURPOSE_REQUIRED');
  });

  it('OpenAPI v1.1: la vista del rol de empresa expone standardTemplateRole de solo lectura', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Access control').setVersion('1.1').build(),
    );
    const view = document.components?.schemas?.['AccessProfileResponseDto'] as {
      properties: Record<string, { readOnly?: boolean; nullable?: boolean }>;
    };
    expect(view.properties['standardTemplateRole']).toMatchObject({
      readOnly: true,
      nullable: true,
    });
    const list = document.paths['/api/v1/access-control/profiles']?.get;
    expect(JSON.stringify(list?.responses['200'])).toContain('AccessProfileResponseDto');
    const body = document.components?.schemas?.['CreateAccessProfileDto'] as {
      properties: Record<string, unknown>;
    };
    expect(body.properties['standardTemplateRole']).toBeUndefined();
  });

  it('PATCH /api/v1/access-control/profiles/:id valida enum inválido', async () => {
    await request(app.getHttpServer())
      .patch('/api/v1/access-control/profiles/243f5a18-4adc-4ca5-8cce-f55b70a3412e')
      .set('Authorization', 'Bearer admin-token')
      .send({ baseRoleConstraint: 'INVALID_ROLE' })
      .expect(400);
  });

  it.each<[string, object]>([
    ['sin expected', { name: 'Despacho', isActive: false }],
    ['sin la clave de un campo enviado', { name: 'Despacho', expected: { isActive: true } }],
    ['con una clave ajena en expected', { name: 'Despacho', expected: { name: 'x', otra: 'y' } }],
  ])('PATCH /api/v1/access-control/profiles/:id responde 400 %s', async (_case, body) => {
    await request(app.getHttpServer())
      .patch('/api/v1/access-control/profiles/243f5a18-4adc-4ca5-8cce-f55b70a3412e')
      .set('Authorization', 'Bearer admin-token')
      .send(body)
      .expect(400);
  });

  it.each<[string, object]>([
    ['vacío', {}],
    ['solo con expected', { expected: { name: 'Despacho' } }],
    ['con permissionKeys', { name: 'Despacho', permissionKeys: [], expected: { name: 'x' } }],
  ])('PATCH /api/v1/access-control/profiles/:id responde 400 a un cuerpo %s', async (_c, body) => {
    await request(app.getHttpServer())
      .patch('/api/v1/access-control/profiles/243f5a18-4adc-4ca5-8cce-f55b70a3412e')
      .set('Authorization', 'Bearer admin-token')
      .send(body)
      .expect(400);
  });

  it('PUT /api/v1/access-control/profiles/:id/permissions valida duplicados con Zod', async () => {
    await request(app.getHttpServer())
      .put('/api/v1/access-control/profiles/243f5a18-4adc-4ca5-8cce-f55b70a3412e/permissions')
      .set('Authorization', 'Bearer admin-token')
      .send({
        permissionKeys: [AccessPermissionKey.SETTINGS_READ, AccessPermissionKey.SETTINGS_READ],
        // Con la precondición presente, el 400 solo puede venir del duplicado.
        expectedPermissionKeys: [],
      })
      .expect(400);
  });

  // El tope de claves sale del propio enum: un número fijo se quedó corto al crecer el catálogo.
  it.each([
    ['POST', '/api/v1/access-control/profiles', 201],
    [
      'PUT',
      '/api/v1/access-control/profiles/243f5a18-4adc-4ca5-8cce-f55b70a3412e/permissions',
      200,
    ],
  ] as const)('%s %s acepta todas las claves del catálogo', async (method, url, status) => {
    const permissionKeys = Object.values(AccessPermissionKey);
    const verb = method.toLowerCase() as 'post' | 'put';

    await request(app.getHttpServer())
      [verb](url)
      .set('Authorization', 'Bearer admin-token')
      .send({
        permissionKeys,
        ...(method === 'POST' ? { name: 'Rol amplio' } : {}),
        ...(method === 'PUT' ? { expectedPermissionKeys: permissionKeys } : {}),
      })
      .expect(status);
  });

  it('OpenAPI: el tope de permissionKeys es el tamaño del catálogo y la edición no los admite', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Access control').setVersion('1.0').build(),
    );
    const properties = (dto: string) =>
      (
        document.components?.schemas?.[dto] as {
          properties: Record<string, { maxItems?: number }>;
        }
      ).properties;
    expect(properties('CreateAccessProfileDto')['permissionKeys']?.maxItems).toBe(
      Object.values(AccessPermissionKey).length,
    );
    expect(Object.keys(properties('UpdateAccessProfileDto'))).not.toContain('permissionKeys');
    expect(Object.keys(properties('UpdateAccessProfileDto'))).toContain('expected');
  });

  it('PUT /api/v1/access-control/users/:id/profiles retorna 403 sin permiso dedicado de asignacion', async () => {
    await request(app.getHttpServer())
      .put('/api/v1/access-control/users/243f5a18-4adc-4ca5-8cce-f55b70a3412e/profiles')
      .set('Authorization', 'Bearer admin-profiles-only-token')
      .send({ profileIds: ['243f5a18-4adc-4ca5-8cce-f55b70a3412e'] })
      .expect(403);
  });

  it('PUT /api/v1/access-control/users/:id/profiles retorna 200 con permiso dedicado de asignacion', async () => {
    accessControlServiceMock.replaceUserProfiles.mockResolvedValue({
      userId: '243f5a18-4adc-4ca5-8cce-f55b70a3412e',
      role: UserRole.ADMIN,
      profileIds: ['243f5a18-4adc-4ca5-8cce-f55b70a3412e'],
    });

    await request(app.getHttpServer())
      .put('/api/v1/access-control/users/243f5a18-4adc-4ca5-8cce-f55b70a3412e/profiles')
      .set('Authorization', 'Bearer admin-assignments-only-token')
      .send({ profileIds: ['243f5a18-4adc-4ca5-8cce-f55b70a3412e'] })
      .expect(200)
      .expect(({ body }) => {
        expect(body.data.role).toBe(UserRole.ADMIN);
      });
  });

  it('GET /api/v1/access-control/me/effective-permissions retorna resumen self-service del usuario autenticado', async () => {
    accessControlServiceMock.getEffectivePermissionsSummary.mockResolvedValue({
      userId: 'usr-support',
      role: UserRole.SUPPORT,
      effectivePermissions: [AccessPermissionKey.SETTINGS_READ],
      recoveryPermissions: [],
      profileSources: [],
    });

    await request(app.getHttpServer())
      .get('/api/v1/access-control/me/effective-permissions')
      .set('Authorization', 'Bearer support-token')
      .expect(200)
      .expect(({ body }) => {
        expect(body.data.userId).toBe('usr-support');
        expect(body.data.effectivePermissions).toEqual([AccessPermissionKey.SETTINGS_READ]);
      });
  });

  describe('GET /api/v1/access-control/users/:id/effective-permissions (SEC7-01)', () => {
    const URL =
      '/api/v1/access-control/users/243f5a18-4adc-4ca5-8cce-f55b70a3412e/effective-permissions';
    const summary = {
      userId: '243f5a18-4adc-4ca5-8cce-f55b70a3412e',
      role: UserRole.NOC,
      effectivePermissions: [AccessPermissionKey.SETTINGS_READ],
      recoveryPermissions: [],
      profileSources: [
        {
          profileId: 'profile-1',
          profileName: 'Perfil NOC lectura',
          permissions: [AccessPermissionKey.SETTINGS_READ],
        },
      ],
    };

    beforeEach(() =>
      accessControlServiceMock.getEffectivePermissionsSummary.mockResolvedValue(summary),
    );

    it('sin users.security.read omite role y profileSources', async () => {
      await request(app.getHttpServer())
        .get(URL)
        .set('Authorization', 'Bearer admin-token')
        .expect(200)
        .expect(({ body }) => {
          expect(body.data.effectivePermissions).toEqual([AccessPermissionKey.SETTINGS_READ]);
          expect(body.data).not.toHaveProperty('role');
          expect(body.data).not.toHaveProperty('profileSources');
        });
    });

    it('con users.security.read devuelve el resumen completo', async () => {
      await request(app.getHttpServer())
        .get(URL)
        .set('Authorization', 'Bearer admin-security-token')
        .expect(200)
        .expect(({ body }) => {
          expect(body.data.role).toBe(UserRole.NOC);
          expect(body.data.profileSources[0].profileName).toBe('Perfil NOC lectura');
        });
    });

    // La ruta es de audiencia tenant (el AudienceGuard real rechaza el token de plataforma), pero
    // la proyección conserva la lectura completa para plataforma si la audiencia se ampliara.
    it('plataforma: resumen completo (proyección del controlador)', async () => {
      const controller = new AccessControlController(
        accessControlServiceMock as unknown as AccessControlService,
      );
      const result = await controller.getEffectivePermissions(summary.userId, {
        user: { sub: 'usr-platform', type: 'platform' } as JwtPayload,
        ip: '127.0.0.1',
        headers: {},
      });
      expect(result.data).toMatchObject({ role: UserRole.NOC });
      expect(result.data).toHaveProperty('profileSources');
    });
  });

  it('OpenAPI: el catálogo declara personalData, purpose y la disponibilidad ADMIN_ONLY (B8-7)', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Access control').setVersion('1.1').build(),
    );
    const entry = document.components?.schemas?.['AccessPermissionCatalogEntryResponseDto'] as {
      properties: Record<string, { enum?: string[]; nullable?: boolean; type?: string }>;
    };
    expect(entry.properties['availability']?.enum).toEqual(
      expect.arrayContaining(['ASSIGNABLE', 'RESERVED', 'ADMIN_ONLY']),
    );
    expect(entry.properties['personalData']?.type).toBe('boolean');
    expect(entry.properties['purpose']).toMatchObject({ nullable: true });
    const list = document.paths['/api/v1/access-control/permissions']?.get;
    expect(JSON.stringify(list?.responses['200'])).toContain('AccessPermissionsCatalogResponseDto');
  });
});
