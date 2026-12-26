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
import { IsNull } from 'typeorm';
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
    getPrincipalAdminUserId: jest.Mock;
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
  options: {
    principal?: User | null;
    activeAdmins?: User[];
    existingByEmail?: User | null;
    /** Objetivo de `SUSPEND` o `DEMOTE`; se busca por id junto con el principal. */
    target?: User | null;
    principalId?: string | null;
    /** Rastro `CREATED` de la cuenta en la auditoría de la empresa (B-30); por defecto existe. */
    createdByRecovery?: boolean;
  } = {},
): Harness {
  const principal = options.principal === undefined ? user() : options.principal;
  const activeAdmins = options.activeAdmins ?? [];
  const manager: Record<string, jest.Mock> = {
    findOne: jest.fn(async (_entity: unknown, query: { where: Record<string, unknown> }) => {
      if (!('id' in query.where)) return options.existingByEmail ?? null;
      if (options.target === undefined) return principal;
      return [principal, options.target].find((u) => u?.id === query.where['id']) ?? null;
    }),
    find: jest.fn(async () => activeAdmins),
    create: jest.fn((_entity: unknown, data: object) => ({ id: 'nuevo-admin', ...data })),
    save: jest.fn(async (_entity: unknown, entity: unknown) => entity),
    update: jest.fn(async () => ({ affected: 1 })),
    // Lectura del principal en la misma transacción (public.tenants).
    query: jest.fn(async (sql: string) =>
      sql.includes('audit_logs')
        ? options.createdByRecovery === false
          ? []
          : [{ '?column?': 1 }]
        : [
            {
              principal_admin_user_id:
                options.principalId !== undefined ? options.principalId : (principal?.id ?? null),
            },
          ],
    ),
  };
  mockRunInTenantSchema.mockImplementation(
    async (_ds: unknown, _schema: string, run: (qr: { manager: typeof manager }) => unknown) =>
      run({ manager }),
  );
  const redis = new FakeRedis();
  const tenantService = {
    findOne: jest.fn().mockResolvedValue({ id: TENANT_ID, schemaName: SCHEMA }),
    setPrincipalAdminUserId: jest.fn().mockResolvedValue(undefined),
    getPrincipalAdminUserId: jest.fn().mockResolvedValue(null),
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
    deactivateUserProfilesWithin: jest.fn().mockResolvedValue([]),
    assertAdminRemainsWithin: jest.fn().mockResolvedValue(undefined),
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
        TENANT_ID,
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
          // La credencial nueva cuenta como cambio de contraseña.
          changedFields: ['password'],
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
        OPERATOR_ID,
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

    describe('B-30: reintento tras fallar la designación del principal', () => {
      const EMAIL = 'nuevo.admin@empresa-demo.test';
      const unfinished = () =>
        user({
          id: 'creado',
          email: EMAIL,
          status: UserStatus.ACTIVE,
          passwordResetRequired: true,
        });

      it('con el mismo correo retoma al ADMIN sin ingreso previo: nueva clave y lo designa principal', async () => {
        const created = unfinished();
        const h = build({ principal: null, activeAdmins: [created], existingByEmail: created });

        const result = await h.service.recover(
          input({ adminEmail: 'Nuevo.Admin@empresa-demo.test' }),
        );

        expect(result).toMatchObject({ outcome: 'REACTIVATED', adminEmail: EMAIL });
        expect(result.temporaryPassword).toBeDefined();
        expect(h.manager['create']).not.toHaveBeenCalled();
        expect(h.tenantService.setPrincipalAdminUserId).toHaveBeenCalledWith(
          TENANT_ID,
          'creado',
          OPERATOR_ID,
        );
        expect(h.audit.logWithin.mock.calls[0]![0]).toMatchObject({
          newValue: expect.objectContaining({ outcome: 'REACTIVATED', designatePrincipal: true }),
        });
        expect(h.manager['findOne']).toHaveBeenCalledWith(
          User,
          expect.objectContaining({
            where: expect.objectContaining({
              tenantId: TENANT_ID,
              email: EMAIL,
              role: UserRole.ADMIN,
              status: UserStatus.ACTIVE,
              lastLoginAt: IsNull(),
              passwordResetRequired: true,
            }),
          }),
        );
      });

      it('sin correo, o sin un ADMIN pendiente con ese correo, sigue siendo 409 NOT_APPLICABLE', async () => {
        const h = build({ principal: null, activeAdmins: [unfinished()], existingByEmail: null });

        await expect(h.service.recover(input())).rejects.toMatchObject({
          status: 409,
          response: { code: 'TENANT_ADMIN_RECOVERY_NOT_APPLICABLE' },
        });
        await expect(h.service.recover(input({ adminEmail: EMAIL }))).rejects.toMatchObject({
          status: 409,
          response: { code: 'TENANT_ADMIN_RECOVERY_NOT_APPLICABLE' },
        });
        expect(h.tenantService.setPrincipalAdminUserId).not.toHaveBeenCalled();
      });

      it('SECD1-02: con otro ADMIN activo que ya ingresó, el pendiente con ese correo no se retoma (409)', async () => {
        const pending = unfinished();
        const loggedIn = user({ id: 'ya-ingreso', status: UserStatus.ACTIVE });
        const h = build({
          principal: null,
          activeAdmins: [loggedIn, pending],
          existingByEmail: pending,
        });

        await expect(h.service.recover(input({ adminEmail: EMAIL }))).rejects.toMatchObject({
          status: 409,
          response: { code: 'TENANT_ADMIN_RECOVERY_NOT_APPLICABLE' },
        });
        expect(h.manager['save']).not.toHaveBeenCalled();
        expect(h.tenantService.setPrincipalAdminUserId).not.toHaveBeenCalled();
      });

      it('SECD1-02: sin rastro CREATED en la auditoría no se retoma (409)', async () => {
        const pending = unfinished();
        const h = build({
          principal: null,
          activeAdmins: [pending],
          existingByEmail: pending,
          createdByRecovery: false,
        });

        await expect(h.service.recover(input({ adminEmail: EMAIL }))).rejects.toMatchObject({
          status: 409,
        });
        expect(h.manager['query']).toHaveBeenCalledWith(
          expect.stringContaining("'TenantAdminRecovery'"),
          ['creado'],
        );
      });

      it('SECD1-03: si otro administrador designó principal entre tanto, no lo pisa', async () => {
        const created = unfinished();
        const h = build({ principal: null, activeAdmins: [created], existingByEmail: created });
        h.tenantService.getPrincipalAdminUserId.mockResolvedValue('otro-principal');

        await expect(h.service.recover(input({ adminEmail: EMAIL }))).resolves.toMatchObject({
          outcome: 'REACTIVATED',
        });
        expect(h.tenantService.setPrincipalAdminUserId).not.toHaveBeenCalled();
      });

      it('una reactivación normal no designa principal ni lo declara en la auditoría', async () => {
        const h = build();

        await h.service.recover(input());

        expect(h.audit.logWithin.mock.calls[0]![0]).toMatchObject({
          newValue: expect.objectContaining({ outcome: 'REACTIVATED', designatePrincipal: false }),
        });
        expect(h.tenantService.setPrincipalAdminUserId).not.toHaveBeenCalled();
      });

      it('con principal designado no busca la creación pendiente', async () => {
        const h = build({ principalId: PRINCIPAL_ID });

        await h.service.recover(input({ adminEmail: EMAIL }));

        expect(h.tenantService.setPrincipalAdminUserId).not.toHaveBeenCalled();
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
  describe('contención de un ADMIN comprometido (ADR-120 D-7.4bis, A1)', () => {
    const TARGET_ID = '00000000-0000-4000-a000-0000000000c1';
    const OTHER_ADMIN = user({
      id: '00000000-0000-4000-a000-0000000000d1',
      email: 'otro@empresa-demo.test',
      status: UserStatus.ACTIVE,
    });
    const target = (overrides: Partial<User> = {}) =>
      user({
        id: TARGET_ID,
        email: 'comprometido@empresa-demo.test',
        status: UserStatus.ACTIVE,
        ...overrides,
      });
    const suspend = (overrides: Record<string, unknown> = {}) =>
      input({ action: 'SUSPEND', targetUserId: TARGET_ID, ...overrides });
    const demote = (overrides: Record<string, unknown> = {}) =>
      input({
        action: 'DEMOTE',
        targetUserId: TARGET_ID,
        targetCategory: UserRole.NOC,
        ...overrides,
      });
    const harness = (t: User | null = target(), extra: Parameters<typeof build>[0] = {}) =>
      build({
        principal: user({ id: PRINCIPAL_ID, status: UserStatus.ACTIVE }),
        target: t,
        activeAdmins: [OTHER_ADMIN, ...(t ? [t] : [])],
        ...extra,
      });

    it('SUSPEND: desactiva, revoca sesiones, bloquea antes de leer y no entrega clave', async () => {
      const h = harness();
      const result = await h.service.recover(suspend());

      expect(result).toMatchObject({
        outcome: 'SUSPENDED',
        adminEmail: 'comprometido@empresa-demo.test',
      });
      expect(result.temporaryPassword).toBeUndefined();
      expect(result.expiresAt).toBeUndefined();
      expect(h.manager['query']).toHaveBeenCalledWith(expect.stringMatching(/FOR UPDATE$/), [
        TENANT_ID,
      ]);
      expect((h.manager['save']!.mock.calls[0]![1] as User).status).toBe(UserStatus.INACTIVE);
      expect(h.authService.revokeUserRefreshTokensWithin).toHaveBeenCalledWith(
        h.manager,
        TARGET_ID,
        'ADMIN',
        TENANT_ID,
      );
      expect(h.accessControl['assertAdminRemainsWithin']).toHaveBeenCalledWith(
        h.manager,
        TENANT_ID,
        {
          userId: TARGET_ID,
          nextStatus: UserStatus.INACTIVE,
        },
      );
      expect(
        h.accessControl['lockAdminGovernanceWithin']!.mock.invocationCallOrder[0],
      ).toBeLessThan(h.manager['findOne']!.mock.invocationCallOrder[0]!);
      expect(h.effective.invalidateUserPermissions).toHaveBeenCalledWith(TENANT_ID, TARGET_ID);
    });

    it('SUSPEND: auditoría doble con actorType=platform, motivo y delta; y aviso a los ADMIN restantes sin datos', async () => {
      const h = harness();
      await h.service.recover(suspend());
      await new Promise(setImmediate);

      const tenantAudit = h.audit.logWithin.mock.calls[0]![0];
      const platformAudit = h.platformAudit.logWithin.mock.calls[0]![0];
      for (const entry of [tenantAudit, platformAudit]) {
        expect(entry).toMatchObject({
          entityId: TARGET_ID,
          userId: OPERATOR_ID,
          oldValue: { role: UserRole.ADMIN, status: UserStatus.ACTIVE },
          newValue: expect.objectContaining({
            actorType: 'platform',
            outcome: 'SUSPENDED',
            action: 'SUSPEND',
            reason: REASON,
            permissionDelta: expect.any(Array),
          }),
        });
      }
      const recipients = h.mailer.sendMail.mock.calls.map((c) => (c[0] as { to: string }).to);
      expect(recipients).toEqual([OTHER_ADMIN.email]);
      const mail = JSON.stringify(h.mailer.sendMail.mock.calls[0]![0]);
      expect(mail).not.toContain(REASON);
      expect(mail).not.toContain('comprometido@');
      expect(mail).toContain('desactivó');
    });

    it('DEMOTE: cambia la categoría, desactiva todas sus asignaciones, asigna solo la plantilla destino y revoca sesiones', async () => {
      const h = harness();
      const result = await h.service.recover(demote());

      expect(result.outcome).toBe('DEMOTED');
      expect(result.temporaryPassword).toBeUndefined();
      expect((h.manager['save']!.mock.calls[0]![1] as User).role).toBe(UserRole.NOC);
      expect(h.accessControl['deactivateUserProfilesWithin']).toHaveBeenCalledWith(
        h.manager,
        TENANT_ID,
        TARGET_ID,
      );
      expect(h.accessControl['assignStandardTemplateWithin']).toHaveBeenCalledWith(
        h.manager,
        TENANT_ID,
        TARGET_ID,
        UserRole.NOC,
      );
      expect(
        h.accessControl['deactivateUserProfilesWithin']!.mock.invocationCallOrder[0],
      ).toBeLessThan(h.accessControl['assignStandardTemplateWithin']!.mock.invocationCallOrder[0]!);
      // Sin `replaceStandardTemplateWithin`: no levanta suspensiones ni conserva roles propios.
      expect(h.accessControl['replaceStandardTemplateWithin']).toBeUndefined();
      expect(h.accessControl['assertAdminRemainsWithin']).toHaveBeenCalledWith(
        h.manager,
        TENANT_ID,
        {
          userId: TARGET_ID,
          nextRole: UserRole.NOC,
        },
      );
      expect(h.authService.revokeUserRefreshTokensWithin).toHaveBeenCalledWith(
        h.manager,
        TARGET_ID,
        'ADMIN',
        TENANT_ID,
      );
      expect(h.audit.logWithin.mock.calls[0]![0]).toMatchObject({
        newValue: expect.objectContaining({
          outcome: 'DEMOTED',
          role: UserRole.NOC,
          reason: REASON,
        }),
      });
      expect(h.platformAudit.logWithin).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['la categoría ADMIN', { targetCategory: UserRole.ADMIN }],
      ['una categoría externa', { targetCategory: UserRole.SUBSCRIBER }],
      ['una categoría inexistente', { targetCategory: 'SYSTEM_ADMIN' }],
    ])('DEMOTE a %s → 400 sin escribir', async (_name, extra) => {
      const h = harness();
      await expect(h.service.recover(demote(extra))).rejects.toMatchObject({
        status: 400,
        response: { code: 'TENANT_ADMIN_CONTAINMENT_CATEGORY_INVALID' },
      });
      expect(h.manager['save']).not.toHaveBeenCalled();
      expect(h.audit.logWithin).not.toHaveBeenCalled();
    });

    it('sin targetUserId, o DEMOTE sin categoría → 400 antes de gastar un intento', async () => {
      const h = harness();
      await expect(h.service.recover(input({ action: 'SUSPEND' }))).rejects.toMatchObject({
        status: 400,
      });
      await expect(
        h.service.recover(input({ action: 'DEMOTE', targetUserId: TARGET_ID })),
      ).rejects.toMatchObject({ status: 400 });
      expect(h.redis.eval).not.toHaveBeenCalled();
    });

    it('el principal no se toca: 409 en ambas acciones, sin escribir', async () => {
      const h = harness(target({ id: PRINCIPAL_ID }));
      for (const body of [
        suspend({ targetUserId: PRINCIPAL_ID }),
        demote({ targetUserId: PRINCIPAL_ID }),
      ]) {
        await expect(
          h.service.recover({ ...body, idempotencyKey: `k-${Math.random()}` }),
        ).rejects.toMatchObject({
          status: 409,
          response: { code: 'TENANT_ADMIN_CONTAINMENT_TARGET_IS_PRINCIPAL' },
        });
      }
      expect(h.manager['save']).not.toHaveBeenCalled();
    });

    it('un objetivo que no es ADMIN → 409', async () => {
      const h = harness(target({ role: UserRole.NOC }));
      await expect(h.service.recover(suspend())).rejects.toMatchObject({
        status: 409,
        response: { code: 'TENANT_ADMIN_CONTAINMENT_TARGET_NOT_ADMIN' },
      });
      expect(h.manager['save']).not.toHaveBeenCalled();
    });

    it('un objetivo de otra empresa (no existe en este schema) → 404', async () => {
      const h = harness(null);
      await expect(h.service.recover(suspend())).rejects.toMatchObject({ status: 404 });
      expect(h.manager['save']).not.toHaveBeenCalled();
    });

    it('SUSPEND sobre un ADMIN ya desactivado → 409', async () => {
      const h = harness(target({ status: UserStatus.INACTIVE }));
      await expect(h.service.recover(suspend())).rejects.toMatchObject({
        status: 409,
        response: { code: 'TENANT_ADMIN_CONTAINMENT_TARGET_NOT_ACTIVE' },
      });
    });

    it('último ADMIN activo → 409 bajo el bloqueo y sin escribir ni avisar', async () => {
      const h = harness();
      h.accessControl['assertAdminRemainsWithin']!.mockRejectedValue(
        new ConflictException({ code: 'LAST_ADMIN_ACCESS_LOCKOUT' }),
      );
      await expect(h.service.recover(suspend())).rejects.toMatchObject({ status: 409 });
      expect(h.manager['save']).not.toHaveBeenCalled();
      expect(h.audit.logWithin).not.toHaveBeenCalled();
      expect(h.mailer.sendMail).not.toHaveBeenCalled();
    });

    it('mismos controles previos: sin TOTP → 403, TOTP rechazado → 403, motivo corto → 400, sin tocar nada', async () => {
      const h = harness();
      await expect(h.service.recover(suspend({ totpCode: undefined }))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(h.service.recover(suspend({ reason: 'corto' }))).rejects.toBeInstanceOf(
        BadRequestException,
      );
      h.authService.assertPlatformOperatorTotp.mockRejectedValue(new ForbiddenException());
      await expect(h.service.recover(suspend())).rejects.toBeInstanceOf(ForbiddenException);
      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
    });

    it('mismo throttle: el cuarto intento en la ventana → 429', async () => {
      const h = harness();
      h.authService.assertPlatformOperatorTotp.mockRejectedValue(new ForbiddenException());
      for (let attempt = 0; attempt < 3; attempt++) {
        await expect(h.service.recover(suspend())).rejects.toBeInstanceOf(ForbiddenException);
      }
      await expect(h.service.recover(suspend())).rejects.toMatchObject({ status: 429 });
    });

    it('misma idempotencia: la repetición con la misma clave → 409 sin escribir y sin hablar de contraseña', async () => {
      const h = harness();
      await h.service.recover(suspend());
      mockRunInTenantSchema.mockClear();
      await expect(h.service.recover(suspend())).rejects.toMatchObject({
        status: 409,
        response: {
          code: 'TENANT_ADMIN_RECOVERY_REPLAY',
          message: expect.not.stringMatching(/contraseña/i),
        },
      });
      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
    });

    it('si la escritura falla se libera la clave', async () => {
      const comprometido = target();
      const h = harness(comprometido);
      h.audit.logWithin.mockRejectedValueOnce(new Error('auditoría caída'));
      await expect(h.service.recover(suspend())).rejects.toThrow('auditoría caída');
      // El doble no revierte la transacción: se restaura el estado que dejaría el rollback.
      comprometido.status = UserStatus.ACTIVE;
      await expect(h.service.recover(suspend({ totpCode: '654321' }))).resolves.toMatchObject({
        outcome: 'SUSPENDED',
      });
    });

    it('el cuerpo heredado (sin action) sigue recuperando al principal', async () => {
      const h = build();
      await expect(h.service.recover(input())).resolves.toMatchObject({ outcome: 'REACTIVATED' });
      await expect(
        h.service.recover({ ...input({ action: 'RECOVER' }), idempotencyKey: 'otra' }),
      ).resolves.toMatchObject({ outcome: 'REACTIVATED' });
    });
  });
});
