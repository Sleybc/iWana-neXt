import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { User } from '@iwana/db';
import {
  AccessPermissionKey,
  isAdminOnlyPermissionKey,
  isInternalUserRole,
  UserRole,
  UserStatus,
} from '@iwana/shared';
import { In, type EntityManager } from 'typeorm';
import { EffectivePermissionsService } from './effective-permissions.service';

/** Quien ejecuta un cambio de acceso. El tipo sale del token verificado, nunca del rol (SR-4). */
export interface AccessActor {
  id: string;
  type: 'tenant' | 'platform';
}

/** Permisos que el actor puede conceder; `null` = sin techo (solo el ADMIN activo del tenant). */
export type PermissionCeiling = ReadonlySet<AccessPermissionKey> | null;

function escalationForbidden(): ForbiddenException {
  return new ForbiddenException({
    code: 'FORBIDDEN',
    message: 'No puedes conceder ni gestionar accesos que tú no tienes.',
  });
}

/**
 * Anti escalada (ADR-120 D3.5, RF-ACC-27): ninguna operación de un actor que no sea ADMIN deja
 * a un usuario, el propio actor incluido, con permisos efectivos fuera de los del actor, ni le
 * da alcance por sede que el actor no tiene.
 *
 * - El techo se calcula ANTES del cambio, dentro de la misma transacción.
 * - El actor de plataforma, reconocido por su tipo de token, tiene como techo el catálogo
 *   `ASSIGNABLE` (P-5 opción A, SR7-08): no concede las claves de gobierno ni toca a quien las tiene
 *   (un ADMIN). Un ADMIN activo del tenant no tiene techo: ya tiene el acceso completo.
 * - Las sedes las comprueba el módulo dueño de sus tablas (Organización) y entrega aquí el hecho.
 */
/** Techo de la plataforma: todo el catálogo menos las claves `ADMIN_ONLY`. */
const PLATFORM_CEILING: ReadonlySet<AccessPermissionKey> = new Set(
  Object.values(AccessPermissionKey).filter((key) => !isAdminOnlyPermissionKey(key)),
);

@Injectable()
export class AccessEscalationService {
  constructor(private readonly effectivePermissions: EffectivePermissionsService) {}

  async ceilingFor(
    manager: EntityManager,
    tenantId: string,
    actor: AccessActor,
  ): Promise<PermissionCeiling> {
    if (actor.type === 'platform') return PLATFORM_CEILING;
    const user = await manager.findOne(User, {
      where: { tenantId, id: actor.id },
      select: ['id', 'role', 'status'],
    });
    // Un actor inactivo o ajeno al tenant no concede nada.
    if (!user || user.status !== UserStatus.ACTIVE) return new Set();
    if (user.role === UserRole.ADMIN) return null;
    return new Set(
      await this.effectivePermissions.computeForUserWithin(manager, tenantId, actor.id),
    );
  }

  assertKeysWithin(ceiling: PermissionCeiling, keys: Iterable<string>): void {
    if (ceiling === null) return;
    for (const key of keys) {
      if (!ceiling.has(key as AccessPermissionKey)) throw escalationForbidden();
    }
  }

  assertUsersWithin(
    ceiling: PermissionCeiling,
    resultingByUser: ReadonlyMap<string, Iterable<string>>,
  ): void {
    for (const keys of resultingByUser.values()) this.assertKeysWithin(ceiling, keys);
  }

  /** Reiniciar la clave, cambiar el correo de acceso o reactivar exige que el destino no tenga más. */
  async assertTargetWithin(
    manager: EntityManager,
    tenantId: string,
    actor: AccessActor,
    targetUserId: string,
  ): Promise<void> {
    const ceiling = await this.ceilingFor(manager, tenantId, actor);
    if (ceiling === null) return;
    const targetKeys = await this.effectivePermissions.computeForUserWithin(
      manager,
      tenantId,
      targetUserId,
    );
    this.assertKeysWithin(ceiling, targetKeys);
  }

  /**
   * `userIds` es el delta completo del reemplazo: las asignaciones activas previas y las nuevas, así
   * una baja también cuenta (SR3-04). Sin actor se deniega siempre. Quien no es ADMIN no está en el
   * delta y, si el delta no está vacío, tiene alcance propio en la sede, también cuando solo hay bajas.
   */
  assertSiteScopeWithin(
    ceiling: PermissionCeiling,
    input: { actorId: string; userIds: readonly string[]; actorHasSiteScope: boolean },
  ): void {
    if (input.actorId === '') throw escalationForbidden();
    if (ceiling === null || input.userIds.length === 0) return;
    if (input.userIds.includes(input.actorId) || !input.actorHasSiteScope) {
      throw escalationForbidden();
    }
  }

  /**
   * B-16: el alcance de sede solo se da a usuarios internos activos del tenant. Un usuario que no
   * existe, está borrado, inactivo o es externo falla igual, sin decir cuál (no es un oráculo de ids).
   */
  async assertInternalActiveUsers(
    manager: EntityManager,
    tenantId: string,
    userIds: readonly string[],
  ): Promise<void> {
    const wanted = [...new Set(userIds)];
    if (wanted.length === 0) return;
    const users = await manager.find(User, {
      where: { tenantId, id: In(wanted) },
      select: ['id', 'role', 'status'],
    });
    const eligible = users.filter(
      (user) => user.status === UserStatus.ACTIVE && isInternalUserRole(user.role),
    );
    if (eligible.length !== wanted.length) {
      throw new BadRequestException({
        code: 'SITE_ASSIGNEE_NOT_ELIGIBLE',
        message: 'Solo puedes asignar a una sede a usuarios internos activos de la empresa.',
      });
    }
  }
}
