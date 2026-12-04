/**
 * MOD04 — campos nuevos de la importación de usuarios (spec 2026-11-28).
 *
 * Cubre el estado inicial, los roles de empresa y el despacho operativo que la
 * creación masiva lleva hasta `create()` y `executeBulkCreateJob()`
 * (`users.service.ts`). Cada tarea del plan
 * `docs/plans/2026-11-28-mod04-importacion-usuarios-estado-roles-despacho.md`
 * suma aquí su propio `describe` sobre el mismo módulo de pruebas.
 *
 * Montaje: el mismo de `users.service.bulk-create.spec.ts` — `TenantContext` y
 * `runInTenantSchema` reales contra un `DataSource` falso, y Redis y la cola
 * como dobles con estado en memoria.
 *
 * SEGURIDAD: sin PII real. Emails de dominio `.test`.
 */

jest.mock('bcryptjs', () => ({
  hash: jest.fn(async (value: string) => `hashed:${value}`),
  compare: jest.fn(),
}));

import * as crypto from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { TenantContext, User } from '@iwana/db';
import {
  AccessPermissionKey,
  PlatformRole,
  USERS_BULK_CREATE_JOB,
  USERS_BULK_CREATE_QUEUE,
  UserRole,
  UserStatus,
  type UsersBulkCreateJobPayload,
  type UsersBulkCreateJobUserItem,
  type UsersBulkCreateSucceededItem,
} from '@iwana/shared';
import { AccessControlService } from '../../access-control/access-control.service';
import { EffectivePermissionsService } from '../../access-control/services/effective-permissions.service';
import { AuditService } from '../../audit/audit.service';
import { PlatformAuditService } from '../../audit/platform-audit.service';
import { MailerService } from '../../mailer/mailer.service';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { SearchQueueService } from '../../search/search-queue.service';
import { TenantService } from '../../tenant/tenant.service';
import { UsersService } from '../users.service';
import { CreateUserDto } from '../dto/user.dto';
import { accessControlServiceMock } from './access-control-service.mock';

const TENANT_A = {
  tenantId: 'ten-00000000-0000-4000-a000-00000000000a',
  schemaName: 'tenant_alfa',
  tenantSlug: 'alfa',
};

/** Registro autoritativo tenantId → (schemaName, slug), como `public.tenants`. */
const TENANTS_REGISTRADOS = new Map<string, { id: string; schemaName: string; slug: string }>([
  [
    TENANT_A.tenantId,
    { id: TENANT_A.tenantId, schemaName: TENANT_A.schemaName, slug: TENANT_A.tenantSlug },
  ],
]);

const ACTOR_ID = 'usr-00000000-0000-4000-a000-000000000099';

/** Doble de Redis con estado real; honra `NX` como el real. */
class FakeRedis {
  readonly store = new Map<string, string>();

  get = jest.fn(async (key: string): Promise<string | null> => this.store.get(key) ?? null);

  set = jest.fn(async (key: string, value: string, ...rest: unknown[]): Promise<string | null> => {
    if (rest.includes('NX') && this.store.has(key)) return null;
    this.store.set(key, value);
    return 'OK';
  });
}

interface FakeJob {
  id: string;
  name: string;
  data: unknown;
  getState: () => Promise<string>;
}

/** Doble mínimo de la cola BullMQ: `add` deduplica por `jobId`, como el real. */
class FakeQueue {
  readonly jobs = new Map<string, FakeJob>();

  add = jest.fn(async (name: string, data: unknown, opts: { jobId: string }) => {
    const existing = this.jobs.get(opts.jobId);
    if (existing) return existing;
    // El reintento con la misma clave consulta el estado del job ya encolado.
    const job: FakeJob = { id: opts.jobId, name, data, getState: async () => 'waiting' };
    this.jobs.set(opts.jobId, job);
    return job;
  });

  getJob = jest.fn(async (jobId: string) => this.jobs.get(jobId) ?? null);
}

/** Clave de firma de la cola solo para estas pruebas (32 bytes en base64). */
const TEST_SIGNING_KEY = Buffer.alloc(32, 7).toString('base64');

describe('UsersService — campos de importación de usuarios (spec 2026-11-28)', () => {
  let service: UsersService;
  let redis: FakeRedis;
  let queue: FakeQueue;
  /** Doble del servicio de control de acceso: la asignación de roles de empresa pasa por él. */
  let accessControlMock: ReturnType<typeof accessControlServiceMock>;
  /** Doble de permisos efectivos: decide si quien importa puede asignar roles de empresa. */
  let effectivePermissionsMock: {
    invalidateUserPermissions: jest.Mock;
    getEffectivePermissionsForUser: jest.Mock;
  };

  /** Filas realmente persistidas, en orden. */
  let savedUsers: Record<string, unknown>[];
  /** Emails que `findOne` debe reportar como ya existentes (conflicto). */
  let existingEmails: Set<string>;

  beforeEach(async () => {
    redis = new FakeRedis();
    queue = new FakeQueue();
    accessControlMock = accessControlServiceMock();
    accessControlMock.addUserProfiles.mockResolvedValue(undefined);
    effectivePermissionsMock = {
      invalidateUserPermissions: jest.fn().mockResolvedValue(undefined),
      getEffectivePermissionsForUser: jest.fn().mockResolvedValue([]),
    };
    savedUsers = [];
    existingEmails = new Set<string>();

    let sequence = 0;
    const managerMock = {
      findOne: jest.fn(
        async (_entity: unknown, options: { where: { email?: string; id?: string } }) => {
          const { email, id } = options.where;
          // Búsqueda por id: la usa el replay idempotente de create() (findUserDtoById).
          if (email === undefined) {
            return (savedUsers.find((u) => u['id'] === id) ?? null) as unknown as User | null;
          }
          return existingEmails.has(email)
            ? ({
                id: `usr-existente-${email}`,
                email,
                deletedAt: null,
              } as unknown as User)
            : null;
        },
      ),
      create: jest.fn((_entity: unknown, state: Record<string, unknown>) => ({
        ...state,
        id: `usr-generado-${++sequence}`,
        createdAt: new Date('2026-11-28T10:00:00.000Z'),
        updatedAt: new Date('2026-11-28T10:00:00.000Z'),
        deletedAt: null,
      })),
      save: jest.fn(async (_entity: unknown, value: Record<string, unknown>) => {
        savedUsers.push({ ...value });
        return value;
      }),
      restore: jest.fn(),
    };

    const queryRunnerMock = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      query: jest.fn(async () => []),
      manager: managerMock,
    };

    const dataSourceMock = { createQueryRunner: jest.fn(() => queryRunnerMock) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: DataSource, useValue: dataSourceMock },
        { provide: AuditService, useValue: { log: jest.fn().mockResolvedValue(undefined) } },
        {
          provide: PlatformAuditService,
          useValue: { log: jest.fn().mockResolvedValue(undefined) },
        },
        {
          provide: TenantService,
          useValue: {
            getPrincipalAdminUserId: jest.fn().mockResolvedValue(null),
            setPrincipalAdminUserId: jest.fn(),
            updateTenantSelfProfile: jest.fn(),
            findById: jest.fn(async (id: string) => TENANTS_REGISTRADOS.get(id) ?? null),
          },
        },
        {
          provide: SearchQueueService,
          useValue: {
            enqueueUserUpsert: jest.fn().mockResolvedValue(undefined),
            enqueueUserDelete: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: EffectivePermissionsService,
          useValue: effectivePermissionsMock,
        },
        { provide: AccessControlService, useValue: accessControlMock },
        {
          provide: MailerService,
          useValue: { sendMail: jest.fn().mockResolvedValue(undefined) },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn().mockImplementation((key: string, def?: unknown) => {
              if (key === 'FRONTEND_URL') return 'http://localhost:3001';
              if (key === 'INTERNAL_QUEUE_SIGNING_KEY') return TEST_SIGNING_KEY;
              return def;
            }),
          },
        },
        { provide: REDIS_CLIENT, useValue: redis },
        { provide: getQueueToken(USERS_BULK_CREATE_QUEUE), useValue: queue },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  /** Lee lo que el job dejó en el almacén de resultado del Redis simulado. */
  const readStoredResult = (
    jobId: string,
  ): {
    summary: { total: number; succeeded: number; failed: number };
    succeeded: UsersBulkCreateSucceededItem[];
    failed: { rowIndex: number; email: string; reason: string }[];
  } => JSON.parse(redis.store.get(`users:bulk-result:${TENANT_A.tenantId}:${jobId}`)!);

  // ---------------------------------------------------------------------------
  // create() — estado inicial inactivo (spec 2026-11-28 §2.2 y §2.6)
  // ---------------------------------------------------------------------------
  describe('UsersService.create — estado inicial inactivo (spec 2026-11-28 §2.2)', () => {
    it('crea inactivo, sin contraseña visible y no disponible para despacho por defecto', async () => {
      const dto = Object.assign(new CreateUserDto(), {
        email: 'i@b.test',
        role: UserRole.TECHNICIAN,
      });

      const result = await TenantContext.run(TENANT_A, () =>
        service.create(dto, ACTOR_ID, '10.0.0.1', undefined, {
          initialStatus: UserStatus.INACTIVE,
        }),
      );

      expect(savedUsers.at(-1)).toMatchObject({
        status: UserStatus.INACTIVE,
        isOperationalResource: false,
        passwordResetRequired: true,
      });
      expect(result).not.toHaveProperty('temporaryPassword');
    });

    it('respeta el despacho explícito aunque la cuenta nazca inactiva', async () => {
      const dto = Object.assign(new CreateUserDto(), {
        email: 'j@b.test',
        role: UserRole.TECHNICIAN,
        isOperationalResource: true,
      });

      await TenantContext.run(TENANT_A, () =>
        service.create(dto, ACTOR_ID, '10.0.0.1', undefined, {
          initialStatus: UserStatus.INACTIVE,
        }),
      );

      expect(savedUsers.at(-1)).toMatchObject({
        status: UserStatus.INACTIVE,
        isOperationalResource: true,
      });
    });

    it('sin opción sigue naciendo pendiente y con contraseña temporal', async () => {
      const dto = Object.assign(new CreateUserDto(), {
        email: 'k@b.test',
        role: UserRole.TECHNICIAN,
      });

      const result = await TenantContext.run(TENANT_A, () =>
        service.create(dto, ACTOR_ID, '10.0.0.1'),
      );

      expect(savedUsers.at(-1)).toMatchObject({
        status: UserStatus.PENDING_VERIFICATION,
        isOperationalResource: true,
      });
      expect(result).toHaveProperty('temporaryPassword');
    });

    it('el estado inicial entra en la huella de idempotencia de create()', async () => {
      const dto = Object.assign(new CreateUserDto(), {
        email: 'l@b.test',
        role: UserRole.TECHNICIAN,
      });

      await TenantContext.run(TENANT_A, () =>
        service.create(dto, ACTOR_ID, '10.0.0.1', 'alta-l-001', {
          initialStatus: UserStatus.INACTIVE,
        }),
      );

      // Misma clave y mismo DTO pero otro estado inicial: es otra petición.
      await expect(
        TenantContext.run(TENANT_A, () => service.create(dto, ACTOR_ID, '10.0.0.1', 'alta-l-001')),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(savedUsers).toHaveLength(1);
    });
  });

  // ---------------------------------------------------------------------------
  // bulkCreate() — permiso, huella y payload (spec 2026-11-28 §3.1 y §3.2)
  // ---------------------------------------------------------------------------
  describe('UsersService.bulkCreate — campos de importación (spec 2026-11-28 §3)', () => {
    const PROFILE = '22222222-2222-4222-8222-222222222222';
    const PROFILE_B = '11111111-1111-4111-8111-111111111111';
    const rows = [
      {
        email: 'a@b.test',
        role: UserRole.TECHNICIAN,
        status: 'INACTIVE' as const,
        accessProfileIds: [PROFILE],
      },
    ];
    const ADMIN_ACTOR = { sub: ACTOR_ID, role: UserRole.ADMIN };

    it('copia status y accessProfileIds al payload del job', async () => {
      effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
      ]);

      await TenantContext.run(TENANT_A, () =>
        service.bulkCreate(rows, ADMIN_ACTOR, '10.0.0.1', 'key-1'),
      );

      expect(effectivePermissionsMock.getEffectivePermissionsForUser).toHaveBeenCalledWith(
        ACTOR_ID,
      );
      expect(queue.add).toHaveBeenCalledWith(
        USERS_BULK_CREATE_JOB,
        expect.objectContaining({
          payload: expect.objectContaining({
            actorUserId: ACTOR_ID,
            users: [expect.objectContaining({ status: 'INACTIVE', accessProfileIds: [PROFILE] })],
          }),
          signature: expect.stringMatching(/^[0-9a-f]{64}$/),
        }),
        expect.anything(),
      );
    });

    it('sin permiso de asignar roles responde 403 y no encola', async () => {
      effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.USERS_MANAGE,
      ]);

      const error = await TenantContext.run(TENANT_A, () =>
        service.bulkCreate(rows, ADMIN_ACTOR, '10.0.0.1', 'key-2'),
      ).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toMatchObject({
        code: 'FORBIDDEN',
        message: 'No tienes autorización para asignar roles de empresa.',
      });
      expect(queue.add).not.toHaveBeenCalled();
      expect(redis.set).not.toHaveBeenCalled();
    });

    it('un administrador de plataforma no puede asignar roles de empresa por lote', async () => {
      effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
      ]);

      await expect(
        TenantContext.run(TENANT_A, () =>
          service.bulkCreate(
            rows,
            { sub: ACTOR_ID, role: PlatformRole.SYSTEM_ADMIN },
            '10.0.0.1',
            'key-3',
          ),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(queue.add).not.toHaveBeenCalled();
    });

    it('sin roles de empresa no consulta permisos', async () => {
      await TenantContext.run(TENANT_A, () =>
        service.bulkCreate(
          [{ email: 'a@b.test', role: UserRole.TECHNICIAN, accessProfileIds: [] }],
          { sub: ACTOR_ID, role: PlatformRole.SYSTEM_ADMIN },
          '10.0.0.1',
          'key-4',
        ),
      );

      expect(effectivePermissionsMock.getEffectivePermissionsForUser).not.toHaveBeenCalled();
      expect(queue.add).toHaveBeenCalled();
    });

    it('el estado entra en la huella: misma clave con otro estado es conflicto', async () => {
      const fila = { email: 'c@b.test', role: UserRole.TECHNICIAN };

      await TenantContext.run(TENANT_A, () =>
        service.bulkCreate([fila], ADMIN_ACTOR, '10.0.0.1', 'key-5'),
      );

      await expect(
        TenantContext.run(TENANT_A, () =>
          service.bulkCreate(
            [{ ...fila, status: 'INACTIVE' as const }],
            ADMIN_ACTOR,
            '10.0.0.1',
            'key-5',
          ),
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(queue.add).toHaveBeenCalledTimes(1);
    });

    it('los roles de empresa entran en la huella sin depender del orden', async () => {
      effectivePermissionsMock.getEffectivePermissionsForUser.mockResolvedValue([
        AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
      ]);
      const fila = { email: 'd@b.test', role: UserRole.TECHNICIAN };

      const primero = await TenantContext.run(TENANT_A, () =>
        service.bulkCreate(
          [{ ...fila, accessProfileIds: [PROFILE, PROFILE_B] }],
          ADMIN_ACTOR,
          '10.0.0.1',
          'key-6',
        ),
      );
      // Mismos roles en otro orden: es la misma petición.
      const reintento = await TenantContext.run(TENANT_A, () =>
        service.bulkCreate(
          [{ ...fila, accessProfileIds: [PROFILE_B, PROFILE] }],
          ADMIN_ACTOR,
          '10.0.0.1',
          'key-6',
        ),
      );
      expect(reintento.jobId).toBe(primero.jobId);

      // Otro conjunto de roles con la misma clave: es otra petición.
      await expect(
        TenantContext.run(TENANT_A, () =>
          service.bulkCreate(
            [{ ...fila, accessProfileIds: [PROFILE] }],
            ADMIN_ACTOR,
            '10.0.0.1',
            'key-6',
          ),
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(queue.add).toHaveBeenCalledTimes(1);
    });

    it('un lote sin los campos nuevos conserva la huella previa (reintentos entre despliegues)', async () => {
      await TenantContext.run(TENANT_A, () =>
        service.bulkCreate(
          [{ email: 'E@b.test', role: UserRole.TECHNICIAN }],
          ADMIN_ACTOR,
          '10.0.0.1',
          'key-7',
        ),
      );

      // Forma exacta de la huella antes de spec 2026-11-28.
      const huellaPrevia = crypto
        .createHash('sha256')
        .update(
          JSON.stringify({
            users: [
              {
                email: 'e@b.test',
                role: UserRole.TECHNICIAN,
                firstName: null,
                lastName: null,
                phone: null,
                jobTitle: null,
                documentType: null,
                documentNumber: null,
                isOperationalResource: null,
              },
            ],
          }),
        )
        .digest('hex');
      const registro = JSON.parse(
        redis.store.get(`users:bulk-create:${TENANT_A.tenantId}:key-7`) ?? '{}',
      ) as { fingerprint?: string };
      expect(registro.fingerprint).toBe(huellaPrevia);
    });

    it('sin campos nuevos el payload del job no los incluye', async () => {
      await TenantContext.run(TENANT_A, () =>
        service.bulkCreate(
          [{ email: 'f@b.test', role: UserRole.TECHNICIAN }],
          ADMIN_ACTOR,
          '10.0.0.1',
          'key-8',
        ),
      );

      const [, signed] = queue.add.mock.calls[0] as unknown as [
        string,
        { payload: { users: object[] } },
      ];
      const payload = signed.payload;
      expect(payload.users[0]).not.toHaveProperty('status');
      expect(payload.users[0]).not.toHaveProperty('accessProfileIds');
    });
  });

  // ---------------------------------------------------------------------------
  // executeBulkCreateJob() — estado, roles y avisos (spec 2026-11-28 §2.6 y §3.3)
  // ---------------------------------------------------------------------------
  describe('executeBulkCreateJob — campos de importación (spec 2026-11-28 §3.3)', () => {
    const PROFILE = '22222222-2222-4222-8222-222222222222';
    const AVISO = 'Creado sin sus roles de empresa: alguno ya no existe o está inactivo.';
    const AVISO_GENERICO =
      'Creado sin sus roles de empresa: no se pudieron asignar; asígnalos al editar el usuario.';
    const payload = (users: UsersBulkCreateJobUserItem[]): UsersBulkCreateJobPayload => ({
      tenantId: TENANT_A.tenantId,
      schemaName: TENANT_A.schemaName,
      tenantSlug: TENANT_A.tenantSlug,
      actorUserId: ACTOR_ID,
      ipAddress: '10.0.0.1',
      idempotencyKey: 'lote-1',
      users,
    });

    it('crea inactivo sin contraseña y asigna los roles en nombre de quien importa', async () => {
      await service.executeBulkCreateJob(
        payload([
          {
            email: 'a@b.test',
            role: UserRole.TECHNICIAN,
            status: 'INACTIVE',
            accessProfileIds: [PROFILE],
          },
        ]),
        'job-1',
      );

      const store = readStoredResult('job-1');
      expect(savedUsers.at(-1)).toMatchObject({ status: UserStatus.INACTIVE });
      expect(store.succeeded[0]).toMatchObject({ email: 'a@b.test', status: 'INACTIVE' });
      expect(store.succeeded[0]).not.toHaveProperty('temporaryPassword');
      expect(store.succeeded[0]).not.toHaveProperty('warning');
      // Se suman a la plantilla estándar del alta (RF-ACC-26), en nombre de quien importa.
      expect(accessControlMock.addUserProfiles).toHaveBeenCalledWith('usr-generado-1', [PROFILE], {
        userId: ACTOR_ID,
        actorType: 'tenant',
        ipAddress: '10.0.0.1',
      });
    });

    it('si la asignación falla, la fila queda creada con aviso y el log no lleva PII', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      accessControlMock.addUserProfiles.mockRejectedValueOnce(
        new NotFoundException('Uno o más perfiles no existen o no están activos.'),
      );

      await service.executeBulkCreateJob(
        payload([{ email: 'b@b.test', role: UserRole.TECHNICIAN, accessProfileIds: [PROFILE] }]),
        'job-2',
      );

      const store = readStoredResult('job-2');
      expect(store.summary).toEqual({ total: 1, succeeded: 1, failed: 0 });
      expect(store.failed).toEqual([]);
      expect(store.succeeded[0]).toMatchObject({
        status: 'PENDING_VERIFICATION',
        warning: AVISO,
      });
      expect(store.succeeded[0]?.temporaryPassword).toBeTruthy();
      expect(savedUsers).toHaveLength(1);

      const logs = warnSpy.mock.calls.map((call) => String(call[0]));
      expect(logs.some((linea) => linea.includes('Roles de empresa no asignados'))).toBe(true);
      expect(logs.join('\n')).not.toContain('b@b.test');
      warnSpy.mockRestore();
    });

    it('el log del fallo lleva job y fila para rastrearlo, sin email ni nombres', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      // Solo falla la segunda fila: el log debe señalarla a ella y no a la primera.
      accessControlMock.addUserProfiles
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('fallo de base de datos'));

      await service.executeBulkCreateJob(
        payload([
          { email: 'fila1@b.test', role: UserRole.TECHNICIAN, accessProfileIds: [PROFILE] },
          {
            email: 'fila2@b.test',
            firstName: 'Nombreprueba',
            lastName: 'Apellidoprueba',
            role: UserRole.TECHNICIAN,
            accessProfileIds: [PROFILE],
          },
        ]),
        'job-log',
      );

      const logs = warnSpy.mock.calls
        .map((call) => String(call[0]))
        .filter((linea) => linea.includes('Roles de empresa no asignados'));
      expect(logs).toHaveLength(1);
      expect(logs[0]).toContain('job=job-log');
      expect(logs[0]).toContain('fila=2');
      const todo = warnSpy.mock.calls.map((call) => String(call[0])).join('\n');
      expect(todo).not.toContain('fila1@b.test');
      expect(todo).not.toContain('fila2@b.test');
      expect(todo).not.toContain('Nombreprueba');
      expect(todo).not.toContain('Apellidoprueba');
      warnSpy.mockRestore();
    });

    it.each([
      [
        'perfil inexistente o inactivo (NotFound)',
        new NotFoundException('Uno o más perfiles no existen o no están activos.'),
        AVISO,
      ],
      [
        'error genérico (p. ej. de base de datos)',
        new Error('connection terminated'),
        AVISO_GENERICO,
      ],
      [
        'usuario externo (RF-ACC-22)',
        new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Los usuarios externos no reciben roles de empresa.',
        }),
        AVISO_GENERICO,
      ],
      ['otra validación de datos', new BadRequestException('Datos inválidos'), AVISO_GENERICO],
      ['un conflicto', new ConflictException('Conflicto'), AVISO_GENERICO],
    ])('aviso por causa — %s', async (_caso, error, esperado) => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      accessControlMock.addUserProfiles.mockRejectedValueOnce(error);

      await service.executeBulkCreateJob(
        payload([{ email: 'e@b.test', role: UserRole.TECHNICIAN, accessProfileIds: [PROFILE] }]),
        'job-aviso',
      );

      const store = readStoredResult('job-aviso');
      expect(store.failed).toEqual([]);
      expect(store.succeeded[0]).toMatchObject({ warning: esperado });
      warnSpy.mockRestore();
    });

    it('sin roles de empresa no llama a la asignación', async () => {
      await service.executeBulkCreateJob(
        payload([{ email: 'c@b.test', role: UserRole.SALES }]),
        'job-3',
      );

      const store = readStoredResult('job-3');
      expect(store.succeeded[0]).toMatchObject({ status: 'PENDING_VERIFICATION' });
      expect(store.succeeded[0]).not.toHaveProperty('warning');
      expect(accessControlMock.addUserProfiles).not.toHaveBeenCalled();
    });

    it('una lista vacía de roles de empresa tampoco llama a la asignación', async () => {
      await service.executeBulkCreateJob(
        payload([{ email: 'd@b.test', role: UserRole.SALES, accessProfileIds: [] }]),
        'job-4',
      );

      expect(accessControlMock.addUserProfiles).not.toHaveBeenCalled();
    });

    it('en el reintento repite la asignación sobre el mismo usuario y sin crear otro', async () => {
      const lote = payload([
        { email: 'e@b.test', role: UserRole.TECHNICIAN, accessProfileIds: [PROFILE] },
      ]);

      await service.executeBulkCreateJob(lote, 'job-5');
      const primero = readStoredResult('job-5');
      await service.executeBulkCreateJob(lote, 'job-5');
      const reintento = readStoredResult('job-5');

      expect(savedUsers).toHaveLength(1);
      expect(accessControlMock.addUserProfiles).toHaveBeenCalledTimes(2);
      for (const call of accessControlMock.addUserProfiles.mock.calls) {
        expect(call[0]).toBe('usr-generado-1');
      }
      // La contraseña de la primera vuelta se arrastra: no se puede recuperar de la base.
      expect(reintento.succeeded[0]?.temporaryPassword).toBe(
        primero.succeeded[0]?.temporaryPassword,
      );
      expect(reintento.succeeded[0]).toMatchObject({ status: 'PENDING_VERIFICATION' });
    });

    it('una fila inactiva no hereda contraseña de un intento previo', async () => {
      // Resultado previo con contraseña para el mismo email (p. ej. escrito por un
      // intento anterior al despliegue): una cuenta inactiva no debe exponerla.
      redis.store.set(
        `users:bulk-result:${TENANT_A.tenantId}:job-6`,
        JSON.stringify({
          summary: { total: 1, succeeded: 1, failed: 0 },
          succeeded: [
            {
              email: 'f@b.test',
              firstName: null,
              lastName: null,
              role: UserRole.TECHNICIAN,
              status: 'PENDING_VERIFICATION',
              temporaryPassword: 'clave-previa-de-prueba',
              createdAt: '2026-11-28T10:00:00.000Z',
            },
          ],
          failed: [],
          credentialsClaimed: false,
        }),
      );

      await service.executeBulkCreateJob(
        payload([{ email: 'f@b.test', role: UserRole.TECHNICIAN, status: 'INACTIVE' }]),
        'job-6',
      );

      const store = readStoredResult('job-6');
      expect(store.succeeded[0]).toMatchObject({ email: 'f@b.test', status: 'INACTIVE' });
      expect(store.succeeded[0]).not.toHaveProperty('temporaryPassword');
    });
  });
});
