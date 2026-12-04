import { ConflictException } from '@nestjs/common';
import { UserRole, UserStatus } from '@iwana/shared';
import { AccessGovernanceService } from './access-governance.service';

/** Usuarios activos con categoría ADMIN que devuelve la consulta. */
function managerWithAdmins(ids: string[]) {
  return {
    find: jest.fn().mockResolvedValue(ids.map((id) => ({ id }))),
    query: jest.fn().mockResolvedValue([]),
  };
}

describe('AccessGovernanceService — último administrador (RF-ACC-28)', () => {
  const service = new AccessGovernanceService();

  it('cuenta usuarios activos con categoría ADMIN, sin mirar perfiles', async () => {
    const manager = managerWithAdmins(['admin-1']);
    await expect(
      service.assertAdminRemains(manager as never, 't', {
        userId: 'admin-1',
        nextStatus: UserStatus.INACTIVE,
      }),
    ).rejects.toMatchObject({ response: { code: 'LAST_ADMIN_ACCESS_LOCKOUT' } });
    expect(manager.find).toHaveBeenCalledWith(expect.anything(), {
      where: { tenantId: 't', role: UserRole.ADMIN, status: UserStatus.ACTIVE },
      select: ['id'],
    });
  });

  it('rechaza quitar la categoría ADMIN al último administrador activo', async () => {
    await expect(
      service.assertAdminRemains(managerWithAdmins(['admin-1']) as never, 't', {
        userId: 'admin-1',
        nextRole: UserRole.SUPPORT,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('SR7-10: toma el bloqueo por tenant antes de contar', async () => {
    const manager = managerWithAdmins(['admin-1', 'admin-2']);
    await service.assertAdminRemains(manager as never, 'tenant-x', {
      userId: 'admin-1',
      nextStatus: UserStatus.INACTIVE,
    });
    expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'), [
      'iwana:admin-governance:tenant-x',
    ]);
    expect(manager.query.mock.invocationCallOrder[0]).toBeLessThan(
      manager.find.mock.invocationCallOrder[0]!,
    );
  });

  it('permite el cambio si queda otro administrador activo', async () => {
    await expect(
      service.assertAdminRemains(managerWithAdmins(['admin-1', 'admin-2']) as never, 't', {
        userId: 'admin-1',
        nextRole: UserRole.SUPPORT,
      }),
    ).resolves.toBeUndefined();
  });

  it('no interviene si el usuario no es un administrador activo o sigue siéndolo', async () => {
    const manager = managerWithAdmins(['admin-1']);
    await expect(
      service.assertAdminRemains(manager as never, 't', {
        userId: 'soporte',
        nextStatus: UserStatus.INACTIVE,
      }),
    ).resolves.toBeUndefined();
    await expect(
      service.assertAdminRemains(manager as never, 't', {
        userId: 'admin-1',
        nextRole: UserRole.ADMIN,
        nextStatus: UserStatus.ACTIVE,
      }),
    ).resolves.toBeUndefined();
  });
});
