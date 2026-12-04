import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AccessPermissionKey, isAdminOnlyPermissionKey, UserRole, UserStatus } from '@iwana/shared';
import { AccessEscalationService } from './access-escalation.service';
import type { EffectivePermissionsService } from './effective-permissions.service';

const { SETTINGS_READ, USERS_READ, CRM_SUBSCRIBERS_READ } = AccessPermissionKey;

function setup(
  actorRow: { role: string; status: string } | null,
  keysByUser: Record<string, AccessPermissionKey[]>,
) {
  const effective = {
    computeForUserWithin: jest.fn(
      async (_manager: unknown, _tenantId: string, userId: string) => keysByUser[userId] ?? [],
    ),
  };
  const manager = { findOne: jest.fn().mockResolvedValue(actorRow) };
  const service = new AccessEscalationService(effective as unknown as EffectivePermissionsService);
  return { service, manager, effective };
}

const tenantActor = { id: 'actor', type: 'tenant' as const };

describe('AccessEscalationService (RF-ACC-27, ADR-120 D3.5)', () => {
  describe('techo del actor', () => {
    it('el techo del actor de plataforma, por su tipo de token, es el catálogo ASSIGNABLE (P-5, SR7-08)', async () => {
      const { service, manager } = setup(null, {});
      const ceiling = await service.ceilingFor(manager as never, 't', {
        id: 'p',
        type: 'platform',
      });
      expect(manager.findOne).not.toHaveBeenCalled();
      expect(ceiling).not.toBeNull();
      const keys = [...(ceiling ?? [])];
      expect(keys.length).toBeGreaterThan(0);
      expect(keys.some((key) => isAdminOnlyPermissionKey(key))).toBe(false);
      // Todo el catálogo asignable y nada más: no hay clave de gobierno que la plataforma conceda.
      expect(keys.sort()).toEqual(
        Object.values(AccessPermissionKey)
          .filter((key) => !isAdminOnlyPermissionKey(key))
          .sort(),
      );
    });

    it('la plataforma no concede una clave de gobierno ni toca a quien las tiene (un ADMIN)', async () => {
      const { service, manager } = setup(null, { admin: [AccessPermissionKey.USERS_MANAGE] });
      const platform = { id: 'p', type: 'platform' as const };

      const ceiling = await service.ceilingFor(manager as never, 't', platform);
      expect(() => service.assertKeysWithin(ceiling, [AccessPermissionKey.USERS_MANAGE])).toThrow();
      await expect(
        service.assertTargetWithin(manager as never, 't', platform, 'admin'),
      ).rejects.toThrow();
    });

    it('un ADMIN activo del tenant no tiene techo', async () => {
      const { service, manager } = setup({ role: UserRole.ADMIN, status: UserStatus.ACTIVE }, {});
      await expect(service.ceilingFor(manager as never, 't', tenantActor)).resolves.toBeNull();
    });

    it('quien no es ADMIN tiene como techo sus permisos efectivos', async () => {
      const { service, manager } = setup(
        { role: UserRole.SUPPORT, status: UserStatus.ACTIVE },
        { actor: [SETTINGS_READ, USERS_READ] },
      );
      const ceiling = await service.ceilingFor(manager as never, 't', tenantActor);
      expect([...(ceiling ?? [])].sort()).toEqual([SETTINGS_READ, USERS_READ].sort());
    });

    it('un ADMIN inactivo, o un actor que no existe en el tenant, tiene techo vacío', async () => {
      for (const row of [{ role: UserRole.ADMIN, status: UserStatus.INACTIVE }, null]) {
        const { service, manager } = setup(row, { actor: [SETTINGS_READ] });
        const ceiling = await service.ceilingFor(manager as never, 't', tenantActor);
        expect(ceiling?.size).toBe(0);
      }
    });
  });

  describe('claves y usuarios afectados', () => {
    const ceiling = new Set<AccessPermissionKey>([SETTINGS_READ, USERS_READ]);

    it('sin techo todo pasa', () => {
      const { service } = setup(null, {});
      expect(() => service.assertKeysWithin(null, [CRM_SUBSCRIBERS_READ])).not.toThrow();
      expect(() =>
        service.assertUsersWithin(null, new Map([['u', [CRM_SUBSCRIBERS_READ]]])),
      ).not.toThrow();
    });

    it('rechaza un rol de empresa con una clave fuera del techo', () => {
      const { service } = setup(null, {});
      expect(() => service.assertKeysWithin(ceiling, [SETTINGS_READ])).not.toThrow();
      expect(() =>
        service.assertKeysWithin(ceiling, [SETTINGS_READ, CRM_SUBSCRIBERS_READ]),
      ).toThrow(ForbiddenException);
    });

    it('rechaza dejar a cualquier usuario, el propio actor incluido, con permisos fuera del techo', () => {
      const { service } = setup(null, {});
      expect(() =>
        service.assertUsersWithin(
          ceiling,
          new Map([
            ['otro', [SETTINGS_READ]],
            ['actor', [USERS_READ]],
          ]),
        ),
      ).not.toThrow();
      expect(() =>
        service.assertUsersWithin(
          ceiling,
          new Map([['actor', [USERS_READ, CRM_SUBSCRIBERS_READ]]]),
        ),
      ).toThrow(ForbiddenException);
    });

    it('rechaza gestionar la cuenta de quien tiene más permisos que el actor', async () => {
      const { service, manager } = setup(
        { role: UserRole.SUPPORT, status: UserStatus.ACTIVE },
        {
          actor: [SETTINGS_READ, USERS_READ],
          menor: [SETTINGS_READ],
          mayor: [CRM_SUBSCRIBERS_READ],
        },
      );
      await expect(
        service.assertTargetWithin(manager as never, 't', tenantActor, 'menor'),
      ).resolves.toBeUndefined();
      await expect(
        service.assertTargetWithin(manager as never, 't', tenantActor, 'mayor'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('alcance por sede', () => {
    const ceiling = new Set<AccessPermissionKey>([SETTINGS_READ]);

    it('quien no es ADMIN no se asigna una sede ni da una que no tiene', () => {
      const { service } = setup(null, {});
      expect(() =>
        service.assertSiteScopeWithin(ceiling, {
          actorId: 'actor',
          userIds: ['otro'],
          actorHasSiteScope: true,
        }),
      ).not.toThrow();
      expect(() =>
        service.assertSiteScopeWithin(ceiling, {
          actorId: 'actor',
          userIds: ['actor'],
          actorHasSiteScope: true,
        }),
      ).toThrow(ForbiddenException);
      expect(() =>
        service.assertSiteScopeWithin(ceiling, {
          actorId: 'actor',
          userIds: ['otro'],
          actorHasSiteScope: false,
        }),
      ).toThrow(ForbiddenException);
    });

    it('sin techo (ADMIN o plataforma) la sede no se restringe', () => {
      const { service } = setup(null, {});
      expect(() =>
        service.assertSiteScopeWithin(null, {
          actorId: 'actor',
          userIds: ['actor'],
          actorHasSiteScope: false,
        }),
      ).not.toThrow();
    });
  });

  describe('usuarios elegibles para una sede (B-16)', () => {
    const run = async (
      rows: Array<{ id: string; role: string; status: string }>,
      ids: string[],
    ) => {
      const { service } = setup(null, {});
      const manager = { find: jest.fn().mockResolvedValue(rows) };
      await service.assertInternalActiveUsers(manager as never, 't', ids);
      return manager;
    };

    it('acepta usuarios internos activos, también repetidos, y no consulta con lista vacía', async () => {
      const manager = await run(
        [
          { id: 'a', role: UserRole.SUPPORT, status: UserStatus.ACTIVE },
          { id: 'b', role: UserRole.ADMIN, status: UserStatus.ACTIVE },
        ],
        ['a', 'b', 'a'],
      );
      expect(manager.find).toHaveBeenCalledTimes(1);
      expect((await run([], [])).find).not.toHaveBeenCalled();
    });

    it.each([
      ['inactivo', [{ id: 'a', role: UserRole.SUPPORT, status: UserStatus.INACTIVE }]],
      ['externo', [{ id: 'a', role: UserRole.SUBSCRIBER, status: UserStatus.ACTIVE }]],
      ['inexistente o de otro tenant o borrado', []],
    ])('rechaza a un usuario %s con el mismo error', async (_name, rows) => {
      await expect(run(rows, ['a'])).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rechaza si uno solo de varios no es elegible', async () => {
      await expect(
        run([{ id: 'a', role: UserRole.SUPPORT, status: UserStatus.ACTIVE }], ['a', 'b']),
      ).rejects.toMatchObject({ response: { code: 'SITE_ASSIGNEE_NOT_ELIGIBLE' } });
    });
  });
});
