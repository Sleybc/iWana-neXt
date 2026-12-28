import { act, render } from '@testing-library/react';
import { AuthProvider, useAuth } from './AuthProvider';

const platformLogin = jest.fn();
const me = jest.fn();
const logout = jest.fn();
const broadcastSessionIdentity = jest.fn();
const reloadConsoleAt = jest.fn();
let announce: (userId: string | null) => void;

jest.mock('next/navigation', () => ({ usePathname: () => window.location.pathname }));

jest.mock('@/lib/session-sync', () => ({
  broadcastSessionIdentity: (userId: string | null) => broadcastSessionIdentity(userId),
  reloadConsoleAt: (url: string) => reloadConsoleAt(url),
  subscribeSessionIdentity: (listener: (userId: string | null) => void) => {
    announce = listener;
    return () => undefined;
  },
}));

jest.mock('@/lib/api-client', () => ({
  authApi: {
    platformLogin: (...args: unknown[]) => platformLogin(...args),
    me: () => me(),
    logout: () => logout(),
  },
  platformUsersApi: { me: () => Promise.reject(new Error('sin perfil')) },
  setPendingPlatformMfaLogin: jest.fn(),
  getPendingPlatformMfaLogin: () => ({
    email: 'admin@example.test',
    password: 'Clave-de-prueba1!',
  }),
  clearPendingPlatformMfaLogin: jest.fn(),
  ApiError: class ApiError extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
    ) {
      super(code);
    }
  },
}));

const profile = (sub: string) => ({ sub, email: 'hash', role: 'SYSTEM_ADMIN', type: 'platform' });

let auth: ReturnType<typeof useAuth>;

function Probe() {
  auth = useAuth();
  return null;
}

async function mount(path: string): Promise<void> {
  window.history.pushState({}, '', path);
  await act(async () => {
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
  });
}

const login = () => act(async () => void (await auth.login('admin@example.test', 'x')));

describe('AuthProvider: sesión compartida entre pestañas', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    platformLogin.mockResolvedValue({ accessToken: 'token' });
    me.mockResolvedValue(profile('persona-1'));
    logout.mockResolvedValue(undefined);
  });

  it('avisa al completar el ingreso, también con el segundo paso de MFA', async () => {
    await mount('/dashboard');
    await login();
    await act(async () => void (await auth.completeMfaLogin('123456')));

    expect(broadcastSessionIdentity.mock.calls).toEqual([['persona-1'], ['persona-1']]);
  });

  it('avisa sin identidad si no puede leerla tras cambiar la cookie', async () => {
    await mount('/dashboard');
    me.mockRejectedValueOnce(new Error('sin red'));
    await act(async () => {
      await expect(auth.login('admin@example.test', 'x')).rejects.toThrow('sin red');
    });

    expect(broadcastSessionIdentity.mock.calls).toEqual([[null]]);
  });

  it('con contraseña pendiente no avisa: ese ingreso no escribe cookie', async () => {
    await mount('/dashboard');
    me.mockClear();
    platformLogin.mockResolvedValue({ accessToken: 't', passwordResetRequired: true });
    let results: unknown[] = [];
    await act(async () => {
      results = [
        await auth.login('admin@example.test', 'x'),
        await auth.completeMfaLogin('123456'),
      ];
    });

    expect(results).toEqual(['password_reset_required', 'password_reset_required']);
    expect(me).not.toHaveBeenCalled();
    expect(broadcastSessionIdentity).not.toHaveBeenCalled();
  });

  it('con el primer paso de MFA no hay sesión que avisar', async () => {
    await mount('/dashboard');
    platformLogin.mockResolvedValueOnce({ mfaRequired: true });
    await login();

    expect(broadcastSessionIdentity).not.toHaveBeenCalled();
  });

  it('al cerrar la sesión avisa y suelta a la persona', async () => {
    await mount('/dashboard');
    await act(async () => void (await auth.logout()));

    expect(broadcastSessionIdentity.mock.calls).toEqual([[null]]);
    expect(auth.user).toBeNull();
  });

  it('si el cierre falla no avisa ni suelta a la persona; al reintentar con éxito sí', async () => {
    await mount('/dashboard');
    logout.mockRejectedValueOnce(new Error('sin red'));
    await act(async () => {
      await expect(auth.logout()).rejects.toThrow('sin red');
    });

    expect(broadcastSessionIdentity).not.toHaveBeenCalled();
    expect(auth.user?.id).toBe('persona-1');
    expect(auth.logoutFailed).toBe(true);

    await act(async () => void (await auth.logout()));
    expect(broadcastSessionIdentity.mock.calls).toEqual([[null]]);
    expect(auth.user).toBeNull();
    expect(auth.logoutFailed).toBe(false);
  });

  it('un fallo pasajero al renovar no suelta a la persona; uno de sesión sí', async () => {
    await mount('/dashboard');
    const { ApiError } = jest.requireMock('@/lib/api-client') as {
      ApiError: new (status: number, code: string) => Error;
    };
    me.mockRejectedValueOnce(new ApiError(503, 'SESSION_REFRESH_FAILED'));
    await act(() => auth.refreshProfile());
    expect(auth.user?.id).toBe('persona-1');

    me.mockRejectedValueOnce(new ApiError(401, 'UNAUTHORIZED'));
    await act(() => auth.refreshProfile());
    expect(auth.user).toBeNull();
  });

  it.each(['persona-2', null])('recarga el inicio si la sesión pasa a %s', async (other) => {
    await mount('/settings');
    act(() => announce(other));

    expect(reloadConsoleAt).toHaveBeenCalledWith('/dashboard');
  });

  it('no recarga si vuelve a entrar la misma persona', async () => {
    await mount('/settings');
    act(() => announce('persona-1'));

    expect(reloadConsoleAt).not.toHaveBeenCalled();
  });

  it('no recarga en las rutas de ingreso ni antes de haber cargado a nadie', async () => {
    await mount('/settings');
    window.history.pushState({}, '', '/auth/mfa/verify');
    act(() => announce('persona-2'));

    me.mockRejectedValue(new Error('sin sesión'));
    await mount('/dashboard');
    act(() => announce('persona-2'));

    expect(reloadConsoleAt).not.toHaveBeenCalled();
  });
});
