import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { AccessPermissionKey, APP_VERSION, UserRole } from '@iwana/shared';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@iwana/ui';
import { Sidebar } from './Sidebar';
import { navGroups } from './portal-nav';

const usePathnameMock = jest.fn();

jest.mock('next/navigation', () => ({
  usePathname: () => usePathnameMock(),
}));

const useNavCountersMock = jest.fn();

jest.mock('./nav-counters', () => ({
  useNavCounters: () => useNavCountersMock(),
}));

const useAuthMock = jest.fn();

jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: () => useAuthMock(),
}));

const usePermissionsMock = jest.fn();

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => usePermissionsMock(),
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

jest.mock('./TenantSeal', () => ({
  TenantSeal: ({ name }: { name: string }) => <div data-testid="tenant-seal">{name}</div>,
}));

const ALL_NAV_PERMISSIONS: AccessPermissionKey[] = [
  AccessPermissionKey.CRM_EXPEDIENTES_LIST,
  AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
  AccessPermissionKey.WFM_SCHEDULE_READ,
  AccessPermissionKey.ASSURANCE_TICKETS_READ,
  AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
  AccessPermissionKey.INVENTORY_STOCK_READ,
  AccessPermissionKey.SETTINGS_READ,
  AccessPermissionKey.USERS_READ,
  AccessPermissionKey.COMMERCIAL_CATALOG_READ,
];

function mockPermissionsReady(permissions: AccessPermissionKey[] = ALL_NAV_PERMISSIONS) {
  usePermissionsMock.mockReturnValue({
    status: 'ready',
    effectivePermissions: new Set(permissions),
    hasPermission: (permission: AccessPermissionKey) => permissions.includes(permission),
    hasAnyPermission: (required: readonly AccessPermissionKey[]) =>
      required.some((permission) => permissions.includes(permission)),
    retry: jest.fn(),
  });
}

function mockPermissionsStatus(
  status: 'loading' | 'ready' | 'degraded',
  permissions: AccessPermissionKey[] = [],
) {
  usePermissionsMock.mockReturnValue({
    status,
    effectivePermissions: new Set(permissions),
    hasPermission: (permission: AccessPermissionKey) => permissions.includes(permission),
    hasAnyPermission: (required: readonly AccessPermissionKey[]) =>
      required.some((permission) => permissions.includes(permission)),
    retry: jest.fn(),
  });
}

// Radix mide el trigger del tooltip con ResizeObserver, que jsdom no trae.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

/** `matchMedia` por consulta: `mobile` = cajón (< lg); si no, escritorio (≥ lg), como lo lee `SidebarNav`. */
function mockMatchMedia(mobile: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: jest.fn().mockImplementation((query: string) => ({
      matches: query.includes('min-width') ? !mobile : mobile,
      media: query,
      onchange: null,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
      dispatchEvent: jest.fn(),
    })),
  });
}

type SidebarOverrides = Partial<React.ComponentProps<typeof Sidebar>> & {
  /** Menú contraído: `data-nav` de `<html>` es la fuente única (§3.6); no es una prop. */
  collapsed?: boolean;
};

function renderSidebar({ collapsed = false, ...overrides }: SidebarOverrides = {}) {
  document.documentElement.setAttribute('data-nav', collapsed ? 'collapsed' : 'expanded');
  const props: React.ComponentProps<typeof Sidebar> = {
    mobileOpen: false,
    setMobileOpen: jest.fn(),
    profile: null,
    ...overrides,
  };

  return render(
    <TooltipProvider>
      <Sidebar {...props} />
    </TooltipProvider>,
  );
}

const GROUPS_KEY = 'iwana-portal-sidebar-groups';
const groupIds = navGroups.flatMap((navGroup) => (navGroup.id ? [navGroup.id] : []));
const seedGroups = (open: boolean) =>
  localStorage.setItem(
    GROUPS_KEY,
    JSON.stringify(Object.fromEntries(groupIds.map((id) => [id, open]))),
  );

describe('Sidebar', () => {
  beforeEach(() => {
    // Spec §5: los grupos nacen recogidos salvo el actual; estas specs verifican ítems de todos
    // los grupos, así que parten con la preferencia «todo abierto».
    localStorage.clear();
    seedGroups(true);
    useNavCountersMock.mockReturnValue({});
    usePathnameMock.mockReturnValue('/dashboard');
    useAuthMock.mockReturnValue({
      user: { role: UserRole.SUPPORT },
    });
    mockPermissionsReady();
    mockMatchMedia(false);
  });

  afterEach(() => {
    document.documentElement.removeAttribute('data-nav');
  });

  it('usa brandingProductName como nombre visible de la empresa cuando existe', () => {
    renderSidebar({
      profile: {
        id: 'tenant-1',
        name: 'iWana',
        brandingProductName: 'Gestion C',
        showTenantName: true,
        sealLightUrl: null,
        sealDarkUrl: null,
      } as never,
    });

    expect(screen.getAllByText('Gestion C').length).toBeGreaterThan(0);
    expect(screen.getAllByTestId('tenant-seal')[0]).toHaveTextContent('Gestion C');
  });

  it('muestra el acceso a Mesa de ayuda en el menu principal', () => {
    renderSidebar();

    const helpDeskLink = screen.getByRole('link', { name: 'Mesa de ayuda' });
    expect(helpDeskLink).toHaveAttribute('href', '/dashboard/assurance');
  });

  describe('destino de Mesa de ayuda según permiso', () => {
    const TECHNICIAN_PERMISSIONS = [AccessPermissionKey.ASSURANCE_TICKETS_READ_ASSIGNED];
    const MANAGER_PERMISSIONS = [
      AccessPermissionKey.ASSURANCE_TICKETS_READ,
      AccessPermissionKey.ASSURANCE_DASHBOARD_READ,
    ];
    const counter = { '/dashboard/assurance': { count: 3, description: '3 casos' } };

    it('con assurance.dashboard.read el enlace va al tablero', () => {
      mockPermissionsReady(MANAGER_PERMISSIONS);
      renderSidebar();
      expect(screen.getByRole('link', { name: 'Mesa de ayuda' })).toHaveAttribute(
        'href',
        '/dashboard/assurance/tablero',
      );
    });

    it('sin él (solo tickets.read_assigned) el enlace va a la bandeja', () => {
      useAuthMock.mockReturnValue({ user: { role: UserRole.TECHNICIAN } });
      mockPermissionsReady(TECHNICIAN_PERMISSIONS);
      renderSidebar();
      expect(screen.getByRole('link', { name: 'Mesa de ayuda' })).toHaveAttribute(
        'href',
        '/dashboard/assurance',
      );
    });

    it.each([
      ['con tablero', MANAGER_PERMISSIONS],
      ['con bandeja', TECHNICIAN_PERMISSIONS],
    ])('el contador se conserva %s', (_caso, permissions) => {
      mockPermissionsReady(permissions);
      useNavCountersMock.mockReturnValue(counter);
      renderSidebar();
      expect(
        screen.getByRole('link', { name: /^Mesa de ayuda\s*,\s*3 casos$/ }),
      ).toBeInTheDocument();
    });

    it.each([
      ['/dashboard/assurance', MANAGER_PERMISSIONS],
      ['/dashboard/assurance/tablero', MANAGER_PERMISSIONS],
      ['/dashboard/assurance/tickets/t-1', MANAGER_PERMISSIONS],
      ['/dashboard/assurance', TECHNICIAN_PERMISSIONS],
      ['/dashboard/assurance/tickets/t-1', TECHNICIAN_PERMISSIONS],
    ])('%s deja activo el ítem (%#)', (pathname, permissions) => {
      usePathnameMock.mockReturnValue(pathname);
      mockPermissionsReady(permissions);
      renderSidebar();
      expect(screen.getByRole('link', { name: 'Mesa de ayuda' })).toHaveAttribute(
        'aria-current',
        'page',
      );
    });
  });

  it('muestra el acceso a Operaciones en el menu principal', () => {
    renderSidebar();

    const operationsLink = screen.getByRole('link', { name: 'Operaciones' });
    expect(operationsLink).toHaveAttribute('href', '/dashboard/operations');
  });

  it('muestra el acceso a Inventario en el menu principal', () => {
    renderSidebar();

    const inventoryLink = screen.getByRole('link', { name: 'Inventario' });
    expect(inventoryLink).toHaveAttribute('href', '/dashboard/inventory');
  });

  // ADR-120 D-8: Inventario ya no tiene techo de rol; lo decide `inventory.stock.read`.
  it.each([UserRole.TECHNICIAN, UserRole.AUDITOR] as const)(
    'muestra Inventario a %s cuando su perfil trae inventory.stock.read',
    (role) => {
      useAuthMock.mockReturnValue({ user: { role } });
      mockPermissionsReady([AccessPermissionKey.INVENTORY_STOCK_READ]);

      renderSidebar();

      expect(screen.getByRole('link', { name: 'Inventario' })).toHaveAttribute(
        'href',
        '/dashboard/inventory',
      );
    },
  );

  it('oculta Inventario a un administrador cuyo perfil no trae inventory.stock.read', () => {
    useAuthMock.mockReturnValue({ user: { role: UserRole.ADMIN } });
    mockPermissionsReady([AccessPermissionKey.BILLING_INVOICES_READ]);

    renderSidebar();

    expect(screen.queryByRole('link', { name: 'Inventario' })).not.toBeInTheDocument();
  });

  it('oculta Operaciones cuando los permisos no incluyen ninguna clave de tareas ni de órdenes', () => {
    useAuthMock.mockReturnValue({
      user: { role: UserRole.ACCOUNTANT },
    });
    mockPermissionsReady(
      ALL_NAV_PERMISSIONS.filter(
        (key) => key !== AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
      ),
    );

    renderSidebar();

    // Ola 4 de ADR-120: el menú sigue al permiso, no al rol.
    expect(screen.queryByRole('link', { name: 'Operaciones' })).not.toBeInTheDocument();
  });

  it.each([
    AccessPermissionKey.OPERATIONS_TASKS_READ_ASSIGNED,
    AccessPermissionKey.OPERATIONS_TASKS_READ_OWN,
    AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
  ])('muestra Operaciones con solo %s, sea cual sea el rol', (key) => {
    useAuthMock.mockReturnValue({ user: { role: UserRole.ACCOUNTANT } });
    mockPermissionsReady([key]);

    renderSidebar();

    expect(screen.getByRole('link', { name: 'Operaciones' })).toBeInTheDocument();
  });

  it('oculta Inventario cuando el perfil no trae inventory.stock.read', () => {
    useAuthMock.mockReturnValue({
      user: { role: UserRole.ACCOUNTANT },
    });
    mockPermissionsReady([AccessPermissionKey.BILLING_INVOICES_READ]);

    renderSidebar();

    expect(screen.queryByRole('link', { name: 'Inventario' })).not.toBeInTheDocument();
  });

  it('en viewport móvil con drawer cerrado, el aside es inerte y los enlaces no son tabulables', () => {
    mockMatchMedia(true);

    renderSidebar({ mobileOpen: false });

    const sidebar = screen.getByRole('complementary', { hidden: true });
    expect(sidebar).toHaveAttribute('inert');
    expect(sidebar).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('link', { name: 'Inicio' })).not.toBeInTheDocument();
  });

  it('al abrir el drawer móvil el foco entra al panel y los enlaces son alcanzables', () => {
    mockMatchMedia(true);

    const { rerender } = renderSidebar({ mobileOpen: false });

    rerender(
      <TooltipProvider>
        <Sidebar mobileOpen setMobileOpen={jest.fn()} profile={null} />
      </TooltipProvider>,
    );

    // §3.6 «Cajón»: abierto bajo `lg` es `dialog` modal (B1b); cerrado o en escritorio, `complementary`.
    const sidebar = screen.getByRole('dialog');
    expect(sidebar).toHaveAttribute('aria-modal', 'true');
    expect(sidebar).not.toHaveAttribute('inert');
    expect(sidebar).not.toHaveAttribute('aria-hidden');
    expect(screen.getByRole('link', { name: 'Inicio' })).toBeInTheDocument();
    // §3.6 «Cajón»: el foco entra al botón de cerrar del primitive.
    expect(screen.getByRole('button', { name: 'Cerrar menú de navegación' })).toHaveFocus();
  });

  it('Escape con drawer abierto invoca el cierre', () => {
    mockMatchMedia(true);
    const setMobileOpen = jest.fn();

    renderSidebar({ mobileOpen: true, setMobileOpen });

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(setMobileOpen).toHaveBeenCalledWith(false);
  });

  it('el ítem activo conserva aria-current y muestra la barra lima de firma', () => {
    renderSidebar({ mobileOpen: true });

    const activeLink = screen.getByRole('link', { name: 'Inicio' });
    expect(activeLink).toHaveAttribute('aria-current', 'page');
    expect(screen.getAllByRole('link', { current: 'page' })).toEqual([activeLink]);
    expect(activeLink.className).toMatch(/relative/);
    // CA-6: semibold y icono con contraste ≥ 3:1 (secondary-700 sobre surface-soft = 4,53:1).
    expect(activeLink.className).toMatch(/font-semibold/);
    expect(activeLink.querySelector('svg')?.getAttribute('class')).toMatch(
      /text-iwana-secondary-700/,
    );

    const limeBar = activeLink.querySelector('span.absolute.left-0');
    expect(limeBar).not.toBeNull();
    expect(limeBar).toHaveAttribute('aria-hidden', 'true');
    expect(limeBar?.className).toMatch(/bg-iwana-secondary/);
  });

  it.each([
    ['/dashboard/network/routers', 'Routers'],
    ['/dashboard/network/routers/router-1', 'Routers'],
    ['/dashboard/network/provisioning', 'Aprovisionamiento'],
    ['/dashboard/operations/orders/order-1', 'Operaciones'],
  ])('en %s marca solo %s como página actual y desactiva Inicio', (pathname, label) => {
    usePathnameMock.mockReturnValue(pathname);
    useAuthMock.mockReturnValue({ user: { role: UserRole.ADMIN } });
    mockPermissionsReady([
      ...ALL_NAV_PERMISSIONS,
      AccessPermissionKey.NETWORK_CATALOG_READ,
      AccessPermissionKey.NETWORK_PROVISIONING_READ,
    ]);

    renderSidebar();

    const activeLink = screen.getByRole('link', { name: label });
    const homeLink = screen.getByRole('link', { name: 'Inicio' });
    expect(screen.getAllByRole('link', { current: 'page' })).toEqual([activeLink]);
    expect(homeLink).not.toHaveAttribute('aria-current');
    expect(homeLink.querySelector('span.absolute.left-0')).toBeNull();
    expect(activeLink.querySelector('span.absolute.left-0')).not.toBeNull();
  });

  it.each([UserRole.TECHNICIAN, UserRole.SUPPORT, UserRole.ADMIN])(
    'Red sigue al permiso y no al rol: %s con la clave de catálogo ve Routers y no Aprovisionamiento',
    (role) => {
      usePathnameMock.mockReturnValue('/dashboard/network/routers');
      useAuthMock.mockReturnValue({ user: { role } });
      mockPermissionsReady([AccessPermissionKey.NETWORK_CATALOG_READ]);

      renderSidebar();

      expect(screen.getByRole('link', { name: 'Routers' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Redes IPv4' })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Aprovisionamiento' })).not.toBeInTheDocument();
    },
  );

  it('en desktop el sidebar permanece disponible aunque mobileOpen sea false', () => {
    mockMatchMedia(false);

    renderSidebar({ mobileOpen: false });

    const sidebar = screen.getByRole('complementary');
    expect(sidebar).not.toHaveAttribute('inert');
    expect(screen.getByRole('link', { name: 'Inicio' })).toBeInTheDocument();
  });

  it('el sidebar no cambia de escalón con una capa modal: lo cubre la capa del DS', () => {
    mockMatchMedia(false);

    renderSidebar({ mobileOpen: false });

    const sidebar = screen.getByRole('complementary');
    // Desde `lg` el aside es columna `sticky` de la rejilla (`lg:z-auto`): el velo del drawer modal
    // viaja DENTRO de su propia capa `--z-modal` (C-DS-04 §2bis) y pinta encima.
    expect(sidebar.className).toMatch(/lg:sticky/);
    expect(sidebar.className).toMatch(/z-\(--z-shell-panel\)/);
    // El escalón NO cambia: degradar el chrome exigía un viaje de evento y un re-render.
    expect(sidebar.className).not.toMatch(/z-\(--z-base\)/);
    // El cajón solo anima `transform` (§3.6); `transition-all` arrastraría `z-index`.
    expect(sidebar.className).toMatch(/transition-transform/);
    expect(sidebar.className).not.toMatch(/transition-all/);
  });

  it('targets táctiles del shell: filas h-10 con h-11 táctil y cierre del cajón con nombre', () => {
    mockMatchMedia(true);
    renderSidebar({ mobileOpen: true });

    expect(screen.getByRole('button', { name: 'Cerrar menú de navegación' })).toBeInTheDocument();
    const homeNav = screen.getByRole('link', { name: 'Inicio' });
    expect(homeNav.className).toMatch(/pointer-coarse:h-11/);
  });

  it('alinea el nav: Comercial en Administración; Usuarios; sin Reportes', () => {
    // Usuarios sale de `users.read` (ola 7 D-9): el administrador la trae en su plantilla.
    useAuthMock.mockReturnValue({ user: { role: UserRole.ADMIN } });
    renderSidebar();

    expect(screen.getByRole('link', { name: 'Oportunidades' })).toHaveAttribute(
      'href',
      '/dashboard/crm/expedientes',
    );
    expect(screen.getByRole('link', { name: 'Programación' })).toHaveAttribute(
      'href',
      '/dashboard/scheduling',
    );
    expect(screen.getByRole('link', { name: 'Usuarios' })).toHaveAttribute(
      'href',
      '/dashboard/users',
    );
    expect(screen.getByRole('link', { name: 'Comercial' })).toHaveAttribute(
      'href',
      '/dashboard/commercial',
    );
    expect(screen.queryByRole('link', { name: 'CRM' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Usuarios y accesos' })).not.toBeInTheDocument();
    expect(screen.queryByText('Programacion')).not.toBeInTheDocument();
    expect(screen.queryByText('Reportes')).not.toBeInTheDocument();
    expect(screen.queryByText(/Siguiente fase/i)).not.toBeInTheDocument();
    expect(screen.getByText('Ventas y atención')).toBeInTheDocument();
    expect(screen.getByText('Administración')).toBeInTheDocument();

    const adminHeading = screen.getByText('Administración');
    const adminGroup = adminHeading.closest('section');
    expect(adminGroup).not.toBeNull();
    const adminLinks = within(adminGroup!).getAllByRole('link');
    expect(adminLinks.map((link) => link.getAttribute('href'))).toEqual([
      '/dashboard/settings',
      '/dashboard/users',
      '/dashboard/commercial',
    ]);
  });

  describe('Programación por permiso (ADR-120 D2, H-11)', () => {
    it('quien solo tiene wfm.visit_requests.read ve Programación', () => {
      useAuthMock.mockReturnValue({ user: { role: UserRole.SALES } });
      mockPermissionsReady([AccessPermissionKey.WFM_VISIT_REQUESTS_READ]);
      renderSidebar();

      expect(screen.getByRole('link', { name: 'Programación' })).toHaveAttribute(
        'href',
        '/dashboard/scheduling',
      );
    });

    it('con wfm.schedule.read sigue visible y sin ninguna de las dos se oculta', () => {
      useAuthMock.mockReturnValue({ user: { role: UserRole.TECHNICIAN } });
      mockPermissionsReady([AccessPermissionKey.WFM_SCHEDULE_READ]);
      const { unmount } = renderSidebar();
      expect(screen.getByRole('link', { name: 'Programación' })).toBeInTheDocument();
      unmount();

      mockPermissionsReady([AccessPermissionKey.WFM_PLANNING_READ]);
      renderSidebar();
      expect(screen.queryByRole('link', { name: 'Programación' })).not.toBeInTheDocument();
    });
  });

  describe('reagrupación por área de trabajo (spec 2026-11-30)', () => {
    const ALL_PERMISSIONS = Object.values(AccessPermissionKey);
    // Spec §5: el encabezado del grupo es un button con aria-expanded (antes un <p>).
    const headings = () =>
      Array.from(
        screen.getByRole('navigation', { name: 'Menú principal' }).querySelectorAll('button'),
      ).map((heading) => heading.textContent);

    it('CA-1: ADMIN ve Inicio y los cinco grupos en orden, con los href de siempre (Mesa de ayuda va al tablero)', () => {
      useAuthMock.mockReturnValue({ user: { role: UserRole.ADMIN } });
      mockPermissionsReady(ALL_PERMISSIONS);

      renderSidebar();

      expect(headings()).toEqual([
        'Ventas y atención',
        'Campo',
        'Red',
        'Facturación',
        'Administración',
      ]);
      const nav = screen.getByRole('navigation', { name: 'Menú principal' });
      expect(
        within(nav)
          .getAllByRole('link')
          .map((link) => link.getAttribute('href')),
      ).toEqual([
        '/dashboard',
        '/dashboard/crm/expedientes',
        '/dashboard/crm/subscribers',
        '/dashboard/assurance/tablero',
        '/dashboard/scheduling',
        '/dashboard/operations',
        '/dashboard/inventory',
        '/dashboard/my-unit',
        '/dashboard/network/provisioning',
        '/dashboard/network/routers',
        '/dashboard/network/ipv4-networks',
        '/dashboard/network/settings',
        '/dashboard/billing/documents',
        '/dashboard/billing/payments',
        '/dashboard/settings',
        '/dashboard/users',
        '/dashboard/commercial',
        '/dashboard/privacy',
      ]);
    });

    it('«Mi unidad» aparece sin permiso de existencias y sin él no aparece', () => {
      useAuthMock.mockReturnValue({ user: { role: UserRole.TECHNICIAN } });
      mockPermissionsReady([AccessPermissionKey.INVENTORY_OWN_UNIT_CONFIRM]);
      const { unmount } = renderSidebar();
      expect(screen.getByRole('link', { name: 'Mi unidad' })).toHaveAttribute(
        'href',
        '/dashboard/my-unit',
      );
      expect(screen.queryByRole('link', { name: 'Inventario' })).not.toBeInTheDocument();
      unmount();

      mockPermissionsReady([AccessPermissionKey.INVENTORY_STOCK_READ]);
      renderSidebar();
      expect(screen.queryByRole('link', { name: 'Mi unidad' })).not.toBeInTheDocument();
    });

    it('CA-2: con solo Programación y Operaciones el único encabezado es Campo', () => {
      useAuthMock.mockReturnValue({ user: { role: UserRole.TECHNICIAN } });
      mockPermissionsReady([
        AccessPermissionKey.WFM_SCHEDULE_READ,
        AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
      ]);

      renderSidebar();

      expect(headings()).toEqual(['Campo']);
    });

    it('Privacidad vive en Administración: con solo privacy.read ese es el único encabezado', () => {
      useAuthMock.mockReturnValue({ user: { role: UserRole.SUPPORT } });
      mockPermissionsReady([AccessPermissionKey.PRIVACY_READ]);

      renderSidebar();

      expect(headings()).toEqual(['Administración']);
      expect(screen.getByRole('link', { name: 'Privacidad' })).toHaveAttribute(
        'href',
        '/dashboard/privacy',
      );
    });

    it('CA-6: el ícono inactivo usa neutral-700 y ninguna escala gray (§3.6, §2.9)', () => {
      renderSidebar();

      const inactiveIcon = screen.getByRole('link', { name: 'Mesa de ayuda' }).querySelector('svg')
        ?.className.baseVal;
      expect(inactiveIcon).toMatch(/(^|\s)text-iwana-neutral-700(\s|$)/);
      expect(inactiveIcon).not.toMatch(/gray-/);
    });

    it('CA-4: ningún ícono del menú se repite', () => {
      const icons = navGroups.flatMap((navGroup) => navGroup.items.map((item) => item.icon));

      expect(new Set(icons).size).toBe(icons.length);
    });

    it('CA-7: colapsado, el foco por teclado abre el tooltip y Escape lo cierra sin perder el foco', async () => {
      useAuthMock.mockReturnValue({ user: { role: UserRole.ADMIN } });
      mockPermissionsReady(ALL_PERMISSIONS);
      renderSidebar({ collapsed: true });

      const link = screen.getByRole('link', { name: 'Suscriptores' });
      act(() => link.focus());

      expect(await screen.findByRole('tooltip')).toHaveTextContent('Suscriptores');
      expect(link).not.toHaveAttribute('title');
      expect(link).not.toHaveAccessibleDescription();

      act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });

      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
      expect(link).toHaveFocus();
    });

    it('expandido no hay tooltip: el nombre ya está a la vista', () => {
      renderSidebar();

      act(() => screen.getByRole('link', { name: 'Inicio' }).focus());

      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    });

    it('CA-5: contraído hay un separador entre grupos y cada ítem conserva su nombre', () => {
      useAuthMock.mockReturnValue({ user: { role: UserRole.ADMIN } });
      mockPermissionsReady(ALL_PERMISSIONS);

      renderSidebar({ collapsed: true });

      const nav = screen.getByRole('navigation', { name: 'Menú principal' });
      const groups = Array.from(nav.querySelectorAll('section'));
      expect(groups).toHaveLength(6);
      // §3.6 «Grupo»: separador `h-px` en cada grupo (el primero se oculta por CSS) y sin encabezado.
      groups.forEach((group) =>
        expect(group.querySelector('div[aria-hidden="true"].h-px')).not.toBeNull(),
      );
      expect(groups[0]?.className).toMatch(/group\/nav-group/);
      nav
        .querySelectorAll('button')
        .forEach((heading) =>
          expect(heading.className).toMatch(/lg:in-data-\[nav=collapsed\]:hidden/),
        );
      expect(screen.getByRole('link', { name: 'Suscriptores' })).not.toHaveAttribute('title');
    });
  });

  describe('grupos plegables y aside sin borde (spec 2026-11-30 §5)', () => {
    const ADMIN_PERMISSIONS = Object.values(AccessPermissionKey);
    const header = (name: string | RegExp) => screen.getByRole('button', { name });

    beforeEach(() => {
      localStorage.clear();
      useAuthMock.mockReturnValue({ user: { role: UserRole.ADMIN } });
      mockPermissionsReady(ADMIN_PERMISSIONS);
    });

    it('CA-9: sin preferencia solo está abierto el grupo de la ruta actual', () => {
      usePathnameMock.mockReturnValue('/dashboard/network/routers');

      renderSidebar();

      expect(header('Red')).toHaveAttribute('aria-expanded', 'true');
      for (const name of ['Ventas y atención', 'Campo', 'Facturación', 'Administración']) {
        expect(header(name)).toHaveAttribute('aria-expanded', 'false');
      }
      expect(screen.getByRole('link', { name: 'Routers' })).toBeInTheDocument();
      expect(header('Red')).toHaveAttribute('aria-controls', 'sidebar-group-red');
      // §3.6: el plegado es de CSS (`hidden` hasta `lg` contraído); jsdom no lo evalúa, se afirma por clase.
      expect(document.getElementById('sidebar-group-red')?.className).not.toMatch(/(^|\s)hidden/);
      for (const id of ['ventas-atencion', 'campo', 'facturacion', 'administracion']) {
        expect(document.getElementById(`sidebar-group-${id}`)?.className).toMatch(/(^|\s)hidden/);
      }
    });

    it('en Inicio todos los grupos están recogidos e Inicio sigue visible', () => {
      renderSidebar();

      expect(screen.getAllByRole('button', { expanded: false })).toHaveLength(5);
      expect(screen.queryAllByRole('button', { expanded: true })).toHaveLength(0);
      expect(screen.getByRole('link', { name: 'Inicio' })).toBeInTheDocument();
      expect(document.getElementById('sidebar-group-red')?.className).toMatch(/(^|\s)hidden/);
    });

    it('CA-10: clic, Enter y Espacio abren sin cerrar los demás y se recuerdan al recargar', async () => {
      const user = userEvent.setup();
      usePathnameMock.mockReturnValue('/dashboard/network/routers');
      const { unmount } = renderSidebar();

      await user.click(header('Campo'));
      header('Ventas y atención').focus();
      await user.keyboard('{Enter}');
      header('Facturación').focus();
      await user.keyboard(' ');

      for (const name of ['Red', 'Campo', 'Ventas y atención', 'Facturación']) {
        expect(header(name)).toHaveAttribute('aria-expanded', 'true');
      }
      expect(header('Administración')).toHaveAttribute('aria-expanded', 'false');

      unmount();
      renderSidebar();

      expect(header('Campo')).toHaveAttribute('aria-expanded', 'true');
      expect(header('Facturación')).toHaveAttribute('aria-expanded', 'true');
      expect(header('Administración')).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByRole('link', { name: 'Inventario' })).toBeInTheDocument();
    });

    it('un grupo abierto se puede recoger, incluido el actual, y se reabre en la siguiente carga', async () => {
      const user = userEvent.setup();
      usePathnameMock.mockReturnValue('/dashboard/network/routers');
      const { unmount } = renderSidebar();

      await user.click(header('Red'));

      expect(header('Red')).toHaveAttribute('aria-expanded', 'false');
      expect(document.getElementById('sidebar-group-red')?.className).toMatch(/(^|\s)hidden/);

      unmount();
      renderSidebar();

      expect(header('Red')).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('link', { name: 'Routers' })).toBeInTheDocument();
    });

    it('CA-11: navegar a un ítem de un grupo recogido por el usuario lo abre', () => {
      localStorage.setItem(GROUPS_KEY, JSON.stringify({ campo: false }));
      usePathnameMock.mockReturnValue('/dashboard');
      const { rerender } = renderSidebar();
      expect(header('Campo')).toHaveAttribute('aria-expanded', 'false');

      usePathnameMock.mockReturnValue('/dashboard/operations');
      rerender(
        <TooltipProvider>
          <Sidebar mobileOpen={false} setMobileOpen={jest.fn()} />
        </TooltipProvider>,
      );

      expect(header('Campo')).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('link', { name: 'Operaciones' })).toHaveAttribute(
        'aria-current',
        'page',
      );
    });

    it('CA-11: al cargar directo en un grupo guardado como recogido, el ítem activo es visible', () => {
      localStorage.setItem(GROUPS_KEY, JSON.stringify({ campo: false }));
      usePathnameMock.mockReturnValue('/dashboard/operations');

      renderSidebar();

      expect(screen.getByRole('link', { name: 'Operaciones' })).toBeInTheDocument();
    });

    it('CA-12: un grupo recogido con contador lo dice en su nombre y no pinta punto (§3.6)', () => {
      localStorage.setItem(GROUPS_KEY, JSON.stringify({ 'ventas-atencion': false }));
      useNavCountersMock.mockReturnValue({
        '/dashboard/assurance': {
          count: 3,
          description: '3 casos superaron su tiempo de atención',
        },
      });

      renderSidebar();

      const grouped = header(/^Ventas y atención\s*,\s*con pendientes$/);
      expect(grouped.querySelector('span.rounded-full')).toBeNull();
      // Recogidos sin pendientes conservan su nombre simple.
      expect(header('Campo')).not.toHaveAccessibleName(/con pendientes/);
    });

    it('CA-12: con el grupo abierto el contador vive en su ítem, con su significado en el nombre', () => {
      localStorage.setItem(GROUPS_KEY, JSON.stringify({ 'ventas-atencion': true }));
      useNavCountersMock.mockReturnValue({
        '/dashboard/assurance': { count: 3, description: '3 casos' },
      });

      renderSidebar();

      expect(header('Ventas y atención')).toBeInTheDocument();
      expect(
        screen.getByRole('link', { name: /^Mesa de ayuda\s*,\s*3 casos$/ }),
      ).toBeInTheDocument();
    });

    it('§3.6 «Contador»: es `error` (filas «En riesgo» del inicio), tonal expandido y sólido contraído, con «99+» desde 100', () => {
      useNavCountersMock.mockReturnValue({
        '/dashboard/assurance': { count: 3, description: '3 casos' },
        '/dashboard/scheduling': { count: 120, description: '120 visitas atrasadas sin cerrar' },
      });

      renderSidebar();

      const assurance = screen.getByRole('link', { name: /^Mesa de ayuda\s*,\s*3 casos$/ });
      const tonal = Array.from(assurance.querySelectorAll('span[aria-hidden="true"]')).find(
        (element) => element.textContent === '3' && /bg-error-50/.test(element.className),
      );
      expect(tonal).toBeDefined();
      expect(assurance.querySelector('[data-sidebar-counter]')?.className).toMatch(/bg-error-700/);
      expect(screen.getByRole('link', { name: /Programación/ })).toHaveTextContent('99+');
    });

    it('CA-13: contraído se ven todos los iconos aunque el grupo esté recogido', () => {
      seedGroups(false);

      renderSidebar({ collapsed: true });

      const nav = screen.getByRole('navigation', { name: 'Menú principal' });
      expect(within(nav).getAllByRole('link')).toHaveLength(18);
      // jsdom no evalúa Tailwind: la visibilidad contraída se afirma por la clase de la receta §3.6.
      const lists = nav.querySelectorAll('ul[id^="sidebar-group-"]:not(#sidebar-group-inicio)');
      expect(lists).toHaveLength(5);
      lists.forEach((list) => expect(list.className).toMatch(/lg:in-data-\[nav=collapsed\]:flex/));
      nav
        .querySelectorAll('button')
        .forEach((button) =>
          expect(button.className).toMatch(/lg:in-data-\[nav=collapsed\]:hidden/),
        );
    });

    it('CA-13: en el cajón móvil con el contraído guardado, el grupo recogido sigue oculto', () => {
      mockMatchMedia(true);
      seedGroups(false);

      renderSidebar({ collapsed: true, mobileOpen: true });

      const nav = screen.getByRole('navigation', { name: 'Menú principal' });
      nav
        .querySelectorAll('ul[id^="sidebar-group-"]:not(#sidebar-group-inicio)')
        .forEach((list) => {
          // `hidden` sin prefijo aplica en móvil; solo el contraído de escritorio lo revierte.
          expect(list.className).toMatch(/(^|\s)hidden(\s|$)/);
        });
      // Los encabezados siguen visibles en el cajón: solo el contraído de escritorio los quita.
      nav.querySelectorAll('button').forEach((button) => {
        expect(button.className).not.toMatch(/(^|\s)hidden(\s|$)/);
        expect(button).toHaveAttribute('aria-expanded', 'false');
      });
    });

    it('un contador de un ítem oculto por permisos no marca el grupo con pendientes', () => {
      localStorage.setItem(GROUPS_KEY, JSON.stringify({ 'ventas-atencion': false }));
      mockPermissionsReady(
        ADMIN_PERMISSIONS.filter(
          (key) =>
            key !== AccessPermissionKey.ASSURANCE_TICKETS_READ &&
            key !== AccessPermissionKey.ASSURANCE_TICKETS_READ_ASSIGNED,
        ),
      );
      useNavCountersMock.mockReturnValue({
        '/dashboard/assurance': { count: 3, description: '3 casos' },
      });

      renderSidebar();

      expect(header('Ventas y atención')).toBeInTheDocument();
      expect(header('Ventas y atención')).not.toHaveAccessibleName(/con pendientes/);
    });

    it('CA-14: el aside lleva borde `border-line` (§3.6) y ya no el transparente', () => {
      renderSidebar();

      const aside = screen.getByRole('complementary');
      expect(aside.className).toMatch(/(^|\s)border-r(\s|$)/);
      expect(aside.className).toMatch(/(^|\s)border-line(\s|$)/);
      expect(aside.className).not.toMatch(/border-transparent|border-gray-200/);
    });

    it('el chevron gira sin animar en motion-reduce y no hay animación de altura', () => {
      renderSidebar();

      const chevron = header('Campo').querySelector('svg');
      expect(chevron?.getAttribute('class')).toMatch(/motion-reduce:transition-none/);
      document
        .querySelectorAll('ul[id^="sidebar-group-"]')
        .forEach((list) => expect(list.className).not.toMatch(/transition/));
    });

    it('con la preferencia guardada corrupta usa el estado inicial sin fallar', () => {
      localStorage.setItem(GROUPS_KEY, '{no es json');
      usePathnameMock.mockReturnValue('/dashboard/network/routers');

      renderSidebar();

      expect(header('Red')).toHaveAttribute('aria-expanded', 'true');
      expect(header('Campo')).toHaveAttribute('aria-expanded', 'false');
    });
  });

  describe('gating por permisos efectivos (spec MOD00 §1)', () => {
    it('CA-NAV-01: sin crm.subscribers.list el ítem Suscriptores no existe en el DOM', () => {
      mockPermissionsReady(
        ALL_NAV_PERMISSIONS.filter((key) => key !== AccessPermissionKey.CRM_SUBSCRIBERS_LIST),
      );

      renderSidebar();

      expect(screen.queryByRole('link', { name: 'Suscriptores' })).not.toBeInTheDocument();
      expect(screen.queryByText('Suscriptores')).not.toBeInTheDocument();
    });

    it.each([UserRole.ADMIN, UserRole.SUPPORT, UserRole.HR, UserRole.AUDITOR])(
      'Usuarios sale del permiso efectivo, no del rol (ADR-120 ola 7 D-9): %s con users.read lo ve y sin él no',
      (role) => {
        useAuthMock.mockReturnValue({ user: { role } });
        mockPermissionsReady([AccessPermissionKey.USERS_READ]);
        const { unmount } = renderSidebar();
        expect(screen.getByRole('link', { name: 'Usuarios' })).toHaveAttribute(
          'href',
          '/dashboard/users',
        );
        unmount();

        mockPermissionsReady([AccessPermissionKey.SETTINGS_READ]);
        renderSidebar();
        expect(screen.queryByRole('link', { name: 'Usuarios' })).not.toBeInTheDocument();
      },
    );

    it('CA-NAV-02: el permiso efectivo decide el ítem, no el rol (ADR-120 D6): el técnico con el listado lo ve y sin él no', () => {
      useAuthMock.mockReturnValue({ user: { role: UserRole.TECHNICIAN } });
      mockPermissionsReady([
        AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
        AccessPermissionKey.SETTINGS_READ,
      ]);

      const { unmount } = renderSidebar();

      expect(screen.getByRole('link', { name: 'Suscriptores' })).toHaveAttribute(
        'href',
        '/dashboard/crm/subscribers',
      );
      expect(screen.getByRole('link', { name: 'Configuración' })).toBeInTheDocument();
      unmount();

      // La ficha (`read`, `read_assigned`) no abre el módulo: el menú lleva al listado.
      mockPermissionsReady([
        AccessPermissionKey.CRM_SUBSCRIBERS_READ,
        AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED,
        AccessPermissionKey.SETTINGS_READ,
      ]);
      renderSidebar();

      expect(screen.queryByRole('link', { name: 'Suscriptores' })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Configuración' })).toBeInTheDocument();
    });

    it.each(Object.values(UserRole))(
      'Suscriptores con crm.subscribers.list para %s: visible, sin techo de rol',
      (role) => {
        useAuthMock.mockReturnValue({ user: { role } });
        mockPermissionsReady([AccessPermissionKey.CRM_SUBSCRIBERS_LIST]);

        renderSidebar();

        expect(screen.getByRole('link', { name: 'Suscriptores' })).toHaveAttribute(
          'href',
          '/dashboard/crm/subscribers',
        );
      },
    );

    it.each([
      [AccessPermissionKey.BILLING_INVOICES_READ, 'Facturas', 'Pagos'],
      [AccessPermissionKey.BILLING_PAYMENTS_READ, 'Pagos', 'Facturas'],
    ])('muestra solo la ruta de facturación autorizada por %s', (permission, allowed, denied) => {
      mockPermissionsReady([permission]);
      renderSidebar();

      const nav = screen.getByRole('navigation', { name: 'Menú principal' });
      expect(within(nav).getByRole('link', { name: allowed })).toBeInTheDocument();
      expect(within(nav).queryByRole('link', { name: denied })).not.toBeInTheDocument();
    });

    it('CA-NAV-03: en carga cada slot gateado muestra un skeleton no focoable e Inicio es clicable', () => {
      mockPermissionsStatus('loading');

      renderSidebar();

      // Inicio (sin gate) visible desde el primer render
      const home = screen.getByRole('link', { name: 'Inicio' });
      expect(home).toHaveAttribute('href', '/dashboard');

      // Ningún ítem gateado real interactivo durante la carga
      expect(screen.queryByRole('link', { name: 'Suscriptores' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Mesa de ayuda' })).not.toBeInTheDocument();

      // Skeletons con forma de ítem: un li aria-hidden por slot gateado (incluye ambos accesos de Facturación)
      const nav = screen.getByRole('navigation', { name: 'Menú principal' });
      const skeletonRows = nav.querySelectorAll('li[aria-hidden="true"]');
      // Usuarios ya no tiene techo de rol (ADR-120 ola 7): deja esqueleto como el resto.
      // Red ya no tiene techo de rol (ADR-120 ola 2): sus cuatro ítems dejan esqueleto como el resto.
      expect(skeletonRows).toHaveLength(17);
      const focusablePlaceholders = Array.from(skeletonRows).filter(
        (element) => element.querySelector('a, button, [tabindex]:not([tabindex="-1"])') !== null,
      );
      expect(focusablePlaceholders).toHaveLength(0);

      // Anuncio sr-only y aria-busy del contenedor del menú
      expect(screen.getByText('Cargando navegación')).toHaveAttribute('role', 'status');
      expect(nav.querySelector('[aria-busy="true"]')).not.toBeNull();
    });

    it('CA-NAV-04: con datos ya resueltos ningún ítem visible se oculta después (sin flash)', () => {
      mockPermissionsReady([AccessPermissionKey.SETTINGS_READ]);

      renderSidebar();

      // Resuelto: los ítems con permiso están y los que no, no existen;
      // no hay estado intermedio con ítems reales que luego desaparecen.
      expect(screen.getByRole('link', { name: 'Configuración' })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Suscriptores' })).not.toBeInTheDocument();
      expect(screen.queryByText('Cargando navegación')).not.toBeInTheDocument();
    });

    it('CA-NAV-05: sin conjunto confirmado el menú queda en Inicio con aviso y Reintentar', () => {
      const retry = jest.fn();
      usePermissionsMock.mockReturnValue({
        status: 'degraded',
        effectivePermissions: new Set(),
        hasPermission: () => false,
        hasAnyPermission: () => false,
        retry,
      });

      renderSidebar();

      const nav = screen.getByRole('navigation', { name: 'Menú principal' });
      expect(within(nav).getByRole('link', { name: 'Inicio' })).toBeInTheDocument();
      // Ningún enlace que pueda dar 403: solo Inicio.
      expect(within(nav).getAllByRole('link')).toHaveLength(1);
      expect(within(nav).queryByRole('link', { name: 'Mesa de ayuda' })).not.toBeInTheDocument();
      expect(within(nav).getByText('No pudimos cargar tu menú completo.')).toBeInTheDocument();
      expect(nav.querySelector('[aria-busy="true"]')).toBeNull();

      fireEvent.click(within(nav).getByRole('button', { name: /Reintentar/ }));
      expect(retry).toHaveBeenCalledTimes(1);
    });

    it('CA-NAV-05: con permisos cargando por primera vez no hay aviso ni menú completo', () => {
      mockPermissionsStatus('loading');

      renderSidebar();

      expect(screen.queryByText('No pudimos cargar tu menú completo.')).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Mesa de ayuda' })).not.toBeInTheDocument();
    });

    it('F-07: degradado con permisos confirmados antes decide por ese conjunto, no por el menú completo', () => {
      mockPermissionsStatus('degraded', [
        AccessPermissionKey.ASSURANCE_TICKETS_READ,
        AccessPermissionKey.INVENTORY_STOCK_READ,
      ]);

      renderSidebar();

      expect(screen.getByRole('link', { name: 'Mesa de ayuda' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Inventario' })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Configuración' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Usuarios' })).not.toBeInTheDocument();
      expect(screen.queryByText(/No pudimos/i)).not.toBeInTheDocument();
    });

    it('CA-NAV-06: no-ADMIN con set vacío en ready cae a filtrado estático (tripwire)', () => {
      useAuthMock.mockReturnValue({ user: { role: UserRole.SUPPORT } });
      mockPermissionsStatus('ready', []);

      renderSidebar();

      expect(screen.getByRole('link', { name: 'Inicio' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Mesa de ayuda' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Configuración' })).toBeInTheDocument();
    });

    it('CA-NAV-09: un grupo sin ítems visibles no renderiza su encabezado', () => {
      mockPermissionsReady(
        ALL_NAV_PERMISSIONS.filter(
          (key) =>
            key !== AccessPermissionKey.SETTINGS_READ &&
            key !== AccessPermissionKey.USERS_READ &&
            key !== AccessPermissionKey.COMMERCIAL_CATALOG_READ,
        ),
      );

      renderSidebar();

      expect(screen.getByText('Ventas y atención')).toBeInTheDocument();
      expect(screen.queryByText('Administración')).not.toBeInTheDocument();
    });
  });

  describe('pie de versión', () => {
    it('enlaza a novedades con la versión y un nombre accesible completo', () => {
      renderSidebar();

      const link = screen.getByRole('link', {
        name: `iWana neXt versión ${APP_VERSION}, ver novedades`,
      });
      expect(link).toHaveAttribute('href', '/dashboard/novedades');
      expect(link).toHaveTextContent(`iWana neXt v${APP_VERSION}`);
      expect(link.className).toMatch(/min-h-11/);
    });

    it('contraído conserva el enlace y oculta el prefijo de marca', () => {
      renderSidebar({ collapsed: true });

      const link = screen.getByRole('link', { name: /ver novedades/ });
      expect(link.querySelector('span')?.className).toMatch(/lg:in-data-\[nav=collapsed\]:hidden/);
      expect(link).toHaveTextContent(`v${APP_VERSION}`);
    });
  });
});
