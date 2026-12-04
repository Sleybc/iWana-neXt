import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import {
  AccessProfile,
  AccessProfilePermission,
  TenantContext,
  UserAccessProfile,
  runInTenantSchema,
} from '@iwana/db';
import { ADMIN_ONLY_PERMISSION_KEYS, AccessPermissionKey, UserRole } from '@iwana/shared';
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

describe('EffectivePermissionsService — caché Redis G1 (3)', () => {
  let service: EffectivePermissionsService;
  let redisMock: { get: jest.Mock; set: jest.Mock; del: jest.Mock };
  let dataSourceMock: unknown;

  beforeEach(async () => {
    redisMock = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
      del: jest.fn().mockResolvedValue(1),
    };
    dataSourceMock = {};

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EffectivePermissionsService,
        { provide: getDataSourceToken(), useValue: dataSourceMock },
        { provide: REDIS_CLIENT, useValue: redisMock },
      ],
    }).compile();

    service = module.get(EffectivePermissionsService);

    (TenantContext.getOrThrow as jest.Mock).mockReturnValue({
      tenantId: 'tenant-1',
      schemaName: 'tenant_test',
    });
  });

  afterEach(() => jest.clearAllMocks());

  it('cachea permisos efectivos con TTL 60s y retorna del caché en hit', async () => {
    const cached = [AccessPermissionKey.SETTINGS_READ];
    // First call: miss -> compute
    const manager = {
      findOne: jest.fn().mockResolvedValue({ id: 'u1', tenantId: 'tenant-1', role: UserRole.NOC }),
      find: jest.fn().mockResolvedValue([]),
    };
    (runInTenantSchema as jest.Mock).mockImplementation(async (_ds, _schema, cb: any) =>
      cb({ manager }),
    );

    const first = await service.getEffectivePermissionsForUser('u1');
    expect(redisMock.get).toHaveBeenCalledWith('access:perms:tenant-1:u1');
    expect(redisMock.set).toHaveBeenCalledWith(
      'access:perms:tenant-1:u1',
      JSON.stringify(first),
      'EX',
      60,
    );

    // Second call: hit
    redisMock.get.mockResolvedValueOnce(JSON.stringify(cached));
    const second = await service.getEffectivePermissionsForUser('u1');
    expect(second).toEqual(cached);
    // No DB call on hit -> runInTenantSchema not called second time? We can assert get not called again
    // But our mock will still be called if we don't prevent; we check that second result came from cache
    expect(second).toEqual(cached);
  });

  // RF-ACC-24: una clave ADMIN_ONLY que una migración antigua dejó en un perfil no llega a la
  // caché de quien no es ADMIN; ADMIN conserva las suyas por su acceso completo. `settings.read` es
  // la clave neutra: `users.read` es suspendible desde la ola 7 y consultaría las suspensiones.
  function mockUserWithLegacyGovernanceProfile(role: UserRole) {
    const manager = {
      findOne: jest.fn().mockResolvedValue({ id: 'u-gov', tenantId: 'tenant-1', role }),
      find: jest
        .fn()
        .mockResolvedValueOnce([
          { profileId: 'legacy', isActive: true, validFrom: '2026-01-01', validTo: null },
        ])
        .mockResolvedValueOnce([
          { id: 'legacy', baseRoleConstraint: role, scopeSiteId: null, isActive: true },
        ])
        .mockResolvedValueOnce([
          ...ADMIN_ONLY_PERMISSION_KEYS.map((permissionKey) => ({
            profileId: 'legacy',
            permissionKey,
          })),
          { profileId: 'legacy', permissionKey: AccessPermissionKey.SETTINGS_READ },
        ]),
    };
    (runInTenantSchema as jest.Mock).mockImplementation(
      async (_ds, _schema, cb: (queryRunner: { manager: typeof manager }) => unknown) =>
        cb({ manager }),
    );
  }

  it('descarta las claves ADMIN_ONLY de un perfil para quien no es ADMIN antes de escribir la caché', async () => {
    mockUserWithLegacyGovernanceProfile(UserRole.SUPPORT);

    const result = await service.getEffectivePermissionsForUser('u-gov');

    expect(result).toEqual([AccessPermissionKey.SETTINGS_READ]);
    expect(redisMock.set).toHaveBeenCalledWith(
      'access:perms:tenant-1:u-gov',
      JSON.stringify([AccessPermissionKey.SETTINGS_READ]),
      'EX',
      60,
    );
  });

  it('también las descarta en el cálculo acotado a una sede, que no pasa por la caché', async () => {
    mockUserWithLegacyGovernanceProfile(UserRole.NOC);

    await expect(service.getEffectivePermissionsForUser('u-gov', 'site-1')).resolves.toEqual([
      AccessPermissionKey.SETTINGS_READ,
    ]);
  });

  it('ADMIN conserva las seis claves ADMIN_ONLY por su acceso completo', async () => {
    const manager = {
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'u-admin', tenantId: 'tenant-1', role: UserRole.ADMIN }),
      find: jest.fn().mockResolvedValue([]),
    };
    (runInTenantSchema as jest.Mock).mockImplementation(
      async (_ds, _schema, cb: (queryRunner: { manager: typeof manager }) => unknown) =>
        cb({ manager }),
    );

    const result = await service.getEffectivePermissionsForUser('u-admin');

    expect(result).toEqual(expect.arrayContaining([...ADMIN_ONLY_PERMISSION_KEYS]));
  });

  // H5: la caché de permisos efectivos y la suspensión D7.4 (users.read, ola 7) no se pisan.
  it('H5: users.read suspendido no entra a la caché; al confirmar e invalidar, sí', async () => {
    const store = new Map<string, string>();
    redisMock.get.mockImplementation(async (key: string) => store.get(key) ?? null);
    redisMock.set.mockImplementation(async (key: string, value: string) => {
      store.set(key, value);
      return 'OK';
    });
    redisMock.del.mockImplementation(async (...keys: string[]) => {
      keys.forEach((key) => store.delete(key));
      return keys.length;
    });
    let suspensions: Array<{ permissionKey: string }> = [
      { permissionKey: AccessPermissionKey.USERS_READ },
    ];
    const manager = {
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'u-sup', tenantId: 'tenant-1', role: UserRole.SUPPORT }),
      find: jest.fn(async (entity: unknown) => {
        if (entity === UserAccessProfile) {
          return [
            { profileId: 'rol-propio', isActive: true, validFrom: '2026-01-01', validTo: null },
          ];
        }
        if (entity === AccessProfile) {
          return [
            {
              id: 'rol-propio',
              baseRoleConstraint: UserRole.SUPPORT,
              scopeSiteId: null,
              isActive: true,
            },
          ];
        }
        if (entity === AccessProfilePermission) {
          return [
            { profileId: 'rol-propio', permissionKey: AccessPermissionKey.USERS_READ },
            { profileId: 'rol-propio', permissionKey: AccessPermissionKey.SETTINGS_READ },
          ];
        }
        return [];
      }),
      query: jest.fn(async () => suspensions),
    };
    (runInTenantSchema as jest.Mock).mockImplementation(
      async (_ds, _schema, cb: (qr: { manager: typeof manager }) => unknown) => cb({ manager }),
    );
    const cacheKey = 'access:perms:tenant-1:u-sup';

    const suspended = await service.getEffectivePermissionsForUser('u-sup');
    expect(suspended).toEqual([AccessPermissionKey.SETTINGS_READ]);
    expect(JSON.parse(store.get(cacheKey)!)).not.toContain(AccessPermissionKey.USERS_READ);

    // El administrador confirma (se borra la suspensión): sin invalidar, la caché aún la oculta.
    suspensions = [];
    await expect(service.getEffectivePermissionsForUser('u-sup')).resolves.toEqual([
      AccessPermissionKey.SETTINGS_READ,
    ]);

    await service.invalidateUserPermissions('tenant-1', 'u-sup');
    const confirmed = await service.getEffectivePermissionsForUser('u-sup');
    expect(confirmed).toEqual(
      expect.arrayContaining([AccessPermissionKey.USERS_READ, AccessPermissionKey.SETTINGS_READ]),
    );
    expect(JSON.parse(store.get(cacheKey)!)).toContain(AccessPermissionKey.USERS_READ);
  });

  it('fan-out por perfil invalida a usuarios con asignación activa', async () => {
    const manager = {
      find: jest.fn().mockResolvedValue([
        { userId: 'u1', profileId: 'p1', tenantId: 'tenant-1', isActive: true },
        { userId: 'u2', profileId: 'p1', tenantId: 'tenant-1', isActive: true },
      ]),
    };
    (runInTenantSchema as jest.Mock).mockImplementation(async (_ds, _schema, cb: any) =>
      cb({ manager }),
    );

    await service.invalidateByProfile('tenant-1', 'tenant_test', 'p1');

    expect(redisMock.del).toHaveBeenCalledWith(
      'access:perms:tenant-1:u1',
      'access:perms:tenant-1:u2',
    );
  });

  it('invalidateUserPermissions borra la clave del usuario', async () => {
    await service.invalidateUserPermissions('tenant-1', 'u42');
    expect(redisMock.del).toHaveBeenCalledWith('access:perms:tenant-1:u42');
  });

  it('si Redis falla al invalidar, avisa sin PII y reintenta; nunca lanza (RF-ACC-26)', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    redisMock.del.mockRejectedValueOnce(new Error('Redis down')).mockResolvedValueOnce(1);

    await expect(service.invalidateUserPermissions('tenant-1', 'u42')).resolves.toBeUndefined();

    expect(redisMock.del).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('ACCESS_CACHE_INVALIDATION_FAILED');
    warn.mockRestore();
  });

  it('SEC-4: el borrado en abanico y por perfiles reintentan con aviso y nunca lanzan', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    redisMock.del.mockRejectedValueOnce(new Error('Redis down')).mockResolvedValue(2);

    await expect(
      service.invalidateUsersPermissions('tenant-1', ['u1', 'u2']),
    ).resolves.toBeUndefined();
    expect(redisMock.del).toHaveBeenCalledTimes(2);
    expect(redisMock.del).toHaveBeenLastCalledWith(
      'access:perms:tenant-1:u1',
      'access:perms:tenant-1:u2',
    );

    const manager = { find: jest.fn().mockResolvedValue([{ userId: 'u3' }]) };
    (runInTenantSchema as jest.Mock)
      .mockRejectedValueOnce(new Error('pg down'))
      .mockImplementation(async (_ds, _schema, cb: (qr: { manager: typeof manager }) => unknown) =>
        cb({ manager }),
      );
    await expect(
      service.invalidateByProfile('tenant-1', 'tenant_test', 'profile-1'),
    ).resolves.toBeUndefined();
    expect(redisMock.del).toHaveBeenLastCalledWith('access:perms:tenant-1:u3');
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('tras agotar los reintentos deja el TTL de 60 s como tope, sin propagar el error', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    redisMock.del.mockRejectedValue(new Error('Redis down'));

    await expect(service.invalidateUserPermissions('tenant-1', 'u42')).resolves.toBeUndefined();

    expect(redisMock.del).toHaveBeenCalledTimes(3);
    expect(warn).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });

  it('degrade a BD cuando Redis falla en get (nunca deniega)', async () => {
    redisMock.get.mockRejectedValueOnce(new Error('Redis down'));
    const manager = {
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'u1', tenantId: 'tenant-1', role: UserRole.ADMIN }),
      find: jest.fn().mockResolvedValue([]),
    };
    (runInTenantSchema as jest.Mock).mockImplementation(async (_ds, _schema, cb: any) =>
      cb({ manager }),
    );

    const result = await service.getEffectivePermissionsForUser('u1');
    // ADMIN baseline should be returned even when cache fails
    expect(result).toEqual(expect.arrayContaining([AccessPermissionKey.SETTINGS_READ]));
    expect(redisMock.set).toHaveBeenCalled(); // try to set even after failure? It will try
  });

  it('degrade a BD cuando Redis falla en set (no propaga error)', async () => {
    redisMock.set.mockRejectedValueOnce(new Error('Redis down'));
    const manager = {
      findOne: jest.fn().mockResolvedValue({ id: 'u1', tenantId: 'tenant-1', role: UserRole.NOC }),
      find: jest.fn().mockResolvedValue([]),
    };
    (runInTenantSchema as jest.Mock).mockImplementation(async (_ds, _schema, cb: any) =>
      cb({ manager }),
    );

    await expect(service.getEffectivePermissionsForUser('u1')).resolves.toEqual([]);
  });

  it('scopedSiteId bypassa caché', async () => {
    const manager = {
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'u1', tenantId: 'tenant-1', role: UserRole.SUPPORT }),
      find: jest.fn().mockResolvedValue([]),
    };
    (runInTenantSchema as jest.Mock).mockImplementation(async (_ds, _schema, cb: any) =>
      cb({ manager }),
    );

    await service.getEffectivePermissionsForUser('u1', 'site-1');
    expect(redisMock.get).not.toHaveBeenCalled();
    expect(redisMock.set).not.toHaveBeenCalled();
  });
});
