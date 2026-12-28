import { INestApplication, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { TenantContext } from '@iwana/db';
import { TenantStatus } from '@iwana/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AuthController } from '../auth/auth.controller';
import { AuthService } from '../auth/auth.service';
import { PlatformLoginThrottle } from '../auth/platform-login-throttle.service';
import { TenantMiddleware } from './tenant.middleware';
import { TenantService } from './tenant.service';

// El controlador solo necesita la clase AuthService como token de inyección.
jest.mock('../auth/auth.service', () => ({ AuthService: class AuthService {} }));

const PATH = '/api/v1/auth/session/close';
const XHR = { 'X-Requested-With': 'XMLHttpRequest', 'X-Tenant-Slug': 'iwana' };
const COOKIES = [
  'refreshToken=portal-1',
  'portalAccessToken=vencido',
  'webRefreshToken=consola-1',
  'webAccessToken=consola-2',
];

describe('TenantMiddleware + POST /auth/session/close (HTTP)', () => {
  let app: INestApplication;

  const authService = { closeTenantSession: jest.fn(), logout: jest.fn() };
  const verify = jest.fn();
  const tenantService = { findById: jest.fn(), findBySlug: jest.fn() };

  const tenant = (status: TenantStatus) => ({
    id: 'tenant-test-uuid',
    slug: 'iwana',
    schemaName: 'tenant_test',
    status,
  });

  /** Nombres de las cookies borradas, comprobando que todas salen ya vencidas. */
  function cleared(response: request.Response): string[] {
    const cookies = (response.headers['set-cookie'] ?? []) as unknown as string[];
    for (const cookie of cookies) {
      expect(cookie).toContain('Expires=Thu, 01 Jan 1970');
    }
    return cookies.map((cookie) => cookie.split('=')[0]!).sort();
  }

  beforeAll(async () => {
    @Module({
      controllers: [AuthController],
      providers: [
        TenantMiddleware,
        {
          provide: PlatformLoginThrottle,
          useValue: { reserve: async () => ({ release: async () => undefined }) },
        },
        { provide: AuthService, useValue: authService },
        { provide: TenantService, useValue: tenantService },
        {
          provide: JwtService,
          useValue: {
            verify,
          },
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn((_key: string, defaultValue?: unknown) => defaultValue) },
        },
      ],
    })
    class SessionCloseProbeModule implements NestModule {
      configure(consumer: MiddlewareConsumer): void {
        consumer.apply(TenantMiddleware).forRoutes('*path');
      }
    }

    const moduleRef = await Test.createTestingModule({
      imports: [SessionCloseProbeModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.use(cookieParser());
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    verify.mockImplementation(() => {
      throw new Error('access vencido');
    });
    tenantService.findBySlug.mockResolvedValue(tenant(TenantStatus.ACTIVE));
  });

  afterAll(async () => {
    await app.close();
  });

  describe.each([TenantStatus.ACTIVE, TenantStatus.SUSPENDED])('empresa %s', (status) => {
    beforeEach(() => {
      tenantService.findBySlug.mockResolvedValue(tenant(status));
    });

    it('cierra con la cookie del portal en su empresa y no toca las de la consola', async () => {
      let schemaName: string | undefined;
      authService.closeTenantSession.mockImplementation(async () => {
        schemaName = TenantContext.get()?.schemaName;
      });

      const response = await request(app.getHttpServer())
        .post(PATH)
        .set(XHR)
        .set('Cookie', COOKIES)
        .expect(204);

      expect(response.text).toBe('');
      expect(authService.closeTenantSession).toHaveBeenCalledWith('portal-1');
      expect(schemaName).toBe('tenant_test');
      expect(cleared(response)).toEqual(['portalAccessToken', 'refreshToken']);
    });

    it('sin cookie del portal responde 204 sin revocar nada', async () => {
      const response = await request(app.getHttpServer())
        .post(PATH)
        .set(XHR)
        .set('Cookie', ['webRefreshToken=consola-1'])
        .expect(204);

      expect(authService.closeTenantSession).not.toHaveBeenCalled();
      expect(cleared(response)).toEqual(['portalAccessToken', 'refreshToken']);
    });
  });

  it.each([
    ['sin Bearer', undefined],
    ['con Bearer', 'Bearer vencido'],
  ])('sin X-Requested-With %s responde 403 sin tocar cookies ni datos', async (_s, bearer) => {
    const call = request(app.getHttpServer())
      .post(PATH)
      .set('X-Tenant-Slug', 'iwana')
      .set('Cookie', COOKIES);
    if (bearer) call.set('Authorization', bearer);
    const response = await call.expect(403);

    expect(response.headers['set-cookie']).toBeUndefined();
    expect(authService.closeTenantSession).not.toHaveBeenCalled();
  });

  it('sin empresa responde 400', async () => {
    await request(app.getHttpServer())
      .post(PATH)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Cookie', COOKIES)
      .expect(400);
    expect(authService.closeTenantSession).not.toHaveBeenCalled();
  });

  it('declarar la consola sin empresa responde 400 sin tocar nada', async () => {
    const response = await request(app.getHttpServer())
      .post(PATH)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('X-Session-Audience', 'platform')
      .set('Cookie', COOKIES)
      .expect(400);

    expect(response.headers['set-cookie']).toBeUndefined();
    expect(authService.closeTenantSession).not.toHaveBeenCalled();
  });

  it('con un access de una empresa y la cookie de otra, solo busca en la del access', async () => {
    verify.mockReturnValue({
      sub: 'user-uuid-1',
      type: 'tenant',
      tenantId: 'tenant-a',
      schemaName: 'tenant_a',
    });
    tenantService.findById.mockResolvedValue({
      ...tenant(TenantStatus.ACTIVE),
      id: 'tenant-a',
      schemaName: 'tenant_a',
    });
    const schemas: Array<string | undefined> = [];
    authService.closeTenantSession.mockImplementation(async () => {
      schemas.push(TenantContext.get()?.schemaName);
    });

    const response = await request(app.getHttpServer())
      .post(PATH)
      .set(XHR)
      .set('Authorization', 'Bearer access-de-a')
      .set('Cookie', COOKIES)
      .expect(204);

    expect(schemas).toEqual(['tenant_a']);
    expect(tenantService.findBySlug).not.toHaveBeenCalled();
    expect(cleared(response)).toEqual(['portalAccessToken', 'refreshToken']);
  });

  it('con una empresa inexistente responde 404', async () => {
    tenantService.findBySlug.mockResolvedValue(null);

    await request(app.getHttpServer()).post(PATH).set(XHR).set('Cookie', COOKIES).expect(404);
    expect(authService.closeTenantSession).not.toHaveBeenCalled();
  });

  it('si la base de datos falla al revocar, borra las cookies del portal y responde error', async () => {
    authService.closeTenantSession.mockRejectedValue(new Error('postgres caído'));

    const response = await request(app.getHttpServer())
      .post(PATH)
      .set(XHR)
      .set('Cookie', COOKIES)
      .expect(500);

    expect(cleared(response)).toEqual(['portalAccessToken', 'refreshToken']);
  });
});
