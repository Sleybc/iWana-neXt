import { ForbiddenException, Injectable } from '@nestjs/common';
import { User } from '@iwana/db';
import { UserRole, UserStatus } from '@iwana/shared';
import { EntityManager } from 'typeorm';

/**
 * Bloqueo del último administrador (RF-ACC-28, ADR-120 D3.3).
 *
 * El acceso de gobierno lo da la categoría ADMIN (acceso completo, `ASSIGNABLE ∪ ADMIN_ONLY`),
 * no un rol de empresa: desde la migración 226 ningún perfil lleva claves `ADMIN_ONLY`. Por eso
 * el bloqueo se calcula sobre usuarios activos con categoría ADMIN, sin `baseRoleConstraint`, y
 * solo lo puede romper un cambio de categoría o de estado del usuario.
 */
@Injectable()
export class AccessGovernanceService {
  async assertAdminRemains(
    manager: EntityManager,
    tenantId: string,
    change: { userId: string; nextRole?: string; nextStatus?: string },
  ): Promise<void> {
    const admins = await manager.find(User, {
      where: { tenantId, role: UserRole.ADMIN, status: UserStatus.ACTIVE },
      select: ['id'],
    });
    if (!admins.some((admin) => admin.id === change.userId)) return;

    const staysAdmin =
      (change.nextRole ?? UserRole.ADMIN) === UserRole.ADMIN &&
      (change.nextStatus ?? UserStatus.ACTIVE) === UserStatus.ACTIVE;
    if (staysAdmin || admins.length > 1) return;

    throw new ForbiddenException({
      code: 'LAST_ADMIN_ACCESS_LOCKOUT',
      message: 'No se puede quitar ni desactivar al último administrador activo de la empresa.',
    });
  }
}
