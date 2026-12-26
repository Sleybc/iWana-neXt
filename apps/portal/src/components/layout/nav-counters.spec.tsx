import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { TooltipProvider } from '@iwana/ui';
import { DASHBOARD_SOURCE_PERMISSIONS } from '@/components/dashboard/dashboard-composition';
import { STANDARD_TEMPLATE_DASHBOARD_KEYS } from '@/components/dashboard/dashboard-template-fixtures';
import { attentionCounts } from '@/components/dashboard/dashboard-attention-queue';
import {
  clearDashboardSessionCache,
  writeDashboardSessionCache,
} from '@/lib/dashboard-session-cache';
import { NavCountersProvider } from './nav-counters';
import { navGroups } from './portal-nav';
import { Sidebar } from './Sidebar';

const usePathnameMock = jest.fn();
jest.mock('next/navigation', () => ({ usePathname: () => usePathnameMock() }));

const useAuthMock = jest.fn();
jest.mock('@/components/auth/AuthProvider', () => ({ useAuth: () => useAuthMock() }));

const usePermissionsMock = jest.fn();
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => usePermissionsMock(),
}));

jest.mock('@/lib/tenant-resolution', () => ({ resolveTenantSlug: () => ({ slug: 'demo-isp' }) }));

const getAssuranceSummary = jest.fn();
const getWfmSummary = jest.fn();
const getCommercialSummary = jest.fn();
const listProvisioningInbox = jest.fn();
jest.mock('@/lib/api-client', () => ({
  assuranceApi: { dashboard: { getSummary: (...args: unknown[]) => getAssuranceSummary(...args) } },
  wfmApi: { dashboard: { getSummary: (...args: unknown[]) => getWfmSummary(...args) } },
  commercialApi: { getDashboardSummary: (...args: unknown[]) => getCommercialSummary(...args) },
  networkApi: { listProvisioningInbox: (...args: unknown[]) => listProvisioningInbox(...args) },
}));

jest.mock('next/link', () => {
  return function MockLink({
    children,
    href,
    ...props
  }: React.PropsWithChildren<{ href: string }>) {
    return (
      <a href={href} {...props}>
        {children}
      </a>
    );
  };
});
jest.mock('./TenantSeal', () => ({ TenantSeal: () => null }));

const ALL_PERMISSIONS = Object.values(AccessPermissionKey);
const K = AccessPermissionKey;
// Claves reales de la plantilla de cada perfil (fixture único del inicio). El resto del catálogo, salvo las
// claves del inicio, se concede entero para que la visibilidad de los ítems no sea lo que se pruebe.
const DASHBOARD_UNIVERSE = new Set<AccessPermissionKey>(
  Object.values(DASHBOARD_SOURCE_PERMISSIONS).flat().concat(K.COMMERCIAL_OFFERS_READ),
);
const asProfile = (role: UserRole, ...extra: AccessPermissionKey[]) => [
  ...ALL_PERMISSIONS.filter((p) => !DASHBOARD_UNIVERSE.has(p)),
  ...(STANDARD_TEMPLATE_DASHBOARD_KEYS[role] ?? []),
  ...extra,
];
const SUMMARIES = {
  assurance: { breachedCount: 3, atRiskCount: 1 },
  wfm: { overdueCount: 2 },
  commercial: { offersAtRiskCount: 4 },
  provisioningTotal: 1,
};

function signIn(role: UserRole, permissions: AccessPermissionKey[] = ALL_PERMISSIONS) {
  useAuthMock.mockReturnValue({ user: { id: 'user-1', role } });
  usePermissionsMock.mockReturnValue({
    status: 'ready',
    effectivePermissions: new Set(permissions),
    hasPermission: (permission: AccessPermissionKey) => permissions.includes(permission),
    hasAnyPermission: (required: readonly AccessPermissionKey[]) =>
      required.some((permission) => permissions.includes(permission)),
  });
}

/** Nombre accesible del ítem con contador: el primitive separa etiqueta y significado con «,» (§3.6). */
const withCounter = (label: string, meaning: string) => new RegExp(`^${label}\\s*,\\s*${meaning}$`);

function renderMenu(collapsed = false) {
  document.documentElement.setAttribute('data-nav', collapsed ? 'collapsed' : 'expanded');
  return render(
    <TooltipProvider>
      <NavCountersProvider>
        <Sidebar mobileOpen={false} setMobileOpen={jest.fn()} profile={null} />
      </NavCountersProvider>
    </TooltipProvider>,
  );
}

const requestedSources = () =>
  Object.entries({
    assurance: getAssuranceSummary,
    wfm: getWfmSummary,
    commercial: getCommercialSummary,
    provisioning: listProvisioningInbox,
  })
    .filter(([, mock]) => mock.mock.calls.length > 0)
    .map(([source]) => source);

beforeEach(() => {
  jest.clearAllMocks();
  // Spec §5: los grupos nacen recogidos salvo el actual; estas specs leen ítems de todos.
  localStorage.setItem(
    'iwana-portal-sidebar-groups',
    JSON.stringify(
      Object.fromEntries(
        navGroups.flatMap((navGroup) => (navGroup.id ? [[navGroup.id, true]] : [])),
      ),
    ),
  );
  clearDashboardSessionCache();
  usePathnameMock.mockReturnValue('/dashboard/settings');
  getAssuranceSummary.mockResolvedValue(SUMMARIES.assurance);
  getWfmSummary.mockResolvedValue(SUMMARIES.wfm);
  getCommercialSummary.mockResolvedValue(SUMMARIES.commercial);
  listProvisioningInbox.mockResolvedValue({
    data: [],
    meta: { total: SUMMARIES.provisioningTotal },
  });
  window.matchMedia = jest.fn().mockReturnValue({
    matches: false,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  });
});

/** Los badges del menú son decorativos (`aria-hidden`) y su texto es una cifra o «99+». */
function navBadges(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[aria-hidden="true"]')).filter(
    (element) => /^(\d+|99\+)$/.test(element.textContent?.trim() ?? ''),
  );
}

describe('contadores del menú (spec 2026-11-30 §2)', () => {
  it('CA-1 y CA-5: ADMIN ve las cifras de la cola y el nombre accesible las incluye', async () => {
    signIn(UserRole.ADMIN);

    renderMenu();

    const link = await screen.findByRole('link', {
      name: withCounter('Mesa de ayuda', '3 casos superaron su tiempo de atención'),
    });
    // Misma función que la cola del inicio: el número del menú es el que ella calcula.
    const expected = attentionCounts(
      {
        assurance: { data: SUMMARIES.assurance as never },
        wfm: { data: SUMMARIES.wfm as never },
        commercial: { data: SUMMARIES.commercial as never },
        provisioning: { data: { failed: SUMMARIES.provisioningTotal } },
      },
      '',
    );
    expect(link).toHaveTextContent(String(expected['cases-breached']));
    expect(
      screen.getByRole('link', {
        name: withCounter('Programación', '2 visitas atrasadas sin cerrar'),
      }),
    ).toHaveTextContent(String(expected['visits-overdue']));
    expect(
      screen.getByRole('link', {
        name: withCounter('Aprovisionamiento', '1 servicio quedó sin aprovisionar'),
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: withCounter('Comercial', '4 ofertas en riesgo') }),
    ).toBeInTheDocument();
    // Tonal y sólido pintan la cifra; ambos decorativos (el significado va en el nombre).
    screen
      .getAllByText('3')
      .forEach((badge) => expect(badge).toHaveAttribute('aria-hidden', 'true'));
    expect(requestedSources().sort()).toEqual(['assurance', 'commercial', 'provisioning', 'wfm']);
    expect(listProvisioningInbox).toHaveBeenCalledWith({ queue: 'FAILED', limit: 1 }, 'demo-isp');
  });

  it('SEC-2: con otra persona y el menú montado no muestra las cifras anteriores y las pide de nuevo', async () => {
    signIn(UserRole.ADMIN);
    const view = renderMenu();
    await screen.findByRole('link', {
      name: withCounter('Mesa de ayuda', '3 casos superaron su tiempo de atención'),
    });

    // Otra persona de otra empresa, dentro del minuto de revalidación.
    useAuthMock.mockReturnValue({ user: { id: 'user-2', tenantId: 't-2', role: UserRole.ADMIN } });
    getAssuranceSummary.mockResolvedValue({ breachedCount: 7, atRiskCount: 0 });
    view.rerender(
      <TooltipProvider>
        <NavCountersProvider>
          <Sidebar mobileOpen={false} setMobileOpen={jest.fn()} profile={null} />
        </NavCountersProvider>
      </TooltipProvider>,
    );

    expect(
      screen.queryByRole('link', {
        name: withCounter('Mesa de ayuda', '3 casos superaron su tiempo de atención'),
      }),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByRole('link', {
        name: withCounter('Mesa de ayuda', '7 casos superaron su tiempo de atención'),
      }),
    ).toBeInTheDocument();
  });

  it('tope «99+» en el badge sin recortar la cifra del nombre accesible', async () => {
    signIn(UserRole.ADMIN);
    getAssuranceSummary.mockResolvedValue({ breachedCount: 120, atRiskCount: 0 });

    renderMenu();

    const link = await screen.findByRole('link', {
      name: withCounter('Mesa de ayuda', '120 casos superaron su tiempo de atención'),
    });
    expect(link).toHaveTextContent('99+');
    expect(navBadges().map((badge) => badge.textContent)).toContain('99+');
  });

  it('CA-2: con cero, error o sin respuesta aún no hay badge ni «0»', async () => {
    signIn(UserRole.ADMIN);
    getAssuranceSummary.mockResolvedValue({ breachedCount: 0, atRiskCount: 0 });
    getWfmSummary.mockRejectedValue(new Error('403'));
    getCommercialSummary.mockReturnValue(new Promise(() => undefined));

    renderMenu();

    expect(
      await screen.findByRole('link', {
        name: withCounter('Aprovisionamiento', '1 servicio quedó sin aprovisionar'),
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Mesa de ayuda' })).toHaveTextContent(
      /^Mesa de ayuda$/,
    );
    expect(screen.getByRole('link', { name: 'Programación' })).toHaveTextContent(/^Programación$/);
    expect(screen.getByRole('link', { name: 'Comercial' })).toHaveTextContent(/^Comercial$/);
    expect(screen.queryByText('0')).not.toBeInTheDocument();
  });

  it('CA-3: SUPPORT no pide las fuentes de Aprovisionamiento ni Comercial', async () => {
    signIn(UserRole.SUPPORT, asProfile(UserRole.SUPPORT));

    renderMenu();

    await screen.findByRole('link', {
      name: withCounter('Mesa de ayuda', '3 casos superaron su tiempo de atención'),
    });
    expect(requestedSources().sort()).toEqual(['assurance', 'wfm']);
    // El menú sigue al permiso, no al rol (ADR-120 ola 2): Comercial se ve por su clave, sin cifra y sin
    // pedir su fuente; Aprovisionamiento no aparece porque la plantilla no trae su clave.
    expect(screen.getByRole('link', { name: 'Comercial' })).toHaveTextContent(/^Comercial$/);
    expect(screen.queryByRole('link', { name: 'Aprovisionamiento' })).not.toBeInTheDocument();
  });

  it.each([
    [UserRole.NOC, ['assurance', 'provisioning', 'wfm']],
    [UserRole.SALES, ['commercial']],
  ])('CA-3: %s solo pide las fuentes de sus filas', async (role, sources) => {
    signIn(role, asProfile(role));

    renderMenu();
    await act(async () => undefined);

    expect(requestedSources().sort()).toEqual(sources);
  });

  it('CA-3: sin el permiso del ítem no se pide su fuente', async () => {
    signIn(UserRole.ADMIN, [K.ASSURANCE_TICKETS_READ, K.ASSURANCE_DASHBOARD_READ]);

    renderMenu();

    await screen.findByRole('link', {
      name: withCounter('Mesa de ayuda', '3 casos superaron su tiempo de atención'),
    });
    expect(requestedSources()).toEqual(['assurance']);
  });

  it.each([UserRole.TECHNICIAN, UserRole.CONTRACTOR, UserRole.AUDITOR])(
    'CA-4: %s no ve contadores ni dispara peticiones',
    async (role) => {
      signIn(role, asProfile(role));

      renderMenu();
      await act(async () => undefined);

      expect(requestedSources()).toEqual([]);
      expect(navBadges()).toHaveLength(0);
    },
  );

  it('con permisos en carga no pide nada', async () => {
    signIn(UserRole.ADMIN);
    usePermissionsMock.mockReturnValue({
      status: 'loading',
      effectivePermissions: new Set(),
      hasPermission: () => false,
      hasAnyPermission: () => false,
    });

    renderMenu();
    await act(async () => undefined);

    expect(requestedSources()).toEqual([]);
  });

  it('CA-6 (§3.6 «Contador»): contraído el contador es sólido y el significado sigue en el nombre', async () => {
    signIn(UserRole.ADMIN);

    renderMenu(true);

    const link = await screen.findByRole('link', {
      name: withCounter('Mesa de ayuda', '3 casos superaron su tiempo de atención'),
    });
    // La visibilidad por ancho la resuelve CSS (`lg:in-data-[nav=collapsed]`); jsdom la afirma por clase.
    const solid = link.querySelector('[data-sidebar-counter]');
    expect(solid).toHaveAttribute('aria-hidden', 'true');
    expect(solid?.className).toMatch(/bg-error-700/);
    expect(solid?.className).toMatch(/lg:in-data-\[nav=collapsed\]:/);
  });

  describe('ciclo de vida', () => {
    it('en el inicio no pide nada y adopta lo que el inicio ya leyó', async () => {
      signIn(UserRole.ADMIN);
      usePathnameMock.mockReturnValue('/dashboard');
      writeDashboardSessionCache(
        { userId: 'user-1', role: UserRole.ADMIN, slug: 'demo-isp' },
        {
          sources: {
            assurance: {
              status: 'success',
              data: { breachedCount: 7, atRiskCount: 0 },
              lastSuccessAt: new Date().toISOString(),
            },
            wfm: { status: 'error', data: null, lastSuccessAt: null },
          },
        },
      );

      renderMenu();

      expect(
        await screen.findByRole('link', {
          name: withCounter('Mesa de ayuda', '7 casos superaron su tiempo de atención'),
        }),
      ).toBeInTheDocument();
      expect(requestedSources()).toEqual([]);
      expect(screen.getByRole('link', { name: 'Programación' })).toHaveTextContent(
        /^Programación$/,
      );
    });

    it('al volver a la pestaña revalida solo si el dato tiene más de 60 s', async () => {
      signIn(UserRole.SUPPORT);
      const now = jest.spyOn(Date, 'now');
      now.mockReturnValue(1_000_000);

      renderMenu();
      await screen.findByRole('link', { name: /^Mesa de ayuda\s*,\s*3 casos/ });
      expect(getAssuranceSummary).toHaveBeenCalledTimes(1);

      now.mockReturnValue(1_030_000);
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(getAssuranceSummary).toHaveBeenCalledTimes(1);

      getAssuranceSummary.mockResolvedValue({ breachedCount: 5, atRiskCount: 0 });
      now.mockReturnValue(1_061_000);
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(getAssuranceSummary).toHaveBeenCalledTimes(2);
      // Mientras revalida conserva el último valor y luego pasa al nuevo.
      expect(
        await screen.findByRole('link', { name: /^Mesa de ayuda\s*,\s*5 casos/ }),
      ).toBeInTheDocument();
      now.mockRestore();
    });
  });
});
