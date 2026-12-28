import { INestApplication, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { SKIP_AUDIT_KEY } from '../audit/decorators/skip-audit.decorator';
import { ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { TenantContextMissingFilter } from '../../common/filters/tenant-context-missing.filter';
import { AUTH_ERROR_CODES, unauthorizedWithCode } from './auth-errors';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PlatformLoginThrottle } from './platform-login-throttle.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { IS_PUBLIC_KEY } from './decorators/public.decorator';
import { JwtPayload } from './interfaces/jwt-payload.interface';

// El controlador solo necesita el token/clase AuthService para inyeccion.
// Mockear el modulo evita cargar auth.service.ts y su dependencia otplib@13.
jest.mock('./auth.service', () => ({
  AuthService: class AuthService {},
}));

jest.mock('./guards/jwt-auth.guard', () => ({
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
      const isPlatform = authHeader === 'Bearer platform-self-test';

      if (!isPlatform && authHeader !== 'Bearer test-access-token') {
        throw new UnauthorizedException('Token de acceso invalido o expirado.');
      }

      request.user = {
        sub: 'user-uuid-1',
        email: 'hash-email-123',
        role: isPlatform ? 'SYSTEM_ADMIN' : 'tenant_admin',
        tenantId: isPlatform ? null : 'tenant-test-uuid',
        schemaName: isPlatform ? null : 'tenant_test',
        jti: 'jti-http-test',
        credentialVersion: 'huella-sintetica',
        type: isPlatform ? 'platform' : 'tenant',
        exp: Math.floor(Date.now() / 1000) + 900,
      };

      return true;
    }
  },
}));

describe('AuthController HTTP', () => {
  let app: INestApplication;

  const mockAuthService = {
    login: jest.fn(),
    loginPlatform: jest.fn(),
    refreshTokens: jest.fn(),
    refreshPlatformTokens: jest.fn(),
    logout: jest.fn(),
    setupMfa: jest.fn(),
    verifyMfaSetup: jest.fn(),
    setupPlatformSelfMfa: jest.fn(),
    verifyPlatformSelfMfa: jest.fn(),
    disableMfa: jest.fn(),
    forgotPassword: jest.fn(),
    resetPassword: jest.fn(),
    changePassword: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        {
          provide: PlatformLoginThrottle,
          useValue: { reserve: async () => ({ release: async () => undefined }) },
        },
        {
          provide: AuthService,
          useValue: mockAuthService,
        },
        {
          // El controlador lee de aqui los TTL de sesion para el maxAge de las
          // cookies; sin valor configurado responde con el default (15m / 7d).
          provide: ConfigService,
          useValue: {
            get: jest
              .fn()
              .mockImplementation((key: string, defaultValue?: unknown) => defaultValue),
          },
        },
        JwtAuthGuard,
        // El mismo filtro global que registra AppModule.
        { provide: APP_FILTER, useClass: TenantContextMissingFilter },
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

    // El controlador lee la cookie httpOnly del refresh token desde req.cookies.
    app.use(require('cookie-parser')());

    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('protege la inscripción de Mi cuenta, valida el cuerpo y devuelve el QR sin caché', async () => {
    const setupPath = '/api/v1/auth/platform/mfa/self/setup';
    const verifyPath = '/api/v1/auth/platform/mfa/self/verify';
    const credential = { currentPassword: 'PruebaSegura1!' };
    const setup = {
      qrCodeBase64: 'qr-test',
      otpauthUri: 'otpauth://totp/demo',
      challenge: 'challenge-test',
    };
    mockAuthService.setupPlatformSelfMfa.mockResolvedValue(setup);
    await request(app.getHttpServer()).post(setupPath).send(credential).expect(401);
    await request(app.getHttpServer())
      .post(setupPath)
      .set('Authorization', 'Bearer platform-self-test')
      .send({ ...credential, id: 'other-user' })
      .expect(400);
    await request(app.getHttpServer())
      .post(setupPath)
      .set('Authorization', 'Bearer platform-self-test')
      .send(credential)
      .expect('Cache-Control', 'private, no-store')
      .expect(200, { data: setup });
    expect(mockAuthService.setupPlatformSelfMfa).toHaveBeenCalledTimes(1);
    expect(mockAuthService.setupPlatformSelfMfa).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'platform' }),
      credential.currentPassword,
    );
    await request(app.getHttpServer())
      .post(verifyPath)
      .set('Authorization', 'Bearer platform-self-test')
      .send({ totpCode: 'foobar', challenge: setup.challenge })
      .expect(400);
    await request(app.getHttpServer())
      .post(verifyPath)
      .set('Authorization', 'Bearer platform-self-test')
      .send({ totpCode: '012345', challenge: setup.challenge })
      .expect(204);
    expect(mockAuthService.verifyPlatformSelfMfa).toHaveBeenCalledTimes(1);
  });

  afterAll(async () => {
    await app.close();
  });

  it('expone POST /api/v1/auth/login y emite cookie httpOnly cuando el login es completo', async () => {
    mockAuthService.login.mockResolvedValue({
      accessToken: 'jwt-access-1',
      refreshToken: 'refresh-token-1',
    });

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'jest-supertest')
      .send({
        email: 'user@example.com',
        password: 'Passw0rd!!',
      })
      .expect(200);

    expect(response.body).toEqual({
      data: {
        accessToken: 'jwt-access-1',
      },
    });
    expect(response.headers['set-cookie']).toEqual(
      expect.arrayContaining([expect.stringContaining('refreshToken=refresh-token-1')]),
    );
    expect(mockAuthService.login).toHaveBeenCalledWith(
      { email: 'user@example.com', password: 'Passw0rd!!' },
      expect.any(String),
      'jest-supertest',
    );
  });

  it('expone POST /api/v1/auth/login y no emite cookie si MFA aun no fue completado', async () => {
    mockAuthService.login.mockResolvedValue({
      accessToken: '',
      mfaRequired: true,
      refreshToken: '',
    });

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        email: 'user@example.com',
        password: 'Passw0rd!!',
      })
      .expect(200);

    expect(response.body).toEqual({
      data: {
        accessToken: '',
        mfaRequired: true,
      },
    });
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it.each([
    ['login', 'login', AUTH_ERROR_CODES.ACCOUNT_LOCKED],
    ['login', 'login', AUTH_ERROR_CODES.MFA_CODE_INVALID],
    ['mfa/setup', 'setupMfa', AUTH_ERROR_CODES.SESSION_NOT_CURRENT],
    ['mfa/verify', 'verifyMfaSetup', AUTH_ERROR_CODES.SESSION_NOT_CURRENT],
    ['mfa/verify', 'verifyMfaSetup', AUTH_ERROR_CODES.MFA_SETUP_NOT_PENDING],
    ['mfa/verify', 'verifyMfaSetup', AUTH_ERROR_CODES.MFA_CODE_INVALID],
  ] as const)('POST /auth/%s (%s) entrega al cliente el código %s', async (path, method, code) => {
    mockAuthService[method].mockRejectedValueOnce(unauthorizedWithCode(code, 'Mensaje.'));
    const body = {
      login: { email: 'user@example.com', password: 'Passw0rd!!' },
      'mfa/setup': {},
      'mfa/verify': { totpCode: '123456' },
    }[path];

    const response = await request(app.getHttpServer())
      .post(`/api/v1/auth/${path}`)
      .set('Authorization', 'Bearer test-access-token')
      .send(body)
      .expect(401);

    expect(response.body).toEqual({
      statusCode: 401,
      error: 'Unauthorized',
      code,
      message: 'Mensaje.',
    });
  });

  it('rechaza POST /api/v1/auth/login con body invalido via ValidationPipe', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        email: 'correo-invalido',
        password: 'short',
      })
      .expect(400);

    expect(mockAuthService.login).not.toHaveBeenCalled();
  });

  it('expone POST /api/v1/auth/refresh y rota la cookie cuando llega refresh token', async () => {
    mockAuthService.refreshTokens.mockResolvedValue({
      accessToken: 'jwt-access-2',
      refreshToken: 'refresh-token-2',
    });

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', ['refreshToken=refresh-token-1'])
      .set('User-Agent', 'jest-supertest-refresh')
      .expect(200);

    expect(response.body).toEqual({
      data: {
        accessToken: 'jwt-access-2',
      },
    });
    expect(response.headers['set-cookie']).toEqual(
      expect.arrayContaining([expect.stringContaining('refreshToken=refresh-token-2')]),
    );
    expect(mockAuthService.refreshTokens).toHaveBeenCalledWith(
      'refresh-token-1',
      expect.any(String),
      'jest-supertest-refresh',
    );
  });

  it('responde 401 en POST /api/v1/auth/refresh cuando no llega la cookie de refresh token', async () => {
    const response = await request(app.getHttpServer()).post('/api/v1/auth/refresh').expect(401);

    expect(response.body.message).toBe('No se encontro el refresh token.');
    expect(mockAuthService.refreshTokens).not.toHaveBeenCalled();
  });

  it('protege POST /api/v1/auth/logout y devuelve 401 sin Bearer token', async () => {
    await request(app.getHttpServer()).post('/api/v1/auth/logout').expect(401);

    expect(mockAuthService.logout).not.toHaveBeenCalled();
  });

  it('C-D3: POST /auth/logout lleva @SkipAudit (el servicio ya audita LOGOUT; sin duplicar CREATE/Auth)', () => {
    const handler = Object.getOwnPropertyDescriptor(AuthController.prototype, 'logout')?.value;
    expect(Reflect.getMetadata(SKIP_AUDIT_KEY, handler)).toBe(true);
  });

  it('expone POST /api/v1/auth/logout, revoca sesion y limpia la cookie', async () => {
    mockAuthService.logout.mockResolvedValue(undefined);

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Authorization', 'Bearer test-access-token')
      .set('Cookie', ['refreshToken=refresh-token-9'])
      .expect(200);

    expect(response.body).toEqual({
      data: {
        message: 'Sesion cerrada correctamente.',
      },
    });
    expect(response.headers['set-cookie']).toEqual(
      expect.arrayContaining([expect.stringContaining('refreshToken=;')]),
    );
    expect(mockAuthService.logout).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 'user-uuid-1', jti: 'jti-http-test' }),
      'refresh-token-9',
      undefined,
    );
  });

  describe('consola y portal comparten navegador e IP', () => {
    const bothRefresh = ['refreshToken=portal-1', 'webRefreshToken=consola-1'];

    it.each([
      ['portal', 'test-access-token', ['portal-1', undefined], 'refreshToken', 'webRefreshToken'],
      [
        'consola',
        'platform-self-test',
        [undefined, 'consola-1'],
        'webRefreshToken',
        'refreshToken',
      ],
    ])('cerrar sesión en %s no toca la otra', async (_s, token, args, cleared, kept) => {
      mockAuthService.logout.mockResolvedValue(undefined);
      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${token}`)
        .set('Cookie', bothRefresh)
        .expect(200);

      expect(mockAuthService.logout).toHaveBeenCalledWith(expect.anything(), ...args);
      const names = (response.headers['set-cookie'] as unknown as string[]).map(
        (cookie) => cookie.split('=')[0],
      );
      expect(names).toContain(cleared);
      expect(names).not.toContain(kept);
    });

    it.each([
      ['portal', 'test-access-token', ['portalAccessToken', 'refreshToken']],
      ['consola', 'platform-self-test', ['webAccessToken', 'webRefreshToken']],
    ])(
      'si la revocación falla en %s, responde error y borra solo sus cookies',
      async (_s, token, cleared) => {
        mockAuthService.logout.mockRejectedValue(new Error('revocación no disponible'));
        const response = await request(app.getHttpServer())
          .post('/api/v1/auth/logout')
          .set('Authorization', `Bearer ${token}`)
          .set('Cookie', bothRefresh)
          .expect(500);

        const cookies = (response.headers['set-cookie'] ?? []) as unknown as string[];
        expect(cookies.map((cookie) => cookie.split('=')[0]).sort()).toEqual(cleared);
        for (const cookie of cookies) {
          expect(cookie).toContain('Expires=Thu, 01 Jan 1970');
        }
      },
    );

    it('la consola no rota la sesión del portal si la suya falla o falta', async () => {
      mockAuthService.refreshPlatformTokens.mockRejectedValue(new UnauthorizedException());
      for (const cookie of [bothRefresh, ['refreshToken=portal-1']]) {
        await request(app.getHttpServer())
          .post('/api/v1/auth/refresh')
          .set('X-Session-Audience', 'platform')
          .set('Cookie', cookie)
          .expect(401);
      }
      expect(mockAuthService.refreshPlatformTokens).toHaveBeenCalledTimes(1);
      expect(mockAuthService.refreshTokens).not.toHaveBeenCalled();
    });
  });

  it('expone GET /api/v1/auth/me y retorna el payload autenticado', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer test-access-token')
      .expect(200);

    expect(response.body).toEqual({
      data: expect.objectContaining({
        sub: 'user-uuid-1',
        tenantId: 'tenant-test-uuid',
        schemaName: 'tenant_test',
      }),
    });
    expect(response.body.data).not.toHaveProperty('credentialVersion');
  });

  it('expone POST /api/v1/auth/mfa/setup y retorna el QR para el authenticator', async () => {
    mockAuthService.setupMfa.mockResolvedValue({
      qrCodeBase64: 'data:image/png;base64,AAA',
      otpauthUri: 'otpauth://totp/iWana:user@example.com',
    });

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/mfa/setup')
      .set('Authorization', 'Bearer test-access-token')
      .expect(200);

    expect(response.body).toEqual({
      data: {
        qrCodeBase64: 'data:image/png;base64,AAA',
        otpauthUri: 'otpauth://totp/iWana:user@example.com',
      },
    });
    expect(mockAuthService.setupMfa).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 'user-uuid-1', email: 'hash-email-123' }),
      undefined,
    );
  });

  it('mfa/setup acepta la llamada sin cuerpo del portal y entrega la contraseña si viene', async () => {
    mockAuthService.setupMfa.mockResolvedValue({ qrCodeBase64: 'qr', otpauthUri: 'uri' });
    const setup = () =>
      request(app.getHttpServer())
        .post('/api/v1/auth/mfa/setup')
        .set('Authorization', 'Bearer test-access-token')
        .set('Content-Type', 'application/json');

    await setup().expect(200);
    await setup().send({ currentPassword: 'PruebaSegura1!' }).expect(200);
    await setup().send({ currentPassword: '' }).expect(400);
    await setup()
      .send({ currentPassword: 'a'.repeat(129) })
      .expect(400);

    expect(mockAuthService.setupMfa.mock.calls.map(([, password]) => password)).toEqual([
      undefined,
      'PruebaSegura1!',
    ]);
  });

  it('mfa/verify borra las cookies de la sesión solo si activó el MFA', async () => {
    const verify = () =>
      request(app.getHttpServer())
        .post('/api/v1/auth/mfa/verify')
        .set('Authorization', 'Bearer test-access-token')
        .send({ totpCode: '123456' });

    mockAuthService.verifyMfaSetup.mockRejectedValueOnce(
      unauthorizedWithCode(AUTH_ERROR_CODES.MFA_CODE_INVALID, 'Mensaje.'),
    );
    const rejected = await verify().expect(401);
    expect(rejected.headers['set-cookie']).toBeUndefined();

    mockAuthService.verifyMfaSetup.mockResolvedValueOnce({ mfaEnabled: true });
    const activated = await verify().expect(200);
    expect(activated.body).toEqual({ data: { mfaEnabled: true } });
    const cookies = activated.headers['set-cookie'] as unknown as string[];
    expect(cookies).toHaveLength(2);
    for (const cookie of cookies) {
      expect(cookie).toMatch(/=; .*Expires=Thu, 01 Jan 1970/);
    }
  });

  it('valida POST /api/v1/auth/mfa/verify antes de invocar el servicio', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/mfa/verify')
      .set('Authorization', 'Bearer test-access-token')
      .send({ totpCode: '123' })
      .expect(400);

    expect(mockAuthService.verifyMfaSetup).not.toHaveBeenCalled();
  });

  it('expone POST /api/v1/auth/change-password y confirma el cambio', async () => {
    mockAuthService.changePassword.mockResolvedValue(undefined);

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/change-password')
      .set('Authorization', 'Bearer test-access-token')
      .send({
        currentPassword: 'OldPassw0rd!',
        newPassword: 'NewPassw0rd!',
      })
      .expect(200);

    expect(response.body).toEqual({
      data: {
        message: 'Contrasena actualizada correctamente.',
      },
    });
    // El servicio recibe el payload completo, no solo el sub: necesita `type`
    // para no resolver a un usuario de plataforma via TenantContext, y `jti`
    // para revocar el token de alcance limitado al completar el cambio.
    expect(mockAuthService.changePassword).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 'user-uuid-1', type: 'tenant', jti: 'jti-http-test' }),
      { currentPassword: 'OldPassw0rd!', newPassword: 'NewPassw0rd!' },
    );
  });

  it('P-05: POST /api/v1/auth/change-password limpia la cookie de access', async () => {
    mockAuthService.changePassword.mockResolvedValue(undefined);

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/change-password')
      .set('Authorization', 'Bearer test-access-token')
      .send({
        currentPassword: 'OldPassw0rd!',
        newPassword: 'NewPassw0rd!',
      })
      .expect(200);

    const setCookie = response.headers['set-cookie'] as unknown;
    expect(setCookie).toBeDefined();
    const cookies = Array.isArray(setCookie) ? setCookie.join(';') : String(setCookie);
    expect(cookies).toContain('portalAccessToken=;');
  });

  // ---------------------------------------------------------------------------
  // MOD01 — primer ingreso: contrato HTTP del indicador de cambio forzado
  //
  // A nivel de servicio el indicador puede estar perfectamente calculado y aun
  // asi no llegar al cliente: NestJS descarta los campos omitidos al serializar.
  // Es la misma causa por la que `mfaRequired` / `mfaSetupRequired` tuvieron que
  // propagarse a mano. Si este contrato se rompe, el usuario entra sin cambiar
  // nada mientras el backend cree que se lo exigio, y ningun test de servicio lo
  // detecta. Por eso se verifica sobre la respuesta HTTP real.
  // ---------------------------------------------------------------------------

  describe('POST /api/v1/auth/login — contraseña temporal (ADR-117)', () => {
    it('serializa el indicador, no emite sesión y borra la anterior', async () => {
      mockAuthService.login.mockResolvedValue({
        accessToken: 'jwt-scoped-tenant',
        passwordResetRequired: true,
        refreshToken: '',
      });

      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Tenant-Slug', 'isp-demo')
        .send({ email: 'admin@example.test', password: 'Passw0rd!!' })
        .expect(200);

      expect(response.body).toEqual({
        data: { accessToken: 'jwt-scoped-tenant', passwordResetRequired: true },
      });
      const cookies = response.headers['set-cookie'] as unknown as string[];
      expect(cookies).toHaveLength(2);
      for (const cookie of cookies) {
        expect(cookie).toMatch(/=; .*Expires=Thu, 01 Jan 1970/);
      }
    });

    it('con la inscripción MFA pendiente también borra la sesión anterior', async () => {
      mockAuthService.login.mockResolvedValue({
        accessToken: 'jwt-scoped-mfa',
        mfaSetupRequired: true,
        refreshToken: '',
      });

      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Tenant-Slug', 'isp-demo')
        .send({ email: 'noc@example.test', password: 'Passw0rd!!' })
        .expect(200);

      expect(response.body).toEqual({
        data: { accessToken: 'jwt-scoped-mfa', mfaSetupRequired: true },
      });
      const cookies = response.headers['set-cookie'] as unknown as string[];
      expect(cookies).toHaveLength(2);
      for (const cookie of cookies) {
        expect(cookie).toMatch(/=; .*Expires=Thu, 01 Jan 1970/);
      }
    });

    it('borra la sesión anterior con Secure: sin él el navegador ignora el borrado de `__Host-`', async () => {
      const originalCookieSecure = process.env.COOKIE_SECURE;
      process.env.COOKIE_SECURE = 'true';
      try {
        mockAuthService.login.mockResolvedValue({
          accessToken: 'jwt-scoped-tenant',
          passwordResetRequired: true,
          refreshToken: '',
        });

        const response = await request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .set('X-Tenant-Slug', 'isp-demo')
          .send({ email: 'admin@example.test', password: 'Passw0rd!!' })
          .expect(200);

        const cookies = response.headers['set-cookie'] as unknown as string[];
        expect(cookies).toHaveLength(2);
        for (const cookie of cookies) {
          expect(cookie).toMatch(/=; .*Expires=Thu, 01 Jan 1970/);
          expect(cookie).toMatch(/; Secure/);
        }
      } finally {
        if (originalCookieSecure === undefined) delete process.env.COOKIE_SECURE;
        else process.env.COOKIE_SECURE = originalCookieSecure;
      }
    });
  });

  describe('POST /api/v1/auth/platform/login — indicador de cambio forzado', () => {
    it('serializa passwordResetRequired=true en el cuerpo de la respuesta', async () => {
      mockAuthService.loginPlatform.mockResolvedValue({
        accessToken: 'jwt-scoped-1',
        passwordResetRequired: true,
      });

      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/platform/login')
        .send({ email: 'admin@example.test', password: 'Passw0rd!!' })
        .expect(200);

      expect(response.body).toEqual({
        data: {
          accessToken: 'jwt-scoped-1',
          passwordResetRequired: true,
        },
      });
    });

    it('no emite cookie de refresh en el primer ingreso forzado', async () => {
      // El token entregado es de alcance limitado: no debe venir acompanado de
      // una sesion renovable que sobreviva al cambio de contrasena.
      mockAuthService.loginPlatform.mockResolvedValue({
        accessToken: 'jwt-scoped-2',
        passwordResetRequired: true,
      });

      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/platform/login')
        .send({ email: 'admin@example.test', password: 'Passw0rd!!' })
        .expect(200);

      expect(response.headers['set-cookie']).toBeUndefined();
    });

    it('envía el desafío de inscripción de plataforma sin emitir cookies de sesión', async () => {
      mockAuthService.loginPlatform.mockResolvedValue({
        accessToken: 'jwt-enrollment',
        mfaSetupRequired: true,
      });
      const result = await request(app.getHttpServer())
        .post('/api/v1/auth/platform/login')
        .send({ email: 'cuenta@example.test', password: 'Passw0rd!!' })
        .expect(200);

      expect(result.body.data).toEqual({ accessToken: 'jwt-enrollment', mfaSetupRequired: true });
      expect(result.headers['set-cookie']).toBeUndefined();
    });

    it('omite el indicador cuando la cuenta ya cambio su contrasena', async () => {
      mockAuthService.loginPlatform.mockResolvedValue({ accessToken: 'jwt-full-1' });

      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/platform/login')
        .send({ email: 'admin@example.test', password: 'Passw0rd!!' })
        .expect(200);

      expect(response.body).toEqual({ data: { accessToken: 'jwt-full-1' } });
      expect(response.body.data.passwordResetRequired).toBeUndefined();
    });

    it('sigue propagando mfaRequired cuando el MFA es el paso pendiente', async () => {
      mockAuthService.loginPlatform.mockResolvedValue({ accessToken: '', mfaRequired: true });

      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/platform/login')
        .send({ email: 'admin@example.test', password: 'Passw0rd!!' })
        .expect(200);

      expect(response.body).toEqual({ data: { accessToken: '', mfaRequired: true } });
    });

    it('emite las cookies de access y refresh en el login completo (C-6)', async () => {
      mockAuthService.loginPlatform.mockResolvedValue({
        accessToken: 'jwt-platform-1',
        refreshToken: 'platform-refresh-1',
      });

      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/platform/login')
        .set('User-Agent', 'jest-supertest-platform')
        .send({ email: 'admin@example.test', password: 'Passw0rd!!' })
        .expect(200);

      expect(response.body).toEqual({ data: { accessToken: 'jwt-platform-1' } });
      expect(response.headers['set-cookie']).toEqual(
        expect.arrayContaining([
          expect.stringContaining('webAccessToken=jwt-platform-1'),
          expect.stringContaining('webRefreshToken=platform-refresh-1'),
        ]),
      );
      expect(mockAuthService.loginPlatform).toHaveBeenCalledWith(
        { email: 'admin@example.test', password: 'Passw0rd!!' },
        expect.any(String),
        'jest-supertest-platform',
        expect.objectContaining({ release: expect.any(Function) }),
      );
    });

    it('rota la sesion de consola cuando refresh llega con la cookie de plataforma (C-6)', async () => {
      mockAuthService.refreshPlatformTokens.mockResolvedValue({
        accessToken: 'jwt-platform-2',
        refreshToken: 'platform-refresh-2',
      });

      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .set('Cookie', ['webRefreshToken=platform-refresh-1'])
        .set('User-Agent', 'jest-supertest-platform-refresh')
        .expect(200);

      expect(response.body).toEqual({ data: { accessToken: 'jwt-platform-2' } });
      expect(response.headers['set-cookie']).toEqual(
        expect.arrayContaining([
          expect.stringContaining('webAccessToken=jwt-platform-2'),
          expect.stringContaining('webRefreshToken=platform-refresh-2'),
        ]),
      );
      expect(mockAuthService.refreshPlatformTokens).toHaveBeenCalledWith(
        'platform-refresh-1',
        expect.any(String),
        'jest-supertest-platform-refresh',
      );
      expect(mockAuthService.refreshTokens).not.toHaveBeenCalled();
    });
  });
});

describe('POST /api/v1/auth/login — límite de intentos (CA-8)', () => {
  let throttledApp: INestApplication;
  const throttledLogin = jest
    .fn()
    .mockResolvedValue({ accessToken: 'jwt-access-1', refreshToken: 'refresh-token-1' });

  beforeAll(async () => {
    // App mínima con el guard real de Nest: el límite de `login` es
    // 30/min (G0 del CTO 2026-11-06; subido de 10 por la oficina con una
    // sola IP compartida, spec de límites §3), por encima del global de 100/min.
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ name: 'global', ttl: 60000, limit: 100 }])],
      controllers: [AuthController],
      providers: [
        {
          provide: PlatformLoginThrottle,
          useValue: { reserve: async () => ({ release: async () => undefined }) },
        },
        {
          provide: AuthService,
          useValue: { login: throttledLogin, closeTenantSession: jest.fn() },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn().mockImplementation((_key: string, fallback?: unknown) => fallback),
          },
        },
        JwtAuthGuard,
        { provide: APP_GUARD, useClass: ThrottlerGuard },
      ],
    }).compile();

    throttledApp = moduleRef.createNestApplication();
    throttledApp.setGlobalPrefix('api/v1');
    throttledApp.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    throttledApp.use(require('cookie-parser')());

    await throttledApp.init();
  });

  afterAll(async () => {
    await throttledApp.close();
  });

  it('responde 429 al superar el límite aprobado (30/min)', async () => {
    throttledLogin.mockClear();

    for (let i = 0; i < 30; i += 1) {
      await request(throttledApp.getHttpServer())
        .post('/api/v1/auth/login')
        .set('User-Agent', 'jest-supertest-throttle')
        .send({ email: 'user@example.com', password: 'Passw0rd!!' })
        .expect(200);
    }
    expect(throttledLogin).toHaveBeenCalledTimes(30);

    // La 31ª solicitud en la misma ventana queda bloqueada por ThrottlerGuard.
    await request(throttledApp.getHttpServer())
      .post('/api/v1/auth/login')
      .set('User-Agent', 'jest-supertest-throttle')
      .send({ email: 'user@example.com', password: 'Passw0rd!!' })
      .expect(429);

    // La solicitud throttled no llega al handler.
    expect(throttledLogin).toHaveBeenCalledTimes(30);
  });

  it('limita POST /auth/session/close a 60 por minuto', async () => {
    const close = () =>
      request(throttledApp.getHttpServer())
        .post('/api/v1/auth/session/close')
        .set('X-Requested-With', 'XMLHttpRequest');

    for (let i = 0; i < 60; i += 1) {
      await close().expect(204);
    }
    await close().expect(429);
  });
});
