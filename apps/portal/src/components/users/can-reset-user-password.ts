import { isPlatformOnlyRole, PlatformRole, UserRole } from '@iwana/shared';

/**
 * Espejo de `users.service.ts` `resetPassword()` (regla E-01 + `assertTargetIsNotPlatformUser`).
 * El API sigue siendo la autoridad y responde 403; la UI solo evita ofrecer una acción que fallará.
 *
 * - Un objetivo con rol de plataforma exige un actor de plataforma.
 * - Un objetivo `ADMIN` exige `SYSTEM_ADMIN`.
 *
 * Devuelve el motivo visible del bloqueo, o `null` si el actor puede reiniciar la contraseña.
 */
export function getResetPasswordBlockedReason(params: {
  targetRole: string;
  actorRole: string | undefined;
}): string | null {
  const { targetRole, actorRole } = params;

  if (isPlatformOnlyRole(targetRole) && !isPlatformOnlyRole(actorRole ?? '')) {
    return 'No puedes reiniciar la contraseña de un usuario con rol de plataforma.';
  }

  if (targetRole === UserRole.ADMIN && actorRole !== PlatformRole.SYSTEM_ADMIN) {
    return 'Solo un administrador de plataforma puede reiniciar la contraseña de otro administrador.';
  }

  return null;
}
