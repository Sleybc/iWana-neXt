import { BadRequestException } from '@nestjs/common';
import { isPlatformOnlyRole, RESCHEDULE_VISIT_ERROR_CODE, UserStatus } from '@iwana/shared';
import type { User } from '@iwana/db';
import type { EntityManager } from 'typeorm';
import type { UsersService } from '../../users/users.service';

/** Quién puede recibir visitas: activa, no borrada y con un rol de la empresa (ADR-061 §4). */
export function isSchedulableAssignee(user: Pick<User, 'status' | 'role' | 'deletedAt'>): boolean {
  return (
    user.status === UserStatus.ACTIVE &&
    user.deletedAt === null &&
    // La fila puede ser anterior al estrechamiento del dominio: se comprueba el literal persistido.
    !isPlatformOnlyRole(user.role)
  );
}

/** Rechaza con 400 a una persona inexistente, inactiva, borrada o sin rol de la empresa; usa el `manager` de la transacción. */
export async function assertSchedulableAssignee(
  users: Pick<UsersService, 'findAccountStateWithManager'>,
  manager: EntityManager,
  userId: string,
): Promise<void> {
  const user = await users.findAccountStateWithManager(manager, userId);
  if (!user || !isSchedulableAssignee(user)) {
    throw new BadRequestException({
      code: RESCHEDULE_VISIT_ERROR_CODE.SCHEDULE_ASSIGNEE_NOT_ELIGIBLE,
      message: 'La persona asignada debe ser una persona activa y agendable del tenant.',
    });
  }
}
