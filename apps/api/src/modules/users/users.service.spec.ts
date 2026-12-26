/**
 * Tests unitarios de UsersService — Sprint 1.
 *
 * Verifica:
 * - findAll(): retorna lista paginada de usuarios del tenant con cursor-based pagination.
 * - findOne(): retorna usuario por id; lanza NotFoundException si no existe.
 * - create(): crea usuario con email en texto plano; lanza ConflictException si email ya existe.
 * - create(): genera password temporal cuando dto.password no se provee.
 * - create(): registra evento AuditAction.CREATE.
 * - update(): actualiza status y/o rol; lanza NotFoundException si no existe.
 * - update(): lanza ForbiddenException si el actor no es ADMIN y no es el propio usuario.
 * - update(): registra evento AuditAction.UPDATE con oldValue/newValue.
 * - remove(): realiza soft delete; lanza NotFoundException si no existe.
 * - remove(): lanza BadRequestException si el actor intenta eliminarse a si mismo.
 * - remove(): lanza ForbiddenException al intentar eliminar a un ADMIN (RF-RBAC-04).
 * - remove(): registra evento AuditAction.DELETE.
 *
 * MOCKS:
 * - @iwana/db: runInTenantSchema + TenantContext.getOrThrow() controlables.
 * - AuditService.log: void mock para verificar eventos.
 *
 * SEGURIDAD: Sin PII real — todos los datos son ficticios de prueba.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import * as bcrypt from 'bcryptjs';
import { DataSource, IsNull } from 'typeorm';
import { RefreshToken, User } from '@iwana/db';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  AccessPermissionKey,
  PlatformRole,
  UserRole,
  UserStatus,
  AuditAction,
  DocumentType,
  USERS_BULK_CREATE_QUEUE,
} from '@iwana/shared';
import { UsersService } from './users.service';
import { ConfigService } from '@nestjs/config';
import { MailerService } from '../mailer/mailer.service';
import { AuditService } from '../audit/audit.service';
import { PlatformAuditService } from '../audit/platform-audit.service';
import { SearchQueueService } from '../search/search-queue.service';
import { TenantService } from '../tenant/tenant.service';
import { REDIS_CLIENT } from '../redis/redis.module';
import { AccessControlService } from '../access-control/access-control.service';
import { EffectivePermissionsService } from '../access-control/services/effective-permissions.service';
import { accessControlServiceMock } from './tests/access-control-service.mock';
import type { UsersReader } from './users-reader';

jest.mock('bcryptjs', () => {
  const actual = jest.requireActual('bcryptjs') as Record<string, unknown>;
  return {
    ...actual,
    compare: jest.fn(),
    hash: jest.fn(async (value: string) => `hashed:${value}`),
  };
});

// ---------------------------------------------------------------------------
// Mock global de @iwana/db
// ---------------------------------------------------------------------------

const mockRunInTenantSchema = jest.fn();
const mockTenantContextGetOrThrow = jest.fn();

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db') as Record<string, unknown>;
  return {
    ...actual,
    runInTenantSchema: (...args: Parameters<typeof mockRunInTenantSchema>) =>
      mockRunInTenantSchema(...args),
    TenantContext: {
      getOrThrow: () => mockTenantContextGetOrThrow(),
    },
  };
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Contexto de tenant generico para todos los tests */
const MOCK_TENANT_CTX = {
  tenantId: 'ten-00000000-0000-4000-a000-000000000001',
  schemaName: 'tenant_test',
  tenantSlug: 'test',
};

/** Actor administrativo generico (H-02) — no es PII real */
const ACTOR_ID = 'usr-00000000-0000-4000-a000-000000000099';

/** Lectores (D-1, D-3): ADMIN lo tiene todo; el resto, solo lo que se le da. */
const ALL_USERS_KEYS = [
  AccessPermissionKey.USERS_READ,
  AccessPermissionKey.USERS_MANAGE,
  AccessPermissionKey.USERS_EXPORT,
  AccessPermissionKey.USERS_SECURITY_READ,
  AccessPermissionKey.USERS_DATA_MANAGE,
];
const readerOf = (
  userId: string,
  permissions: readonly AccessPermissionKey[],
  platform = false,
): UsersReader => ({ userId, platform, permissions: new Set(permissions) });
const ADMIN_READER = readerOf(ACTOR_ID, ALL_USERS_KEYS);
const ADMIN_SELF = 'usr-admin-00000000-0000-4000-a000-0000000000aa';

const READ_ONLY_READER = readerOf(ACTOR_ID, [
  AccessPermissionKey.USERS_READ,
  AccessPermissionKey.USERS_EXPORT,
]);
/** Campos que solo salen con `users.security.read` (D-3). */
const SECURITY_FIELDS = [
  'role',
  'mfaEnabled',
  'mfaRequired',
  'emailVerified',
  'passwordResetRequired',
  'lastLoginAt',
  'isPrincipalAdmin',
] as const;

/** Usuario base que retorna el mock del manager */
function buildUserEntity(
  overrides: Partial<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    id: 'usr-00000000-0000-4000-a000-000000000001',
    email: 'usuario.mock@empresa.com',
    emailHash: 'hash-mock',
    passwordHash: 'hashed-pw',
    role: UserRole.NOC,
    status: UserStatus.ACTIVE,
    tenantId: MOCK_TENANT_CTX.tenantId,
    mfaEnabled: false,
    mfaSecret: null,
    mfaRequired: false,
    isOperationalResource: false,
    passwordResetRequired: false,
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastLoginAt: null,
    emailVerified: false,
    emailVerificationToken: null,
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
    deletedAt: null,
    // Campos de perfil (todos null por defecto)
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

type MockQr = {
  manager: {
    findOne: jest.Mock;
    find: jest.Mock;
    count: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    update: jest.Mock;
    softRemove: jest.Mock;
    restore: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  query: jest.Mock;
};

/**
 * Configura mockRunInTenantSchema para ejecutar el callback con un QR mockeado.
 * Retorna las funciones del manager para inspeccion en tests.
 */
function setupRunInTenantSchema(
  managerOverrides: Partial<MockQr['manager']> = {},
  queryImpl?: jest.Mock,
): MockQr['manager'] & { query: jest.Mock } {
  const mgr: MockQr['manager'] = {
    findOne: jest.fn(),
    find: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0),
    create: jest.fn().mockImplementation((_entity: unknown, data: unknown) => data),
    // save() en TypeORM muta el objeto pasado (popula id, timestamps). El mock lo simula.
    save: jest
      .fn()
      .mockImplementation(async (_entity: unknown, entityInstance: Record<string, unknown>) => {
        if (!entityInstance['id'])
          entityInstance['id'] = 'usr-generated-00000000-0000-4000-a000-000000000001';
        if (!entityInstance['createdAt'])
          entityInstance['createdAt'] = new Date('2026-01-15T12:00:00.000Z');
        return entityInstance;
      }),
    softRemove: jest.fn().mockResolvedValue(undefined),
    restore: jest.fn().mockResolvedValue(undefined),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    createQueryBuilder: jest.fn(),
    ...managerOverrides,
  };

  const query = queryImpl ?? jest.fn().mockResolvedValue([]);

  mockRunInTenantSchema.mockImplementation(
    async (
      _ds: unknown,
      _schema: string,
      callback: (qr: { manager: typeof mgr; query: typeof query }) => Promise<unknown>,
    ) => callback({ manager: mgr, query }),
  );

  return { ...mgr, query };
}

// ---------------------------------------------------------------------------
// Suite principal
// ---------------------------------------------------------------------------

describe('UsersService', () => {
  let service: UsersService;
  let auditServiceMock: { log: jest.Mock; logWithin: jest.Mock };
  let platformAuditMock: { log: jest.Mock };
  let tenantServiceMock: {
    updateTenantSelfProfile: jest.Mock;
    getPrincipalAdminUserId: jest.Mock;
    setPrincipalAdminUserId: jest.Mock;
  };
  let searchQueueServiceMock: { enqueueUserUpsert: jest.Mock; enqueueUserDelete: jest.Mock };
  let redisMock: { get: jest.Mock; set: jest.Mock };
  let mailerServiceMock: { sendMail: jest.Mock };
  let configServiceMock: { get: jest.Mock };
  let effectivePermissionsMock: { invalidateUserPermissions: jest.Mock };
  let accessControlMock: ReturnType<typeof accessControlServiceMock>;
  let bulkQueueMock: {
    add: jest.Mock;
    getJob: jest.Mock;
  };

  beforeEach(async () => {
    mockRunInTenantSchema.mockReset();
    mockTenantContextGetOrThrow.mockReset();
    mockTenantContextGetOrThrow.mockReturnValue(MOCK_TENANT_CTX);

    auditServiceMock = { log: jest.fn(), logWithin: jest.fn().mockResolvedValue(undefined) };
    platformAuditMock = { log: jest.fn().mockResolvedValue(undefined) };
    tenantServiceMock = {
      updateTenantSelfProfile: jest.fn(),
      // ADR-063: sin designacion por defecto — ningun usuario es principal.
      getPrincipalAdminUserId: jest.fn().mockResolvedValue(null),
      setPrincipalAdminUserId: jest.fn(),
    };
    searchQueueServiceMock = {
      enqueueUserUpsert: jest.fn(),
      enqueueUserDelete: jest.fn(),
    };
    redisMock = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
    };
    mailerServiceMock = { sendMail: jest.fn().mockResolvedValue(undefined) };
    configServiceMock = {
      get: jest.fn().mockImplementation((key: string, def?: unknown) => {
        if (key === 'FRONTEND_URL') return 'http://localhost:3001';
        return def;
      }),
    };
    effectivePermissionsMock = {
      invalidateUserPermissions: jest.fn().mockResolvedValue(undefined),
    };
    bulkQueueMock = {
      add: jest.fn().mockResolvedValue({ id: 'job-bulk-1' }),
      getJob: jest.fn().mockResolvedValue(null),
    };

    accessControlMock = accessControlServiceMock();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: DataSource, useValue: {} },
        { provide: AuditService, useValue: auditServiceMock },
        { provide: PlatformAuditService, useValue: platformAuditMock },
        { provide: TenantService, useValue: tenantServiceMock },
        { provide: SearchQueueService, useValue: searchQueueServiceMock },
        { provide: EffectivePermissionsService, useValue: effectivePermissionsMock },
        { provide: AccessControlService, useValue: accessControlMock },
        { provide: REDIS_CLIENT, useValue: redisMock },
        { provide: MailerService, useValue: mailerServiceMock },
        { provide: ConfigService, useValue: configServiceMock },
        { provide: getQueueToken(USERS_BULK_CREATE_QUEUE), useValue: bulkQueueMock },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  // -------------------------------------------------------------------------
  // findAll
  // -------------------------------------------------------------------------

  describe('findAll()', () => {
    it('retorna lista paginada de usuarios', async () => {
      const userEntity = buildUserEntity();
      setupRunInTenantSchema({
        find: jest.fn().mockResolvedValue([userEntity]),
        count: jest.fn().mockResolvedValue(1),
      });

      const result = await service.findAll({});

      expect(result.data).toHaveLength(1);
      expect(result.meta.total).toBe(1);
      expect(result.meta.nextCursor).toBeNull();
      expect(result.meta.capabilities.randomAccess).toBe(false);
      expect(result.meta.mode).toBe('cursor');
      expect(result.meta.limit).toBe(50);
      expect(result.meta.hasMore).toBe(false);
    });

    it('indica nextCursor cuando hay mas items', async () => {
      // limit=2, find retorna 3 (limit+1) → nextCursor debe ser el id del segundo
      const users = [
        buildUserEntity({ id: 'id-1' }),
        buildUserEntity({ id: 'id-2' }),
        buildUserEntity({ id: 'id-3' }),
      ];
      setupRunInTenantSchema({
        find: jest.fn().mockResolvedValue(users),
        count: jest.fn().mockResolvedValue(3),
      });

      const result = await service.findAll({ limit: 2 });

      // Con limit=2, slice deja [id-1, id-2] y nextCursor = 'id-2'
      expect(result.data).toHaveLength(2);
      expect(result.meta.nextCursor).toBe('id-2');
      expect(result.meta.capabilities.randomAccess).toBe(false);
      expect(result.meta.mode).toBe('cursor');
      expect(result.meta.limit).toBe(2);
      expect(result.meta.hasMore).toBe(true);
    });

    it('limita la página al último resultado disponible con el filtro aplicado', async () => {
      const find = jest.fn().mockResolvedValue([buildUserEntity()]);
      const count = jest.fn().mockResolvedValue(21);
      setupRunInTenantSchema({ find, count });

      const result = await service.findAll({ page: 3, limit: 20, status: UserStatus.ACTIVE });

      expect(count).toHaveBeenCalledWith(User, { where: { status: UserStatus.ACTIVE } });
      expect(find).toHaveBeenCalledWith(User, {
        where: { status: UserStatus.ACTIVE },
        order: { id: 'ASC' },
        skip: 20,
        take: 20,
      });
      expect(result.meta).toMatchObject({
        mode: 'page',
        page: 2,
        totalPages: 2,
        total: 21,
        nextCursor: null,
        capabilities: { randomAccess: true },
      });
    });

    it('aplica el límite y desplazamiento después de contar la búsqueda', async () => {
      const query = jest
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([{ total: 42 }])
        .mockResolvedValueOnce([]);
      setupRunInTenantSchema({}, query);

      const result = await service.findAll({ page: 2, limit: 20, search: 'nombre' });

      expect(query).toHaveBeenLastCalledWith(
        expect.stringContaining('ORDER BY id ASC LIMIT $3 OFFSET $4'),
        ['nombre', '%nombre%', 20, 20],
      );
      expect(result.meta).toMatchObject({ page: 2, totalPages: 3, total: 42, hasMore: true });
    });

    it('ordena por fecha antes de paginar y conserva el filtro de estado', async () => {
      const query = jest
        .fn()
        .mockResolvedValueOnce([{ total: 41 }])
        .mockResolvedValueOnce([]);
      setupRunInTenantSchema({}, query);

      const result = await service.findAll({
        page: 2,
        limit: 20,
        status: UserStatus.ACTIVE,
        sort: { by: 'created', dir: 'desc' },
      });

      expect(query).toHaveBeenLastCalledWith(
        expect.stringContaining('status = $1 ORDER BY created_at DESC, id ASC LIMIT $2 OFFSET $3'),
        [UserStatus.ACTIVE, 20, 20],
      );
      expect(result.meta).toMatchObject({
        page: 2,
        sort: { by: 'created', dir: 'desc' },
        capabilities: {
          sortableFields: ['user', 'role', 'created', 'status', 'mfa', 'reset', 'lastLogin'],
        },
      });
    });

    it.each([
      ['status', 'status::text', 'asc', 'ASC'],
      ['mfa', 'NOT mfa_enabled', 'desc', 'DESC'],
      ['reset', 'password_reset_required', 'asc', 'ASC'],
      ['lastLogin', 'last_login_at', 'desc', 'DESC NULLS LAST'],
    ] as const)('ordena la columna %s antes de paginar', async (by, expression, dir, direction) => {
      const query = jest
        .fn()
        .mockResolvedValueOnce([{ total: 42 }])
        .mockResolvedValueOnce([]);
      setupRunInTenantSchema({}, query);

      await service.findAll({ page: 2, limit: 20, sort: { by, dir } });

      expect(query).toHaveBeenLastCalledWith(
        expect.stringContaining(`ORDER BY ${expression} ${direction}, id ASC LIMIT $1 OFFSET $2`),
        [20, 20],
      );
    });

    it('busca por nombre en SQL (pg_trgm) y pagina después del filtro', async () => {
      const entity = buildUserEntity({
        firstName: 'Liliana',
        lastName: 'Ramirez',
        email: 'liliana@empresa.com',
      });
      const query = jest
        .fn()
        .mockResolvedValueOnce(undefined) // set_config
        .mockResolvedValueOnce([{ total: 1 }])
        .mockResolvedValueOnce([
          {
            id: entity.id,
            email: entity.email,
            email_hmac: entity.emailHash,
            password_hash: entity.passwordHash,
            role: entity.role,
            status: entity.status,
            tenant_id: entity.tenantId,
            mfa_enabled: entity.mfaEnabled,
            mfa_secret: null,
            mfa_required: entity.mfaRequired,
            is_operational_resource: entity.isOperationalResource,
            password_reset_required: entity.passwordResetRequired,
            first_name: entity.firstName,
            last_name: entity.lastName,
            phone: entity.phone,
            job_title: entity.jobTitle,
            document_type: entity.documentType,
            document_number: entity.documentNumber,
            avatar_url: null,
            email_verified: entity.emailVerified,
            created_at: entity.createdAt,
            updated_at: entity.updatedAt,
            deleted_at: null,
            failed_login_attempts: 0,
          },
        ]);

      setupRunInTenantSchema({}, query);

      const result = await service.findAll({ search: 'liliana', limit: 10 });

      expect(result.data).toHaveLength(1);
      expect(result.meta.total).toBe(1);
      expect(result.data[0]?.firstName).toBe('Liliana');
      expect(query).toHaveBeenCalledWith(expect.stringContaining('set_config'), expect.any(Array));
    });

    it('combina search con filtros de status y role en SQL', async () => {
      const query = jest
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([{ total: 1 }])
        .mockResolvedValueOnce([]);

      setupRunInTenantSchema({}, query);

      await service.findAll({
        search: 'soporte',
        status: UserStatus.ACTIVE,
        role: UserRole.SUPPORT,
      });

      const selectCall = query.mock.calls.find(
        (c: unknown[]) => typeof c[0] === 'string' && String(c[0]).includes('SELECT * FROM users'),
      );
      expect(selectCall?.[0]).toContain('status = $');
      expect(selectCall?.[0]).toContain('role = $');
    });

    it('H-05: cursor se aplica en la query de página, no en el COUNT', async () => {
      const query = jest
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([{ total: 50 }])
        .mockResolvedValueOnce([]);

      setupRunInTenantSchema({}, query);

      await service.findAll({
        search: 'ana',
        cursor: 'usr-00000000-0000-4000-a000-000000000010',
        limit: 10,
      });

      const countCall = query.mock.calls.find(
        (c: unknown[]) =>
          typeof c[0] === 'string' &&
          String(c[0]).includes('COUNT(*)') &&
          String(c[0]).includes('users'),
      );
      const pageCall = query.mock.calls.find(
        (c: unknown[]) => typeof c[0] === 'string' && String(c[0]).includes('SELECT * FROM users'),
      );

      expect(String(countCall?.[0])).not.toContain('id >');
      expect(String(pageCall?.[0])).toContain('id >');
    });
  });

  // -------------------------------------------------------------------------
  // exportUsers
  // -------------------------------------------------------------------------

  describe('exportUsers()', () => {
    it('no entrega datos si la auditoría de la lectura masiva falla', async () => {
      setupRunInTenantSchema(
        {},
        jest
          .fn()
          .mockResolvedValueOnce([{ total: 1 }])
          .mockResolvedValueOnce([{ id: 'usr-a', email: 'a@empresa.test', role: UserRole.NOC }]),
      );
      auditServiceMock.logWithin.mockRejectedValueOnce(new Error('auditoría caída'));

      await expect(service.exportUsers({}, ACTOR_ID, ADMIN_READER)).rejects.toThrow(
        'auditoría caída',
      );
    });

    const exportRow = (id: string, role: UserRole) => ({
      id,
      email: `${id}@empresa.test`,
      role,
      status: UserStatus.ACTIVE,
      tenant_id: MOCK_TENANT_CTX.tenantId,
      first_name: 'Nombre',
      last_name: 'Prueba',
      phone: '3000000000',
      document_type: 'CC',
      document_number: 'DOC-SINT-7781',
      created_at: new Date('2026-01-15T12:00:00.000Z'),
      updated_at: new Date('2026-01-15T12:00:00.000Z'),
      deleted_at: null,
    });

    beforeEach(() => {
      (
        effectivePermissionsMock as unknown as { listAssignedProfileNamesByUser: jest.Mock }
      ).listAssignedProfileNamesByUser = jest
        .fn()
        .mockResolvedValue(new Map([['usr-a', ['Coordinación', 'Soporte nivel 2']]]));
    });

    it('devuelve todos los datos con los roles de empresa y audita solo conteos', async () => {
      const query = jest
        .fn()
        .mockResolvedValueOnce([{ total: 2 }])
        .mockResolvedValueOnce([
          exportRow('usr-a', UserRole.SUPPORT),
          exportRow('usr-b', UserRole.NOC),
        ]);
      setupRunInTenantSchema({}, query);
      tenantServiceMock.getPrincipalAdminUserId.mockResolvedValue('usr-b');

      const result = await service.exportUsers({}, ACTOR_ID, ADMIN_READER);

      expect(result.meta).toEqual({ total: 2, exported: 2, truncated: false, maxRows: 5000 });
      expect(result.data[0]).toMatchObject({
        id: 'usr-a',
        phone: '3000000000',
        documentNumber: 'DOC-SINT-7781',
        companyRoles: ['Coordinación', 'Soporte nivel 2'],
        isPrincipalAdmin: false,
      });
      expect(result.data[1]).toMatchObject({
        id: 'usr-b',
        companyRoles: [],
        isPrincipalAdmin: true,
      });

      const pageCall = query.mock.calls[1] as [string, unknown[]];
      expect(pageCall[0]).toContain('deleted_at IS NULL');
      expect(pageCall[0]).toContain('LIMIT $1');
      expect(pageCall[1]).toEqual([5000]);

      expect(auditServiceMock.logWithin).toHaveBeenCalledWith(
        {
          action: AuditAction.LIST_ACCESS,
          entityType: 'UserExport',
          entityId: 'N/A',
          userId: ACTOR_ID,
          tenantId: MOCK_TENANT_CTX.tenantId,
          schemaName: MOCK_TENANT_CTX.schemaName,
          newValue: {
            totalServed: 2,
            totalAvailable: 2,
            truncated: false,
            statusFilter: null,
            roleFilter: null,
            searchApplied: false,
            securityFieldsServed: true,
          },
        },
        expect.anything(),
      );
      const logged = JSON.stringify(auditServiceMock.logWithin.mock.calls[0]?.[0]);
      expect(logged).not.toContain('@empresa.test');
      expect(logged).not.toContain('DOC-SINT-7781');
    });

    it('aplica los mismos filtros que el listado y marca la exportación truncada', async () => {
      const query = jest
        .fn()
        .mockResolvedValueOnce(undefined) // set_config
        .mockResolvedValueOnce([{ total: 7000 }])
        .mockResolvedValueOnce([exportRow('usr-a', UserRole.SUPPORT)]);
      setupRunInTenantSchema({}, query);

      const result = await service.exportUsers(
        { status: UserStatus.ACTIVE, role: UserRole.SUPPORT, search: 'Ána' },
        ACTOR_ID,
        ADMIN_READER,
      );

      const pageCall = query.mock.calls[2] as [string, unknown[]];
      expect(pageCall[0]).toContain('status = $1');
      expect(pageCall[0]).toContain('role = $2');
      expect(pageCall[0]).toContain('ILIKE $4');
      expect(pageCall[1]).toEqual([UserStatus.ACTIVE, UserRole.SUPPORT, 'ana', '%ana%', 5000]);
      expect(result.meta.truncated).toBe(true);
      expect(auditServiceMock.logWithin).toHaveBeenCalledWith(
        expect.objectContaining({
          newValue: expect.objectContaining({
            truncated: true,
            statusFilter: UserStatus.ACTIVE,
            roleFilter: UserRole.SUPPORT,
            searchApplied: true,
          }),
        }),
        expect.anything(),
      );
      // El texto de búsqueda no entra en la auditoría: puede contener datos personales.
      expect(JSON.stringify(auditServiceMock.logWithin.mock.calls[0]?.[0])).not.toContain('ana');
    });
  });

  describe('searchForPicker()', () => {
    it('retorna vacío si q está en blanco', async () => {
      const result = await service.searchForPicker({ q: '  ', status: UserStatus.ACTIVE });
      expect(result).toEqual({ data: [], total: 0 });
      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
    });

    it('mapea label/sublabel y respeta total > data.length', async () => {
      const query = jest
        .fn()
        .mockResolvedValueOnce(undefined) // set_config
        .mockResolvedValueOnce([{ total: 25 }])
        .mockResolvedValueOnce([
          {
            id: 'usr-1',
            email: 'ana@empresa.com',
            first_name: 'Ana',
            last_name: 'Lopez',
            job_title: 'Soporte',
          },
        ]);

      setupRunInTenantSchema({}, query);

      const result = await service.searchForPicker({
        q: 'ana',
        status: UserStatus.ACTIVE,
        limit: 20,
      });

      expect(result.total).toBe(25);
      expect(result.data).toEqual([
        { id: 'usr-1', label: 'Ana Lopez', sublabel: 'ana@empresa.com' },
      ]);
      expect(result.data.length).toBeLessThan(result.total);
    });
  });

  describe('resetPassword()', () => {
    it('genera password temporal y activa passwordResetRequired cuando no se provee password', async () => {
      const targetUser = buildUserEntity({ id: 'usr-target', role: UserRole.NOC });
      const mgr = setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(targetUser) });

      const result = await service.resetPassword(
        'usr-target',
        'usr-admin',
        UserRole.ADMIN,
        '127.0.0.1',
      );

      expect(typeof result.temporaryPassword).toBe('string');
      expect(result.temporaryPassword).toHaveLength(32);
      expect(result).not.toHaveProperty('expiresAt');
      expect(mgr.save).toHaveBeenCalled();
      // El reset administrativo reinicia el estado de credencial completo,
      // no solo el hash — ver el test de regresion siguiente.
      expect(mgr.save).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          passwordResetRequired: true,
          passwordResetToken: null,
          passwordResetTokenExpiresAt: null,
          passwordResetExpiresAt: null,
          failedLoginAttempts: 0,
          lockedUntil: null,
        }),
      );
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.PASSWORD_CHANGED,
          entityType: 'UserPasswordReset',
          entityId: 'usr-target',
        }),
      );
      // Cierra las sesiones abiertas en la misma transacción, solo las vigentes.
      expect(mgr.update).toHaveBeenCalledWith(
        RefreshToken,
        { userId: 'usr-target', revokedAt: IsNull() },
        { revokedAt: expect.any(Date), revokeReason: 'ADMIN' },
      );
      // B-01/B-02: la misma vía corta también los access tokens ya emitidos.
      expect(redisMock.set).toHaveBeenCalledWith(
        `session:revoked-after:${MOCK_TENANT_CTX.tenantId}:usr-target`,
        expect.any(String),
        'EX',
        900,
      );
    });

    it('P-5: la plataforma no reinicia la clave de un ADMIN, ni siquiera la del principal (403, sin escribir)', async () => {
      const mgr = setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(buildUserEntity({ role: UserRole.ADMIN })),
      });

      await expect(
        service.resetPassword(
          'usr-target',
          'usr-platform',
          PlatformRole.SYSTEM_ADMIN,
          '::1',
          undefined,
          undefined,
          'platform',
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(mgr.save).not.toHaveBeenCalled();
      expect(auditServiceMock.log).not.toHaveBeenCalled();
      expect(platformAuditMock.log).not.toHaveBeenCalled();
    });

    it('D-7.5: la plataforma reinicia la clave de quien no es ADMIN y queda en las dos auditorías', async () => {
      setupRunInTenantSchema({
        findOne: jest
          .fn()
          .mockResolvedValue(buildUserEntity({ id: 'usr-target', role: UserRole.SUPPORT })),
      });

      await service.resetPassword(
        'usr-target',
        'usr-platform',
        PlatformRole.SYSTEM_ADMIN,
        '127.0.0.1',
        undefined,
        undefined,
        'platform',
      );

      const entry = expect.objectContaining({
        action: AuditAction.PASSWORD_CHANGED,
        entityId: 'usr-target',
        userId: 'usr-platform',
      });
      expect(auditServiceMock.log).toHaveBeenCalledWith(entry);
      expect(platformAuditMock.log).toHaveBeenCalledWith(entry);
    });

    it('SR-4: el actor se reconoce por su tipo de token, no por la cadena del rol', async () => {
      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(buildUserEntity({ role: UserRole.ADMIN })),
      });

      // Un token del tenant con rol «SYSTEM_ADMIN» no es plataforma: tampoco toca a un ADMIN.
      await expect(
        service.resetPassword('usr-target', 'usr-x', PlatformRole.SYSTEM_ADMIN, '::1'),
      ).rejects.toThrow(ForbiddenException);
      expect(platformAuditMock.log).not.toHaveBeenCalled();
    });

    it('bloquea la fila: un cambio simultáneo del titular no deja la temporal como definitiva', async () => {
      const mgr = setupRunInTenantSchema({
        findOne: jest
          .fn()
          .mockResolvedValue(buildUserEntity({ id: 'usr-target', role: UserRole.NOC })),
      });

      await service.resetPassword('usr-target', 'usr-admin', UserRole.ADMIN, '127.0.0.1');

      expect(mgr.findOne).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
      );
    });

    it('limpia bloqueo y expiracion heredados que impedirían el primer ingreso con la clave temporal', async () => {
      // Regresion del bug reportado: la clave temporal generada desde la consola
      // no permitia ingresar porque el reset no tocaba lockedUntil (login la
      // rechaza antes de comparar el hash) ni passwordResetExpiresAt (expiracion
      // vieja del bootstrap de soporte, ya vencida, la marcaba como expirada).
      const targetUser = buildUserEntity({
        id: 'usr-target',
        role: UserRole.NOC,
        failedLoginAttempts: 5,
        lockedUntil: new Date(Date.now() + 15 * 60 * 1000),
        passwordResetToken: 'token-recuperacion-vigente',
        passwordResetTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
        passwordResetExpiresAt: new Date(Date.now() - 60 * 1000),
      });
      const mgr = setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(targetUser) });

      await service.resetPassword('usr-target', 'usr-admin', UserRole.ADMIN, '127.0.0.1');

      expect(mgr.save).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          failedLoginAttempts: 0,
          lockedUntil: null,
          passwordResetToken: null,
          passwordResetTokenExpiresAt: null,
          passwordResetExpiresAt: null,
          passwordResetRequired: true,
        }),
      );
    });

    it('rechaza cuando ADMIN intenta resetear a SYSTEM_ADMIN', async () => {
      const targetUser = buildUserEntity({
        id: 'usr-platform',
        role: PlatformRole.SYSTEM_ADMIN as unknown as UserRole,
      });
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(targetUser) });

      await expect(
        service.resetPassword('usr-platform', 'usr-admin', UserRole.ADMIN, '127.0.0.1'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('usa bcrypt 12 rounds para hashear un password provisto', async () => {
      const targetUser = buildUserEntity({ id: 'usr-target', role: UserRole.NOC });
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(targetUser) });
      const hashMock = bcrypt.hash as jest.MockedFunction<typeof bcrypt.hash>;

      await service.resetPassword(
        'usr-target',
        'usr-admin',
        UserRole.ADMIN,
        '127.0.0.1',
        'PasswordTemporal!123',
      );

      expect(hashMock).toHaveBeenCalledWith('PasswordTemporal!123', 12);
    });

    it('lanza NotFoundException si usuario no existe', async () => {
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(null) });

      await expect(
        service.resetPassword('usr-missing', 'usr-admin', UserRole.ADMIN, '127.0.0.1'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('findMe()', () => {
    it('retorna el perfil del actor autenticado', async () => {
      const entity = buildUserEntity({ id: 'usr-self', firstName: 'Ana', lastName: 'Perez' });
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(entity) });

      const result = await service.findMe('usr-self');

      expect(result.id).toBe('usr-self');
      expect(result.documentNumber).toBeNull();
    });

    it('lanza NotFoundException si actor no existe', async () => {
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(null) });

      await expect(service.findMe('usr-missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('updateMe()', () => {
    it('actualiza solo campos de perfil propio y preserva role/status', async () => {
      const entity = buildUserEntity({
        id: 'usr-self',
        role: UserRole.NOC,
        status: UserStatus.ACTIVE,
      });
      const mgr = setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(entity) });

      const result = await service.updateMe(
        'usr-self',
        {
          firstName: 'Andrea',
          jobTitle: 'Soporte L2',
          documentNumber: '123456789',
        },
        '127.0.0.1',
      );

      expect(result.firstName).toBe('Andrea');
      expect(entity.role).toBe(UserRole.NOC);
      expect(entity.status).toBe(UserStatus.ACTIVE);
      expect(mgr.save).toHaveBeenCalled();
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.UPDATE,
          entityType: 'UserProfile',
          entityId: 'usr-self',
        }),
      );
    });

    it('lanza NotFoundException si el perfil propio no existe', async () => {
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(null) });

      await expect(service.updateMe('usr-missing', {}, '127.0.0.1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('changeLoginEmail()', () => {
    it('actualiza el email de acceso del propio usuario y sincroniza el contactEmail si es el admin principal', async () => {
      const actorId = 'usr-admin-principal';
      const entity = buildUserEntity({
        id: actorId,
        role: UserRole.ADMIN,
        emailHash: 'hash-actual',
        passwordHash: '$2b$12$hash',
        createdAt: new Date('2025-01-01T00:00:00.000Z'),
      });
      const mgr = setupRunInTenantSchema({
        findOne: jest
          .fn()
          .mockResolvedValueOnce(entity)
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(entity),
      });
      (bcrypt.compare as unknown as jest.Mock).mockImplementation(async () => true);
      tenantServiceMock.getPrincipalAdminUserId.mockResolvedValue(actorId);

      const result = await service.changeLoginEmail(
        actorId,
        {
          email: 'principal.nuevo@empresa.com',
          currentPassword: 'Passw0rd!Segura',
        },
        actorId,
      );

      expect(result.email).toBe('principal.nuevo@empresa.com');
      expect(mgr.save).toHaveBeenCalled();
      expect(tenantServiceMock.updateTenantSelfProfile).toHaveBeenCalledWith(
        MOCK_TENANT_CTX.tenantId,
        { contactEmail: 'principal.nuevo@empresa.com' },
        actorId,
      );
    });

    it('no sincroniza contactEmail cuando el usuario no es el admin principal', async () => {
      const actorId = 'usr-secundario';
      const entity = buildUserEntity({
        id: actorId,
        role: UserRole.SUPPORT,
        emailHash: 'hash-secundario',
        passwordHash: '$2b$12$hash',
      });
      const principalAdmin = buildUserEntity({
        id: 'usr-admin-principal',
        role: UserRole.ADMIN,
        createdAt: new Date('2025-01-01T00:00:00.000Z'),
      });
      setupRunInTenantSchema({
        findOne: jest
          .fn()
          .mockResolvedValueOnce(entity)
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(principalAdmin),
      });
      (bcrypt.compare as unknown as jest.Mock).mockImplementation(async () => true);

      await service.changeLoginEmail(
        actorId,
        {
          email: 'operador.nuevo@empresa.com',
          currentPassword: 'Passw0rd!Segura',
        },
        actorId,
      );

      expect(tenantServiceMock.updateTenantSelfProfile).not.toHaveBeenCalled();
    });

    it('rechaza el cambio cuando la contraseña actual no coincide', async () => {
      const actorId = 'usr-admin-principal';
      const entity = buildUserEntity({ id: actorId, passwordHash: '$2b$12$hash' });
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(entity) });
      (bcrypt.compare as unknown as jest.Mock).mockImplementation(async () => false);

      await expect(
        service.changeLoginEmail(
          actorId,
          {
            email: 'principal.nuevo@empresa.com',
            currentPassword: 'incorrecta',
          },
          actorId,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('H-08: lanza ForbiddenException (403) si el actor no es el dueño del id', async () => {
      const entity = buildUserEntity({ id: 'usr-target', passwordHash: '$2b$12$hash' });
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(entity) });

      await expect(
        service.changeLoginEmail(
          'usr-target',
          {
            email: 'nuevo@empresa.com',
            currentPassword: 'Passw0rd!Segura',
          },
          'usr-otro-actor',
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('changeLoginEmailAsAdmin()', () => {
    it('P-5: la plataforma no cambia el correo de un ADMIN, sea o no el principal (403, sin escribir)', async () => {
      for (const principalId of ['usr-admin-secundario', 'usr-admin-principal-otro']) {
        const targetUser = buildUserEntity({
          id: 'usr-admin-secundario',
          role: UserRole.ADMIN,
          emailHash: 'hash-viejo',
        });
        const mgr = setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(targetUser) });
        tenantServiceMock.getPrincipalAdminUserId.mockResolvedValue(principalId);

        await expect(
          service.changeLoginEmailAsAdmin(
            'usr-admin-secundario',
            { email: 'admin.secundario.nuevo@empresa.com' },
            'usr-sysadmin-operador',
            PlatformRole.SYSTEM_ADMIN,
            undefined,
            'platform',
          ),
        ).rejects.toThrow(ForbiddenException);
        expect(mgr.save).not.toHaveBeenCalled();
      }
      expect(auditServiceMock.log).not.toHaveBeenCalled();
      expect(platformAuditMock.log).not.toHaveBeenCalled();
    });

    it('D-7.5: la plataforma cambia el correo de quien no es ADMIN y queda en las dos auditorías', async () => {
      const targetUser = buildUserEntity({
        id: 'usr-soporte',
        role: UserRole.SUPPORT,
        emailHash: 'hash-viejo',
      });
      const mgr = setupRunInTenantSchema({
        findOne: jest
          .fn()
          .mockResolvedValueOnce(targetUser)
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(targetUser),
      });
      tenantServiceMock.getPrincipalAdminUserId.mockResolvedValue('usr-admin-principal');

      const result = await service.changeLoginEmailAsAdmin(
        'usr-soporte',
        { email: 'soporte.nuevo@empresa.com' },
        'usr-sysadmin-operador',
        PlatformRole.SYSTEM_ADMIN,
        undefined,
        'platform',
      );

      expect(result.email).toBe('soporte.nuevo@empresa.com');
      expect(mgr.save).toHaveBeenCalled();
      const entry = expect.objectContaining({
        action: AuditAction.UPDATE,
        entityType: 'UserLoginEmailAdmin',
        entityId: 'usr-soporte',
      });
      expect(auditServiceMock.log).toHaveBeenCalledWith(entry);
      expect(platformAuditMock.log).toHaveBeenCalledWith(entry);
    });

    it('una designación como principal a mitad del cambio no escribe la empresa con la fila bloqueada', async () => {
      const targetUser = buildUserEntity({ id: 'usr-soporte', role: UserRole.SUPPORT });
      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValueOnce(targetUser).mockResolvedValueOnce(null),
      });
      tenantServiceMock.getPrincipalAdminUserId
        .mockResolvedValueOnce(null)
        .mockResolvedValue('usr-soporte');

      await service.changeLoginEmailAsAdmin(
        'usr-soporte',
        { email: 'soporte.nuevo@empresa.com' },
        'usr-admin',
        UserRole.ADMIN,
      );

      expect(tenantServiceMock.updateTenantSelfProfile).not.toHaveBeenCalled();
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          newValue: expect.objectContaining({
            loginEmailChanged: true,
            companyContactEmailSynced: false,
          }),
        }),
      );
    });

    it('rechaza cuando ADMIN intenta cambiar email de SYSTEM_ADMIN', async () => {
      const targetUser = buildUserEntity({
        id: 'usr-platform',
        role: PlatformRole.SYSTEM_ADMIN as unknown as UserRole,
      });
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(targetUser) });

      await expect(
        service.changeLoginEmailAsAdmin(
          'usr-platform',
          { email: 'sadmin.nuevo@empresa.com' },
          'usr-admin',
          UserRole.ADMIN,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rechaza cuando el nuevo email ya está en uso por otro usuario', async () => {
      const targetUser = buildUserEntity({ id: 'usr-target', role: UserRole.SUPPORT });
      const existingUser = buildUserEntity({ id: 'usr-other', email: 'ocupado@empresa.com' });
      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValueOnce(targetUser).mockResolvedValueOnce(existingUser),
      });

      await expect(
        service.changeLoginEmailAsAdmin(
          'usr-target',
          { email: 'ocupado@empresa.com' },
          'usr-admin',
          UserRole.ADMIN,
        ),
      ).rejects.toThrow(ConflictException);
    });
  });

  // -------------------------------------------------------------------------
  // findOne
  // -------------------------------------------------------------------------

  describe('findOne()', () => {
    it('retorna UserResponseDto cuando el usuario existe', async () => {
      const entity = buildUserEntity({ role: UserRole.NOC });
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(entity) });

      const result = await service.findOne(entity.id as string, ADMIN_READER);

      expect(result.id).toBe(entity.id);
      expect(result.role).toBe(UserRole.NOC);
    });

    it('lanza NotFoundException cuando el usuario no existe', async () => {
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(null) });

      await expect(service.findOne('nonexistent-id', ADMIN_READER)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('H-08, D-1: lanza ForbiddenException (403) si quien no tiene users.read consulta a otro usuario', async () => {
      const entity = buildUserEntity({ id: 'usr-otro' });
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(entity) });

      await expect(service.findOne('usr-otro', readerOf('usr-noc-self', []))).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  // -------------------------------------------------------------------------
  // create
  // -------------------------------------------------------------------------

  describe('create()', () => {
    it('crea usuario exitosamente con password provisto', async () => {
      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(null), // no existe duplicado
      });

      const result = await service.create(
        {
          email: 'nuevo.usuario@empresa.com',
          role: UserRole.NOC,
          password: 'S3cur3P@ss!word123',
        },
        ACTOR_ID,
      );

      expect(result.id).toBeDefined();
      expect(
        (result as unknown as { temporaryPassword?: string }).temporaryPassword,
      ).toBeUndefined();
    });

    it('genera password temporal cuando no se provee password', async () => {
      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(null),
      });

      const result = await service.create(
        {
          email: 'otro.usuario@empresa.com',
          role: UserRole.NOC,
        },
        ACTOR_ID,
      );

      // La respuesta debe incluir el password temporal
      expect((result as unknown as { temporaryPassword?: string }).temporaryPassword).toBeDefined();
      expect(typeof (result as unknown as { temporaryPassword?: string }).temporaryPassword).toBe(
        'string',
      );
    });

    it('lanza ConflictException si ya existe un usuario con ese email', async () => {
      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(buildUserEntity()), // existe duplicado
      });

      await expect(
        service.create({ email: 'duplicado@empresa.com', role: UserRole.NOC }, ACTOR_ID),
      ).rejects.toThrow(ConflictException);
    });

    it('restaura y reinicializa un usuario previamente eliminado con el mismo email', async () => {
      // Usuario eliminado (soft delete) con el mismo emailHash
      const deletedUser = buildUserEntity({
        id: 'usr-deleted-000',
        deletedAt: new Date('2026-01-01'),
        role: UserRole.ADMIN,
        status: 'SUSPENDED',
      });
      const mgr = setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(deletedUser),
      });
      // restore() debe llamarse para limpiar deletedAt en DB
      (mgr as unknown as Record<string, jest.Mock>)['restore'] = jest
        .fn()
        .mockResolvedValue(undefined);

      const result = await service.create(
        { email: 'restaurado@empresa.com', role: UserRole.NOC },
        ACTOR_ID,
      );

      // El registro restaurado debe tener los nuevos valores
      expect(result.role).toBe(UserRole.NOC);
      expect(result.status).toBe(UserStatus.PENDING_VERIFICATION);
      // No debe lanzar ConflictException
      expect(result.id).toBeDefined();
    });

    it('registra AuditAction.CREATE tras crear el usuario', async () => {
      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(null),
      });

      await service.create({ email: 'audit.test@empresa.com', role: UserRole.NOC }, ACTOR_ID);

      // Procesamos el evento void con un flush de microtasks
      await Promise.resolve();
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: AuditAction.CREATE, entityType: 'User' }),
      );
    });

    it('H-02: audita CREATE con userId del actor e IP, no del usuario creado', async () => {
      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(null),
      });

      await service.create(
        { email: 'actor.audit@empresa.com', role: UserRole.NOC },
        ACTOR_ID,
        '203.0.113.10',
      );
      await Promise.resolve();

      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.CREATE,
          entityType: 'User',
          userId: ACTOR_ID,
          ipAddress: '203.0.113.10',
          newValue: expect.objectContaining({
            role: UserRole.NOC,
            status: UserStatus.PENDING_VERIFICATION,
          }),
        }),
      );
      const call = auditServiceMock.log.mock.calls[0]?.[0] as {
        newValue?: Record<string, unknown>;
      };
      expect(call.newValue).not.toHaveProperty('email');
      expect(call.newValue).not.toHaveProperty('temporaryPassword');
    });

    it('crea usuario con campos de perfil en texto plano en la entidad', async () => {
      let savedEntity: Record<string, unknown> | null = null;
      const mgr = setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(null),
      });
      // Capturar el objeto que se pasa a save() para verificar cifrado
      mgr.save.mockImplementation(
        async (_entity: unknown, entityInstance: Record<string, unknown>) => {
          savedEntity = entityInstance;
          if (!entityInstance['id']) entityInstance['id'] = 'usr-generated-profile';
          return entityInstance;
        },
      );

      await service.create(
        {
          email: 'perfil.completo@empresa.com',
          role: UserRole.NOC,
          firstName: 'Carlos',
          lastName: 'García',
          phone: '+573001234567',
          jobTitle: 'Técnico de soporte',
          documentType: DocumentType.CC,
          documentNumber: '123456789',
          avatarUrl: 'https://cdn.ejemplo.com/avatar.png',
        },
        ACTOR_ID,
      );

      // Los campos del perfil ahora se persisten en texto plano.
      expect(typeof savedEntity!['firstName']).toBe('string');
      expect(savedEntity!['firstName']).toBe('Carlos');
      expect(typeof savedEntity!['lastName']).toBe('string');
      expect(savedEntity!['lastName']).toBe('García');
      // documentNumber también se mantiene en texto plano, aunque no se expone en DTOs.
      expect(typeof savedEntity!['documentNumber']).toBe('string');
      expect(savedEntity!['documentNumber']).toBe('123456789');
      expect(savedEntity!['phone']).toBe('+573001234567');
      expect(savedEntity!['jobTitle']).toBe('Técnico de soporte');
      expect(savedEntity!['documentType']).toBe(DocumentType.CC);
    });

    it('crea usuario sin perfil — campos de perfil quedan null', async () => {
      let savedEntity: Record<string, unknown> | null = null;
      const mgr = setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(null),
      });
      mgr.save.mockImplementation(
        async (_entity: unknown, entityInstance: Record<string, unknown>) => {
          savedEntity = entityInstance;
          if (!entityInstance['id']) entityInstance['id'] = 'usr-sin-perfil';
          return entityInstance;
        },
      );

      await service.create({ email: 'sin.perfil@empresa.com', role: UserRole.NOC }, ACTOR_ID);

      expect(savedEntity!['firstName']).toBeNull();
      expect(savedEntity!['lastName']).toBeNull();
      expect(savedEntity!['phone']).toBeNull();
      expect(savedEntity!['documentNumber']).toBeNull();
    });

    it('persiste mfaRequired=true cuando se envía en el DTO', async () => {
      let savedEntity: Record<string, unknown> | null = null;
      const mgr = setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(null),
      });
      mgr.save.mockImplementation(
        async (_entity: unknown, entityInstance: Record<string, unknown>) => {
          savedEntity = entityInstance;
          if (!entityInstance['id']) entityInstance['id'] = 'usr-mfa-required-true';
          return entityInstance;
        },
      );

      await service.create(
        {
          email: 'mfa.requerido@empresa.com',
          role: UserRole.NOC,
          mfaRequired: true,
        },
        ACTOR_ID,
      );

      expect(savedEntity!['mfaRequired']).toBe(true);
    });

    it('persiste mfaRequired=false por defecto si no se envía en el DTO', async () => {
      let savedEntity: Record<string, unknown> | null = null;
      const mgr = setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(null),
      });
      mgr.save.mockImplementation(
        async (_entity: unknown, entityInstance: Record<string, unknown>) => {
          savedEntity = entityInstance;
          if (!entityInstance['id']) entityInstance['id'] = 'usr-mfa-required-false';
          return entityInstance;
        },
      );

      await service.create({ email: 'sin.mfa@empresa.com', role: UserRole.SUPPORT }, ACTOR_ID);

      expect(savedEntity!['mfaRequired']).toBe(false);
    });

    it('marca operativos por defecto a TECHNICIAN y CONTRACTOR', async () => {
      let savedEntity: Record<string, unknown> | null = null;
      const mgr = setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(null),
      });
      mgr.save.mockImplementation(
        async (_entity: unknown, entityInstance: Record<string, unknown>) => {
          savedEntity = entityInstance;
          if (!entityInstance['id']) entityInstance['id'] = 'usr-operativo-default';
          return entityInstance;
        },
      );

      await service.create({ email: 'operativo@empresa.com', role: UserRole.TECHNICIAN }, ACTOR_ID);

      expect(savedEntity!['isOperationalResource']).toBe(true);
    });

    it('respeta un override explícito de isOperationalResource', async () => {
      let savedEntity: Record<string, unknown> | null = null;
      const mgr = setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(null),
      });
      mgr.save.mockImplementation(
        async (_entity: unknown, entityInstance: Record<string, unknown>) => {
          savedEntity = entityInstance;
          if (!entityInstance['id']) entityInstance['id'] = 'usr-operativo-override';
          return entityInstance;
        },
      );

      await service.create(
        {
          email: 'agenda.general@empresa.com',
          role: UserRole.TECHNICIAN,
          isOperationalResource: false,
        },
        ACTOR_ID,
      );

      expect(savedEntity!['isOperationalResource']).toBe(false);
    });

    it('H-19: mismo Idempotency-Key + mismo payload no crea duplicado', async () => {
      let saveCount = 0;
      const mgr = setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(null),
      });
      mgr.save.mockImplementation(
        async (_entity: unknown, entityInstance: Record<string, unknown>) => {
          saveCount += 1;
          if (!entityInstance['id']) {
            entityInstance['id'] = 'usr-idempotente-001';
          }
          return entityInstance;
        },
      );

      const dto = { email: 'idempotente@empresa.com', role: UserRole.NOC as const };
      const first = await service.create(dto, ACTOR_ID, 'unknown', 'idem-key-create-1');
      expect(first.temporaryPassword).toBeDefined();
      expect(saveCount).toBe(1);
      expect(redisMock.set).toHaveBeenCalled();

      redisMock.get.mockResolvedValue(String((redisMock.set.mock.calls[0] as unknown[])[1]));

      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(
          buildUserEntity({
            id: first.id,
            email: 'idempotente@empresa.com',
            role: UserRole.NOC,
          }),
        ),
      });

      const second = await service.create(dto, ACTOR_ID, 'unknown', 'idem-key-create-1');
      expect(second.id).toBe(first.id);
      expect((second as { temporaryPassword?: string }).temporaryPassword).toBeUndefined();
      expect(saveCount).toBe(1);
    });

    it('H-19: Idempotency-Key nueva permite crear otro usuario', async () => {
      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(null),
      });

      await service.create(
        { email: 'primero@empresa.com', role: UserRole.NOC },
        ACTOR_ID,
        'unknown',
        'idem-key-a',
      );
      await service.create(
        { email: 'segundo@empresa.com', role: UserRole.NOC },
        ACTOR_ID,
        'unknown',
        'idem-key-b',
      );

      expect(redisMock.set).toHaveBeenCalledTimes(2);
    });
  });

  // -------------------------------------------------------------------------
  // update
  // -------------------------------------------------------------------------

  describe('update()', () => {
    const ADMIN_ID = 'usr-admin-00000000-0000-4000-a000-000000000100';
    const TARGET_ID = 'usr-00000000-0000-4000-a000-000000000001';

    it('actualiza status y rol cuando el actor es ADMIN', async () => {
      const entity = buildUserEntity({
        id: TARGET_ID,
        status: UserStatus.ACTIVE,
        role: UserRole.NOC,
      });
      const updatedEntity = buildUserEntity({
        id: TARGET_ID,
        status: UserStatus.SUSPENDED,
        role: UserRole.NOC,
      });
      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(entity),
        save: jest.fn().mockResolvedValue(updatedEntity),
      });

      const result = await service.update(
        TARGET_ID,
        { status: UserStatus.SUSPENDED },
        ADMIN_ID,
        UserRole.ADMIN,
      );

      expect(result.id).toBe(TARGET_ID);
    });

    it('SEC7-04: con cambio de rol o estado toma el bloqueo por empresa antes de leer la fila', async () => {
      const entity = buildUserEntity({
        id: TARGET_ID,
        status: UserStatus.ACTIVE,
        role: UserRole.NOC,
      });
      const mgr = setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(entity),
        save: jest.fn().mockResolvedValue(entity),
      });

      await service.update(TARGET_ID, { status: UserStatus.SUSPENDED }, ADMIN_ID, UserRole.ADMIN);

      expect(accessControlMock.lockAdminGovernanceWithin).toHaveBeenCalledTimes(1);
      expect(accessControlMock.lockAdminGovernanceWithin.mock.invocationCallOrder[0]).toBeLessThan(
        (mgr.findOne as jest.Mock).mock.invocationCallOrder[0]!,
      );
    });

    describe('SEC7A1-01: marca revoked-after', () => {
      const markKey = `session:revoked-after:${MOCK_TENANT_CTX.tenantId}:${TARGET_ID}`;
      const run = (dto: Parameters<UsersService['update']>[1]) =>
        service.update(TARGET_ID, dto, ADMIN_ID, UserRole.ADMIN);
      const entity = () =>
        buildUserEntity({ id: TARGET_ID, status: UserStatus.ACTIVE, role: UserRole.NOC });

      it('un cambio de estado corta los access tokens ya emitidos, con TTL de 15 min', async () => {
        setupRunInTenantSchema({
          findOne: jest.fn().mockResolvedValue(entity()),
          save: jest.fn().mockResolvedValue(entity()),
        });

        await run({ status: UserStatus.SUSPENDED });

        expect(redisMock.set).toHaveBeenCalledWith(markKey, expect.any(String), 'EX', 900);
      });

      it('un cambio de categoría también la escribe', async () => {
        setupRunInTenantSchema({
          findOne: jest.fn().mockResolvedValue(entity()),
          save: jest.fn().mockResolvedValue(entity()),
        });

        await run({ role: UserRole.SUPPORT });

        expect(redisMock.set).toHaveBeenCalledWith(markKey, expect.any(String), 'EX', 900);
      });

      it('reenviar el mismo rol y estado, o editar solo el perfil, no la escribe', async () => {
        setupRunInTenantSchema({
          findOne: jest.fn().mockResolvedValue(entity()),
          save: jest.fn().mockResolvedValue(entity()),
        });

        await run({ role: UserRole.NOC, status: UserStatus.ACTIVE, firstName: 'Ana' });

        expect(
          redisMock.set.mock.calls.some(([key]) => String(key).startsWith('session:revoked-after')),
        ).toBe(false);
      });

      it('si Redis falla la operación falla: no queda un token vivo sin aviso', async () => {
        setupRunInTenantSchema({
          findOne: jest.fn().mockResolvedValue(entity()),
          save: jest.fn().mockResolvedValue(entity()),
        });
        redisMock.set.mockRejectedValue(new Error('redis caído'));

        await expect(run({ status: UserStatus.SUSPENDED })).rejects.toThrow('redis caído');
      });
    });

    it.each([
      [
        'el formulario reenvía rol y estado sin cambiar',
        { status: UserStatus.ACTIVE, role: UserRole.NOC, firstName: 'Ana' },
        ['firstName'],
      ],
      ['cambia el estado', { status: UserStatus.SUSPENDED }, ['status']],
    ])('la auditoría declara solo lo que cambió: %s', async (_caso, dto, campos) => {
      const entity = buildUserEntity({
        id: TARGET_ID,
        status: UserStatus.ACTIVE,
        role: UserRole.NOC,
      });
      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(entity),
        save: jest.fn().mockResolvedValue(entity),
      });

      await service.update(TARGET_ID, dto, ADMIN_ID, UserRole.ADMIN);

      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({ changedFields: campos }),
      );
    });

    it('SEC7-04: una edición solo de perfil no toma el bloqueo', async () => {
      const entity = buildUserEntity({ id: TARGET_ID, role: UserRole.NOC });
      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(entity),
        save: jest.fn().mockResolvedValue(entity),
      });

      await service.update(TARGET_ID, { firstName: 'Ana' }, ADMIN_ID, UserRole.ADMIN);

      expect(accessControlMock.lockAdminGovernanceWithin).not.toHaveBeenCalled();
    });

    it('invalida permisos efectivos al cambiar role o status', async () => {
      const entity = buildUserEntity({
        id: TARGET_ID,
        status: UserStatus.ACTIVE,
        role: UserRole.NOC,
      });
      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(entity),
        save: jest.fn().mockResolvedValue(entity),
      });

      await service.update(
        TARGET_ID,
        { status: UserStatus.SUSPENDED, role: UserRole.SUPPORT },
        ADMIN_ID,
        UserRole.ADMIN,
      );

      expect(effectivePermissionsMock.invalidateUserPermissions).toHaveBeenCalledWith(
        MOCK_TENANT_CTX.tenantId,
        TARGET_ID,
      );
    });

    it('no invalida permisos efectivos si solo cambia el perfil visible', async () => {
      const entity = buildUserEntity({ id: TARGET_ID });
      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(entity),
        save: jest.fn().mockImplementation(async (_e: unknown, instance: unknown) => instance),
      });

      await service.update(TARGET_ID, { firstName: 'Ana' }, ADMIN_ID, UserRole.ADMIN);

      expect(effectivePermissionsMock.invalidateUserPermissions).not.toHaveBeenCalled();
    });

    it('lanza ForbiddenException si no-ADMIN intenta modificar a otro usuario', async () => {
      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(buildUserEntity({ id: TARGET_ID })),
      });

      await expect(
        service.update(TARGET_ID, { status: UserStatus.SUSPENDED }, 'otro-user-id', UserRole.NOC),
      ).rejects.toThrow(ForbiddenException);
    });

    it('lanza NotFoundException si el usuario objetivo no existe', async () => {
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(null) });

      await expect(service.update('no-existe', {}, ADMIN_ID, UserRole.ADMIN)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('actualiza campos de perfil en texto plano', async () => {
      const TARGET_ID_PROFILE = 'usr-00000000-0000-4000-a000-000000000001';
      const ADMIN_ID_PROFILE = 'usr-admin-00000000-0000-4000-a000-000000000100';
      const entity = buildUserEntity({ id: TARGET_ID_PROFILE });
      let savedEntity: Record<string, unknown> | null = null;
      const mgr = setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(entity),
      });
      mgr.save.mockImplementation(
        async (_entity: unknown, entityInstance: Record<string, unknown>) => {
          savedEntity = entityInstance;
          return entityInstance;
        },
      );

      await service.update(
        TARGET_ID_PROFILE,
        {
          firstName: 'Ana',
          lastName: 'López',
          phone: '+573109876543',
          documentNumber: '987654321',
        },
        ADMIN_ID_PROFILE,
        UserRole.ADMIN,
      );

      expect(savedEntity!['firstName']).toBe('Ana');
      expect(savedEntity!['lastName']).toBe('López');
      expect(savedEntity!['documentNumber']).toBe('987654321');
      expect(savedEntity!['phone']).toBe('+573109876543');
    });

    it('registra AuditAction.UPDATE con oldValue y newValue', async () => {
      const entity = buildUserEntity({ id: TARGET_ID, status: UserStatus.ACTIVE });
      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(entity),
        save: jest.fn().mockResolvedValue({ ...entity, status: UserStatus.SUSPENDED }),
      });

      await service.update(TARGET_ID, { status: UserStatus.SUSPENDED }, ADMIN_ID, UserRole.ADMIN);

      await Promise.resolve();
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.UPDATE,
          entityType: 'User',
          entityId: TARGET_ID,
          oldValue: expect.objectContaining({ status: UserStatus.ACTIVE }),
          newValue: expect.objectContaining({ status: UserStatus.SUSPENDED }),
        }),
      );
    });

    it('actualiza isOperationalResource cuando se solicita', async () => {
      const entity = buildUserEntity({ id: TARGET_ID, isOperationalResource: false });
      let savedEntity: Record<string, unknown> | null = null;
      const mgr = setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(entity),
      });
      mgr.save.mockImplementation(
        async (_entity: unknown, entityInstance: Record<string, unknown>) => {
          savedEntity = entityInstance;
          return entityInstance;
        },
      );

      const result = await service.update(
        TARGET_ID,
        { isOperationalResource: true },
        ADMIN_ID,
        UserRole.ADMIN,
      );

      expect(savedEntity!['isOperationalResource']).toBe(true);
      expect(result.isOperationalResource).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // toDto (via findOne) — mapping plaintext de perfil
  // -------------------------------------------------------------------------

  describe('toDto() via findOne()', () => {
    it('mapea firstName y lastName en texto plano al retornar UserResponseDto', async () => {
      let capturedEntity: Record<string, unknown> | null = null;

      const createMgr = setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(null),
      });
      createMgr.save.mockImplementation(
        async (_entity: unknown, entityInstance: Record<string, unknown>) => {
          capturedEntity = { ...entityInstance, id: 'usr-dto-test' };
          return capturedEntity;
        },
      );

      await service.create(
        {
          email: 'dto.test@empresa.com',
          role: UserRole.NOC,
          firstName: 'María',
          lastName: 'Rodríguez',
        },
        ACTOR_ID,
      );

      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(capturedEntity),
      });

      const result = await service.findOne('usr-dto-test', ADMIN_READER);

      expect(result.firstName).toBe('María');
      expect(result.lastName).toBe('Rodríguez');
      expect(result.email).toBe('dto.test@empresa.com');
    });

    it('incluye documentNumber en UserResponseDto para edicion interna', async () => {
      const entity = buildUserEntity({
        documentNumber: '123456789',
        documentType: DocumentType.CC,
        isOperationalResource: true,
      });
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(entity) });

      const result = await service.findOne(entity['id'] as string, ADMIN_READER);

      expect(result.documentNumber).toBe('123456789');
      expect(result.isOperationalResource).toBe(true);
    });

    it('retorna null para campos de perfil no establecidos', async () => {
      const entity = buildUserEntity(); // todos null por defecto
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(entity) });

      const result = await service.findOne(entity['id'] as string, ADMIN_READER);

      expect(result.firstName).toBeNull();
      expect(result.lastName).toBeNull();
      expect(result.phone).toBeNull();
      expect(result.jobTitle).toBeNull();
      expect(result.documentType).toBeNull();
      expect(result.avatarUrl).toBeNull();
      expect(result.documentNumber).toBeNull();
    });

    it('mapea nombres en texto plano sin transformar', async () => {
      const entity = buildUserEntity({
        firstName: 'Ana',
        lastName: 'Prueba',
      });
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(entity) });

      const result = await service.findOne(entity['id'] as string, ADMIN_READER);

      expect(result.firstName).toBe('Ana');
      expect(result.lastName).toBe('Prueba');
    });
  });

  // -------------------------------------------------------------------------
  // ADR-120 ola 7: lecturas por permiso (D-1), proyección (D-3) y datos (D-2)
  // -------------------------------------------------------------------------

  describe('ADR-120 ola 7', () => {
    const TARGET_ID = 'usr-00000000-0000-4000-a000-000000000001';
    const NO_SECURITY_READER = readerOf(ACTOR_ID, [
      AccessPermissionKey.USERS_READ,
      AccessPermissionKey.USERS_MANAGE,
    ]);
    const securityRow = () =>
      buildUserEntity({
        id: TARGET_ID,
        role: UserRole.SUPPORT,
        mfaEnabled: true,
        mfaRequired: true,
        emailVerified: true,
        passwordResetRequired: true,
        lastLoginAt: new Date('2026-02-01T10:00:00.000Z'),
        firstName: 'Ana',
      });
    const expectNoSecurity = (value: object): void => {
      for (const field of SECURITY_FIELDS) expect(value).not.toHaveProperty(field);
    };

    describe('D-1: la ficha ajena se lee por permiso', () => {
      it.each([
        ['users.read', readerOf(ACTOR_ID, [AccessPermissionKey.USERS_READ])],
        ['users.data.manage', readerOf(ACTOR_ID, [AccessPermissionKey.USERS_DATA_MANAGE])],
        ['plataforma sin permisos efectivos (SR7-01)', readerOf(ACTOR_ID, [], true)],
      ])('con %s lee la ficha de otro usuario', async (_caso, reader) => {
        setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(securityRow()) });

        await expect(service.findOne(TARGET_ID, reader)).resolves.toMatchObject({ id: TARGET_ID });
      });

      it('un usuario del tenant sin la clave solo ve la suya', async () => {
        setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(securityRow()) });

        await expect(service.findOne(TARGET_ID, readerOf(ACTOR_ID, []))).rejects.toThrow(
          ForbiddenException,
        );
        await expect(service.findOne(TARGET_ID, readerOf(TARGET_ID, []))).resolves.toMatchObject({
          id: TARGET_ID,
        });
      });

      it('update: editar a otro exige users.manage; sin ella, solo la propia fila', async () => {
        setupRunInTenantSchema({
          findOne: jest.fn().mockResolvedValue(securityRow()),
          save: jest.fn().mockImplementation(async (_e: unknown, instance: unknown) => instance),
        });
        const dataOnly = readerOf(ACTOR_ID, [AccessPermissionKey.USERS_DATA_MANAGE]);

        await expect(
          service.update(
            TARGET_ID,
            { firstName: 'Luz' },
            ACTOR_ID,
            UserRole.ADMIN,
            undefined,
            'tenant',
            dataOnly,
          ),
        ).rejects.toThrow(ForbiddenException);
        await expect(
          service.update(
            TARGET_ID,
            { firstName: 'Luz' },
            ACTOR_ID,
            UserRole.NOC,
            undefined,
            'tenant',
            ADMIN_READER,
          ),
        ).resolves.toMatchObject({ id: TARGET_ID });
      });
    });

    describe('D-3: los campos de seguridad salen solo con users.security.read', () => {
      it('ficha: sin la clave no salen; con ella sí', async () => {
        setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(securityRow()) });
        tenantServiceMock.getPrincipalAdminUserId.mockResolvedValue(TARGET_ID);

        const without = await service.findOne(TARGET_ID, NO_SECURITY_READER);
        expectNoSecurity(without);
        expect(without).toMatchObject({
          id: TARGET_ID,
          status: UserStatus.ACTIVE,
          firstName: 'Ana',
        });

        const withKey = await service.findOne(TARGET_ID, ADMIN_READER);
        expect(withKey).toMatchObject({
          role: UserRole.SUPPORT,
          mfaEnabled: true,
          mfaRequired: true,
          emailVerified: true,
          passwordResetRequired: true,
          isPrincipalAdmin: true,
        });
        expect(withKey.lastLoginAt).toEqual(new Date('2026-02-01T10:00:00.000Z'));
      });

      it('plataforma conserva los campos de seguridad (SR7-01)', async () => {
        setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(securityRow()) });

        const result = await service.findOne(TARGET_ID, readerOf(ACTOR_ID, [], true));

        expect(result.role).toBe(UserRole.SUPPORT);
        expect(result.mfaEnabled).toBe(true);
      });

      it('listado: sin la clave no salen, y filtrar u ordenar por ellos se rechaza', async () => {
        setupRunInTenantSchema({
          find: jest.fn().mockResolvedValue([securityRow()]),
          count: jest.fn().mockResolvedValue(1),
        });

        const result = await service.findAll({}, NO_SECURITY_READER);
        expectNoSecurity(result.data[0] ?? {});
        expect(result.data[0]).toMatchObject({ id: TARGET_ID });

        await expect(service.findAll({ role: UserRole.ADMIN }, NO_SECURITY_READER)).rejects.toThrow(
          ForbiddenException,
        );
        await expect(
          service.findAll({ page: 1, sort: { by: 'lastLogin', dir: 'desc' } }, NO_SECURITY_READER),
        ).rejects.toThrow(ForbiddenException);
        await expect(
          service.findAll({ role: UserRole.ADMIN }, ADMIN_READER),
        ).resolves.toBeDefined();
      });

      it('/search: el typeahead nunca trae campos de seguridad', async () => {
        const query = jest.fn().mockResolvedValue([
          {
            id: TARGET_ID,
            email: 'ana@empresa.test',
            first_name: 'Ana',
            last_name: 'Prueba',
            job_title: null,
            total: 1,
          },
        ]);
        setupRunInTenantSchema({}, query);

        const result = await service.searchForPicker({ q: 'ana' });

        expect(result.data.length).toBeGreaterThan(0);
        for (const item of result.data) expectNoSecurity(item);
        expect(Object.keys(result.data[0] ?? {}).sort()).toEqual(['id', 'label', 'sublabel']);
      });

      describe('exportación', () => {
        const row = (id: string) => ({
          id,
          email: `${id}@empresa.test`,
          role: UserRole.SUPPORT,
          status: UserStatus.ACTIVE,
          tenant_id: MOCK_TENANT_CTX.tenantId,
          mfa_enabled: true,
          mfa_required: true,
          email_verified: true,
          password_reset_required: true,
          last_login_at: new Date('2026-02-01T10:00:00.000Z'),
          first_name: 'Ana',
          last_name: 'Prueba',
          created_at: new Date('2026-01-15T12:00:00.000Z'),
          updated_at: new Date('2026-01-15T12:00:00.000Z'),
          deleted_at: null,
        });
        let listProfileNames: jest.Mock;

        beforeEach(() => {
          listProfileNames = jest.fn().mockResolvedValue(new Map([['usr-a', ['Coordinación']]]));
          (
            effectivePermissionsMock as unknown as { listAssignedProfileNamesByUser: jest.Mock }
          ).listAssignedProfileNamesByUser = listProfileNames;
        });

        it('sin users.security.read: sin campos de seguridad ni roles de empresa, y la auditoría lo registra', async () => {
          setupRunInTenantSchema(
            {},
            jest
              .fn()
              .mockResolvedValueOnce([{ total: 1 }])
              .mockResolvedValueOnce([row('usr-a')]),
          );

          const result = await service.exportUsers({}, ACTOR_ID, READ_ONLY_READER);

          const exported = result.data[0] ?? {};
          expectNoSecurity(exported);
          expect(exported).not.toHaveProperty('companyRoles');
          expect(exported).toMatchObject({ id: 'usr-a', status: UserStatus.ACTIVE });
          expect(listProfileNames).not.toHaveBeenCalled();
          expect(auditServiceMock.logWithin).toHaveBeenCalledWith(
            expect.objectContaining({
              newValue: expect.objectContaining({ securityFieldsServed: false }),
            }),
            expect.anything(),
          );
        });

        it('con users.security.read: salen los campos de seguridad y los roles de empresa, y la auditoría lo registra', async () => {
          setupRunInTenantSchema(
            {},
            jest
              .fn()
              .mockResolvedValueOnce([{ total: 1 }])
              .mockResolvedValueOnce([row('usr-a')]),
          );

          const result = await service.exportUsers({}, ACTOR_ID, ADMIN_READER);

          expect(result.data[0]).toMatchObject({
            role: UserRole.SUPPORT,
            mfaEnabled: true,
            mfaRequired: true,
            emailVerified: true,
            passwordResetRequired: true,
            companyRoles: ['Coordinación'],
          });
          expect(auditServiceMock.logWithin).toHaveBeenCalledWith(
            expect.objectContaining({
              newValue: expect.objectContaining({ securityFieldsServed: true }),
            }),
            expect.anything(),
          );
        });

        it('nunca incluye tenantId ni deletedAt, ni siquiera con la clave', async () => {
          setupRunInTenantSchema(
            {},
            jest
              .fn()
              .mockResolvedValueOnce([{ total: 1 }])
              .mockResolvedValueOnce([row('usr-a')]),
          );

          const result = await service.exportUsers({}, ACTOR_ID, ADMIN_READER);

          expect(result.data[0]).not.toHaveProperty('tenantId');
          expect(result.data[0]).not.toHaveProperty('deletedAt');
        });

        it('filtrar por categoría sin users.security.read se rechaza antes de leer', async () => {
          await expect(
            service.exportUsers({ role: UserRole.ADMIN }, ACTOR_ID, READ_ONLY_READER),
          ).rejects.toThrow(ForbiddenException);
          expect(mockRunInTenantSchema).not.toHaveBeenCalled();
        });
      });

      it('respuesta de POST y de PATCH: sin la clave no salen', async () => {
        const entity = securityRow();
        setupRunInTenantSchema({
          findOne: jest.fn().mockResolvedValue(entity),
          save: jest.fn().mockImplementation(async (_e: unknown, instance: unknown) => instance),
        });

        const patched = await service.update(
          TARGET_ID,
          { firstName: 'Luz' },
          ACTOR_ID,
          UserRole.ADMIN,
          undefined,
          'tenant',
          NO_SECURITY_READER,
        );
        expectNoSecurity(patched);
        expect(patched.firstName).toBe('Luz');

        setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(null) });
        const created = await service.create(
          { email: 'nuevo@empresa.test', role: UserRole.NOC },
          ACTOR_ID,
          '127.0.0.1',
          undefined,
          { reader: NO_SECURITY_READER },
        );
        expectNoSecurity(created);
        expect(created.email).toBe('nuevo@empresa.test');
      });
    });

    describe('D-2: updateProfileData', () => {
      const DATA_READER = readerOf(ACTOR_ID, [AccessPermissionKey.USERS_DATA_MANAGE]);
      const actor = { id: ACTOR_ID, type: 'tenant' as const };
      const save = () =>
        jest.fn().mockImplementation(async (_e: unknown, instance: unknown) => instance);

      it('edita el nombre de un TECHNICIAN y audita solo los nombres de los campos', async () => {
        const entity = buildUserEntity({
          id: TARGET_ID,
          role: UserRole.TECHNICIAN,
          firstName: 'A',
        });
        const saveMock = save();
        setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(entity), save: saveMock });

        const result = await service.updateProfileData(
          TARGET_ID,
          { firstName: ' Ana ', phone: '+573001234567', jobTitle: null },
          actor,
          DATA_READER,
          'idem-1',
        );

        expect(result.firstName).toBe('Ana');
        expect(saveMock).toHaveBeenCalledTimes(1);
        const logged = auditServiceMock.log.mock.calls[0]?.[0] as {
          newValue: { changedFields: string[] };
        };
        expect(logged.newValue.changedFields).toEqual(['firstName', 'phone']);
        expect(JSON.stringify(logged)).not.toContain('573001234567');
        expect(JSON.stringify(logged)).not.toContain('Ana');
        expect(searchQueueServiceMock.enqueueUserUpsert).toHaveBeenCalled();
      });

      it('sobre otro ADMIN responde 403 y no escribe', async () => {
        const saveMock = save();
        setupRunInTenantSchema({
          findOne: jest
            .fn()
            .mockResolvedValue(buildUserEntity({ id: TARGET_ID, role: UserRole.ADMIN })),
          save: saveMock,
        });

        await expect(
          service.updateProfileData(TARGET_ID, { firstName: 'Ana' }, actor, DATA_READER, 'idem-1'),
        ).rejects.toThrow(ForbiddenException);
        expect(saveMock).not.toHaveBeenCalled();
      });

      it('la plataforma tampoco edita a otro ADMIN por esta ruta', async () => {
        setupRunInTenantSchema({
          findOne: jest
            .fn()
            .mockResolvedValue(buildUserEntity({ id: TARGET_ID, role: UserRole.ADMIN })),
          save: save(),
        });

        await expect(
          service.updateProfileData(
            TARGET_ID,
            { firstName: 'Ana' },
            { id: ACTOR_ID, type: 'platform' },
            readerOf(ACTOR_ID, [], true),
            'idem-1',
          ),
        ).rejects.toThrow(ForbiddenException);
      });

      it('corregir la propia ficha de ADMIN no se bloquea', async () => {
        setupRunInTenantSchema({
          findOne: jest
            .fn()
            .mockResolvedValue(buildUserEntity({ id: ACTOR_ID, role: UserRole.ADMIN })),
          save: save(),
        });

        await expect(
          service.updateProfileData(ACTOR_ID, { firstName: 'Ana' }, actor, DATA_READER, 'idem-1'),
        ).resolves.toMatchObject({ id: ACTOR_ID });
      });

      it('sobre quien tiene más permisos que el actor responde 403 y no escribe (D3.5)', async () => {
        const saveMock = save();
        setupRunInTenantSchema({
          findOne: jest
            .fn()
            .mockResolvedValue(buildUserEntity({ id: TARGET_ID, role: UserRole.SUPPORT })),
          save: saveMock,
        });
        accessControlMock.assertTargetWithinActor.mockRejectedValueOnce(
          new ForbiddenException('No puedes conceder ni gestionar accesos que tú no tienes.'),
        );

        await expect(
          service.updateProfileData(TARGET_ID, { firstName: 'Ana' }, actor, DATA_READER, 'idem-1'),
        ).rejects.toThrow(ForbiddenException);
        expect(accessControlMock.assertTargetWithinActor).toHaveBeenCalledWith(
          expect.anything(),
          MOCK_TENANT_CTX.tenantId,
          actor,
          TARGET_ID,
        );
        expect(saveMock).not.toHaveBeenCalled();
      });

      it('SR7-03: repetir la clave de un ADMIN con users.data.manage responde 403, no la respuesta guardada', async () => {
        // La clave quedó registrada para este mismo actor y destino; el destino hoy es ADMIN.
        redisMock.get.mockResolvedValue(
          JSON.stringify({
            fingerprint: 'cualquiera',
            userId: TARGET_ID,
          }),
        );
        setupRunInTenantSchema({
          findOne: jest
            .fn()
            .mockResolvedValue(buildUserEntity({ id: TARGET_ID, role: UserRole.ADMIN })),
          save: save(),
        });

        await expect(
          service.updateProfileData(TARGET_ID, { firstName: 'Ana' }, actor, DATA_READER, 'idem-1'),
        ).rejects.toThrow(ForbiddenException);
      });

      it('SR7-03: la clave de idempotencia queda atada al actor', async () => {
        setupRunInTenantSchema({
          findOne: jest
            .fn()
            .mockResolvedValue(buildUserEntity({ id: TARGET_ID, role: UserRole.NOC })),
          save: save(),
        });

        await service.updateProfileData(
          TARGET_ID,
          { firstName: 'Ana' },
          actor,
          DATA_READER,
          'idem-1',
        );

        expect(redisMock.get).toHaveBeenCalledWith(expect.stringContaining(`profile:${ACTOR_ID}`));
        expect(redisMock.set).toHaveBeenCalledWith(
          expect.stringContaining(`profile:${ACTOR_ID}`),
          expect.any(String),
          'EX',
          expect.any(Number),
        );
      });

      it('repetir la misma petición devuelve el resultado sin volver a escribir; con otro cuerpo, 409', async () => {
        const saveMock = save();
        setupRunInTenantSchema({
          findOne: jest
            .fn()
            .mockResolvedValue(buildUserEntity({ id: TARGET_ID, role: UserRole.NOC })),
          save: saveMock,
        });
        await service.updateProfileData(
          TARGET_ID,
          { firstName: 'Ana' },
          actor,
          DATA_READER,
          'idem-1',
        );
        const stored = redisMock.set.mock.calls[0]?.[1] as string;
        redisMock.get.mockResolvedValue(stored);
        saveMock.mockClear();

        await expect(
          service.updateProfileData(TARGET_ID, { firstName: 'Ana' }, actor, DATA_READER, 'idem-1'),
        ).resolves.toMatchObject({ id: TARGET_ID });
        expect(saveMock).not.toHaveBeenCalled();
        await expect(
          service.updateProfileData(TARGET_ID, { firstName: 'Luz' }, actor, DATA_READER, 'idem-1'),
        ).rejects.toThrow('Idempotency-Key');
      });

      it('lanza NotFoundException si el destino no existe', async () => {
        setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(null) });

        await expect(
          service.updateProfileData(TARGET_ID, { firstName: 'Ana' }, actor, DATA_READER, 'idem-1'),
        ).rejects.toThrow(NotFoundException);
      });

      it('la respuesta omite los campos de seguridad sin users.security.read', async () => {
        setupRunInTenantSchema({
          findOne: jest.fn().mockResolvedValue(securityRow()),
          save: save(),
        });

        const result = await service.updateProfileData(
          TARGET_ID,
          { firstName: 'Luz' },
          actor,
          DATA_READER,
          'idem-1',
        );

        expectNoSecurity(result);
      });
    });
  });

  // -------------------------------------------------------------------------
  // remove
  // -------------------------------------------------------------------------

  describe('remove()', () => {
    const ADMIN_ID = 'usr-admin-00000000-0000-4000-a000-000000000100';
    const TARGET_ID = 'usr-00000000-0000-4000-a000-000000000001';

    it('realiza soft delete del usuario objetivo', async () => {
      const entity = buildUserEntity({ id: TARGET_ID, role: UserRole.NOC });
      const mgr = setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(entity),
      });

      await service.remove(TARGET_ID, ADMIN_ID, UserRole.ADMIN);

      expect(mgr.softRemove).toHaveBeenCalledWith(expect.anything(), entity);
    });

    it('SEC7A1-01: el borrado corta los access tokens ya emitidos del usuario', async () => {
      const entity = buildUserEntity({ id: TARGET_ID, role: UserRole.NOC });
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(entity) });

      await service.remove(TARGET_ID, ADMIN_ID, UserRole.ADMIN);

      expect(redisMock.set).toHaveBeenCalledWith(
        `session:revoked-after:${MOCK_TENANT_CTX.tenantId}:${TARGET_ID}`,
        expect.any(String),
        'EX',
        900,
      );
    });

    it('lanza NotFoundException si el usuario no existe', async () => {
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(null) });

      await expect(service.remove('no-existe', ADMIN_ID, UserRole.ADMIN)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('lanza BadRequestException si el actor intenta eliminarse a si mismo', async () => {
      const entity = buildUserEntity({ id: ADMIN_ID, role: UserRole.ADMIN });
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(entity) });

      await expect(service.remove(ADMIN_ID, ADMIN_ID, UserRole.ADMIN)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('lanza ForbiddenException al intentar eliminar a un ADMIN siendo ADMIN (RF-RBAC-04)', async () => {
      const otherAdmin = buildUserEntity({ id: TARGET_ID, role: UserRole.ADMIN });
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(otherAdmin) });

      await expect(service.remove(TARGET_ID, ADMIN_ID, UserRole.ADMIN)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('P-5: la plataforma no elimina a un ADMIN de la empresa (403, sin escribir)', async () => {
      const otherAdmin = buildUserEntity({ id: TARGET_ID, role: UserRole.ADMIN });
      const mgr = setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(otherAdmin) });

      await expect(
        service.remove(TARGET_ID, ADMIN_ID, PlatformRole.SYSTEM_ADMIN, 'platform'),
      ).rejects.toThrow(ForbiddenException);

      expect(mgr.softRemove).not.toHaveBeenCalled();
      expect(platformAuditMock.log).not.toHaveBeenCalled();
    });

    it('SEC-3: borrar al último ADMIN activo responde 409 para cualquier actor, sin escribir', async () => {
      const lastAdmin = buildUserEntity({ id: TARGET_ID, role: UserRole.ADMIN });
      const mgr = setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(lastAdmin) });
      accessControlMock.assertAdminRemainsWithin.mockRejectedValue(
        new ConflictException({ code: 'LAST_ADMIN_ACCESS_LOCKOUT' }),
      );

      for (const [role, type] of [
        [UserRole.ADMIN, 'tenant'],
        [PlatformRole.SYSTEM_ADMIN, 'platform'],
        [UserRole.SUPPORT, undefined],
      ] as const) {
        await expect(service.remove(TARGET_ID, ADMIN_ID, role, type)).rejects.toThrow(
          ConflictException,
        );
      }

      expect(accessControlMock.assertAdminRemainsWithin).toHaveBeenCalledWith(
        expect.anything(),
        expect.any(String),
        { userId: TARGET_ID, nextStatus: UserStatus.INACTIVE },
      );
      expect(mgr.softRemove).not.toHaveBeenCalled();
    });

    it('D-7.5: la plataforma elimina a quien no es ADMIN y queda en las dos auditorías', async () => {
      const entity = buildUserEntity({ id: TARGET_ID, role: UserRole.NOC });
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(entity) });

      await service.remove(TARGET_ID, ADMIN_ID, PlatformRole.SYSTEM_ADMIN, 'platform');

      const entry = expect.objectContaining({ action: AuditAction.DELETE, entityId: TARGET_ID });
      expect(auditServiceMock.log).toHaveBeenCalledWith(entry);
      expect(platformAuditMock.log).toHaveBeenCalledWith(entry);
      expect(accessControlMock.assertAdminRemainsWithin).not.toHaveBeenCalled();
    });

    it('registra AuditAction.DELETE tras soft delete exitoso', async () => {
      const entity = buildUserEntity({ id: TARGET_ID, role: UserRole.NOC });
      setupRunInTenantSchema({
        findOne: jest.fn().mockResolvedValue(entity),
      });

      await service.remove(TARGET_ID, ADMIN_ID, UserRole.ADMIN);

      await Promise.resolve();
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.DELETE,
          entityType: 'User',
          entityId: TARGET_ID,
        }),
      );
    });
  });

  // -------------------------------------------------------------------------
  // findAll() — branches cursor, status, role
  // -------------------------------------------------------------------------

  describe('findAll() — branches de filtros opcionales', () => {
    it('aplica filtro de cursor cuando se proporciona', async () => {
      const userEntity = buildUserEntity();
      const findMock = jest.fn().mockResolvedValue([userEntity]);
      const countMock = jest.fn().mockResolvedValue(1);
      setupRunInTenantSchema({ find: findMock, count: countMock });

      await service.findAll({ cursor: 'some-cursor-uuid' });

      // El where del find debe incluir MoreThan con el cursor
      expect(findMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          where: expect.objectContaining({ id: expect.anything() }),
        }),
      );
    });

    it('aplica filtro de status cuando se proporciona', async () => {
      const userEntity = buildUserEntity();
      const findMock = jest.fn().mockResolvedValue([userEntity]);
      const countMock = jest.fn().mockResolvedValue(1);
      setupRunInTenantSchema({ find: findMock, count: countMock });

      await service.findAll({ status: UserStatus.ACTIVE });

      expect(findMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          where: expect.objectContaining({ status: UserStatus.ACTIVE }),
        }),
      );
    });

    it('aplica filtro de role cuando se proporciona', async () => {
      const userEntity = buildUserEntity();
      const findMock = jest.fn().mockResolvedValue([userEntity]);
      const countMock = jest.fn().mockResolvedValue(1);
      setupRunInTenantSchema({ find: findMock, count: countMock });

      await service.findAll({ role: UserRole.NOC });

      expect(findMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          where: expect.objectContaining({ role: UserRole.NOC }),
        }),
      );
    });
  });

  // -------------------------------------------------------------------------
  // P-5 opción A (ADR-120 D-7, SR7-08): barreras de la plataforma en /users
  // -------------------------------------------------------------------------
  describe('P-5 · barreras de la plataforma', () => {
    const PLATFORM_ID = 'plt-00000000-0000-4000-a000-000000000100';
    const TARGET_ID = 'usr-00000000-0000-4000-a000-000000000001';
    const platformUpdate = (dto: Parameters<UsersService['update']>[1]) =>
      service.update(
        TARGET_ID,
        dto,
        PLATFORM_ID,
        PlatformRole.SYSTEM_ADMIN,
        undefined,
        'platform',
        readerOf(PLATFORM_ID, [], true),
      );
    const forbidden = { response: { code: 'USER_ROLE_ADMIN_WRITE_FORBIDDEN' } };

    it('crear un ADMIN → 403 sin escribir', async () => {
      const mgr = setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(null) });

      await expect(
        service.create(
          { email: 'nuevo.admin@empresa.com', role: UserRole.ADMIN },
          PLATFORM_ID,
          '::1',
          undefined,
          { actorType: 'platform' },
        ),
      ).rejects.toMatchObject(forbidden);

      expect(mgr.save).not.toHaveBeenCalled();
      expect(platformAuditMock.log).not.toHaveBeenCalled();
    });

    it('crear un SUPPORT → 201 con su plantilla y rastro en las dos auditorías', async () => {
      setupRunInTenantSchema({ findOne: jest.fn().mockResolvedValue(null) });
      accessControlMock.assignStandardTemplateWithin.mockResolvedValueOnce('tpl-support');

      const result = await service.create(
        { email: 'nuevo.soporte@empresa.com', role: UserRole.SUPPORT },
        PLATFORM_ID,
        '::1',
        undefined,
        { actorType: 'platform' },
      );

      expect(result.role).toBe(UserRole.SUPPORT);
      expect(accessControlMock.assignStandardTemplateWithin).toHaveBeenCalledWith(
        expect.anything(),
        MOCK_TENANT_CTX.tenantId,
        expect.any(String),
        UserRole.SUPPORT,
      );
      const entry = expect.objectContaining({
        action: AuditAction.CREATE,
        userId: PLATFORM_ID,
        newValue: expect.objectContaining({
          actorType: 'platform',
          standardTemplateId: 'tpl-support',
        }),
      });
      expect(auditServiceMock.log).toHaveBeenCalledWith(entry);
      expect(platformAuditMock.log).toHaveBeenCalledWith(entry);
    });

    it('promover a ADMIN → 403 sin escribir', async () => {
      const mgr = setupRunInTenantSchema({
        findOne: jest
          .fn()
          .mockResolvedValue(buildUserEntity({ id: TARGET_ID, role: UserRole.SUPPORT })),
      });
      tenantServiceMock.getPrincipalAdminUserId.mockResolvedValue(null);

      await expect(platformUpdate({ role: UserRole.ADMIN })).rejects.toMatchObject(forbidden);

      expect(mgr.save).not.toHaveBeenCalled();
    });

    it.each([
      ['desactivar', { status: UserStatus.INACTIVE }],
      ['reactivar', { status: UserStatus.ACTIVE }],
      ['mfaRequired=false', { mfaRequired: false }],
      ['degradar la categoría', { role: UserRole.NOC }],
      ['editar los datos', { firstName: 'Ana' }],
    ])('%s a un ADMIN → 403 sin escribir ni auditar', async (_name, dto) => {
      const mgr = setupRunInTenantSchema({
        findOne: jest
          .fn()
          .mockResolvedValue(
            buildUserEntity({ id: TARGET_ID, role: UserRole.ADMIN, status: UserStatus.INACTIVE }),
          ),
      });
      tenantServiceMock.getPrincipalAdminUserId.mockResolvedValue(null);

      await expect(platformUpdate(dto)).rejects.toThrow(ForbiddenException);

      expect(mgr.save).not.toHaveBeenCalled();
      expect(auditServiceMock.log).not.toHaveBeenCalled();
      expect(platformAuditMock.log).not.toHaveBeenCalled();
    });

    it('edita a quien no es ADMIN: anti escalada con tipo plataforma y dos auditorías', async () => {
      setupRunInTenantSchema({
        findOne: jest
          .fn()
          .mockResolvedValue(
            buildUserEntity({ id: TARGET_ID, role: UserRole.NOC, status: UserStatus.INACTIVE }),
          ),
      });
      tenantServiceMock.getPrincipalAdminUserId.mockResolvedValue(null);

      await platformUpdate({ status: UserStatus.ACTIVE });

      expect(accessControlMock.assertTargetWithinActor).toHaveBeenCalledWith(
        expect.anything(),
        MOCK_TENANT_CTX.tenantId,
        { id: PLATFORM_ID, type: 'platform' },
        TARGET_ID,
      );
      const entry = expect.objectContaining({ action: AuditAction.UPDATE, userId: PLATFORM_ID });
      expect(auditServiceMock.log).toHaveBeenCalledWith(entry);
      expect(platformAuditMock.log).toHaveBeenCalledWith(entry);
    });

    it('SR-4: sin tipo de token, un rol «SYSTEM_ADMIN» del tenant tampoco salta E-01', async () => {
      setupRunInTenantSchema({
        findOne: jest
          .fn()
          .mockResolvedValue(buildUserEntity({ id: TARGET_ID, role: UserRole.ADMIN })),
      });
      tenantServiceMock.getPrincipalAdminUserId.mockResolvedValue(null);

      await expect(
        service.update(
          TARGET_ID,
          { mfaRequired: false },
          'usr-otro',
          PlatformRole.SYSTEM_ADMIN,
          undefined,
          'tenant',
          ADMIN_READER,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('PUT principal-admin → 403 sin leer ni escribir', async () => {
      const mgr = setupRunInTenantSchema({ findOne: jest.fn() });

      await expect(
        service.transferPrincipalAdmin(TARGET_ID, PLATFORM_ID, 'platform'),
      ).rejects.toMatchObject(forbidden);

      expect(mgr.findOne).not.toHaveBeenCalled();
      expect(tenantServiceMock.setPrincipalAdminUserId).not.toHaveBeenCalled();
    });

    it('SEC-3: desactivar al último ADMIN consulta el bloqueo para cualquier actor', async () => {
      setupRunInTenantSchema({
        findOne: jest
          .fn()
          .mockResolvedValue(buildUserEntity({ id: ADMIN_SELF, role: UserRole.ADMIN })),
      });
      tenantServiceMock.getPrincipalAdminUserId.mockResolvedValue(null);
      accessControlMock.assertAdminRemainsWithin.mockRejectedValueOnce(
        new ConflictException({ code: 'LAST_ADMIN_ACCESS_LOCKOUT' }),
      );

      await expect(
        service.update(
          ADMIN_SELF,
          { status: UserStatus.INACTIVE },
          ADMIN_SELF,
          UserRole.ADMIN,
          undefined,
          'tenant',
          ADMIN_READER,
        ),
      ).rejects.toThrow(ConflictException);
      expect(accessControlMock.assertAdminRemainsWithin).toHaveBeenCalledWith(
        expect.anything(),
        MOCK_TENANT_CTX.tenantId,
        { userId: ADMIN_SELF, nextStatus: UserStatus.INACTIVE },
      );
    });
  });

  it('findAccountStateWithManager lee una cuenta con el manager recibido y sin otra conexión', async () => {
    const account = { status: UserStatus.ACTIVE, role: UserRole.TECHNICIAN, deletedAt: null };
    const findOne = jest.fn().mockResolvedValueOnce(account).mockResolvedValueOnce(null);
    mockRunInTenantSchema.mockClear();

    await expect(service.findAccountStateWithManager({ findOne } as never, 'user-1')).resolves.toBe(
      account,
    );
    await expect(
      service.findAccountStateWithManager({ findOne } as never, 'user-2'),
    ).resolves.toBeNull();

    expect(findOne).toHaveBeenCalledWith(User, {
      where: { id: 'user-1' },
      select: ['id', 'status', 'role', 'deletedAt'],
    });
    expect(mockRunInTenantSchema).not.toHaveBeenCalled();
  });
});
