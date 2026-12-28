/**
 * Cierre de sesión del portal con la empresa suspendida, contra PostgreSQL real: se cierra, se
 * reactiva la empresa y la cookie copiada ya no renueva.
 *
 *   DB_NAME=test pnpm --filter @iwana/api exec jest --config jest.integration.config.js \
 *     --runTestsByPath src/modules/auth/auth-session-close.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import {
  INestApplication,
  MiddlewareConsumer,
  Module,
  NestModule,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { DataSource, EntityManager, Repository } from 'typeorm';
import {
  AuditLog,
  dataSourceOptions,
  PlatformUser,
  RefreshToken,
  runInTenantSchema,
  TenantContext,
  User,
} from '@iwana/db';
import { TenantStatus } from '@iwana/shared';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PlatformLoginThrottle } from './platform-login-throttle.service';
import { TenantMiddleware } from '../tenant/tenant.middleware';
import { TenantService } from '../tenant/tenant.service';
import { TenantMfaPolicyReadPort } from '../tenant/ports/tenant-mfa-policy-read.port';
import { AuditService } from '../audit/audit.service';
import { PlatformAuditService } from '../audit/platform-audit.service';
import { MailerService } from '../mailer/mailer.service';
import { hashEmail } from '../../common/crypto/hash-email.util';
import type Redis from 'ioredis';
import type { JwtPayload } from './interfaces/jwt-payload.interface';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../packages/database/test/ephemeral-schema';

// otplib@13 arrastra ESM que Jest-CJS no carga; sin MFA no interviene.
jest.mock('otplib', () => ({
  TOTP: jest.fn().mockImplementation(() => ({})),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;

/** Claves de laboratorio (64 hex) — no son secretos. */
const KEYS: Record<string, string> = {
  PII_HASH_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  MFA_ENCRYPTION_KEY: 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
};
const PASSWORD = 'Correcta1!';

describeWithDb('POST /auth/session/close con la empresa suspendida (PostgreSQL real)', () => {
  let dataSource: DataSource;
  let app: INestApplication;
  let authService: AuthService;
  const tenantId = randomUUID();
  const schemaName = ephemeralSchemaName('tenant_authsc_');
  const slug = `auth-close-${tenantId.slice(0, 8)}`;
  const tenant = { id: tenantId, slug, schemaName, status: TenantStatus.ACTIVE };

  const configService = {
    get: (key: string, fallback?: unknown) => KEYS[key] ?? fallback,
    getOrThrow: (key: string) => KEYS[key],
  } as unknown as ConfigService;

  function createAuthService(): AuthService {
    const platformAudit = { log: jest.fn() } as unknown as PlatformAuditService;
    return new AuthService(
      dataSource.getRepository(User),
      {} as Repository<PlatformUser>,
      dataSource.getRepository(RefreshToken),
      { sign: jest.fn().mockReturnValue('test-access-token') } as unknown as JwtService,
      configService,
      dataSource,
      { set: jest.fn().mockResolvedValue('OK') } as unknown as Redis,
      new AuditService(dataSource, platformAudit),
      platformAudit,
      {} as MailerService,
      {
        isMfaRequiredForAll: jest.fn().mockResolvedValue(false),
      } as unknown as TenantMfaPolicyReadPort,
    );
  }

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [AuditLog, RefreshToken, User],
      migrations: [],
      logging: false,
      // Distingue en pg_stat_activity las conexiones de esta suite de las de otra corrida.
      extra: { ...(dataSourceOptions.extra ?? {}), application_name: schemaName },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [tenantId, 'Cierre sintético', slug, schemaName, 'auth-close@example.invalid'],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, slug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    authService = createAuthService();

    @Module({
      controllers: [AuthController],
      providers: [
        TenantMiddleware,
        { provide: PlatformLoginThrottle, useValue: {} },
        { provide: AuthService, useValue: authService },
        // El estado de la empresa lo cambia la prueba; el middleware es el real.
        { provide: TenantService, useValue: { findBySlug: async () => tenant } },
        { provide: JwtService, useValue: { verify: jest.fn() } },
        { provide: ConfigService, useValue: configService },
      ],
    })
    class ProbeModule implements NestModule {
      configure(consumer: MiddlewareConsumer): void {
        consumer.apply(TenantMiddleware).forRoutes('*path');
      }
    }
    const moduleRef = await Test.createTestingModule({ imports: [ProbeModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.use(cookieParser());
    await app.init();
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  const post = (path: string, refreshToken: string) =>
    request(app.getHttpServer())
      .post(`/api/v1/auth/${path}`)
      .set({ 'X-Requested-With': 'XMLHttpRequest', 'X-Tenant-Slug': slug })
      .set('Cookie', [`refreshToken=${refreshToken}`]);

  async function seedUser(): Promise<{ userId: string; login: () => Promise<string> }> {
    const userId = randomUUID();
    const email = `close-${userId.slice(0, 8)}@example.invalid`;
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    await runInTenantSchema(dataSource, schemaName, async (qr) => {
      await qr.query(
        `INSERT INTO users (
           id, email, email_hmac, password_hash, role, status, tenant_id,
           mfa_enabled, mfa_required, is_operational_resource,
           password_reset_required, failed_login_attempts, locked_until,
           email_verified, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, 'ADMIN', 'ACTIVE', $5,
                   false, false, false, false, 0, NULL, false, now(), now())`,
        [
          userId,
          email,
          hashEmail(email, Buffer.from(KEYS['PII_HASH_KEY']!, 'hex')),
          passwordHash,
          tenantId,
        ],
      );
    });
    const login = async () =>
      (await inTenant(() => authService.login({ email, password: PASSWORD }))).refreshToken;
    return { userId, login };
  }

  const inTenant = <T>(operation: () => Promise<T>): Promise<T> =>
    TenantContext.run({ tenantId, schemaName, tenantSlug: slug }, operation);

  const rotate = async (raw: string) =>
    (await inTenant(() => authService.refreshTokens(raw))).refreshToken;

  /** El cierre por identidad, con un access de `userId`. */
  const logout = (userId: string, raw: string) =>
    inTenant(() =>
      authService.logout(
        {
          sub: userId,
          type: 'tenant',
          tenantId,
          schemaName,
          jti: randomUUID(),
          exp: Math.floor(Date.now() / 1000) + 900,
        } as JwtPayload,
        raw,
      ),
    );

  const liveTokens = async (userId: string): Promise<Map<string, number>> => {
    const rows = (await dataSource.query(
      `SELECT family_id, COUNT(*) FILTER (WHERE revoked_at IS NULL)::int AS n
         FROM "${schemaName}".refresh_tokens WHERE user_id = $1
        GROUP BY family_id ORDER BY min(created_at)`,
      [userId],
    )) as Array<{ family_id: string; n: number }>;
    return new Map(rows.map((row) => [row.family_id, row.n]));
  };

  /** Ancla el resultado al crear la promesa: un rechazo nunca queda sin manejar. */
  const settle = (operation: Promise<unknown>): Promise<unknown> =>
    operation.then(
      () => 'ok',
      (error: unknown) => error,
    );

  /** Consulta hasta ver a otra conexión de la suite esperando un bloqueo de PostgreSQL. */
  async function untilBlocked(): Promise<void> {
    for (let attempt = 0; attempt < 5_000; attempt += 1) {
      const [row] = (await dataSource.query(
        `SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE application_name = $1 AND wait_event_type = 'Lock'`,
        [schemaName],
      )) as Array<{ n: number }>;
      if (row!.n > 0) return;
    }
    throw new Error('la segunda operación nunca esperó el bloqueo');
  }

  /**
   * Detiene `first` justo después de su escritura, con la transacción abierta, lanza `second` y
   * espera a verla bloqueada antes de dejar confirmar a `first`.
   */
  async function race(
    method: 'save' | 'update',
    first: () => Promise<unknown>,
    second: () => Promise<unknown>,
  ): Promise<[unknown, unknown]> {
    const original = EntityManager.prototype[method] as (...args: unknown[]) => Promise<unknown>;
    let pending: Promise<unknown> | undefined;
    const spy = jest.spyOn(EntityManager.prototype, method) as unknown as jest.SpyInstance;
    spy.mockImplementation(async function (this: EntityManager, ...args: unknown[]) {
      const result = await original.apply(this, args);
      if (!pending && args[0] === RefreshToken) {
        pending = settle(second());
        await untilBlocked();
      }
      return result;
    });
    try {
      const firstOutcome = await settle(first());
      return [firstOutcome, await pending];
    } finally {
      spy.mockRestore();
    }
  }

  describe.each([
    ['logout', (userId: string, raw: string) => logout(userId, raw)],
    [
      'session/close',
      (_userId: string, raw: string) => inTenant(() => authService.closeTenantSession(raw)),
    ],
  ])('%s frente a una renovación simultánea', (_name, close) => {
    async function twoSessions() {
      const { userId, login } = await seedUser();
      const raw = await login();
      await login();
      return { userId, raw };
    }

    it('si la renovación llega primero, también revoca a su sucesor', async () => {
      const { userId, raw } = await twoSessions();

      const outcomes = await race(
        'save',
        () => rotate(raw),
        () => close(userId, raw),
      );

      expect(outcomes).toEqual(['ok', 'ok']);
      expect([...(await liveTokens(userId)).values()]).toEqual([0, 1]);
    });

    it('si el cierre llega primero, la renovación no obtiene sucesor', async () => {
      const { userId, raw } = await twoSessions();

      const outcomes = await race(
        'update',
        () => close(userId, raw),
        () => rotate(raw),
      );

      expect(outcomes).toEqual(['ok', expect.any(UnauthorizedException)]);
      expect([...(await liveTokens(userId)).values()]).toEqual([0, 1]);
    });
  });

  it('logout con un token ya rotado revoca a su sucesor sin pisar el motivo anterior', async () => {
    const { userId, login } = await seedUser();
    const raw = await login();
    await rotate(raw);

    await logout(userId, raw);

    const rows = (await dataSource.query(
      `SELECT revoke_reason FROM "${schemaName}".refresh_tokens
        WHERE user_id = $1 ORDER BY created_at`,
      [userId],
    )) as Array<{ revoke_reason: string }>;
    expect(rows.map((row) => row.revoke_reason)).toEqual(['ROTATION', 'LOGOUT']);
  });

  it('logout con la cookie de otra persona de la empresa cierra esa sesión, no las propias', async () => {
    const actor = await seedUser();
    const owner = await seedUser();
    await actor.login();
    const foreign = await owner.login();

    await logout(actor.userId, foreign);
    await logout(actor.userId, 'token-desconocido');

    expect([...(await liveTokens(actor.userId)).values()]).toEqual([1]);
    expect([...(await liveTokens(owner.userId)).values()]).toEqual([0]);
  });

  it('session/close con la cookie vencida responde 204 y revoca su familia', async () => {
    const { userId, login } = await seedUser();
    const raw = await login();
    await dataSource.query(
      `UPDATE "${schemaName}".refresh_tokens SET expires_at = now() - interval '1 day'
        WHERE user_id = $1`,
      [userId],
    );

    await post('session/close', raw).expect(204);

    expect([...(await liveTokens(userId)).values()]).toEqual([0]);
  });

  it('cierra solo esa sesión y la cookie copiada ya no renueva al reactivar', async () => {
    const { userId, login } = await seedUser();
    const closed = await login();
    const other = await login();

    tenant.status = TenantStatus.SUSPENDED;
    await post('refresh', closed).expect(403);
    await post('session/close', closed).expect(204);
    await post('session/close', closed).expect(204);

    tenant.status = TenantStatus.ACTIVE;
    await post('refresh', closed).expect(401);
    await post('refresh', other).expect(200);

    const rows = (await dataSource.query(
      `SELECT COUNT(*)::int AS n FROM "${schemaName}".audit_logs
        WHERE entity_id = $1 AND action = 'LOGOUT'`,
      [userId],
    )) as Array<{ n: number }>;
    expect(rows[0]?.n).toBe(1);
  });
});
