'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { usePathname } from 'next/navigation';
import { formatFullName } from '@iwana/shared';
import {
  authApi,
  clearPendingPlatformMfaLogin,
  getPendingPlatformMfaLogin,
  platformUsersApi,
  setPendingPlatformMfaLogin,
  ApiError,
  type JwtProfile,
  type PlatformUserProfile,
} from '@/lib/api-client';
import {
  broadcastSessionIdentity,
  reloadConsoleAt,
  subscribeSessionIdentity,
} from '@/lib/session-sync';

interface AuthUser {
  id: string;
  emailHash: string;
  role: string;
  type: 'platform' | 'tenant';
  displayName: string;
  subtitle: string;
}

/** Resultados posibles del metodo login */
export type LoginResult =
  | 'authenticated'
  | 'mfa_required'
  | 'mfa_setup_required'
  | 'password_reset_required';

interface AuthContextValue {
  user: AuthUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<LoginResult>;
  completeMfaLogin: (code: string) => Promise<LoginResult>;
  logout: () => Promise<void>;
  /** El último cierre de sesión falló: la sesión sigue abierta. */
  logoutFailed: boolean;
  dismissLogoutFailure: () => void;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function roleToDisplayName(role: string): string {
  if (role === 'system_admin') {
    return 'Administrador de plataforma';
  }
  if (role === 'SYSTEM_ADMIN') {
    return 'Administrador de plataforma';
  }
  if (role === 'iwana_support') {
    return 'Soporte iWana';
  }
  if (role === 'IWANA_SUPPORT') {
    return 'Soporte iWana';
  }
  return 'Usuario de plataforma';
}

function buildPlatformDisplayName(platformProfile?: PlatformUserProfile | null): string | null {
  if (!platformProfile) {
    return null;
  }

  const fullName = formatFullName(platformProfile.firstName, platformProfile.lastName).trim();

  return fullName || null;
}

function toAuthUser(profile: JwtProfile, platformProfile?: PlatformUserProfile | null): AuthUser {
  const displayName = buildPlatformDisplayName(platformProfile);

  return {
    id: profile.sub,
    emailHash: profile.email,
    role: profile.role,
    type: profile.type,
    displayName: displayName || roleToDisplayName(profile.role),
    subtitle: roleToDisplayName(profile.role),
  };
}

/** La cookie ya cambió: si la lectura de identidad falla, las otras pestañas igual se enteran. */
function announceUnknownIdentity(error: unknown): never {
  broadcastSessionIdentity(null);
  throw error;
}

async function fetchPlatformProfileSafely(): Promise<PlatformUserProfile | null> {
  try {
    return await platformUsersApi.me();
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [logoutFailed, setLogoutFailed] = useState(false);

  // Persona cargada en esta pestaña; sobrevive a los `null` de las rutas /auth.
  const lastIdentityRef = useRef<string | null>(null);
  useEffect(() => {
    if (user) lastIdentityRef.current = user.id;
  }, [user]);

  const refreshProfile = useCallback(async () => {
    try {
      const profile = await authApi.me();

      if (profile.passwordResetRequired) {
        setUser(null);
        return;
      }

      const platformProfile = await fetchPlatformProfileSafely();
      setUser(toAuthUser(profile, platformProfile));
    } catch (error) {
      // Un fallo pasajero al renovar no saca a nadie: perdería lo que tiene escrito.
      if (error instanceof ApiError && error.code === 'SESSION_REFRESH_FAILED') return;
      setUser(null);
    }
  }, []);

  // L-13: la sesión se valida una sola vez al montar; navegar no repite /auth/me.
  const initialPathnameRef = useRef(pathname);

  useEffect(() => {
    let mounted = true;

    const bootstrap = async () => {
      try {
        const initialPathname = initialPathnameRef.current;
        if (!initialPathname || initialPathname.startsWith('/auth')) {
          // Rutas públicas de autenticación (o fuera del router): sin sesión y sin pedir al servidor.
          setUser(null);
          return;
        }

        // La sesión vive en la cookie httpOnly y el cliente ya no puede
        // validarla localmente (ADR-081): se pregunta al servidor una vez.
        // Si la cookie no existe o expiró, /auth/me responde 401 y el flujo de
        // refresh (o la redirección a login) resuelve el estado.
        const profile = await authApi.me();
        if (mounted) {
          if (profile.passwordResetRequired) {
            setUser(null);
          } else {
            const platformProfile = await fetchPlatformProfileSafely();
            setUser(toAuthUser(profile, platformProfile));
          }
        }
      } catch {
        if (mounted) {
          setUser(null);
        }
      } finally {
        if (mounted) {
          setIsLoading(false);
        }
      }
    };

    void bootstrap();

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (pathname?.startsWith('/auth')) {
      // Al volver a una ruta de autenticación se limpia el shell sin pedir al servidor.
      setUser(null);
    }
  }, [pathname]);

  const login = useCallback(async (email: string, password: string): Promise<LoginResult> => {
    const result = await authApi.platformLogin(email, password);
    if (result.mfaRequired) {
      setPendingPlatformMfaLogin({ email, password });
      return 'mfa_required';
    }

    // Primer ingreso con la credencial de arranque: el token recibido solo
    // alcanza /auth/change-password. Hay que decidir con el indicador de la
    // respuesta —no con /auth/me, que ese token ya no puede consultar— y dejar
    // al usuario sin sesion (user = null) para que el layout protegido no le
    // abra ninguna ruta de la consola hasta completar el cambio.
    if (result.passwordResetRequired) {
      clearPendingPlatformMfaLogin();
      setUser(null);
      return 'password_reset_required';
    }

    if (result.mfaSetupRequired) {
      clearPendingPlatformMfaLogin();
      setUser(null);
      return 'mfa_setup_required';
    }

    const profile = await authApi.me().catch(announceUnknownIdentity);
    broadcastSessionIdentity(profile.sub);
    const platformProfile = await fetchPlatformProfileSafely();
    setUser(toAuthUser(profile, platformProfile));
    clearPendingPlatformMfaLogin();

    // Si el backend indica que se debe cambiar la contrasena, informar al formulario
    if (profile.passwordResetRequired) {
      return 'password_reset_required';
    }

    return 'authenticated';
  }, []);

  const completeMfaLogin = useCallback(async (code: string): Promise<LoginResult> => {
    const pendingLogin = getPendingPlatformMfaLogin();
    if (!pendingLogin) {
      throw new ApiError(
        400,
        'MFA_CONTEXT_MISSING',
        'La sesión de verificación en dos pasos expiró. Inicia sesión de nuevo.',
      );
    }

    const result = await authApi.platformLogin(pendingLogin.email, pendingLogin.password, code);
    if (result.mfaRequired) {
      throw new ApiError(
        401,
        'MFA_CODE_INVALID',
        'Código incorrecto o ya usado. Espera el siguiente código.',
      );
    }

    clearPendingPlatformMfaLogin();
    // Sin cookie nueva (el token limitado vive en memoria): no se consulta /auth/me ni se avisa.
    if (result.passwordResetRequired) {
      setUser(null);
      return 'password_reset_required';
    }
    const profile = await authApi.me().catch(announceUnknownIdentity);
    broadcastSessionIdentity(profile.sub);

    if (profile.passwordResetRequired) {
      setUser(null);
      return 'password_reset_required';
    }

    const platformProfile = await fetchPlatformProfileSafely();
    setUser(toAuthUser(profile, platformProfile));
    return 'authenticated';
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch (error) {
      setLogoutFailed(true);
      throw error;
    }
    setLogoutFailed(false);
    broadcastSessionIdentity(null);
    setUser(null);
  }, []);

  // Otra pestaña entró con otra persona o cerró la sesión: se carga el inicio desde cero.
  useEffect(
    () =>
      subscribeSessionIdentity((userId) => {
        const mine = lastIdentityRef.current;
        // En /auth no hay datos que proteger, y recargar perdería el paso de MFA en memoria.
        if (window.location.pathname.startsWith('/auth')) return;
        if (mine !== null && userId !== mine) {
          reloadConsoleAt('/dashboard');
        }
      }),
    [],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isAuthenticated: Boolean(user),
      isLoading,
      login,
      completeMfaLogin,
      logout,
      logoutFailed,
      dismissLogoutFailure: () => setLogoutFailed(false),
      refreshProfile,
    }),
    [user, isLoading, login, completeMfaLogin, logout, logoutFailed, refreshProfile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth debe usarse dentro de AuthProvider.');
  }

  return context;
}
