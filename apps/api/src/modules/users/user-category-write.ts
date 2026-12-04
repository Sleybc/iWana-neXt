import { ForbiddenException } from '@nestjs/common';
import { User } from '@iwana/db';
import { ACCESS_CONTROL_ERROR_CODES, UserRole, UserStatus } from '@iwana/shared';
import type { EntityManager } from 'typeorm';

/** Tipo del token del actor. Ausente = actor del tenant, que se comprueba en la base. */
export type UserWriteActorType = 'tenant' | 'platform';

function adminWriteForbidden(message: string): ForbiddenException {
  return new ForbiddenException({
    code: ACCESS_CONTROL_ERROR_CODES.USER_ROLE_ADMIN_WRITE_FORBIDDEN,
    message,
  });
}

/**
 * RF-ACC-25 (ADR-120 D3.2): solo un ADMIN escribe la categoría ADMIN, por cualquier ruta (alta,
 * edición, alta masiva e importación UISP). El ADMIN se comprueba en la base dentro de la
 * transacción que escribe, así que también vale al procesar un job encolado. El actor de
 * plataforma se reconoce por el tipo del token, nunca por la cadena del rol (SR-4), y ya no
 * tiene salto (P-5 opción A, ola 7): no escribe la categoría ADMIN; para eso está la ruta de
 * recuperación del administrador.
 */
export async function assertMayWriteAdminCategory(
  manager: EntityManager,
  tenantId: string,
  actorUserId: string,
  actorType: UserWriteActorType | undefined,
): Promise<void> {
  if (actorType === 'platform') {
    throw adminWriteForbidden(
      'La plataforma no asigna la categoría Administrador: usa la recuperación del administrador.',
    );
  }
  const actor = await manager.findOne(User, {
    where: { tenantId, id: actorUserId },
    select: ['id', 'role', 'status'],
  });
  if (actor?.role === UserRole.ADMIN && actor.status === UserStatus.ACTIVE) return;
  throw adminWriteForbidden('Solo un administrador puede asignar la categoría Administrador.');
}

/** RF-ACC-25: nadie cambia su propia categoría; R-01 ya no lo exime. */
export function assertNotOwnCategoryChange(actorUserId: string, targetUserId: string): void {
  if (actorUserId === targetUserId) {
    throw adminWriteForbidden('No puedes cambiar tu propia categoría.');
  }
}
