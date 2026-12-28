/**
 * Cierre de sesión del portal con la empresa suspendida, contra PostgreSQL real: se cierra, se
 * reactiva la empresa y la cookie copiada ya no renueva.
 *
 *   DB_NAME=test pnpm --filter @iwana/api exec jest --config jest.integration.config.js \
 *     --runTestsByPath src/modules/auth/auth-session-close.postgres.integration.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { INestApplication, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { DataSource, Repository } from 'typeorm';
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
      {} as Redis,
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

  it('cierra solo esa sesión y la cookie copiada ya no renueva al reactivar', async () => {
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
    const login = () =>
      TenantContext.run({ tenantId, schemaName, tenantSlug: slug }, () =>
        authService.login({ email, password: PASSWORD }),
      );
    const closed = (await login()).refreshToken;
    const other = (await login()).refreshToken;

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
