/**
 * Tests de UsersService.changeLoginEmail — Ola 2 (P-02, P-09, C-2).
 *
 * Fija los invariantes:
 * - P-02: el cambio de email resetea `emailVerified`, genera token de
 *   re-verificacion, avisa a la direccion anterior sin exponer el email nuevo
 *   ni PII adicional, y envia la re-verificacion al email nuevo.
 * - C-2: el servidor decide la sincronizacion del contacto de la empresa
 *   (ignora `syncCompanyContactEmail` del cliente).
 * - P-09: contador de fallos de `currentPassword` por cuenta + lockout.
 *
 * SEGURIDAD: Sin PII real — todos los datos son ficticios de prueba.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import * as bcrypt from 'bcryptjs';
import { DataSource } from 'typeorm';
import {
  BadRequestException,
  ConflictException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, UserRole, UserStatus, USERS_BULK_CREATE_QUEUE } from '@iwana/shared';
import { UsersService } from './users.service';
import { hashEmail } from '../../common/crypto/hash-email.util';
import { AuditService } from '../audit/audit.service';
import { PlatformAuditService } from '../audit/platform-audit.service';
import { MailerService } from '../mailer/mailer.service';
import { SearchQueueService } from '../search/search-queue.service';
import { TenantService } from '../tenant/tenant.service';
import { REDIS_CLIENT } from '../redis/redis.module';
import { AccessControlService } from '../access-control/access-control.service';
import { EffectivePermissionsService } from '../access-control/services/effective-permissions.service';
import { accessControlServiceMock } from './tests/access-control-service.mock';

jest.mock('bcryptjs', () => {
  const actual = jest.requireActual('bcryptjs') as Record<string, unknown>;
  return {
    ...actual,
    compare: jest.fn(),
    hash: jest.fn(async (value: string) => `hashed:${value}`),
  };
});

const mockRunInTenantSchema = jest.fn();
const mockTenantContextGetOrThrow = jest.fn();

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db') as Record<string, unknown>;
  return {
    ...actual,
    runInTenantSchema: (...args: unknown[]) => mockRunInTenantSchema(...args),
    TenantContext: {
      getOrThrow: () => mockTenantContextGetOrThrow(),
    },
  };
});

const MOCK_TENANT_CTX = {
  tenantId: 'ten-00000000-0000-4000-a000-000000000001',
  schemaName: 'tenant_test',
  tenantSlug: 'test',
};

function buildUserEntity(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'usr-00000000-0000-4000-a000-000000000001',
    email: 'anterior@empresa.com',
    emailHash: 'hash-anterior',
    passwordHash: 'hashed-pw',
    role: UserRole.NOC,
    status: UserStatus.ACTIVE,
    tenantId: MOCK_TENANT_CTX.tenantId,
    mfaEnabled: false,
    mfaRequired: false,
    isOperationalResource: false,
    passwordResetRequired: false,
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastLoginAt: null,
    emailVerified: true,
    emailVerificationToken: null,
    firstName: null,
    lastName: null,
    phone: null,
    jobTitle: null,
    documentType: null,
    documentNumber: null,
    avatarUrl: null,
    ...overrides,
  };
}

type ManagerMocks = Record<string, jest.Mock>;

function setupRunInTenantSchema(overrides: Partial<ManagerMocks> = {}): ManagerMocks {
  const manager: ManagerMocks = {
    findOne: jest.fn(),
    find: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0),
    create: jest.fn().mockImplementation((_e: unknown, data: unknown) => data),
    save: jest
      .fn()
      .mockImplementation(async (_e: unknown, entity: Record<string, unknown>) => entity),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    ...overrides,
  };

  mockRunInTenantSchema.mockImplementation(
    async (
      _ds: unknown,
      _schema: string,
      callback: (qr: { manager: ManagerMocks }) => Promise<unknown>,
    ) => callback({ manager }),
  );

  return manager;
}

describe('UsersService.changeLoginEmail (Ola 2)', () => {
  let service: UsersService;
  let auditServiceMock: { log: jest.Mock; logWithin: jest.Mock };
  let searchQueueServiceMock: { enqueueUserUpsert: jest.Mock; enqueueUserDelete: jest.Mock };
  let tenantServiceMock: { updateTenantSelfProfile: jest.Mock; getPrincipalAdminUserId: jest.Mock };
  let mailerServiceMock: { sendMail: jest.Mock };
  let configServiceMock: { get: jest.Mock };

  beforeEach(async () => {
    mockRunInTenantSchema.mockReset();
    mockTenantContextGetOrThrow.mockReset();
    mockTenantContextGetOrThrow.mockReturnValue(MOCK_TENANT_CTX);

    auditServiceMock = {
      log: jest.fn().mockResolvedValue(undefined),
      logWithin: jest.fn().mockResolvedValue(undefined),
    };
    searchQueueServiceMock = { enqueueUserUpsert: jest.fn(), enqueueUserDelete: jest.fn() };
    tenantServiceMock = {
      updateTenantSelfProfile: jest.fn().mockResolvedValue(undefined),
      getPrincipalAdminUserId: jest.fn().mockResolvedValue(null),
    };
    mailerServiceMock = { sendMail: jest.fn().mockResolvedValue(undefined) };
    configServiceMock = {
      get: jest.fn().mockImplementation((key: string, def?: unknown) => {
        if (key === 'FRONTEND_URL') return 'http://localhost:3001';
        if (key === 'PORTAL_URL') return 'https://portal.example.test/';
        return def;
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: DataSource, useValue: {} },
        { provide: AuditService, useValue: auditServiceMock },
        {
          provide: PlatformAuditService,
          useValue: { log: jest.fn().mockResolvedValue(undefined) },
        },
        { provide: TenantService, useValue: tenantServiceMock },
        { provide: SearchQueueService, useValue: searchQueueServiceMock },
        {
          provide: EffectivePermissionsService,
          useValue: { invalidateUserPermissions: jest.fn().mockResolvedValue(undefined) },
        },
        { provide: AccessControlService, useValue: accessControlServiceMock() },
        { provide: MailerService, useValue: mailerServiceMock },
        { provide: ConfigService, useValue: configServiceMock },
        { provide: REDIS_CLIENT, useValue: { get: jest.fn(), set: jest.fn() } },
        {
          provide: getQueueToken(USERS_BULK_CREATE_QUEUE),
          useValue: { add: jest.fn(), getJob: jest.fn() },
        },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  it('P-02: resetea emailVerified, genera token y avisa sin exponer el email nuevo', async () => {
    const actorId = 'usr-00000000-0000-4000-a000-000000000001';
    const entity = buildUserEntity({ id: actorId });
    const manager = setupRunInTenantSchema({
      findOne: jest.fn().mockResolvedValueOnce(entity).mockResolvedValueOnce(null),
    });
    (bcrypt.compare as unknown as jest.Mock).mockResolvedValue(true);

    const result = await service.changeLoginEmail(
      actorId,
      { email: 'nuevo@empresa.com', currentPassword: 'Actual1!Segura' },
      actorId,
    );

    expect(result.email).toBe('nuevo@empresa.com');
    expect(result.emailVerified).toBe(false);
    expect(entity['emailVerificationToken']).toEqual(expect.any(String));

    // Aviso a la direccion anterior: sin el email nuevo ni PII adicional.
    const sentMails = mailerServiceMock.sendMail.mock.calls.map(
      (call) => call[0] as { to: string; subject: string; html: string; text: string },
    );
    const noticeCall = sentMails.find((mail) => mail.to === 'anterior@empresa.com');
    expect(noticeCall).toBeDefined();
    expect(noticeCall?.subject).not.toContain('nuevo@empresa.com');
    expect(noticeCall?.html).not.toContain('nuevo@empresa.com');
    expect(noticeCall?.text).not.toContain('nuevo@empresa.com');

    // Re-verificacion al email nuevo con el token generado.
    const verifyCall = sentMails.find((mail) => mail.to === 'nuevo@empresa.com');
    expect(verifyCall).toBeDefined();
    expect(verifyCall?.html).toContain(
      `https://portal.example.test/auth/verify-email?token=${String(entity['emailVerificationToken'])}`,
    );

    // Auditoria: el reseteo y el aviso quedan trazados sin PII, en la transaccion del cambio.
    expect(auditServiceMock.logWithin).toHaveBeenCalledWith(
      {
        action: AuditAction.UPDATE,
        entityType: 'UserLoginEmail',
        changedFields: ['email'],
        entityId: actorId,
        userId: actorId,
        oldValue: { previousEmailHash: 'hash-anterior' },
        newValue: {
          nextEmailHash: hashEmail('nuevo@empresa.com'),
          loginEmailChanged: true,
          emailVerifiedReset: true,
          previousAddressNotified: true,
        },
      },
      manager,
    );
  });

  it('P-02: no envia correos cuando el email no cambia', async () => {
    const actorId = 'usr-00000000-0000-4000-a000-000000000001';
    const entity = buildUserEntity({
      id: actorId,
      emailHash: hashEmail('anterior@empresa.com'),
    });
    setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(entity) });
    (bcrypt.compare as unknown as jest.Mock).mockResolvedValue(true);

    // Aunque sea el principal, sin cambio no hay nada que sincronizar.
    tenantServiceMock.getPrincipalAdminUserId.mockResolvedValue(actorId);

    const result = await service.changeLoginEmail(
      actorId,
      { email: 'anterior@empresa.com', currentPassword: 'Actual1!Segura' },
      actorId,
    );

    expect(result.companyContactSync).toBe('NOT_APPLICABLE');
    expect(tenantServiceMock.updateTenantSelfProfile).not.toHaveBeenCalled();

    // Sin cambio no hay token nuevo ni correos.
    expect(entity['emailVerificationToken']).toBeNull();
    expect(mailerServiceMock.sendMail).not.toHaveBeenCalled();
  });

  it('C-2: el servidor ignora syncCompanyContactEmail=false cuando es principal', async () => {
    const actorId = 'usr-00000000-0000-4000-a000-000000000001';
    const entity = buildUserEntity({ id: actorId });
    setupRunInTenantSchema({
      findOne: jest.fn().mockResolvedValueOnce(entity).mockResolvedValueOnce(null),
    });
    (bcrypt.compare as unknown as jest.Mock).mockResolvedValue(true);
    tenantServiceMock.getPrincipalAdminUserId.mockResolvedValue(actorId);

    await service.changeLoginEmail(
      actorId,
      {
        email: 'nuevo@empresa.com',
        currentPassword: 'Actual1!Segura',
        syncCompanyContactEmail: false,
      },
      actorId,
    );

    // El flag del cliente se ignora: el servidor decide por designacion.
    expect(tenantServiceMock.updateTenantSelfProfile).toHaveBeenCalledWith(
      MOCK_TENANT_CTX.tenantId,
      { contactEmail: 'nuevo@empresa.com' },
      actorId,
    );
  });

  // La unión users→tenant con el servicio real: la escritura interna no lleva la precondición de
  // las pantallas (spec 2026-12-26 §15).
  it('C-2: el contacto de la empresa se guarda con el TenantService real', async () => {
    const actorId = 'usr-00000000-0000-4000-a000-000000000001';
    const entity = buildUserEntity({ id: actorId });
    setupRunInTenantSchema({
      findOne: jest
        .fn()
        .mockResolvedValueOnce(entity)
        .mockResolvedValueOnce(null)
        .mockResolvedValue(buildUserEntity({ id: actorId, email: 'nuevo@empresa.com' })),
    });
    (bcrypt.compare as unknown as jest.Mock).mockResolvedValue(true);
    const row = {
      id: MOCK_TENANT_CTX.tenantId,
      slug: 'isp',
      schemaName: MOCK_TENANT_CTX.schemaName,
      contactEmail: 'anterior@empresa.com',
      principalAdminUserId: actorId,
      settings: {},
    };
    const repo = {
      findOne: jest.fn(async () => ({ ...row })),
      save: jest.fn(async (value: typeof row) => Object.assign(row, value)),
    };
    const multi = { set: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue([]) };
    (service as unknown as { tenantService: TenantService }).tenantService = new TenantService(
      repo as never,
      {
        transaction: async (work: (manager: unknown) => unknown) =>
          work({ query: jest.fn(), getRepository: () => repo }),
      } as never,
      { get: jest.fn(), set: jest.fn(), multi: () => multi } as never,
      auditServiceMock as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.changeLoginEmail(
      actorId,
      { email: 'nuevo@empresa.com', currentPassword: 'Actual1!Segura' },
      actorId,
    );

    expect(result).toMatchObject({ companyContactSync: 'SYNCED' });
    expect(row.contactEmail).toBe('nuevo@empresa.com');
  });

  it('C-2: no sincroniza cuando no es principal aunque el flag sea true', async () => {
    const actorId = 'usr-00000000-0000-4000-a000-000000000001';
    const entity = buildUserEntity({ id: actorId });
    setupRunInTenantSchema({
      findOne: jest.fn().mockResolvedValueOnce(entity).mockResolvedValueOnce(null),
    });
    (bcrypt.compare as unknown as jest.Mock).mockResolvedValue(true);
    tenantServiceMock.getPrincipalAdminUserId.mockResolvedValue('usr-otro-principal');

    const result = await service.changeLoginEmail(
      actorId,
      {
        email: 'nuevo@empresa.com',
        currentPassword: 'Actual1!Segura',
        syncCompanyContactEmail: true,
      },
      actorId,
    );

    expect(result.companyContactSync).toBe('NOT_APPLICABLE');
    expect(tenantServiceMock.updateTenantSelfProfile).not.toHaveBeenCalled();
  });

  describe('contacto de la empresa: se sincroniza tras confirmar el correo de acceso', () => {
    const actorId = 'usr-00000000-0000-4000-a000-000000000001';
    let committed: boolean;

    /** `confirmed`: lo que devuelven las relecturas posteriores al commit; por defecto, lo guardado. */
    const useTransaction = (
      existingUser: Record<string, unknown> | null = null,
      confirmed?: Record<string, unknown>,
    ): void => {
      const entity = buildUserEntity({ id: actorId });
      const manager = setupRunInTenantSchema({
        findOne: jest
          .fn()
          .mockResolvedValueOnce(entity)
          .mockResolvedValueOnce(existingUser)
          .mockResolvedValue(confirmed ?? entity),
      });
      mockRunInTenantSchema.mockImplementation(
        async (_ds: unknown, _schema: string, callback: (qr: unknown) => Promise<unknown>) => {
          const result = await callback({ manager });
          committed = true;
          return result;
        },
      );
    };
    const change = () =>
      service.changeLoginEmail(
        actorId,
        { email: 'nuevo@empresa.com', currentPassword: 'Actual1!Segura' },
        actorId,
      );
    const loginEmailAudits = () =>
      [...auditServiceMock.log.mock.calls, ...auditServiceMock.logWithin.mock.calls]
        .map(([entry]) => entry as { entityType: string; newValue: unknown })
        .filter((entry) => entry.entityType === 'UserLoginEmail');

    beforeEach(() => {
      committed = false;
      useTransaction();
      (bcrypt.compare as unknown as jest.Mock).mockResolvedValue(true);
      tenantServiceMock.getPrincipalAdminUserId.mockResolvedValue(actorId);
    });

    it('audita dentro de la transacción; al principal lo comprueba y sincroniza tras el commit', async () => {
      const steps: Array<[string, boolean]> = [];
      tenantServiceMock.getPrincipalAdminUserId.mockImplementation(async () => {
        steps.push(['principal', committed]);
        return actorId;
      });
      tenantServiceMock.updateTenantSelfProfile.mockImplementation(async () => {
        steps.push(['contacto', committed]);
      });
      auditServiceMock.logWithin.mockImplementation(async () => {
        steps.push(['auditoría', committed]);
      });

      await expect(change()).resolves.toMatchObject({ companyContactSync: 'SYNCED' });

      expect(steps).toEqual([
        ['auditoría', false],
        ['principal', true],
        ['contacto', true],
      ]);
      expect(loginEmailAudits()).toHaveLength(1);
    });

    it('si el asiento falla, no se confirma el cambio ni salen correos, búsqueda o contacto', async () => {
      auditServiceMock.logWithin.mockRejectedValue(new Error('auditoría caída'));

      await expect(change()).rejects.toThrow('auditoría caída');

      expect(committed).toBe(false);
      expect(mailerServiceMock.sendMail).not.toHaveBeenCalled();
      expect(searchQueueServiceMock.enqueueUserUpsert).not.toHaveBeenCalled();
      expect(tenantServiceMock.updateTenantSelfProfile).not.toHaveBeenCalled();
    });

    it('si otro cambio confirmó un correo distinto, repite con el vigente', async () => {
      useTransaction(null, buildUserEntity({ id: actorId, email: 'vigente@empresa.com' }));

      await expect(change()).resolves.toMatchObject({ companyContactSync: 'SYNCED' });

      expect(
        tenantServiceMock.updateTenantSelfProfile.mock.calls.map(([, dto]) => dto as unknown),
      ).toEqual([{ contactEmail: 'nuevo@empresa.com' }, { contactEmail: 'vigente@empresa.com' }]);
    });

    it('no repite si entretanto dejó de ser el principal', async () => {
      useTransaction(null, buildUserEntity({ id: actorId, email: 'vigente@empresa.com' }));
      tenantServiceMock.getPrincipalAdminUserId
        .mockResolvedValueOnce(actorId)
        .mockResolvedValue('usr-otro-principal');

      await expect(change()).resolves.toMatchObject({ companyContactSync: 'SYNCED' });

      expect(tenantServiceMock.getPrincipalAdminUserId).toHaveBeenCalledTimes(2);
      expect(tenantServiceMock.updateTenantSelfProfile).toHaveBeenCalledTimes(1);
    });

    it.each([
      [
        'la escritura de la empresa',
        () =>
          tenantServiceMock.updateTenantSelfProfile.mockRejectedValue(
            new ConflictException('ocupada: nuevo@empresa.com'),
          ),
      ],
      [
        'la comprobación del principal',
        () =>
          tenantServiceMock.getPrincipalAdminUserId.mockRejectedValue(
            new Error('sin conexión: nuevo@empresa.com'),
          ),
      ],
      [
        'la relectura tras escribir',
        () =>
          tenantServiceMock.updateTenantSelfProfile.mockImplementation(async () => {
            mockRunInTenantSchema.mockRejectedValueOnce(
              new Error('sin conexión: nuevo@empresa.com'),
            );
          }),
      ],
    ])(
      'si falla %s, el correo cambia y queda auditado, con un aviso sin correos',
      async (_name, fail) => {
        fail();
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

        try {
          await expect(change()).resolves.toMatchObject({
            email: 'nuevo@empresa.com',
            companyContactSync: 'FAILED',
          });

          expect(warn).toHaveBeenCalledTimes(1);
          expect(JSON.stringify(warn.mock.calls)).not.toContain('@empresa.com');
        } finally {
          warn.mockRestore();
        }
        expect(loginEmailAudits()).toHaveLength(1);
      },
    );

    it.each([
      [
        'ya está en uso',
        () => useTransaction(buildUserEntity({ id: 'usr-otro' })),
        ConflictException,
      ],
      [
        'llega con la contraseña equivocada',
        () => (bcrypt.compare as unknown as jest.Mock).mockResolvedValue(false),
        BadRequestException,
      ],
    ])('un correo que %s no toca la empresa ni se audita', async (_name, arrange, error) => {
      arrange();

      await expect(change()).rejects.toThrow(error);

      expect(tenantServiceMock.updateTenantSelfProfile).not.toHaveBeenCalled();
      expect(loginEmailAudits()).toEqual([]);
    });
  });

  it('P-09: cuenta el fallo de currentPassword y bloquea al quinto intento', async () => {
    const actorId = 'usr-00000000-0000-4000-a000-000000000001';
    const entity = buildUserEntity({ id: actorId, failedLoginAttempts: 4, lockedUntil: null });
    const manager = setupRunInTenantSchema({
      findOne: jest.fn().mockResolvedValue(entity),
    });
    (bcrypt.compare as unknown as jest.Mock).mockResolvedValue(false);

    await expect(
      service.changeLoginEmail(
        actorId,
        { email: 'nuevo@empresa.com', currentPassword: 'Clave1!Errada' },
        actorId,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      actorId,
      expect.objectContaining({ failedLoginAttempts: 5, lockedUntil: expect.any(Date) }),
    );
    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.ACCOUNT_LOCKED }),
    );
  });

  it('P-09: el rechazo se lanza tras confirmar, para no deshacer el contador', async () => {
    const actorId = 'usr-00000000-0000-4000-a000-000000000001';
    const manager = {
      findOne: jest.fn().mockResolvedValue(buildUserEntity({ id: actorId })),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    let committed = false;
    mockRunInTenantSchema.mockImplementationOnce(
      async (_ds: unknown, _schema: string, callback: (qr: unknown) => Promise<unknown>) => {
        const result = await callback({ manager });
        committed = true;
        return result;
      },
    );
    (bcrypt.compare as unknown as jest.Mock).mockResolvedValue(false);

    await expect(
      service.changeLoginEmail(
        actorId,
        { email: 'nuevo@empresa.com', currentPassword: 'Clave1!Errada' },
        actorId,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(committed).toBe(true);
    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      actorId,
      expect.objectContaining({ failedLoginAttempts: 1 }),
    );
    expect(manager.findOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
    );
  });

  it('P-09: rechaza con 401 cuando la cuenta esta en lockout', async () => {
    const actorId = 'usr-00000000-0000-4000-a000-000000000001';
    const entity = buildUserEntity({
      id: actorId,
      failedLoginAttempts: 5,
      lockedUntil: new Date(Date.now() + 10 * 60 * 1000),
    });
    setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(entity) });
    (bcrypt.compare as unknown as jest.Mock).mockClear();
    (bcrypt.compare as unknown as jest.Mock).mockResolvedValue(true);

    await expect(
      service.changeLoginEmail(
        actorId,
        { email: 'nuevo@empresa.com', currentPassword: 'Actual1!Segura' },
        actorId,
      ),
    ).rejects.toThrow(UnauthorizedException);

    expect(bcrypt.compare).not.toHaveBeenCalled();
  });
});
