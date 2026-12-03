import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { TenantContext, runInTenantSchema } from '@iwana/db';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { EffectivePermissionsService } from './effective-permissions.service';

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db');
  return {
    ...actual,
    TenantContext: { getOrThrow: jest.fn() },
    runInTenantSchema: jest.fn(),
  };
});

describe('EffectivePermissionsService', () => {
  let service: EffectivePermissionsService;

  beforeEach(async () => {
    const redisMock = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
      del: jest.fn().mockResolvedValue(1),
    };
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        EffectivePermissionsService,
        { provide: getDataSourceToken(), useValue: {} },
        { provide: REDIS_CLIENT, useValue: redisMock },
      ],
    }).compile();

    service = moduleRef.get(EffectivePermissionsService);

    (TenantContext.getOrThrow as jest.Mock).mockReturnValue({
      tenantId: 'tenant-test',
      schemaName: 'tenant_test',
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('incluye permisos de perfiles activos y vigentes compatibles con el rol base', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'user-1',
        tenantId: 'tenant-test',
        role: UserRole.NOC,
      }),
      find: jest
        .fn()
        .mockResolvedValueOnce([
          {
            id: 'assignment-1',
            profileId: 'profile-1',
            userId: 'user-1',
            tenantId: 'tenant-test',
            isActive: true,
            validFrom: '2026-01-01',
            validTo: null,
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'profile-1',
            tenantId: 'tenant-test',
            baseRoleConstraint: UserRole.NOC,
            isActive: true,
          },
        ])
        .mockResolvedValueOnce([
          {
            profileId: 'profile-1',
            tenantId: 'tenant-test',
            permissionKey: AccessPermissionKey.SETTINGS_READ,
          },
        ]),
    };

    (runInTenantSchema as jest.Mock).mockImplementation(
      async (
        _dataSource,
        _schemaName,
        callback: (queryRunner: { manager: typeof manager }) => unknown,
      ) => callback({ manager }),
    );

    await expect(service.getEffectivePermissionsForUser('user-1')).resolves.toEqual([
      AccessPermissionKey.SETTINGS_READ,
    ]);
  });

  it('cuenta un perfil de otra categoría para un usuario interno (RF-ACC-22, predicado único)', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'user-2',
        tenantId: 'tenant-test',
        role: UserRole.SUPPORT,
      }),
      find: jest
        .fn()
        .mockResolvedValueOnce([
          {
            id: 'assignment-2',
            profileId: 'profile-2',
            userId: 'user-2',
            tenantId: 'tenant-test',
            isActive: true,
            validFrom: '2026-01-01',
            validTo: null,
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'profile-2',
            tenantId: 'tenant-test',
            baseRoleConstraint: UserRole.NOC,
            isActive: true,
          },
        ])
        .mockResolvedValueOnce([
          {
            profileId: 'profile-2',
            tenantId: 'tenant-test',
            permissionKey: AccessPermissionKey.SETTINGS_READ,
          },
        ]),
    };

    (runInTenantSchema as jest.Mock).mockImplementation(
      async (
        _dataSource,
        _schemaName,
        callback: (queryRunner: { manager: typeof manager }) => unknown,
      ) => callback({ manager }),
    );

    await expect(service.getEffectivePermissionsForUser('user-2')).resolves.toEqual([
      AccessPermissionKey.SETTINGS_READ,
    ]);
  });

  it('no cuenta ningún perfil para un usuario externo (SUBSCRIBER)', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({ id: 'user-x', role: UserRole.SUBSCRIBER }),
      find: jest
        .fn()
        .mockResolvedValueOnce([
          { profileId: 'profile-x', isActive: true, validFrom: '2026-01-01', validTo: null },
        ])
        .mockResolvedValueOnce([{ id: 'profile-x', isActive: true, baseRoleConstraint: null }]),
    };
    (runInTenantSchema as jest.Mock).mockImplementation(
      async (_ds, _schema, callback: (qr: { manager: typeof manager }) => unknown) =>
        callback({ manager }),
    );

    await expect(service.getEffectivePermissionsForUser('user-x')).resolves.toEqual([]);
    expect(manager.find).toHaveBeenCalledTimes(2);
  });

  it('otorga a ADMIN el baseline tenant completo aun sin perfiles activos', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'user-3',
        tenantId: 'tenant-test',
        role: UserRole.ADMIN,
      }),
      find: jest.fn().mockResolvedValue([]),
    };

    (runInTenantSchema as jest.Mock).mockImplementation(
      async (
        _dataSource,
        _schemaName,
        callback: (queryRunner: { manager: typeof manager }) => unknown,
      ) => callback({ manager }),
    );

    const result = await service.getEffectivePermissionsForUser('user-3');

    expect(result).toEqual(
      expect.arrayContaining([
        AccessPermissionKey.SETTINGS_READ,
        AccessPermissionKey.ACCESS_PERMISSIONS_READ,
        AccessPermissionKey.ACCESS_PROFILES_READ,
        AccessPermissionKey.ACCESS_PROFILES_MANAGE,
        AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
        AccessPermissionKey.ORGANIZATION_SITES_READ,
        AccessPermissionKey.ORGANIZATION_SITES_MANAGE,
        AccessPermissionKey.WFM_SCHEDULE_READ,
        AccessPermissionKey.WFM_SCHEDULE_MANAGE,
        AccessPermissionKey.OPERATIONS_TASKS_READ,
        AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
      ]),
    );
  });

  it('omite perfiles acotados a una sede distinta del contexto solicitado', async () => {
    const assignments = [
      {
        id: 'assignment-4',
        profileId: 'profile-site-norte',
        userId: 'user-4',
        tenantId: 'tenant-test',
        isActive: true,
        validFrom: '2026-01-01',
        validTo: null,
      },
      {
        id: 'assignment-5',
        profileId: 'profile-global',
        userId: 'user-4',
        tenantId: 'tenant-test',
        isActive: true,
        validFrom: '2026-01-01',
        validTo: null,
      },
    ];
    const profiles = [
      {
        id: 'profile-site-norte',
        tenantId: 'tenant-test',
        baseRoleConstraint: UserRole.SUPPORT,
        isActive: true,
        scopeSiteId: 'site-norte',
      },
      {
        id: 'profile-global',
        tenantId: 'tenant-test',
        baseRoleConstraint: UserRole.SUPPORT,
        isActive: true,
        scopeSiteId: null,
      },
    ];
    const permissions = [
      {
        profileId: 'profile-site-norte',
        tenantId: 'tenant-test',
        permissionKey: AccessPermissionKey.SETTINGS_MANAGE,
      },
      {
        profileId: 'profile-global',
        tenantId: 'tenant-test',
        permissionKey: AccessPermissionKey.SETTINGS_READ,
      },
    ];

    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'user-4',
        tenantId: 'tenant-test',
        role: UserRole.SUPPORT,
      }),
      find: jest
        .fn()
        .mockResolvedValueOnce(assignments)
        .mockResolvedValueOnce(profiles)
        .mockImplementationOnce(
          async (_entity, options: { where: { profileId: { value?: string[] | string } } }) => {
            const rawProfileIds = options.where.profileId.value;
            const profileIds = Array.isArray(rawProfileIds) ? rawProfileIds : [rawProfileIds];

            return permissions.filter((permission) => profileIds.includes(permission.profileId));
          },
        ),
    };

    (runInTenantSchema as jest.Mock).mockImplementation(
      async (
        _dataSource,
        _schemaName,
        callback: (queryRunner: { manager: typeof manager }) => unknown,
      ) => callback({ manager }),
    );

    const result = await service.getEffectivePermissionsForUser('user-4', 'site-sur');

    expect(result).toEqual(expect.arrayContaining([AccessPermissionKey.SETTINGS_READ]));
    expect(result).not.toContain(AccessPermissionKey.SETTINGS_MANAGE);
  });

  describe('listAssignedProfileNamesByUser()', () => {
    it('agrupa por usuario toda asignación activa según el predicado único, sin mirar su categoría', async () => {
      const manager = {
        find: jest
          .fn()
          .mockResolvedValueOnce(
            [
              { userId: 'user-1', profileId: 'profile-soporte' },
              { userId: 'user-1', profileId: 'profile-coord' },
              { userId: 'user-1', profileId: 'profile-noc' },
              { userId: 'user-1', profileId: 'profile-futuro', validFrom: '2999-01-01' },
              { userId: 'user-2', profileId: 'profile-inactivo' },
            ].map((row) => ({ isActive: true, validFrom: '2026-01-01', validTo: null, ...row })),
          )
          .mockResolvedValueOnce([
            {
              id: 'profile-soporte',
              name: 'Soporte nivel 2',
              baseRoleConstraint: UserRole.SUPPORT,
              isActive: true,
            },
            {
              id: 'profile-coord',
              name: 'Coordinación',
              baseRoleConstraint: UserRole.SUPPORT,
              isActive: true,
            },
            {
              id: 'profile-noc',
              name: 'Monitoreo',
              baseRoleConstraint: UserRole.NOC,
              isActive: true,
            },
            { id: 'profile-futuro', name: 'Futuro', baseRoleConstraint: null, isActive: true },
          ]),
      };
      (runInTenantSchema as jest.Mock).mockImplementation(
        async (_ds, _schema, callback: (qr: { manager: typeof manager }) => unknown) =>
          callback({ manager }),
      );

      const result = await service.listAssignedProfileNamesByUser([
        { id: 'user-1', role: UserRole.SUPPORT },
        { id: 'user-2', role: UserRole.NOC },
      ]);

      // «Monitoreo» es de otra categoría y cuenta (RF-ACC-22); «Futuro» se lista aunque aún no
      // esté vigente, como la ficha de edición (B6-3).
      expect(result.get('user-1')).toEqual([
        'Coordinación',
        'Futuro',
        'Monitoreo',
        'Soporte nivel 2',
      ]);
      expect(result.has('user-2')).toBe(false);
      expect(manager.find).toHaveBeenCalledTimes(2);
    });

    it('no consulta la base si no hay usuarios', async () => {
      await expect(service.listAssignedProfileNamesByUser([])).resolves.toEqual(new Map());
      expect(runInTenantSchema).not.toHaveBeenCalled();
    });
  });

  describe('suspensiones D7.4 (ADR-120 ola 2, SR2-05)', () => {
    function managerFor(role: UserRole, keys: AccessPermissionKey[], suspended: string[]) {
      return {
        findOne: jest.fn().mockResolvedValue({ id: 'user-9', tenantId: 'tenant-test', role }),
        find: jest
          .fn()
          .mockResolvedValueOnce([
            {
              id: 'assignment-9',
              profileId: 'profile-162',
              userId: 'user-9',
              tenantId: 'tenant-test',
              isActive: true,
              validFrom: '2026-01-01',
              validTo: null,
            },
          ])
          .mockResolvedValueOnce([
            {
              id: 'profile-162',
              tenantId: 'tenant-test',
              baseRoleConstraint: 'NOC',
              isActive: true,
            },
          ])
          .mockResolvedValueOnce(
            keys.map((permissionKey) => ({
              profileId: 'profile-162',
              tenantId: 'tenant-test',
              permissionKey,
            })),
          ),
        query: jest.fn().mockResolvedValue(suspended.map((permissionKey) => ({ permissionKey }))),
      };
    }

    function run(manager: ReturnType<typeof managerFor>, scopedSiteId?: string) {
      (runInTenantSchema as jest.Mock).mockImplementation(
        async (_ds, _schema, callback: (qr: { manager: typeof manager }) => unknown) =>
          callback({ manager }),
      );
      return service.getEffectivePermissionsForUser('user-9', scopedSiteId);
    }

    it('un técnico con el perfil 162 no recibe las claves de red suspendidas, de empresa ni de sede', async () => {
      const keys = [
        AccessPermissionKey.NETWORK_CATALOG_READ,
        AccessPermissionKey.NETWORK_PROVISIONING_EXECUTE,
        AccessPermissionKey.SETTINGS_READ,
      ];
      const suspended = [
        AccessPermissionKey.NETWORK_CATALOG_READ,
        AccessPermissionKey.NETWORK_PROVISIONING_EXECUTE,
      ];
      const company = managerFor(UserRole.TECHNICIAN, keys, suspended);
      await expect(run(company)).resolves.toEqual([AccessPermissionKey.SETTINGS_READ]);
      expect(company.query).toHaveBeenCalledWith(
        expect.stringContaining('FROM access_permission_suspensions'),
        ['tenant-test', 'user-9'],
      );

      const site = managerFor(UserRole.TECHNICIAN, keys, suspended);
      await expect(run(site, 'site-a')).resolves.toEqual([AccessPermissionKey.SETTINGS_READ]);
    });

    it('confirmada (sin fila de suspensión), la clave vuelve a contar', async () => {
      const manager = managerFor(
        UserRole.TECHNICIAN,
        [AccessPermissionKey.NETWORK_CATALOG_READ],
        [],
      );
      await expect(run(manager)).resolves.toEqual([AccessPermissionKey.NETWORK_CATALOG_READ]);
    });

    it('no consulta las suspensiones si ninguna clave del usuario es suspendible', async () => {
      const manager = managerFor(UserRole.TECHNICIAN, [AccessPermissionKey.SETTINGS_READ], []);
      await expect(run(manager)).resolves.toEqual([AccessPermissionKey.SETTINGS_READ]);
      expect(manager.query).not.toHaveBeenCalled();
    });
  });

  describe('vaciado de la caché al arrancar (ADR-120 D8, SR2-05)', () => {
    it('borra por lotes todas las claves access:perms:* y nunca lanza', async () => {
      const redis = {
        scan: jest
          .fn()
          .mockResolvedValueOnce(['7', ['access:perms:t1:u1', 'access:perms:t2:u2']])
          .mockResolvedValueOnce(['0', []]),
        del: jest.fn().mockResolvedValue(2),
      };
      const booting = new EffectivePermissionsService(
        {} as never,
        redis as unknown as ConstructorParameters<typeof EffectivePermissionsService>[1],
      );
      await booting.onApplicationBootstrap();
      expect(redis.scan).toHaveBeenNthCalledWith(1, '0', 'MATCH', 'access:perms:*', 'COUNT', 500);
      expect(redis.scan).toHaveBeenNthCalledWith(2, '7', 'MATCH', 'access:perms:*', 'COUNT', 500);
      expect(redis.del).toHaveBeenCalledTimes(1);
      expect(redis.del).toHaveBeenCalledWith('access:perms:t1:u1', 'access:perms:t2:u2');

      redis.scan.mockRejectedValueOnce(new Error('redis caído'));
      await expect(booting.onApplicationBootstrap()).resolves.toBeUndefined();
    });
  });
});
