import { act, cleanup, render, screen } from '@testing-library/react';
import { AuthProvider, useAuth } from './AuthProvider';
import { getAuditFeedSnapshot, clearAuditFeedCache, loadAuditFeed } from '@/lib/audit-feed-cache';
import {
  clearDashboardSessionCache,
  readDashboardSessionCache,
  writeDashboardSessionCache,
} from '@/lib/dashboard-session-cache';
import { clearSettingsCache, readSettingsCache } from '@/components/settings/settings-cache';
import {
  clearExpedienteDetailCache,
  getCachedExpedienteResource,
} from '@/components/crm/expedientes/expediente-detail-cache';
import {
  readActiveBulkJobId,
  writeActiveBulkJobId,
} from '@/components/users/bulk-import-job-storage';

const me = jest.fn();
const clearPendingTenantMfaLogin = jest.fn();
const tenantLogin = jest.fn();
const logoutApi = jest.fn();
const auditList = jest.fn();
const getMe = jest.fn();
const getPending = jest.fn();
const broadcastSessionIdentity = jest.fn();
const reloadPortalAt = jest.fn();
let otherTabListener: ((identity: string | null) => void) | null = null;

jest.mock('next/navigation', () => ({ usePathname: () => '/dashboard' }));

jest.mock('@/lib/api-client', () => ({
  ApiError: class extends Error {},
  authApi: {
    me: (...args: unknown[]) => me(...args),
    tenantLogin: (...args: unknown[]) => tenantLogin(...args),
    logout: (...args: unknown[]) => logoutApi(...args),
  },
  auditApi: { list: (...args: unknown[]) => auditList(...args) },
  userApi: { getMe: (...args: unknown[]) => getMe(...args) },
  clearPendingTenantMfaLogin: () => clearPendingTenantMfaLogin(),
  getPendingTenantMfaLogin: () => getPending(),
  persistAccessToken: jest.fn(),
  setPendingTenantMfaLogin: jest.fn(),
  broadcastSessionIdentity: (identity: string | null) => broadcastSessionIdentity(identity),
  subscribeSessionIdentity: (listener: (identity: string | null) => void) => {
    otherTabListener = listener;
    return () => {
      otherTabListener = null;
    };
  },
}));

jest.mock('@/lib/tenant-resolution', () => ({
  ...jest.requireActual<typeof import('@/lib/tenant-resolution')>('@/lib/tenant-resolution'),
  reloadPortalAt: (path: string) => reloadPortalAt(path),
}));

/** Identidades sintéticas, sin PII. */
const PERSON_A = { sub: 'u-a', tenantId: 't-a' };
const dashboardKey = { userId: 'u-a', role: 'ADMIN', slug: 'empresa-a' };
const EXPEDIENTE_SCOPE = 'tenant-id:t-a';

function profile(identity: { sub: string; tenantId: string }) {
  return {
    ...identity,
    email: 'hash',
    role: 'ADMIN',
    type: 'tenant',
    passwordResetRequired: false,
  };
}

let auth: ReturnType<typeof useAuth> | null = null;
function Probe() {
  auth = useAuth();
  return <p>{auth.user ? `con sesión ${auth.user.id}` : 'sin sesión'}</p>;
}

/** Sesión de A con lo que el cliente guarda de ella: inicio, feed, expediente y job de importación. */
async function startSessionWithCachedData() {
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await screen.findByText('con sesión u-a');
  writeDashboardSessionCache(dashboardKey, { cifra: 1 });
  await loadAuditFeed();
  await getCachedExpedienteResource(EXPEDIENTE_SCOPE, 'detalle', async () => 'expediente de A');
  writeActiveBulkJobId('job-de-a');
  await readSettingsCache('dueno-fijo', 'tags', async () => 'etiquetas de A');
}

/** Siempre con la misma dueña: así solo lo vacía el cambio de sesión, no la clave de la lectura. */
async function settingsStillCached(): Promise<boolean> {
  const value = await readSettingsCache('dueno-fijo', 'tags', async () => 'lectura nueva');
  return value === 'etiquetas de A';
}

/** `true` si la lectura del expediente de A sigue guardada (el cargador nuevo no se llama). */
async function expedienteStillCached(): Promise<boolean> {
  const value = await getCachedExpedienteResource(
    EXPEDIENTE_SCOPE,
    'detalle',
    async () => 'lectura nueva',
  );
  return value === 'expediente de A';
}

async function loginAs(identity: { sub: string; tenantId: string }) {
  tenantLogin.mockResolvedValue({ accessToken: 'token-sintetico' });
  me.mockResolvedValue(profile(identity));
  await act(async () => {
    await auth!.login('persona@example.com', 'Clave-123', 'empresa');
  });
}

describe('AuthProvider · lo guardado de una sesión no pasa a otra (INFO-5, M-1/M-2)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearDashboardSessionCache();
    clearAuditFeedCache();
    clearExpedienteDetailCache();
    clearSettingsCache();
    window.sessionStorage.clear();
    me.mockResolvedValue(profile(PERSON_A));
    getMe.mockResolvedValue({ firstName: null, lastName: null });
    auditList.mockResolvedValue([{ id: 'evento-de-a' }]);
  });

  it.each([
    ['otra empresa', { sub: 'u-b', tenantId: 't-b' }],
    ['otra persona de la misma empresa', { sub: 'u-b', tenantId: 't-a' }],
    ['la misma persona en otra empresa', { sub: 'u-a', tenantId: 't-b' }],
  ])('al iniciar sesión con %s lo vacía todo', async (_, next) => {
    await startSessionWithCachedData();

    await loginAs(next);

    expect(screen.getByText(`con sesión ${next.sub}`)).toBeInTheDocument();
    expect(readDashboardSessionCache(dashboardKey)).toBeNull();
    expect(getAuditFeedSnapshot()).toBeNull();
    expect(await expedienteStillCached()).toBe(false);
    expect(readActiveBulkJobId()).toBeNull();
    expect(await settingsStillCached()).toBe(false);
  });

  it('con la misma persona y empresa lo conserva', async () => {
    await startSessionWithCachedData();

    await loginAs(PERSON_A);

    expect(readDashboardSessionCache(dashboardKey)).toEqual({ cifra: 1 });
    expect(getAuditFeedSnapshot()?.entries).toEqual([{ id: 'evento-de-a' }]);
    expect(await expedienteStillCached()).toBe(true);
    expect(readActiveBulkJobId()).toBe('job-de-a');
    expect(await settingsStillCached()).toBe(true);
  });

  it('al cerrar sesión lo vacía todo', async () => {
    logoutApi.mockResolvedValue(undefined);
    await startSessionWithCachedData();

    await act(async () => {
      await auth!.logout();
    });

    expect(screen.getByText('sin sesión')).toBeInTheDocument();
    expect(clearPendingTenantMfaLogin).toHaveBeenCalled();
    expect(await settingsStillCached()).toBe(false);
    expect(readDashboardSessionCache(dashboardKey)).toBeNull();
    expect(getAuditFeedSnapshot()).toBeNull();
    expect(await expedienteStillCached()).toBe(false);
    expect(readActiveBulkJobId()).toBeNull();
  });

  it('tras una recarga completa, otra persona de la misma empresa no retoma el job de importación', async () => {
    // Pestaña de A antes de recargar: su job quedó en sessionStorage.
    await startSessionWithCachedData();
    expect(readActiveBulkJobId()).toBe('job-de-a');

    // Recarga: el proveedor arranca de cero y la sesión ya es de B.
    cleanup();
    me.mockResolvedValue(profile({ sub: 'u-b', tenantId: 't-a' }));
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await screen.findByText('con sesión u-b');

    // Descartado al adoptar la sesión, antes de que nadie abra la vista de usuarios.
    expect(window.sessionStorage.getItem('iwana.portal.users-bulk-job')).toBeNull();
  });

  describe('recuperación en sitio con el bloqueo puesto (B-1)', () => {
    it('pasa keepTerminalLock al login y lee la identidad aunque la pantalla siga bloqueada', async () => {
      await startSessionWithCachedData();
      tenantLogin.mockResolvedValue({ accessToken: 'token-sintetico' });
      me.mockResolvedValue(profile({ sub: 'u-b', tenantId: 't-b' }));

      await act(async () => {
        await auth!.login('persona@example.com', 'Clave-123', 'empresa', {
          keepTerminalLock: true,
        });
      });

      expect(tenantLogin).toHaveBeenLastCalledWith(
        'persona@example.com',
        'Clave-123',
        'empresa',
        undefined,
        { keepTerminalLock: true },
      );
      expect(me).toHaveBeenLastCalledWith('empresa', { identityProbe: true });
      expect(getMe).toHaveBeenLastCalledWith(undefined, { identityProbe: true });
    });
  });

  describe('otras pestañas (I-1)', () => {
    it('si la identidad no se puede leer tras el login, anuncia una sesión desconocida (I-a)', async () => {
      await startSessionWithCachedData();
      tenantLogin.mockResolvedValue({ accessToken: 'token-sintetico' });
      me.mockRejectedValue(new Error('caída'));

      await act(async () => {
        await expect(
          auth!.login('persona@example.com', 'Clave-123', 'empresa', { keepTerminalLock: true }),
        ).rejects.toThrow('caída');
      });

      expect(broadcastSessionIdentity).toHaveBeenLastCalledWith('desconocida');
      // Esta pestaña no adopta a nadie: sigue con la sesión anterior y el modal pide reintentar.
      expect(screen.getByText('con sesión u-a')).toBeInTheDocument();
    });

    it.each([
      ['al iniciar sesión', false],
      ['tras la verificación en dos pasos', true],
    ])(
      'si /auth/me pide cambiar la contraseña %s, también anuncia una sesión desconocida',
      async (_, withMfa) => {
        await startSessionWithCachedData();
        getPending.mockReturnValue({
          email: 'persona@example.com',
          password: 'Clave-123',
          tenantSlug: 'empresa',
        });
        tenantLogin.mockResolvedValue({ accessToken: 'token-sintetico' });
        me.mockResolvedValue({ ...profile(PERSON_A), passwordResetRequired: true });

        await act(async () => {
          const result = withMfa
            ? await auth!.completeMfaLogin('123456')
            : await auth!.login('persona@example.com', 'Clave-123', 'empresa');
          expect(result).toBe('password_reset_required');
        });

        expect(broadcastSessionIdentity).toHaveBeenLastCalledWith('desconocida');
      },
    );

    it('igual tras la verificación en dos pasos (I-a)', async () => {
      await startSessionWithCachedData();
      getPending.mockReturnValue({
        email: 'persona@example.com',
        password: 'Clave-123',
        tenantSlug: 'empresa',
      });
      tenantLogin.mockResolvedValue({ accessToken: 'token-sintetico' });
      me.mockRejectedValue(new Error('caída'));

      await act(async () => {
        await expect(auth!.completeMfaLogin('123456')).rejects.toThrow('caída');
      });

      expect(broadcastSessionIdentity).toHaveBeenLastCalledWith('desconocida');
    });

    it('anuncia la identidad al iniciar sesión y null al cerrarla', async () => {
      logoutApi.mockResolvedValue(undefined);
      await startSessionWithCachedData();

      await loginAs({ sub: 'u-b', tenantId: 't-b' });
      expect(broadcastSessionIdentity).toHaveBeenLastCalledWith('t-b:u-b');

      await act(async () => {
        await auth!.logout();
      });
      expect(broadcastSessionIdentity).toHaveBeenLastCalledWith(null);
    });

    it.each([
      ['otra persona u otra empresa', 't-b:u-b'],
      ['el cierre de la sesión', null],
    ])('con %s en otra pestaña carga el inicio desde cero', async (_, identity) => {
      await startSessionWithCachedData();

      act(() => otherTabListener?.(identity));

      expect(reloadPortalAt).toHaveBeenCalledWith('/dashboard');
    });

    it('con la misma persona y empresa en otra pestaña no recarga', async () => {
      await startSessionWithCachedData();

      act(() => otherTabListener?.('t-a:u-a'));

      expect(reloadPortalAt).not.toHaveBeenCalled();
    });

    it('en una ruta de autenticación no recarga (perdería el token limitado en memoria)', async () => {
      await startSessionWithCachedData();
      window.history.pushState({}, '', '/auth/mfa/setup');
      try {
        act(() => otherTabListener?.('t-b:u-b'));
        expect(reloadPortalAt).not.toHaveBeenCalled();
      } finally {
        window.history.pushState({}, '', '/');
      }
    });

    it('sin sesión propia todavía no recarga', () => {
      me.mockReturnValue(new Promise(() => undefined));
      render(
        <AuthProvider>
          <Probe />
        </AuthProvider>,
      );

      act(() => otherTabListener?.('t-b:u-b'));

      expect(reloadPortalAt).not.toHaveBeenCalled();
    });
  });
});
