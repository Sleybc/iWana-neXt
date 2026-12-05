import '@testing-library/jest-dom';
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { APP_VERSION, PlatformRole } from '@iwana/shared';
import { interactiveFocusClassName, TooltipProvider } from '@iwana/ui';
import { Sidebar } from './Sidebar';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';

const mockUseAuth = jest.fn();
jest.mock('@/components/auth/AuthProvider', () => ({ useAuth: () => mockUseAuth() }));

jest.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    children,
    href,
    ...props
  }: {
    children?: React.ReactNode;
    href: string;
  } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

jest.mock('@/components/branding/PlatformBrandingProvider', () => ({
  usePlatformBrandingAssets: () => ({
    branding: { productName: 'iWana neXt' },
    logoUrl: '/brand/iwiso6.png',
    isLoading: false,
    refresh: jest.fn(),
  }),
}));

const NAV_DESTINATIONS = [
  { href: '/dashboard', label: PLATFORM_UI_COPY.navigation.home },
  { href: '/tenants', label: PLATFORM_UI_COPY.navigation.tenants },
  { href: '/platform-users', label: PLATFORM_UI_COPY.navigation.users },
  { href: '/audit-logs', label: PLATFORM_UI_COPY.navigation.audit },
  { href: '/settings', label: PLATFORM_UI_COPY.navigation.settings },
] as const;

function renderSidebar(overrides?: Partial<React.ComponentProps<typeof Sidebar>>) {
  const setDesktopCollapsed = jest.fn();
  const setMobileOpen = jest.fn();
  render(
    <TooltipProvider>
      <Sidebar
        desktopCollapsed={false}
        setDesktopCollapsed={setDesktopCollapsed}
        mobileOpen
        setMobileOpen={setMobileOpen}
        {...overrides}
      />
    </TooltipProvider>,
  );
  return { setDesktopCollapsed, setMobileOpen };
}

describe('PLATFORM_UI_COPY.shell', () => {
  it('congela copy de nav/shell sin Gobierno ni grupos', () => {
    expect(PLATFORM_UI_COPY.shell.workspaceSubtitle).toBe('Consola de plataforma.');
    expect(PLATFORM_UI_COPY.shell.openMenu).toBe('Abrir menú');
    expect(PLATFORM_UI_COPY.shell.closeMenu).toBe('Cerrar menú');
    expect(PLATFORM_UI_COPY.shell.navLandmark).toBe('Navegación principal');
    expect(PLATFORM_UI_COPY.shell.menuLandmark).toBe('Menú principal');
    expect(PLATFORM_UI_COPY).not.toHaveProperty('navigationGroups');
    expect(JSON.stringify(PLATFORM_UI_COPY.shell)).not.toMatch(/[Gg]obierno/);
    expect(JSON.stringify(PLATFORM_UI_COPY.navigation)).not.toMatch(/[Gg]obierno/);
  });
});

describe('Sidebar (CA-NAV)', () => {
  beforeEach(() => mockUseAuth.mockReturnValue({ user: { role: PlatformRole.IWANA_SUPPORT } }));

  it('renderiza una lista plana de cinco destinos en orden canónico', () => {
    renderSidebar();

    const nav = screen.getByRole('navigation', { name: PLATFORM_UI_COPY.shell.menuLandmark });
    const links = within(nav).getAllByRole('link');
    expect(links).toHaveLength(5);
    expect(links.map((link) => [link.getAttribute('href'), link.textContent?.trim()])).toEqual(
      NAV_DESTINATIONS.map((item) => [item.href, item.label]),
    );
    expect(nav.querySelectorAll('ul')).toHaveLength(1);
    expect(nav.querySelector('hr')).toBeNull();
    expect(screen.queryByText(/operaci[oó]n/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/gobierno/i)).not.toBeInTheDocument();
  });

  it('muestra Usuarios de empresa al administrador de plataforma, después de Usuarios internos', () => {
    mockUseAuth.mockReturnValue({ user: { role: PlatformRole.SYSTEM_ADMIN } });
    renderSidebar();

    const links = within(screen.getByRole('navigation')).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/dashboard',
      '/tenants',
      '/platform-users',
      '/users',
      '/audit-logs',
      '/settings',
    ]);
    expect(screen.getByRole('link', { name: 'Usuarios de empresa' })).toHaveAttribute(
      'href',
      '/users',
    );
  });

  it('oculta Usuarios de empresa mientras la sesión se resuelve', () => {
    mockUseAuth.mockReturnValue({ user: null });
    renderSidebar();

    expect(screen.queryByRole('link', { name: 'Usuarios de empresa' })).not.toBeInTheDocument();
  });

  it('usa landmarks y cierre desde el catálogo, con aria-current en la ruta activa', () => {
    renderSidebar();

    const aside = screen.getByRole('complementary', { name: PLATFORM_UI_COPY.shell.navLandmark });
    expect(aside).toHaveClass('bg-white');
    expect(aside.className).toContain('z-(--z-shell-panel)');
    expect(aside.className).toContain('dark:bg-dark-surface-2');
    // BLOQUEO-3 / navy Superado: fill blanco es la receta; no reabrir bg-iwana-primary.
    expect(aside.className).not.toMatch(/backdrop-blur|bg-white\/95|bg-iwana-primary/);

    expect(screen.getByRole('button', { name: PLATFORM_UI_COPY.shell.closeMenu })).toHaveClass(
      'h-11',
      'w-11',
    );

    const home = within(screen.getByRole('navigation')).getByRole('link', {
      name: PLATFORM_UI_COPY.navigation.home,
    });
    expect(home).toHaveAttribute('aria-current', 'page');
    expect(home.className).toMatch(/min-h-11/);
    expect(home.className).toContain(interactiveFocusClassName);
    expect(home.querySelector('[aria-hidden="true"]')?.className).toMatch(
      /h-6 w-1.*rounded-r-full.*bg-iwana-secondary/,
    );

    const brandExpanded = within(aside).getByRole('link', { name: /iWana neXt/i });
    expect(brandExpanded.className).toMatch(/min-h-11/);
    expect(brandExpanded.className).toContain(interactiveFocusClassName);

    const brandCollapsed = within(aside).getByRole('link', {
      name: PLATFORM_UI_COPY.shell.goHome,
    });
    expect(brandCollapsed.className).toMatch(/min-h-11/);
    expect(brandCollapsed.className).toContain(interactiveFocusClassName);

    expect(
      screen.getByRole('button', { name: PLATFORM_UI_COPY.shell.closeMenu }).className,
    ).toContain(interactiveFocusClassName);
  });

  it('cierra el drawer mobile con Escape', () => {
    const { setMobileOpen } = renderSidebar({ mobileOpen: true });

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(setMobileOpen).toHaveBeenCalledWith(false);
  });

  it('muestra el aviso de iWana al enfocar el menú colapsado y lo cierra con Escape', async () => {
    renderSidebar({ desktopCollapsed: true, mobileOpen: false });

    const link = within(screen.getByRole('navigation')).getByRole('link', {
      name: PLATFORM_UI_COPY.navigation.home,
    });
    act(() => link.focus());
    expect(await screen.findByRole('tooltip')).toHaveTextContent(PLATFORM_UI_COPY.navigation.home);
    expect(link).not.toHaveAttribute('title');
    expect(link).not.toHaveAccessibleDescription();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(link).toHaveFocus();
  });

  it('usa el texto del enlace como etiqueta cuando el menú está expandido', () => {
    renderSidebar();
    const link = within(screen.getByRole('navigation')).getByRole('link', {
      name: PLATFORM_UI_COPY.navigation.home,
    });
    act(() => link.focus());
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(link).not.toHaveAttribute('title');
  });

  it('muestra el pie de versión como texto, sin enlace', () => {
    renderSidebar();
    const footer = screen.getByText(`v${APP_VERSION}`, { exact: false });
    expect(footer).toHaveTextContent(`iWana neXt v${APP_VERSION}`);
    expect(within(footer).queryByRole('link')).not.toBeInTheDocument();
  });

  it('colapsado deja el prefijo solo para lectores de pantalla', () => {
    renderSidebar({ desktopCollapsed: true });
    const footer = screen.getByText(`v${APP_VERSION}`, { exact: false });
    expect(footer).toHaveTextContent(`iWana neXt v${APP_VERSION}`);
    expect(footer.querySelector('span')?.className).toMatch(/lg:sr-only/);
  });
});
