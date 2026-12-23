/**
 * Política de empresa «MFA obligatorio para todos» contra PostgreSQL real (SEC-01, SEC-02, SEC-05;
 * HLD-MOD02-ARQUITECTURA DA-MOD02-03). La política se lee de `public.tenants.settings` con el
 * adaptador real; Redis es un doble en memoria.
 *
 * Requiere PostgreSQL alcanzable + IWANA_DB_INTEGRATION_AVAILABLE=true:
 *   pnpm --filter @iwana/api exec jest --config jest.integration.config.js \
 *     --runTestsByPath src/modules/auth/auth-mfa-tenant-policy.postgres.integration.spec.ts --runInBand
 *
 * SEGURIDAD: correos sintéticos y claves de laboratorio; sin PII ni secretos en logs.
 */
import { randomUUID } from 'node:crypto';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  dataSourceOptions,
  PlatformUser,
  RefreshToken,
  runInTenantSchema,
  Tenant,
  TenantContext,
  User,
} from '@iwana/db';
import { AuditAction, UserRole, UserStatus } from '@iwana/shared';
import type Redis from 'ioredis';
import { SessionEndedException } from './auth-errors';
import { AuthService } from './auth.service';
import type { JwtPayload } from './interfaces/jwt-payload.interface';
import { sessionRevokedAfterKey } from './session-revocation';
import { AuditService } from '../audit/audit.service';
import { PlatformAuditService } from '../audit/platform-audit.service';
import { MailerService } from '../mailer/mailer.service';
import { TenantMfaPolicyReadAdapter } from '../tenant/ports/tenant-mfa-policy-read.adapter';
import { UsersService } from '../users/users.service';
import { hashEmail } from '../../common/crypto/hash-email.util';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../packages/database/test/ephemeral-schema';

// otplib@13 arrastra @scure/base (ESM-only) que Jest-CJS no puede cargar. Mock solo de carga:
// ningún caso verifica un código TOTP.
jest.mock('otplib', () => ({
  TOTP: jest.fn().mockImplementation(() => ({
    generateSecret: () => 'SECRETOPENDIENTE',
    verify: jest.fn().mockResolvedValue({ valid: false }),
    toURI: () => 'otpauth://totp/prueba',
  })),
  NobleCryptoPlugin: jest.fn(),
  ScureBase32Plugin: jest.fn(),
}));

const describeWithDb =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' ? describe : describe.skip;

/** Claves de laboratorio (64 hex, entropía no nula) — no son secretos. */
const PII_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const MFA_KEY = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
const PASSWORD = 'Correcta12!';

describeWithDb('Política MFA de empresa (PostgreSQL real)', () => {
  let dataSource: DataSource;
  let auth: AuthService;
  let users: UsersService;
  const redisValues = new Map<string, string>();
  const redis = {
    get: async (key: string) => redisValues.get(key) ?? null,
    set: async (key: string, value: string) => (redisValues.set(key, value), 'OK'),
    exists: async (key: string) => (redisValues.has(key) ? 1 : 0),
    del: async (key: string) => (redisValues.delete(key) ? 1 : 0),
    sadd: async () => 1,
    smembers: async () => [],
    expire: async () => 1,
  };
  const tenantId = randomUUID();
  const schemaName = ephemeralSchemaName('tenant_authmfa_');
  const context = { tenantId, schemaName, tenantSlug: 'auth-mfa-policy-test' };
  const inTenant = <T>(operation: () => Promise<T>): Promise<T> =>
    TenantContext.run(context, operation);
  const qSchema = (): string => `"${schemaName}"`;
  const emailOf = (id: string): string => `mfa-policy-${id}@example.invalid`;

  const config = {
    get: (key: string, fallback?: unknown) =>
      ({ PII_HASH_KEY: PII_KEY, MFA_ENCRYPTION_KEY: MFA_KEY, PII_ENCRYPTION_KEY: MFA_KEY })[key] ??
      fallback,
    getOrThrow: (key: string) => (key === 'PII_HASH_KEY' ? PII_KEY : MFA_KEY),
  } as unknown as ConfigService;

  async function setPolicy(mfaRequiredAll: boolean): Promise<void> {
    await dataSource.query(
      `UPDATE public.tenants
          SET settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object(
                'features',
                coalesce(settings -> 'features', '{}'::jsonb)
                  || jsonb_build_object('mfa_required_all', $2::boolean))
        WHERE id = $1`,
      [tenantId, mfaRequiredAll],
    );
  }

  async function seedUser(columns: Record<string, unknown> = {}): Promise<string> {
    const id = randomUUID();
    const row: Record<string, unknown> = {
      id,
      email: emailOf(id),
      email_hmac: hashEmail(emailOf(id), Buffer.from(PII_KEY, 'hex')),
      password_hash: await bcrypt.hash(PASSWORD, 4),
      role: UserRole.NOC,
      status: UserStatus.ACTIVE,
      tenant_id: tenantId,
      mfa_enabled: false,
      mfa_required: false,
      is_operational_resource: false,
      password_reset_required: false,
      failed_login_attempts: 0,
      email_verified: true,
      ...columns,
    };
    const names = Object.keys(row);
    await runInTenantSchema(dataSource, schemaName, async (qr) => {
      await qr.query(
        `INSERT INTO users (${names.join(', ')}) VALUES (${names.map((_, n) => `$${n + 1}`).join(', ')})`,
        Object.values(row),
      );
    });
    return id;
  }

  const login = (id: string) =>
    inTenant(() => auth.login({ email: emailOf(id), password: PASSWORD }));

  const encryptedSecret = (): string =>
    (auth as unknown as { encryptSecret: (value: string) => string }).encryptSecret('SECRETO');

  async function refreshRows(id: string): Promise<Array<{ revoke_reason: string | null }>> {
    return (await dataSource.query(
      `SELECT revoke_reason FROM ${qSchema()}.refresh_tokens WHERE user_id = $1`,
      [id],
    )) as Array<{ revoke_reason: string | null }>;
  }

  function actorOf(id: string): JwtPayload {
    return {
      sub: id,
      email: 'integration-hash',
      role: UserRole.NOC,
      tenantId,
      schemaName,
      jti: randomUUID(),
      type: 'tenant',
      exp: Math.floor(Date.now() / 1000) + 900,
    };
  }

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [AuditLog, PlatformUser, RefreshToken, Tenant, User],
      migrations: [],
      logging: false,
      extra: { ...(dataSourceOptions.extra ?? {}), max: 10, min: 1 },
    });
    await dataSource.initialize();
    // La migración 092 exige un tenant canónico en public.tenants para su esquema.
    const slug = `auth-mfa-policy-${tenantId.slice(0, 8)}`;
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [tenantId, 'Auth política MFA sintético', slug, schemaName, 'mfa-policy@example.invalid'],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, slug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    const platformAudit = {
      log: jest.fn().mockResolvedValue(undefined),
      logWithin: jest.fn().mockResolvedValue(undefined),
    } as unknown as PlatformAuditService;
    const audit = new AuditService(dataSource, platformAudit);
    const jwt = {
      sign: jest.fn().mockReturnValue('token-sintetico'),
      verify: () => ({ jti: randomUUID(), exp: 0 }),
    } as unknown as JwtService;
    auth = new AuthService(
      dataSource.getRepository(User),
      dataSource.getRepository(PlatformUser),
      dataSource.getRepository(RefreshToken),
      jwt,
      config,
      dataSource,
      redis as unknown as Redis,
      audit,
      platformAudit,
      { sendMail: jest.fn().mockResolvedValue(undefined) } as unknown as MailerService,
      new TenantMfaPolicyReadAdapter(dataSource.getRepository(Tenant)),
    );
    const unused = {} as never;
    users = new UsersService(
      dataSource,
      audit,
      platformAudit,
      { getPrincipalAdminUserId: async () => null } as never,
      { enqueueUserUpsert: async () => undefined } as never,
      unused,
      { sendMail: async () => undefined } as never,
      config,
      redis as unknown as Redis,
      unused,
      unused,
    );
  }, 180_000);

  beforeEach(async () => {
    redisValues.clear();
    await setPolicy(false);
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS ${qSchema()} CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  it('política activa y usuario sin MFA → token limitado mfaSetupRequired, sin refresh', async () => {
    const id = await seedUser();
    await setPolicy(true);

    const response = await login(id);

    expect(response).toMatchObject({ mfaSetupRequired: true, refreshToken: '' });
    expect(response.accessToken).not.toBe('');
    expect(await refreshRows(id)).toHaveLength(0);
  });

  it('sin la política, el mismo usuario entra con sesión completa (línea base)', async () => {
    const id = await seedUser();

    const response = await login(id);

    expect(response.mfaSetupRequired).toBeUndefined();
    expect(response.refreshToken).not.toBe('');
  });

  it('política activa y usuario con MFA → reto TOTP', async () => {
    const id = await seedUser({ mfa_enabled: true, mfa_secret: encryptedSecret() });
    await setPolicy(true);

    const response = await login(id);

    expect(response).toMatchObject({ mfaRequired: true, accessToken: '', refreshToken: '' });
    expect(response.mfaSetupRequired).toBeUndefined();
  });

  it('disableMfa con la política activa → 409 y el MFA sigue activo', async () => {
    const id = await seedUser({ mfa_enabled: true, mfa_secret: encryptedSecret() });
    await setPolicy(true);

    await expect(
      inTenant(() => auth.disableMfa(actorOf(id), { password: PASSWORD, totpCode: '123456' })),
    ).rejects.toBeInstanceOf(ConflictException);

    const [row] = (await dataSource.query(
      `SELECT mfa_enabled FROM ${qSchema()}.users WHERE id = $1`,
      [id],
    )) as Array<{ mfa_enabled: boolean }>;
    expect(row!.mfa_enabled).toBe(true);
  });

  it('disableMfa con MFA exigido a la cuenta → 409', async () => {
    const id = await seedUser({
      mfa_enabled: true,
      mfa_required: true,
      mfa_secret: encryptedSecret(),
    });

    await expect(
      inTenant(() => auth.disableMfa(actorOf(id), { password: PASSWORD, totpCode: '123456' })),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('refresh de una sesión sin MFA tras activar la política → se corta la familia', async () => {
    const id = await seedUser();
    const opened = await login(id);
    expect(opened.refreshToken).not.toBe('');

    await setPolicy(true);

    await expect(inTenant(() => auth.refreshTokens(opened.refreshToken))).rejects.toBeInstanceOf(
      SessionEndedException,
    );
    expect(await refreshRows(id)).toEqual([{ revoke_reason: 'MFA_REQUIRED' }]);
    // El siguiente ingreso lleva a la inscripción.
    await expect(login(id)).resolves.toMatchObject({ mfaSetupRequired: true });
  });

  it('refresh con MFA configurado sigue rotando con la política activa', async () => {
    const id = await seedUser({ mfa_enabled: true, mfa_secret: encryptedSecret() });
    // Sesión abierta antes de activar la política (el login con TOTP no es objeto de esta prueba).
    const internals = auth as unknown as {
      openSession: (surface: 'tenant') => unknown;
      createRefreshToken: (manager: unknown, userId: string, window: unknown) => Promise<string>;
    };
    const raw = await runInTenantSchema(dataSource, schemaName, (qr) =>
      internals.createRefreshToken(qr.manager, id, internals.openSession('tenant')),
    );
    await setPolicy(true);

    const rotated = await inTenant(() => auth.refreshTokens(raw));

    expect(rotated.refreshToken).not.toBe('');
  });

  it('exigir MFA a un usuario sin MFA revoca sus sesiones y queda auditado', async () => {
    const id = await seedUser();
    const opened = await login(id);
    const actorId = randomUUID();

    await inTenant(() => users.update(id, { mfaRequired: true }, actorId, UserRole.ADMIN));

    expect(await refreshRows(id)).toEqual([{ revoke_reason: 'ADMIN' }]);
    expect(redisValues.has(sessionRevokedAfterKey(tenantId, id))).toBe(true);
    await expect(inTenant(() => auth.refreshTokens(opened.refreshToken))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    const [audit] = (await dataSource.query(
      `SELECT old_value, new_value FROM ${qSchema()}.audit_logs
        WHERE entity_id = $1 AND action = $2 AND entity_type = 'User'`,
      [id, AuditAction.UPDATE],
    )) as Array<{ old_value: Record<string, unknown>; new_value: Record<string, unknown> }>;
    expect(audit!.old_value).toMatchObject({ mfaRequired: false });
    expect(audit!.new_value).toMatchObject({ mfaRequired: true });
  });
});
