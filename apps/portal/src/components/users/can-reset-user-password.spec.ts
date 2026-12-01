import { PlatformRole, UserRole } from '@iwana/shared';
import { getResetPasswordBlockedReason } from './can-reset-user-password';

describe('getResetPasswordBlockedReason', () => {
  it('bloquea a un ADMIN de empresa que reinicia la contraseña de otro ADMIN', () => {
    expect(
      getResetPasswordBlockedReason({ targetRole: UserRole.ADMIN, actorRole: UserRole.ADMIN }),
    ).toBe(
      'Solo un administrador de plataforma puede reiniciar la contraseña de otro administrador.',
    );
  });

  it('bloquea al soporte de plataforma: la regla del API exige SYSTEM_ADMIN', () => {
    expect(
      getResetPasswordBlockedReason({
        targetRole: UserRole.ADMIN,
        actorRole: PlatformRole.IWANA_SUPPORT,
      }),
    ).not.toBeNull();
  });

  it('permite a SYSTEM_ADMIN reiniciar la contraseña de un ADMIN', () => {
    expect(
      getResetPasswordBlockedReason({
        targetRole: UserRole.ADMIN,
        actorRole: PlatformRole.SYSTEM_ADMIN,
      }),
    ).toBeNull();
  });

  it('permite a un ADMIN reiniciar la contraseña de un usuario que no es ADMIN', () => {
    expect(
      getResetPasswordBlockedReason({ targetRole: UserRole.NOC, actorRole: UserRole.ADMIN }),
    ).toBeNull();
  });

  it('bloquea un objetivo con rol de plataforma si el actor no lo es', () => {
    expect(
      getResetPasswordBlockedReason({
        targetRole: PlatformRole.SYSTEM_ADMIN,
        actorRole: UserRole.ADMIN,
      }),
    ).toBe('No puedes reiniciar la contraseña de un usuario con rol de plataforma.');
  });

  it('bloquea cuando el rol del actor es desconocido', () => {
    expect(
      getResetPasswordBlockedReason({ targetRole: UserRole.ADMIN, actorRole: undefined }),
    ).not.toBeNull();
  });
});
