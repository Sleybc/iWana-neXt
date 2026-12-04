/**
 * Recuperación del administrador por la plataforma (ADR-120 D-7.4, SR7-05 a SR7-07).
 *
 * Unitarias con la transacción simulada. La concurrencia real (dos transacciones) y el estado
 * final de la cuenta contra PostgreSQL están en `tenant-admin-recovery.postgres.integration.spec.ts`.
 * SEGURIDAD: correos `.test` sintéticos; ninguna credencial real.
 */

jest.mock('bcryptjs', () => ({
  hash: jest.fn(async (value: string) => `hashed:${value}`),
  compare: jest.fn(),
}));

// `otplib` trae ESM que Jest no transforma: el servicio solo necesita el token de inyección.
jest.mock('../../auth/auth.service', () => ({ AuthService: class AuthService {} }));

const mockRunInTenantSchema = jest.fn();
jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db') as Record<string, unknown>;
  return {
    ...actual,
    runInTenantSchema: (...args: unknown[]) => mockRunInTenantSchema(...args),
  };
});

import { BadRequestException, ConflictException, ForbiddenException, Logger } from '@nestjs/common';
import { User } from '@iwana/db';
import { AuditAction, UserRole, UserStatus } from '@iwana/shared';
import { sanitizeAuditPayload } from '../../audit/audit-sanitize.policy';
import { TenantAdminRecoveryService } from './tenant-admin-recovery.service';

const TENANT_ID = '00000000-0000-4000-a000-0000000000a1';
const SCHEMA = 'tenant_alfa';
const OPERATOR_ID = '00000000-0000-4000-a000-0000000000f1';
const PRINCIPAL_ID = '00000000-0000-4000-a000-0000000000b1';
const REASON = 'El administrador perdió el dispositivo de verificación y su correo.';

function user(overrides: Partial<User> = {}): User {
  return {
    id: PRINCIPAL_ID,
    tenantId: TENANT_ID,
    email: 'principal@empresa-demo.test',
    role: UserRole.ADMIN,
    status: UserStatus.INACTIVE,
    mfaEnabled: true,
    mfaSecret: 'cifrado',
    mfaLastUsedStep: 55,
    mfaRequired: false,
    passwordResetRequired: false,
    failedLoginAttempts: 4,
    lockedUntil: new Date('2099-01-01'),
    ...overrides,
  } as User;
}

class FakeRedis {
  readonly store = new Map<string, string>();
  expire = jest.fn(async () => 1);
  /** Emula el script Lua del tope: INCR y, solo en el primero, EXPIRE, en una sola llamada. */
  eval = jest.fn(async (_script: string, _keys: number, key: string, _ttl: number) => {
    const next = Number(this.store.get(key) ?? '0') + 1;
    this.store.set(key, String(next));
    if (next === 1) await this.expire();
    return next;
  });
  del = jest.fn(async (key: string) => (this.store.delete(key) ? 1 : 0));
  set = jest.fn(async (key: string, value: string, ...rest: unknown[]) => {
    if (rest.includes('NX') && this.store.has(key)) return null;
    this.store.set(key, value);
    return 'OK';
  });
}

interface Harness {
  service: TenantAdminRecoveryService;
  redis: FakeRedis;
  manager: Record<string, jest.Mock>;
  tenantService: {
    findOne: jest.Mock;
    setPrincipalAdminUserId: jest.Mock;
  };
  authService: { assertPlatformOperatorTotp: jest.Mock; revokeUserRefreshTokensWithin: jest.Mock };
  accessControl: Record<string, jest.Mock>;
  effective: { invalidateUserPermissions: jest.Mock };
  audit: { logWithin: jest.Mock };
  platformAudit: { logWithin: jest.Mock };
  mailer: { sendMail: jest.Mock };
  search: { enqueueUserUpsert: jest.Mock };
}

function build(
  options: { principal?: User | null; activeAdmins?: User[]; existingByEmail?: User | null } = {},
): Harness {
  const principal = options.principal === undefined ? user() : options.principal;
  const activeAdmins = options.activeAdmins ?? [];
  const manager: Record<string, jest.Mock> = {
    findOne: jest.fn(async (_entity: unknown, query: { where: Record<string, unknown> }) =>
      'id' in query.where ? principal : (options.existingByEmail ?? null),
    ),
    find: jest.fn(async () => activeAdmins),
    create: jest.fn((_entity: unknown, data: object) => ({ id: 'nuevo-admin', ...data })),
    save: jest.fn(async (_entity: unknown, entity: unknown) => entity),
    update: jest.fn(async () => ({ affected: 1 })),
    // Lectura del principal en la misma transacción (public.tenants).
    query: jest.fn(async () => [{ principal_admin_user_id: principal?.id ?? null }]),
  };
  mockRunInTenantSchema.mockImplementation(
    async (_ds: unknown, _schema: string, run: (qr: { manager: typeof manager }) => unknown) =>
      run({ manager }),
  );
  const redis = new FakeRedis();
  const tenantService = {
    findOne: jest.fn().mockResolvedValue({ id: TENANT_ID, schemaName: SCHEMA }),
    setPrincipalAdminUserId: jest.fn().mockResolvedValue(undefined),
  };
  const authService = {
    assertPlatformOperatorTotp: jest.fn().mockResolvedValue(undefined),
    revokeUserRefreshTokensWithin: jest.fn().mockResolvedValue(undefined),
  };
  const accessControl = {
    lockAdminGovernanceWithin: jest.fn().mockResolvedValue(undefined),
    effectiveByUser: jest.fn().mockResolvedValue(new Map()),
    permissionDelta: jest
      .fn()
      .mockReturnValue([{ userId: 'x', added: ['users.manage'], removed: [] }]),
    assignStandardTemplateWithin: jest.fn().mockResolvedValue('tpl-admin'),
  };
  const effective = { invalidateUserPermissions: jest.fn().mockResolvedValue(undefined) };
  const audit = { logWithin: jest.fn().mockResolvedValue(undefined) };
  const platformAudit = { logWithin: jest.fn().mockResolvedValue(undefined) };
  const mailer = { sendMail: jest.fn().mockResolvedValue(undefined) };
  const search = { enqueueUserUpsert: jest.fn().mockResolvedValue(undefined) };
  const service = new TenantAdminRecoveryService(
    {} as never,
    redis as never,
    tenantService as never,
    authService as never,
    accessControl as never,
    effective as never,
    audit as never,
    platformAudit as never,
    mailer as never,
    search as never,
  );
  return {
    service,
    redis,
    manager,
    tenantService,
    authService,
    accessControl,
    effective,
    audit,
    platformAudit,
    mailer,
    search,
  };
}

const input = (overrides: Record<string, unknown> = {}) => ({
  tenantId: TENANT_ID,
  actorId: OPERATOR_ID,
  idempotencyKey: 'recuperacion-001',
  ipAddress: '10.0.0.9',
  userAgent: 'jest',
  dto: { reason: REASON, totpCode: '123456', ...overrides },
});

describe('TenantAdminRecoveryService', () => {
  afterEach(() => jest.clearAllMocks());

  describe('puertas previas', () => {
    it('sin TOTP → 403 y no escribe ni reclama la clave', async () => {
      const h = build();
      await expect(h.service.recover(input({ totpCode: undefined }))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(h.service.recover(input({ totpCode: '  ' }))).rejects.toMatchObject({
        response: { code: 'PLATFORM_TOTP_REQUIRED' },
      });
      expect(h.authService.assertPlatformOperatorTotp).not.toHaveBeenCalled();
      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
      expect(h.redis.set).not.toHaveBeenCalled();
    });

    it('un TOTP incorrecto o usado → 403 y no escribe', async () => {
      const h = build();
      h.authService.assertPlatformOperatorTotp.mockRejectedValue(new ForbiddenException());
      await expect(h.service.recover(input())).rejects.toBeInstanceOf(ForbiddenException);
      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
    });

    it('un motivo corto una vez recortado → 400', async () => {
      const h = build();
      await expect(
        h.service.recover(input({ reason: `${' '.repeat(30)}corto` })),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(h.authService.assertPlatformOperatorTotp).not.toHaveBeenCalled();
    });

    it('toma la empresa de :id y no del contexto: pide el tenant por id', async () => {
      const h = build();
      await h.service.recover(input());
      expect(h.tenantService.findOne).toHaveBeenCalledWith(TENANT_ID);
      expect(mockRunInTenantSchema).toHaveBeenCalledWith(
        expect.anything(),
        SCHEMA,
        expect.any(Function),
      );
    });

    it('el cuarto intento en 10 minutos por operador y empresa → 429, aunque los anteriores fallaran', async () => {
      const h = build();
      h.authService.assertPlatformOperatorTotp.mockRejectedValue(new ForbiddenException());
      for (let attempt = 0; attempt < 3; attempt++) {
        await expect(h.service.recover(input())).rejects.toBeInstanceOf(ForbiddenException);
      }
      await expect(h.service.recover(input())).rejects.toMatchObject({ status: 429 });
      expect(h.redis.expire).toHaveBeenCalledTimes(1);
      // SEC7-03: un solo script atómico por intento; nunca INCR y EXPIRE sueltos.
      expect(h.redis.eval).toHaveBeenCalledTimes(4);
      expect(h.redis.eval.mock.calls[0]![0]).toMatch(/INCR.*EXPIRE/);
    });

    it('lee el principal dentro de la transacción y bajo el bloqueo, no con el servicio de empresas', async () => {
      const h = build();
      await h.service.recover(input());
      expect(h.manager['query']).toHaveBeenCalledWith(expect.stringContaining('public.tenants'), [
        TENANT_ID,
      ]);
      expect(
        h.accessControl['lockAdminGovernanceWithin']!.mock.invocationCallOrder[0],
      ).toBeLessThan(h.manager['query']!.mock.invocationCallOrder[0]!);
    });

    it('la idempotencia se reclama con SET NX: la repetición → 409 sin escribir y sin re-servir la clave', async () => {
      const h = build();
      const first = await h.service.recover(input());
      mockRunInTenantSchema.mockClear();

      await expect(h.service.recover(input())).rejects.toMatchObject({
        status: 409,
        response: { code: 'TENANT_ADMIN_RECOVERY_REPLAY' },
      });

      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
      expect(JSON.stringify([...h.redis.store.values()])).not.toContain(first.temporaryPassword);
    });

    it('si la escritura falla se libera la clave y se puede reintentar', async () => {
      const h = build();
      h.audit.logWithin.mockRejectedValueOnce(new Error('auditoría caída'));
      await expect(h.service.recover(input())).rejects.toThrow('auditoría caída');
      await expect(h.service.recover(input({ totpCode: '654321' }))).resolves.toMatchObject({
        outcome: 'REACTIVATED',
      });
    });
  });

  describe('con principal: reactiva (SR7-06)', () => {
    it('deja la cuenta lista: clave temporal de 24 h, MFA borrado, mfaRequired, bloqueos a cero y sesiones revocadas', async () => {
      const h = build({
        principal: user(),
        activeAdmins: [
          user({ id: 'otro', email: 'otro@empresa-demo.test', status: UserStatus.ACTIVE }),
        ],
      });
      const now = Date.now();

      const result = await h.service.recover(input());

      expect(result.outcome).toBe('REACTIVATED');
      expect(result.adminEmail).toBe('principal@empresa-demo.test');
      const saved = h.manager['save']!.mock.calls[0]![1] as User;
      expect(saved).toMatchObject({
        status: UserStatus.ACTIVE,
        passwordResetRequired: true,
        passwordResetToken: null,
        passwordResetTokenExpiresAt: null,
        mfaEnabled: false,
        mfaSecret: null,
        mfaLastUsedStep: null,
        mfaRequired: true,
        failedLoginAttempts: 0,
        lockedUntil: null,
        passwordHash: `hashed:${result.temporaryPassword}`,
      });
      const expiry = (saved.passwordResetExpiresAt as Date).getTime();
      expect(expiry - now).toBeGreaterThan(24 * 3600 * 1000 - 5000);
      expect(expiry - now).toBeLessThan(24 * 3600 * 1000 + 5000);
      expect(result.expiresAt).toBe((saved.passwordResetExpiresAt as Date).toISOString());
      expect(h.authService.revokeUserRefreshTokensWithin).toHaveBeenCalledWith(
        h.manager,
        PRINCIPAL_ID,
        'ADMIN',
      );
      expect(h.manager['update']).not.toHaveBeenCalled();
      expect(h.tenantService.setPrincipalAdminUserId).not.toHaveBeenCalled();
    });

    it('bloquea por tenant antes de leer y vuelve a invalidar la caché de permisos', async () => {
      const h = build();
      await h.service.recover(input());
      expect(h.accessControl['lockAdminGovernanceWithin']).toHaveBeenCalledWith(
        h.manager,
        TENANT_ID,
      );
      expect(
        h.accessControl['lockAdminGovernanceWithin']!.mock.invocationCallOrder[0],
      ).toBeLessThan(h.manager['findOne']!.mock.invocationCallOrder[0]!);
      expect(h.effective.invalidateUserPermissions).toHaveBeenCalledWith(TENANT_ID, PRINCIPAL_ID);
    });

    it('SR7-06: la clave temporal no llega a Redis, a los logs, a las auditorías ni al aviso; el motivo solo a las dos auditorías', async () => {
      const logs: string[] = [];
      const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((level) =>
        jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
          logs.push(args.map(String).join(' '));
        }),
      );
      const h = build({
        activeAdmins: [
          user({ id: 'otro', email: 'otro@empresa-demo.test', status: UserStatus.ACTIVE }),
        ],
      });

      const result = await h.service.recover(input());
      await new Promise(setImmediate);

      const secret = result.temporaryPassword;
      expect(secret).toMatch(/^IwN!a9-[0-9a-f]{32}$/);
      const everywhere = JSON.stringify({
        redis: [...h.redis.store.entries()],
        redisCalls: h.redis.set.mock.calls,
        logs,
        tenantAudit: h.audit.logWithin.mock.calls,
        platformAudit: h.platformAudit.logWithin.mock.calls,
        mail: h.mailer.sendMail.mock.calls,
      });
      expect(everywhere).not.toContain(secret);
      // El motivo solo va a las dos auditorías.
      const auditPayloads = JSON.stringify([
        h.audit.logWithin.mock.calls,
        h.platformAudit.logWithin.mock.calls,
      ]);
      expect(auditPayloads.split(REASON).length - 1).toBe(2);
      expect(
        JSON.stringify({
          redis: [...h.redis.store.entries()],
          logs,
          mail: h.mailer.sendMail.mock.calls,
        }),
      ).not.toContain(REASON);
      spies.forEach((spy) => spy.mockRestore());
    });

    it('auditoría doble en la misma transacción, con actorType=platform, motivo y delta de permisos', async () => {
      const h = build();
      await h.service.recover(input());

      const tenantEntry = h.audit.logWithin.mock.calls[0]![0];
      const platformEntry = h.platformAudit.logWithin.mock.calls[0]![0];
      for (const entry of [tenantEntry, platformEntry]) {
        expect(entry).toMatchObject({
          action: AuditAction.UPDATE,
          entityType: 'TenantAdminRecovery',
          entityId: PRINCIPAL_ID,
          userId: OPERATOR_ID,
          newValue: expect.objectContaining({
            actorType: 'platform',
            outcome: 'REACTIVATED',
            reason: REASON,
            permissionDelta: [{ userId: 'x', added: ['users.manage'], removed: [] }],
          }),
        });
      }
      expect(tenantEntry).toMatchObject({ tenantId: TENANT_ID, schemaName: SCHEMA });
      expect(h.audit.logWithin.mock.calls[0]![1]).toBe(h.manager);
      expect(h.platformAudit.logWithin.mock.calls[0]![1]).toBe(h.manager);
    });

    it('el motivo sobrevive a la sanitización de la auditoría', () => {
      expect(sanitizeAuditPayload({ reason: REASON, outcome: 'REACTIVATED' })).toMatchObject({
        reason: REASON,
      });
    });

    it('avisa por correo, sin credencial ni motivo, al principal y a los ADMIN activos, sin repetir', async () => {
      const h = build({
        principal: user({ status: UserStatus.ACTIVE }),
        activeAdmins: [
          user({ status: UserStatus.ACTIVE }),
          user({ id: 'otro', email: 'otro@empresa-demo.test', status: UserStatus.ACTIVE }),
        ],
      });

      await h.service.recover(input());
      await new Promise(setImmediate);

      const recipients = h.mailer.sendMail.mock.calls
        .map(([mail]) => (mail as { to: string }).to)
        .sort();
      expect(recipients).toEqual(['otro@empresa-demo.test', 'principal@empresa-demo.test']);
      expect(JSON.stringify(h.mailer.sendMail.mock.calls)).not.toMatch(
        /IwN!|contraseña temporal es/,
      );
    });

    it('un correo que falla no deshace la recuperación', async () => {
      const h = build();
      h.mailer.sendMail.mockRejectedValue(new Error('SMTP caído'));
      await expect(h.service.recover(input())).resolves.toMatchObject({ outcome: 'REACTIVATED' });
    });
  });

  describe('sin ADMIN activo: crea uno principal', () => {
    it('crea el ADMIN con el correo del operador, plantilla, sin MFA, y lo designa principal', async () => {
      const h = build({ principal: null, activeAdmins: [] });

      const result = await h.service.recover(
        input({ adminEmail: ' Nuevo.Admin@Empresa-Demo.test ' }),
      );

      expect(result).toMatchObject({
        outcome: 'CREATED',
        adminEmail: 'nuevo.admin@empresa-demo.test',
      });
      expect(h.manager['create']).toHaveBeenCalledWith(
        User,
        expect.objectContaining({
          email: 'nuevo.admin@empresa-demo.test',
          role: UserRole.ADMIN,
          status: UserStatus.ACTIVE,
          tenantId: TENANT_ID,
          mfaEnabled: false,
          mfaRequired: true,
          passwordResetRequired: true,
          passwordHash: `hashed:${result.temporaryPassword}`,
        }),
      );
      expect(h.accessControl['assignStandardTemplateWithin']).toHaveBeenCalledWith(
        h.manager,
        TENANT_ID,
        'nuevo-admin',
        UserRole.ADMIN,
      );
      expect(h.tenantService.setPrincipalAdminUserId).toHaveBeenCalledWith(
        TENANT_ID,
        'nuevo-admin',
      );
      expect(h.audit.logWithin.mock.calls[0]![0]).toMatchObject({
        newValue: expect.objectContaining({ outcome: 'CREATED', reason: REASON }),
      });
    });

    it('sin correo del operador → 400; nunca usa el contacto de la empresa', async () => {
      const h = build({ principal: null, activeAdmins: [] });
      await expect(h.service.recover(input())).rejects.toMatchObject({
        status: 400,
        response: { code: 'TENANT_ADMIN_RECOVERY_EMAIL_REQUIRED' },
      });
      expect(h.manager['save']).not.toHaveBeenCalled();
    });

    it('con un correo ya en uso → 409 sin escribir', async () => {
      const h = build({ principal: null, activeAdmins: [], existingByEmail: user({ id: 'ya' }) });
      await expect(
        h.service.recover(input({ adminEmail: 'ocupado@empresa-demo.test' })),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'TENANT_ADMIN_RECOVERY_EMAIL_IN_USE' },
      });
      expect(h.manager['save']).not.toHaveBeenCalled();
    });

    it('SR7-05: sin principal pero con un ADMIN activo (llegó otro antes del bloqueo) no crea otro: 409', async () => {
      const h = build({
        principal: null,
        activeAdmins: [user({ id: 'otro', status: UserStatus.ACTIVE })],
      });
      await expect(
        h.service.recover(input({ adminEmail: 'nuevo@empresa-demo.test' })),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(h.manager['save']).not.toHaveBeenCalled();
      expect(h.tenantService.setPrincipalAdminUserId).not.toHaveBeenCalled();
    });

    it('un principal que ya no es ADMIN se trata como ausente', async () => {
      const h = build({ principal: user({ role: UserRole.NOC }), activeAdmins: [] });
      await expect(
        h.service.recover(input({ adminEmail: 'nuevo@empresa-demo.test' })),
      ).resolves.toMatchObject({
        outcome: 'CREATED',
      });
    });

    it('si la designación del principal falla tras el commit, devuelve igualmente la credencial', async () => {
      const h = build({ principal: null, activeAdmins: [] });
      h.tenantService.setPrincipalAdminUserId.mockRejectedValue(new Error('fallo'));
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      await expect(
        h.service.recover(input({ adminEmail: 'nuevo@empresa-demo.test' })),
      ).resolves.toMatchObject({
        outcome: 'CREATED',
      });
      expect(error).toHaveBeenCalled();
      error.mockRestore();
    });
  });
});
