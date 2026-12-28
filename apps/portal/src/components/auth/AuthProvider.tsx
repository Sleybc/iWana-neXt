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
import { getPortalUserRoleLabel } from '@/lib/user-labels';
import {
  authApi,
  userApi,
  ApiError,
  broadcastSessionIdentity,
  clearPendingTenantMfaLogin,
  getPendingTenantMfaLogin,
  persistAccessToken,
  setPendingTenantMfaLogin,
  subscribeSessionIdentity,
  type JwtProfile,
} from '@/lib/api-client';
import { reloadPortalAt, resolveTenantSlug } from '@/lib/tenant-resolution';
import { clearAuditFeedCache } from '@/lib/audit-feed-cache';
import { clearDashboardSessionCache } from '@/lib/dashboard-session-cache';
import { clearSettingsCache } from '@/components/settings/settings-cache';
import { clearExpedienteDetailCache } from '@/components/crm/expedientes/expediente-detail-cache';
import {
  readActiveBulkJobId,
  setBulkJobOwner,
  writeActiveBulkJobId,
} from '@/components/users/bulk-import-job-storage';

interface AuthUser {
  id: string;
  emailHash: string;
  role: string;
  type: 'platform' | 'tenant';
  tenantId: string | null;
  displayName: string;
  subtitle: string;
  firstName: string | null;
  lastName: string | null;
}

/**
 * Resultados posibles del metodo login en el portal de tenant.
 * - 'authenticated': sesion completa, tokens emitidos.
 * - 'mfa_required': MFA configurado pero no se envio TOTP — pedir codigo.
 * - 'password_reset_required': primer acceso con password temporal.
 * - 'mfa_setup_required': MFA exigido por la cuenta o por la empresa y sin configurar
 *   — token limitado emitido, redirigir a /auth/mfa/setup.
 *   HLD-MOD02-ARQUITECTURA-v1.0 §6.2 (DA-MOD02-01)
 */
export type LoginResult =
  | 'authenticated'
  | 'mfa_required'
  | 'password_reset_required'
  | 'mfa_setup_required';

/**
 * `keepTerminalLock`: la recuperación en sitio mantiene bloqueada la pantalla anterior hasta
 * comprobar quién inició sesión (lo libera `clearTerminalSessionError`).
 */
interface LoginOptions {
  keepTerminalLock?: boolean;
}

interface AuthContextValue {
  user: AuthUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (
    email: string,
    password: string,
    tenantSlug?: string,
    options?: LoginOptions,
  ) => Promise<LoginResult>;
  completeMfaLogin: (code: string, options?: LoginOptions) => Promise<LoginResult>;
  logout: (tenantSlug?: string) => Promise<void>;
  /** El último cierre de sesión falló: la sesión sigue abierta. */
  logoutFailed: boolean;
  dismissLogoutFailure: () => void;
  refreshProfile: (tenantSlug?: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

/** Lo que el cliente guarda de una persona o empresa: no sobrevive a un cambio de sesión. */
function clearSessionScopedClientState(): void {
  clearDashboardSessionCache();
  clearSettingsCache();
  clearAuditFeedCache();
  clearExpedienteDetailCache();
  writeActiveBulkJobId(null);
  // Correo y contraseña de un ingreso con verificación a medias: solo en memoria, pero no se heredan.
  clearPendingTenantMfaLogin();
}

/**
 * Sesión nueva cuya persona no se pudo leer (`/auth/me` falló tras un login correcto): no coincide
 * con ninguna identidad, así que las demás pestañas recargan y leen la sesión que tiene la cookie.
 */
const UNKNOWN_SESSION_IDENTITY = 'desconocida';

/** La cookie ya cambió: si la lectura de identidad falla, las otras pestañas igual se enteran. */
function announceUnknownIdentity(error: unknown): never {
  broadcastSessionIdentity(UNKNOWN_SESSION_IDENTITY);
  throw error;
}

function identityOf(user: Pick<AuthUser, 'id' | 'tenantId'>): string {
  return `${user.tenantId ?? ''}:${user.id}`;
}

function toAuthUser(
  profile: JwtProfile,
  firstName: string | null = null,
  lastName: string | null = null,
): AuthUser {
  const fullName = formatFullName(firstName, lastName) || null;
  const roleLabel = getPortalUserRoleLabel(profile.role);
  return {
    id: profile.sub,
    emailHash: profile.email,
    role: profile.role,
    type: profile.type,
    tenantId: profile.tenantId,
    displayName: fullName ?? roleLabel,
    subtitle: fullName ? roleLabel : '',
    firstName,
    lastName,
  };
}

/** Carga el perfil del usuario y retorna nombre/apellido si están disponibles */
async function fetchUserName(
  options?: Parameters<typeof userApi.getMe>[1],
): Promise<{ firstName: string | null; lastName: string | null }> {
  try {
    // /users/me se resuelve por el sub del JWT: no transporta identidad (P-01).
    const profile = await userApi.getMe(undefined, options);
    return { firstName: profile.firstName, lastName: profile.lastName };
  } catch {
    return { firstName: null, lastName: null };
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '';
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [logoutFailed, setLogoutFailed] = useState(false);
  // Persona y empresa de la última sesión adoptada; sobrevive a los `null` de las rutas /auth.
  const lastIdentityRef = useRef<string | null>(null);

  // Se vacía antes de publicar al usuario nuevo: nada de lo que se monte con él lee lo anterior.
  const adoptUser = useCallback((next: AuthUser) => {
    const identity = identityOf(next);
    if (lastIdentityRef.current !== null && lastIdentityRef.current !== identity) {
      clearSessionScopedClientState();
    }
    lastIdentityRef.current = identity;
    setBulkJobOwner(identity);
    // Tras una recarga el ref arranca vacío: el job de otra persona se descarta ya, no al leerlo.
    readActiveBulkJobId();
    setUser(next);
  }, []);

  // No reiniciar isLoading en cada cambio de ruta cuando ya hay sesión:
  // el layout del dashboard muestra «Validando sesión...» si authLoading||!user,
  // y un reset síncrono dejaba la UI colgada aunque /auth/me ya hubiera resuelto.

  const refreshProfile = useCallback(
    async (tenantSlug?: string) => {
      try {
        const profile = await authApi.me(tenantSlug);

        if (profile.passwordResetRequired) {
          setUser(null);
          return;
        }

        const { firstName, lastName } = await fetchUserName();
        adoptUser(toAuthUser(profile, firstName, lastName));
      } catch {
        setUser(null);
      }
    },
    [adoptUser],
  );

  useEffect(() => {
    let mounted = true;
    const isAuthRoute = pathname.startsWith('/auth');

    const bootstrap = async () => {
      try {
        if (isAuthRoute) {
          setUser(null);
          return;
        }

        // La sesión vive en la cookie httpOnly y el cliente ya no puede
        // validarla localmente (ADR-081): siempre se pregunta al servidor.
        // Si la cookie no existe o expiró, /auth/me responde 401 y el flujo de
        // refresh (o el estado terminal de sesión) resuelve el estado.
        const profile = await authApi.me();
        if (mounted) {
          if (profile.passwordResetRequired) {
            setUser(null);
          } else {
            // No bloquear el bootstrap por /users/:id (mocks E2E incompletos
            // o latencia): la sesión queda usable y el nombre se completa async.
            adoptUser(toAuthUser(profile));
            void fetchUserName().then(({ firstName, lastName }) => {
              if (!mounted || (!firstName && !lastName)) {
                return;
              }
              // Recomputar el usuario completo: displayName y subtitle derivan
              // de los nombres; parchear solo nombres dejaba el rol como nombre.
              setUser((current) =>
                current && current.id === profile.sub
                  ? toAuthUser(profile, firstName, lastName)
                  : current,
              );
            });
          }
        }
      } catch {
        persistAccessToken('');
        clearPendingTenantMfaLogin();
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
  }, [adoptUser, pathname]);

  const login = useCallback(
    async (
      email: string,
      password: string,
      tenantSlug?: string,
      options?: LoginOptions,
    ): Promise<LoginResult> => {
      const tenantResolution = resolveTenantSlug(tenantSlug);
      const resolvedTenantSlug = tenantResolution.slug;

      if (!resolvedTenantSlug) {
        throw new ApiError(
          400,
          'TENANT_SLUG_REQUIRED',
          'Ingresa el identificador de la empresa antes de iniciar sesión.',
        );
      }

      const result = await authApi.tenantLogin(
        email,
        password,
        resolvedTenantSlug,
        undefined,
        options,
      );

      // Contraseña temporal: token limitado en memoria, sin sesión (ADR-117).
      if (result.passwordResetRequired) {
        setUser(null);
        clearPendingTenantMfaLogin();
        return 'password_reset_required';
      }

      // MFA exigido por la cuenta o por la empresa y sin configurar:
      // token de alcance limitado ya persistido en api-client
      // El usuario NO queda autenticado — user permanece null
      if (result.mfaSetupRequired) {
        return 'mfa_setup_required';
      }

      if (result.mfaRequired) {
        if (!resolvedTenantSlug) {
          throw new ApiError(
            400,
            'TENANT_SLUG_REQUIRED',
            'La empresa es obligatoria para completar la verificación en dos pasos.',
          );
        }

        setPendingTenantMfaLogin({
          email,
          password,
          tenantSlug: resolvedTenantSlug,
        });

        return 'mfa_required';
      }

      const profile = await authApi
        .me(resolvedTenantSlug, { identityProbe: true })
        .catch(announceUnknownIdentity);
      clearPendingTenantMfaLogin();

      // Si el backend indica que se debe cambiar la contrasena, informar al formulario
      // Y no popular el estado de usuario para mantener 'user' en null en estados intermedios.
      if (profile.passwordResetRequired) {
        setUser(null);
        // La cookie ya cambió sin una persona adoptable: las otras pestañas también lo saben.
        broadcastSessionIdentity(UNKNOWN_SESSION_IDENTITY);
        return 'password_reset_required';
      }

      const { firstName, lastName } = await fetchUserName({ identityProbe: true }).catch(() => ({
        firstName: null as string | null,
        lastName: null as string | null,
      }));
      const next = toAuthUser(profile, firstName, lastName);
      adoptUser(next);
      broadcastSessionIdentity(identityOf(next));

      return 'authenticated';
    },
    [adoptUser],
  );

  const completeMfaLogin = useCallback(
    async (code: string, options?: LoginOptions): Promise<LoginResult> => {
      const pendingLogin = getPendingTenantMfaLogin();
      if (!pendingLogin) {
        throw new ApiError(
          400,
          'MFA_CONTEXT_MISSING',
          'La sesión de verificación en dos pasos expiró. Inicia sesión nuevamente.',
        );
      }

      const result = await authApi.tenantLogin(
        pendingLogin.email,
        pendingLogin.password,
        pendingLogin.tenantSlug,
        code,
        options,
      );

      if (result.mfaRequired) {
        throw new ApiError(
          401,
          'MFA_CODE_INVALID',
          'Código incorrecto o ya usado. Espera el siguiente código.',
        );
      }

      if (result.passwordResetRequired) {
        setUser(null);
        clearPendingTenantMfaLogin();
        return 'password_reset_required';
      }

      const profile = await authApi
        .me(pendingLogin.tenantSlug, { identityProbe: true })
        .catch(announceUnknownIdentity);

      if (profile.passwordResetRequired) {
        setUser(null);
        clearPendingTenantMfaLogin();
        broadcastSessionIdentity(UNKNOWN_SESSION_IDENTITY);
        return 'password_reset_required';
      }

      const { firstName, lastName } = await fetchUserName({ identityProbe: true });
      const next = toAuthUser(profile, firstName, lastName);
      adoptUser(next);
      broadcastSessionIdentity(identityOf(next));
      clearPendingTenantMfaLogin();
      return 'authenticated';
    },
    [adoptUser],
  );

  const logout = useCallback(async (tenantSlug?: string) => {
    try {
      await authApi.logout(tenantSlug);
    } catch (error) {
      // Lo guardado de la sesión no sobrevive a ella, aunque el cierre falle en el servidor. La
      // persona sigue dentro: ni se avisa a las otras pestañas ni se suelta su identidad.
      clearSessionScopedClientState();
      setLogoutFailed(true);
      throw error;
    }
    clearSessionScopedClientState();
    setBulkJobOwner(null);
    setLogoutFailed(false);
    broadcastSessionIdentity(null);
    setUser(null);
  }, []);

  // Otra pestaña inició sesión con otra persona o empresa, o la cerró: lo que hay en pantalla ya no
  // corresponde a la cookie compartida, así que se carga el inicio desde cero.
  useEffect(
    () =>
      subscribeSessionIdentity((identity) => {
        const mine = lastIdentityRef.current;
        // En /auth no hay datos que proteger, y recargar perdería el token limitado en memoria.
        if (window.location.pathname.startsWith('/auth')) return;
        if (mine !== null && identity !== mine) {
          reloadPortalAt('/dashboard');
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

/** Sin proveedor devuelve null: para piezas que también se montan fuera del árbol autenticado. */
export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext) ?? null;
}
