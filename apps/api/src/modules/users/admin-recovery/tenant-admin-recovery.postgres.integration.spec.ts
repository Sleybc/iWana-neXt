/**
 * ADR-120 ola 7 (D-7, SEC-3) contra PostgreSQL real, sobre un schema efímero con toda la cadena
 * de migraciones tenant: estado final de la cuenta recuperada (SR7-06), rastro del motivo sin la
 * clave temporal, concurrencia de recuperaciones y del último ADMIN (SR7-10).
 *
 * Dobles: Redis en memoria, TOTP del operador, correo y búsqueda. Sin PII: correos `.test`.
 */
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { DataSource, type EntityManager, type QueryRunner } from 'typeorm';
import { dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import { UserRole, UserStatus } from '@iwana/shared';
import type { Redis } from 'ioredis';
import { hashEmail } from '../../../common/crypto/hash-email.util';
import { AuditService } from '../../audit/audit.service';
import { PlatformAuditService } from '../../audit/platform-audit.service';
import { AccessControlService } from '../../access-control/access-control.service';
import { AccessEscalationService } from '../../access-control/services/access-escalation.service';
import { AccessGovernanceService } from '../../access-control/services/access-governance.service';
import { EffectivePermissionsService } from '../../access-control/services/effective-permissions.service';
import { revokeUserSessionsWithin, sessionRevokedAfterKey } from '../../auth/session-revocation';
import { UsersService } from '../users.service';
import { TenantAdminRecoveryService } from './tenant-admin-recovery.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';

// otplib (ESM) no se transforma en Jest; el servicio solo usa assertPlatformOperatorTotp.
jest.mock('../../auth/auth.service', () => ({ AuthService: class AuthService {} }));

const describeWithDb =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' ? describe : describe.skip;

const PII_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const ENC_KEY = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
const REASON = 'Cierre de la cuenta del administrador por pérdida del dispositivo';

class MemoryRedis {
  readonly values = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }
  async set(key: string, value: string, ...options: unknown[]): Promise<'OK' | null> {
    if (options.includes('NX') && this.values.has(key)) return null;
    this.values.set(key, value);
    return 'OK';
  }
  async del(...keys: string[]): Promise<number> {
    return keys.filter((key) => this.values.delete(key)).length;
  }
  /** Emula el script Lua del tope de intentos (INCR y EXPIRE en una sola llamada). */
  async eval(_script: string, _keys: number, key: string): Promise<number> {
    const next = Number(this.values.get(key) ?? '0') + 1;
    this.values.set(key, String(next));
    return next;
  }
}

describeWithDb('ADR-120 ola 7 — recuperación del administrador (PostgreSQL real)', () => {
  const previousHashKey = process.env['PII_HASH_KEY'];
  let dataSource: DataSource;
  let recovery: TenantAdminRecoveryService;
  let users: UsersService;
  const redis = new MemoryRedis();
  const platformAuditLogWithin = jest.fn().mockResolvedValue(undefined);
  const tenantId = randomUUID();
  const schemaName = ephemeralSchemaName('tenant_adr120o7_');
  const tenantSlug = `adr120o7-${tenantId.slice(0, 8)}`;
  const context = { tenantId, schemaName, tenantSlug };
  const operatorId = randomUUID();
  const sql = <T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> =>
    runInTenantSchema(dataSource, schemaName, async (qr) => (await qr.query(text, params)) as T[]);
  const within = <T>(fn: (qr: QueryRunner) => Promise<T>): Promise<T> =>
    runInTenantSchema(dataSource, schemaName, fn);
  let rateSeq = 0;
  let failPrincipalWrite = false;
  const recover = (
    dto: {
      reason?: string;
      adminEmail?: string;
      action?: 'RECOVER' | 'SUSPEND' | 'DEMOTE';
      targetUserId?: string;
      targetCategory?: UserRole;
    } = {},
  ) =>
    recovery.recover({
      tenantId,
      // Un operador distinto por llamada: el tope de 3 intentos tiene su propia prueba unitaria.
      actorId: `${operatorId.slice(0, 30)}${String(rateSeq++).padStart(6, '0')}`,
      dto: { reason: REASON, totpCode: '123456', ...dto },
      idempotencyKey: randomUUID(),
      ipAddress: '10.0.0.1',
      userAgent: null,
    });

  const config = {
    get: (key: string, fallback?: unknown) =>
      ({ PII_HASH_KEY: PII_KEY, MFA_ENCRYPTION_KEY: ENC_KEY, PII_ENCRYPTION_KEY: ENC_KEY })[key] ??
      fallback,
    getOrThrow: (key: string) => (key === 'PII_HASH_KEY' ? PII_KEY : ENC_KEY),
  } as unknown as ConfigService;

  async function insertUser(role: UserRole, status: UserStatus): Promise<string> {
    const id = randomUUID();
    const email = `${role.toLowerCase()}-${id}@example.test`;
    const row: Record<string, unknown> = {
      id,
      email,
      email_hmac: hashEmail(email, Buffer.from(PII_KEY, 'hex')),
      password_hash: await bcrypt.hash('Laboratorio123!', 4),
      role,
      status,
      tenant_id: tenantId,
      mfa_enabled: true,
      mfa_required: false,
      is_operational_resource: false,
      password_reset_required: false,
      failed_login_attempts: 4,
      email_verified: true,
    };
    const names = Object.keys(row);
    await sql(
      `INSERT INTO users (${names.join(', ')}) VALUES (${names.map((_, n) => `$${n + 1}`).join(', ')})`,
      Object.values(row),
    );
    return id;
  }

  // El principal vive en `public.tenants`: la recuperación lo lee en su transacción.
  const setPrincipal = async (userId: string | null): Promise<void> => {
    await dataSource.query('UPDATE public.tenants SET principal_admin_user_id = $1 WHERE id = $2', [
      userId,
      tenantId,
    ]);
  };
  const readPrincipal = async (): Promise<string | null> => {
    const rows: Array<{ principal_admin_user_id: string | null }> = await dataSource.query(
      'SELECT principal_admin_user_id FROM public.tenants WHERE id = $1',
      [tenantId],
    );
    return rows[0]?.principal_admin_user_id ?? null;
  };

  const resetAdmins = async (): Promise<void> => {
    await sql(`DELETE FROM refresh_tokens`);
    await sql(`DELETE FROM user_access_profiles`);
    await sql(`DELETE FROM users`);
    await setPrincipal(null);
  };

  beforeAll(async () => {
    process.env['PII_HASH_KEY'] = PII_KEY;
    dataSource = new DataSource({ ...dataSourceOptions, migrations: [], logging: false });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [tenantId, 'ADR-120 ola 7 sintético', tenantSlug, schemaName, 'adr120o7@example.invalid'],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    const platformAudit = {
      log: jest.fn().mockResolvedValue(undefined),
      logWithin: platformAuditLogWithin,
    } as unknown as PlatformAuditService;
    const audit = new AuditService(dataSource, platformAudit);
    const effective = new EffectivePermissionsService(dataSource, redis as unknown as Redis);
    const accessControl = new AccessControlService(
      dataSource,
      audit,
      new AccessGovernanceService(),
      effective,
      new AccessEscalationService(effective),
    );
    const tenants = {
      findOne: async () => ({ id: tenantId, schemaName, slug: tenantSlug }),
      findById: async () => ({ id: tenantId, schemaName, slug: tenantSlug }),
      getPrincipalAdminUserId: readPrincipal,
      setPrincipalAdminUserId: async (_id: string, userId: string) => {
        if (failPrincipalWrite) throw new Error('fallo sintético de la designación');
        await setPrincipal(userId);
      },
    } as never;
    const search = {
      enqueueUserUpsert: async () => undefined,
      enqueueUserDelete: async () => undefined,
    } as never;
    const mailer = { sendMail: jest.fn().mockResolvedValue(undefined) } as never;
    recovery = new TenantAdminRecoveryService(
      dataSource,
      redis as unknown as Redis,
      tenants,
      {
        assertPlatformOperatorTotp: async () => undefined,
        // AuthService está mockeado (otplib ESM): misma vía que el método real (refresh tokens y
        // marca revoked-after) con el manager de la transacción de la recuperación.
        revokeUserRefreshTokensWithin: (
          manager: EntityManager,
          userId: string,
          reason: 'ADMIN' | 'PASSWORD_CHANGE',
          tenant: string,
        ) =>
          revokeUserSessionsWithin(manager, redis as unknown as Redis, {
            tenantId: tenant,
            userId,
            reason,
            accessTokenTtlSeconds: 900,
          }),
      } as never,
      accessControl,
      effective,
      audit,
      platformAudit,
      mailer,
      search,
    );
    users = new UsersService(
      dataSource,
      audit,
      platformAudit,
      tenants,
      search,
      effective,
      mailer,
      config,
      redis as unknown as Redis,
      {} as never,
      accessControl,
    );
  }, 300_000);

  afterAll(async () => {
    if (previousHashKey === undefined) delete process.env['PII_HASH_KEY'];
    else process.env['PII_HASH_KEY'] = previousHashKey;
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  beforeEach(async () => {
    await resetAdmins();
    platformAuditLogWithin.mockClear();
    redis.values.clear();
    failPrincipalWrite = false;
  });

  it('SR7-06: reactiva al principal con la cuenta en su estado final y sin dejar la clave en rastro alguno', async () => {
    const id = await insertUser(UserRole.ADMIN, UserStatus.INACTIVE);
    await setPrincipal(id);
    await sql(
      `UPDATE users SET locked_until = now() + interval '1 hour', mfa_secret = 'cifrado-sintetico' WHERE id = $1`,
      [id],
    );
    await sql(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, family_id)
       VALUES ($1, $2, now() + interval '7 day', $3)`,
      [id, `hash-${randomUUID()}`, randomUUID()],
    );

    const result = await recover();

    expect(result.outcome).toBe('REACTIVATED');
    const row =
      (await sql<Record<string, unknown>>(`SELECT * FROM users WHERE id = $1`, [id]))[0] ?? {};
    expect(row).toMatchObject({
      status: 'ACTIVE',
      password_reset_required: true,
      mfa_enabled: false,
      mfa_secret: null,
      mfa_required: true,
      failed_login_attempts: 0,
      locked_until: null,
    });
    const expires = new Date(row['password_reset_expires_at'] as string).getTime();
    expect(Math.abs(expires - Date.now() - 24 * 3600 * 1000)).toBeLessThan(60_000);
    await expect(
      bcrypt.compare(result.temporaryPassword as string, row['password_hash'] as string),
    ).resolves.toBe(true);
    const live = await sql(
      `SELECT 1 FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL`,
      [id],
    );
    expect(live).toHaveLength(0);

    // El motivo está en ambas auditorías; la clave, en ninguna parte persistida ni en Redis.
    const tenantAudit = JSON.stringify(
      await sql(`SELECT * FROM audit_logs WHERE entity_type = 'TenantAdminRecovery'`),
    );
    expect(tenantAudit).toContain(REASON);
    expect(tenantAudit).not.toContain(result.temporaryPassword);
    const platformCalls = JSON.stringify(platformAuditLogWithin.mock.calls.map(([entry]) => entry));
    expect(platformCalls).toContain(REASON);
    expect(platformCalls).not.toContain(result.temporaryPassword);
    expect(JSON.stringify([...redis.values])).not.toContain(result.temporaryPassword);
    expect(JSON.stringify([...redis.values])).not.toContain(REASON);
  });

  it('sin ADMIN crea uno principal con su plantilla y el correo del operador', async () => {
    await insertUser(UserRole.SUPPORT, UserStatus.ACTIVE);
    const adminEmail = `nuevo-${randomUUID()}@example.test`;

    const result = await recover({ adminEmail });

    expect(result).toMatchObject({ outcome: 'CREATED', adminEmail });
    const admins = await sql<{ id: string; mfa_required: boolean }>(
      `SELECT id, mfa_required FROM users WHERE role = 'ADMIN'`,
    );
    expect(admins).toHaveLength(1);
    expect(admins[0]?.mfa_required).toBe(true);
    expect(await readPrincipal()).toBe(admins[0]?.id);
    const profiles = await sql(`SELECT 1 FROM user_access_profiles WHERE user_id = $1`, [
      admins[0]?.id,
    ]);
    expect(profiles.length).toBeGreaterThan(0);
  });

  it('concurrencia: dos recuperaciones sobre una empresa sin ADMIN crean un solo ADMIN', async () => {
    const settled = await Promise.allSettled([
      recover({ adminEmail: `uno-${randomUUID()}@example.test` }),
      recover({ adminEmail: `dos-${randomUUID()}@example.test` }),
    ]);

    // El bloqueo las serializa: la segunda ve al ADMIN de la primera y, según llegue antes o
    // después de la designación del principal, lo reactiva o responde 409; nunca crea otro.
    const fulfilled = settled.filter(
      (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof recover>>> =>
        r.status === 'fulfilled',
    );
    expect(fulfilled.filter((r) => r.value.outcome === 'CREATED')).toHaveLength(1);
    for (const r of settled) {
      if (r.status === 'rejected') expect(r.reason).toMatchObject({ status: 409 });
    }
    const admins = await sql(`SELECT 1 FROM users WHERE role = 'ADMIN'`);
    expect(admins).toHaveLength(1);
  });

  it('SR7-10: dos desactivaciones simultáneas de los dos únicos ADMIN dejan uno activo y un 409', async () => {
    const a = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
    const b = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
    const deactivate = (id: string) =>
      TenantContext.run(context, () =>
        users.update(
          id,
          { status: UserStatus.INACTIVE },
          id,
          UserRole.ADMIN,
          randomUUID(),
          'tenant',
        ),
      );

    const settled = await Promise.allSettled([deactivate(a), deactivate(b)]);

    expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = settled.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rejected[0]?.reason).toMatchObject({ status: 409 });
    const active = await within((qr) =>
      qr.query(`SELECT 1 FROM users WHERE role = 'ADMIN' AND status = 'ACTIVE'`),
    );
    expect(active).toHaveLength(1);
  });

  it('SR7-10: DELETE del último ADMIN responde 409 para el propio administrador y para la plataforma', async () => {
    const only = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
    const other = await insertUser(UserRole.SUPPORT, UserStatus.ACTIVE);

    await expect(
      TenantContext.run(context, () => users.remove(only, other, UserRole.SUPPORT, 'tenant')),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      TenantContext.run(context, () => users.remove(only, operatorId, 'SYSTEM_ADMIN', 'platform')),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      await sql(`SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NULL`, [only]),
    ).toHaveLength(1);
  });
  it('SEC7A1-01: suspender, cambiar categoría o borrar con UsersService escribe la marca; editar el perfil no', async () => {
    const principal = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
    await setPrincipal(principal);
    const a = await insertUser(UserRole.SUPPORT, UserStatus.ACTIVE);
    const b = await insertUser(UserRole.SUPPORT, UserStatus.ACTIVE);
    const c = await insertUser(UserRole.SUPPORT, UserStatus.ACTIVE);
    const edit = (id: string, dto: Parameters<UsersService['update']>[1]) =>
      TenantContext.run(context, () =>
        users.update(id, dto, principal, UserRole.ADMIN, undefined, 'tenant'),
      );

    await edit(a, { firstName: 'Ana' });
    expect(redis.values.has(sessionRevokedAfterKey(tenantId, a))).toBe(false);

    await edit(a, { status: UserStatus.INACTIVE });
    await edit(b, { role: UserRole.NOC });
    await TenantContext.run(context, () => users.remove(c, principal, UserRole.ADMIN, 'tenant'));

    for (const id of [a, b, c]) {
      const mark = redis.values.get(sessionRevokedAfterKey(tenantId, id));
      expect(Math.abs(Number(mark) - Date.now())).toBeLessThan(60_000);
    }
  });

  it('B-30: si la designación falla tras crear al ADMIN, repetir con el mismo correo la completa', async () => {
    await insertUser(UserRole.SUPPORT, UserStatus.ACTIVE);
    const adminEmail = `reintento-${randomUUID()}@example.test`;
    failPrincipalWrite = true;

    const first = await recover({ adminEmail });

    expect(first.outcome).toBe('CREATED');
    expect(await readPrincipal()).toBeNull();
    failPrincipalWrite = false;

    const retry = await recover({ adminEmail });

    expect(retry).toMatchObject({ outcome: 'REACTIVATED', adminEmail });
    await expect(
      bcrypt.compare(
        retry.temporaryPassword as string,
        (
          await sql<{ password_hash: string }>(
            `SELECT password_hash FROM users WHERE role = 'ADMIN'`,
          )
        )[0]!.password_hash,
      ),
    ).resolves.toBe(true);
    const admins = await sql<{ id: string }>(`SELECT id FROM users WHERE role = 'ADMIN'`);
    expect(admins).toHaveLength(1);
    expect(await readPrincipal()).toBe(admins[0]?.id);
    const audits = await sql<{ new_value: { outcome: string; designatePrincipal?: boolean } }>(
      `SELECT new_value FROM audit_logs
       WHERE entity_type = 'TenantAdminRecovery' AND entity_id = $1 ORDER BY created_at`,
      [admins[0]?.id],
    );
    expect(audits.map((a) => a.new_value.outcome)).toEqual(['CREATED', 'REACTIVATED']);
    expect(audits[0]?.new_value.designatePrincipal).toBe(false);
    expect(audits[1]?.new_value.designatePrincipal).toBe(true);
  });

  it('B-30: sin la creación pendiente (el ADMIN ya ingresó o el correo es otro) sigue el 409', async () => {
    const existing = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
    await sql(
      `UPDATE users SET password_reset_required = true, last_login_at = now() WHERE id = $1`,
      [existing],
    );
    const [row] = await sql<{ email: string }>(`SELECT email FROM users WHERE id = $1`, [existing]);

    await expect(recover({ adminEmail: row!.email })).rejects.toMatchObject({ status: 409 });
    await expect(
      recover({ adminEmail: `otro-${randomUUID()}@example.test` }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await readPrincipal()).toBeNull();
  });

  it('SECD1-02/03: con otro ADMIN activo que ya ingresó, el pendiente con ese correo no se retoma (409)', async () => {
    const loggedIn = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
    await sql(`UPDATE users SET last_login_at = now() WHERE id = $1`, [loggedIn]);
    const pending = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
    await sql(`UPDATE users SET password_reset_required = true WHERE id = $1`, [pending]);
    const [row] = await sql<{ email: string }>(`SELECT email FROM users WHERE id = $1`, [pending]);

    await expect(recover({ adminEmail: row!.email })).rejects.toMatchObject({
      status: 409,
      response: { code: 'TENANT_ADMIN_RECOVERY_NOT_APPLICABLE' },
    });
    expect(await readPrincipal()).toBeNull();
  });

  it('SEC7A1-03: transferir el principal y desactivar al sucesor a la vez no dejan un principal inactivo', async () => {
    const principal = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
    await setPrincipal(principal);
    const successor = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
    await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);

    const settled = await Promise.allSettled([
      TenantContext.run(context, () => users.transferPrincipalAdmin(successor, principal)),
      TenantContext.run(context, () =>
        users.update(
          successor,
          { status: UserStatus.INACTIVE },
          successor,
          UserRole.ADMIN,
          undefined,
          'tenant',
        ),
      ),
    ]);

    expect(settled.filter((r) => r.status === 'rejected').length).toBeLessThanOrEqual(1);
    const [row] = await sql<{ status: string }>(`SELECT status FROM users WHERE id = $1`, [
      successor,
    ]);
    if ((await readPrincipal()) === successor) expect(row?.status).toBe('ACTIVE');
  });

  describe('contención de un ADMIN comprometido (D-7.4bis, A1)', () => {
    const seedSession = (userId: string) =>
      sql(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, family_id)
         VALUES ($1, $2, now() + interval '7 day', $3)`,
        [userId, `hash-${randomUUID()}`, randomUUID()],
      );
    const liveSessions = (userId: string) =>
      sql(`SELECT 1 FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);

    it('SUSPEND: desactiva al ADMIN no principal, revoca sus sesiones y deja la auditoría de plataforma', async () => {
      const principal = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
      await setPrincipal(principal);
      const target = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
      await seedSession(target);

      const result = await recover({ action: 'SUSPEND', targetUserId: target });

      expect(result.outcome).toBe('SUSPENDED');
      expect(result.temporaryPassword).toBeUndefined();
      const [row] = await sql<{ status: string }>(`SELECT status FROM users WHERE id = $1`, [
        target,
      ]);
      expect(row?.status).toBe('INACTIVE');
      expect(await liveSessions(target)).toHaveLength(0);
      // SEC7A1-01: el access token en curso también deja de valer.
      expect(redis.values.has(sessionRevokedAfterKey(tenantId, target))).toBe(true);
      expect(platformAuditLogWithin.mock.calls[0]![0]).toMatchObject({
        entityId: target,
        newValue: expect.objectContaining({ actorType: 'platform', outcome: 'SUSPENDED' }),
      });
    });

    it('DEMOTE: quita ADMIN, asigna la categoría y revoca sesiones; el principal sigue ADMIN', async () => {
      const principal = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
      await setPrincipal(principal);
      const target = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
      await seedSession(target);

      const result = await recover({
        action: 'DEMOTE',
        targetUserId: target,
        targetCategory: UserRole.NOC,
      });

      expect(result.outcome).toBe('DEMOTED');
      const [row] = await sql<{ role: string }>(`SELECT role FROM users WHERE id = $1`, [target]);
      expect(row?.role).toBe('NOC');
      expect(await liveSessions(target)).toHaveLength(0);
      expect(redis.values.has(sessionRevokedAfterKey(tenantId, target))).toBe(true);
      const [kept] = await sql<{ role: string }>(`SELECT role FROM users WHERE id = $1`, [
        principal,
      ]);
      expect(kept?.role).toBe('ADMIN');
    });

    it('el principal no se toca (409) y el último ADMIN activo no se suspende (409)', async () => {
      const principal = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
      await setPrincipal(principal);
      await expect(recover({ action: 'SUSPEND', targetUserId: principal })).rejects.toMatchObject({
        status: 409,
      });

      // El principal queda inactivo: el objetivo es el único ADMIN activo.
      await sql(`UPDATE users SET status = 'INACTIVE' WHERE id = $1`, [principal]);
      const only = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
      await expect(recover({ action: 'SUSPEND', targetUserId: only })).rejects.toMatchObject({
        status: 409,
        response: { code: 'LAST_ADMIN_ACCESS_LOCKOUT' },
      });
      const [row] = await sql<{ status: string }>(`SELECT status FROM users WHERE id = $1`, [only]);
      expect(row?.status).toBe('ACTIVE');
    });

    it('un ADMIN que solo existe en el schema de otra empresa → 404 y su fila no cambia', async () => {
      const principal = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
      await setPrincipal(principal);
      await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);

      // Segundo schema con su propia tabla `users`; el id del ADMIN ajeno no existe en el primero.
      const otherSchema = ephemeralSchemaName('tenant_adr120o7b_');
      const foreignId = randomUUID();
      await dataSource.query(`CREATE SCHEMA "${otherSchema}"`);
      try {
        // DDL mínimo explícito: solo las columnas que esta prueba escribe y lee.
        await dataSource.query(
          `CREATE TABLE "${otherSchema}".users (
             id uuid PRIMARY KEY,
             email varchar(255) NOT NULL,
             email_hmac varchar(128),
             password_hash varchar(255) NOT NULL,
             role varchar(30) NOT NULL,
             status varchar(30) NOT NULL,
             tenant_id uuid NOT NULL,
             mfa_enabled boolean NOT NULL,
             mfa_required boolean NOT NULL,
             is_operational_resource boolean NOT NULL,
             password_reset_required boolean NOT NULL,
             failed_login_attempts int NOT NULL,
             email_verified boolean NOT NULL
           )`,
        );
        const email = `ajeno-${foreignId}@example.test`;
        await dataSource.query(
          `INSERT INTO "${otherSchema}".users (id, email, email_hmac, password_hash, role, status, tenant_id, mfa_enabled, mfa_required, is_operational_resource, password_reset_required, failed_login_attempts, email_verified)
           VALUES ($1, $2, $3, 'x', 'ADMIN', 'ACTIVE', $4, true, false, false, false, 0, true)`,
          [foreignId, email, hashEmail(email, Buffer.from(PII_KEY, 'hex')), randomUUID()],
        );

        await expect(recover({ action: 'SUSPEND', targetUserId: foreignId })).rejects.toMatchObject(
          { status: 404 },
        );
        await expect(
          recover({
            action: 'DEMOTE',
            targetUserId: foreignId,
            targetCategory: UserRole.NOC,
          }),
        ).rejects.toMatchObject({ status: 404 });

        const [row] = await dataSource.query(
          `SELECT role, status FROM "${otherSchema}".users WHERE id = $1`,
          [foreignId],
        );
        expect(row).toEqual({ role: 'ADMIN', status: 'ACTIVE' });
      } finally {
        await dataSource.query(`DROP SCHEMA IF EXISTS "${otherSchema}" CASCADE`);
      }
    });

    it('DEMOTE: los roles propios del degradado quedan desactivados y solo queda la plantilla destino', async () => {
      const principal = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
      await setPrincipal(principal);
      const target = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);

      // Las plantillas estándar pueden existir ya (siembra): se reutilizan o se crean.
      const template = async (role: UserRole): Promise<string> => {
        const found = await sql<{ id: string }>(
          `SELECT id FROM access_profiles
            WHERE standard_template_role = $1 AND is_system = true AND is_active = true
              AND deleted_at IS NULL`,
          [role],
        );
        if (found[0]) return found[0].id;
        const id = randomUUID();
        await sql(
          `INSERT INTO access_profiles (id, tenant_id, name, is_system, is_active, standard_template_role)
           VALUES ($1, $2, $3, true, true, $4)`,
          [id, tenantId, `plantilla-${role}-${id}`, role],
        );
        return id;
      };
      let ownRole = '';
      try {
        const adminTemplate = await template(UserRole.ADMIN);
        const nocTemplate = await template(UserRole.NOC);
        ownRole = randomUUID();
        await sql(
          `INSERT INTO access_profiles (id, tenant_id, name, is_system, is_active)
           VALUES ($1, $2, $3, false, true)`,
          [ownRole, tenantId, `rol-propio-${ownRole}`],
        );
        for (const profileId of [adminTemplate, ownRole]) {
          await sql(
            `INSERT INTO user_access_profiles (tenant_id, user_id, profile_id, is_active)
             VALUES ($1, $2, $3, true)`,
            [tenantId, target, profileId],
          );
        }

        await recover({
          action: 'DEMOTE',
          targetUserId: target,
          targetCategory: UserRole.NOC,
        });

        const active = await sql<{ profile_id: string }>(
          `SELECT profile_id FROM user_access_profiles WHERE user_id = $1 AND is_active = true`,
          [target],
        );
        expect(active.map((row) => row.profile_id)).toEqual([nocTemplate]);
        const [row] = await sql<{ role: string }>(`SELECT role FROM users WHERE id = $1`, [target]);
        expect(row?.role).toBe('NOC');
      } finally {
        await sql(`DELETE FROM user_access_profiles`);
        if (ownRole) await sql(`DELETE FROM access_profiles WHERE id = $1`, [ownRole]);
      }
    });

    it('un usuario que no es ADMIN → 409 y uno inexistente en esta empresa → 404', async () => {
      const principal = await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
      await setPrincipal(principal);
      await insertUser(UserRole.ADMIN, UserStatus.ACTIVE);
      const noc = await insertUser(UserRole.NOC, UserStatus.ACTIVE);
      await expect(recover({ action: 'SUSPEND', targetUserId: noc })).rejects.toMatchObject({
        status: 409,
      });
      await expect(
        recover({ action: 'SUSPEND', targetUserId: randomUUID() }),
      ).rejects.toMatchObject({ status: 404 });
    });
  });
});
