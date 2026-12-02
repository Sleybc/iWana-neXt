import { PlatformRole, UserStatus } from '@iwana/shared';
import { PlatformActorAuthorityAdapter } from './platform-actor-authority.adapter';

describe('PlatformActorAuthorityAdapter (ADR-120 SEC-1)', () => {
  const adapterWith = (row: unknown) =>
    new PlatformActorAuthorityAdapter({ findOne: jest.fn().mockResolvedValue(row) } as never);

  it('confirma un SYSTEM_ADMIN activo', async () => {
    await expect(
      adapterWith({
        role: PlatformRole.SYSTEM_ADMIN,
        status: UserStatus.ACTIVE,
      }).isActiveSystemAdmin('p'),
    ).resolves.toBe(true);
  });

  it('rechaza soporte de plataforma, un SYSTEM_ADMIN inactivo o un id inexistente', async () => {
    for (const row of [
      { role: PlatformRole.IWANA_SUPPORT, status: UserStatus.ACTIVE },
      { role: PlatformRole.SYSTEM_ADMIN, status: UserStatus.INACTIVE },
      null,
    ]) {
      await expect(adapterWith(row).isActiveSystemAdmin('p')).resolves.toBe(false);
    }
  });
});
