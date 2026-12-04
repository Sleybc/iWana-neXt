import { ConflictException, Injectable } from '@nestjs/common';
import { User } from '@iwana/db';
import { UserRole, UserStatus } from '@iwana/shared';
import { EntityManager } from 'typeorm';

const ADMIN_GOVERNANCE_LOCK_PREFIX = 'iwana:admin-governance:';

/**
 * Bloqueo de transacción por tenant que serializa todo cambio de quién es ADMIN activo
 * (SR7-10). Se libera con el commit o el rollback; quien lo toma debe estar dentro de la
 * transacción que escribe el cambio.
 */
export async function lockAdminGovernance(manager: EntityManager, tenantId: string): Promise<void> {
  await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `${ADMIN_GOVERNANCE_LOCK_PREFIX}${tenantId}`,
  ]);
}

/**
 * Bloqueo del último administrador (RF-ACC-28, ADR-120 D3.3).
 *
 * El acceso de gobierno lo da la categoría ADMIN (acceso completo, `ASSIGNABLE ∪ ADMIN_ONLY`),
 * no un rol de empresa: desde la migración 226 ningún perfil lleva claves `ADMIN_ONLY`. Por eso
 * el bloqueo se calcula sobre usuarios activos con categoría ADMIN, sin `baseRoleConstraint`, y
 * solo lo puede romper un cambio de categoría o de estado del usuario (o su borrado).
 *
 * SR7-10: antes de contar toma `lockAdminGovernance`. Sin él, dos desactivaciones simultáneas de
 * dos ADMIN distintos ven cada una «queda otro» y dejan la empresa sin ninguno; con él la segunda
 * transacción relee con la primera ya confirmada y recibe 409.
 */
@Injectable()
export class AccessGovernanceService {
  async assertAdminRemains(
    manager: EntityManager,
    tenantId: string,
    change: { userId: string; nextRole?: string; nextStatus?: string },
  ): Promise<void> {
    await lockAdminGovernance(manager, tenantId);
    const admins = await manager.find(User, {
      where: { tenantId, role: UserRole.ADMIN, status: UserStatus.ACTIVE },
      select: ['id'],
    });
    if (!admins.some((admin) => admin.id === change.userId)) return;

    const staysAdmin =
      (change.nextRole ?? UserRole.ADMIN) === UserRole.ADMIN &&
      (change.nextStatus ?? UserStatus.ACTIVE) === UserStatus.ACTIVE;
    if (staysAdmin || admins.length > 1) return;

    throw new ConflictException({
      code: 'LAST_ADMIN_ACCESS_LOCKOUT',
      message: 'No se puede quitar ni desactivar al último administrador activo de la empresa.',
    });
  }
}
