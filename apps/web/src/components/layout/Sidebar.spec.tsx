import '@testing-library/jest-dom';
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { APP_VERSION, PlatformRole } from '@iwana/shared';
import { TooltipProvider } from '@iwana/ui';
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
  const setMobileOpen = jest.fn();
  render(
    <TooltipProvider>
      <Sidebar mobileOpen={false} setMobileOpen={setMobileOpen} {...overrides} />
    </TooltipProvider>,
  );
  return { setMobileOpen };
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

  it('§3.6 y §3.37: el aside es un SidebarNav con la etiqueta «Plataforma» y la marca de la consola', () => {
    renderSidebar();

    const aside = screen.getByRole('complementary', { name: PLATFORM_UI_COPY.shell.navLandmark });
    expect(aside).toHaveAttribute('id', 'sidebar');
    // Fill blanco es la receta (§3.6); no reabrir navy ni translucidez.
    expect(aside).toHaveClass('bg-white');
    expect(aside.className).not.toMatch(/backdrop-blur|bg-white\/95|bg-iwana-primary/);
    // «Plataforma» es también el rótulo de hoy de Ajustes (riesgo 233): la etiqueta es la que no está en el menú.
    const badge = within(aside)
      .getAllByText('Plataforma')
      .find((element) => element.closest('nav') === null);
    expect(badge?.className).toMatch(/bg-iwana-primary-100/);
    const brand = within(aside).getByRole('link', { name: /iWana neXt/ });
    expect(brand).toHaveAttribute('href', '/dashboard');
    expect(within(aside).queryByText(PLATFORM_UI_COPY.shell.workspace)).not.toBeInTheDocument();
  });

  it('marca con aria-current solo la ruta activa, con el rótulo de hoy', () => {
    renderSidebar();

    const nav = screen.getByRole('navigation', { name: PLATFORM_UI_COPY.shell.menuLandmark });
    const current = within(nav)
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page');
    expect(current.map((link) => link.textContent?.trim())).toEqual([
      PLATFORM_UI_COPY.navigation.home,
    ]);
  });

  it('con el cajón abierto lo cierra con su botón de cierre', () => {
    // Bajo `lg` el cajón es el diálogo; el jsdom sin matchMedia no cruza el ancho, así que se
    // comprueba el contrato del botón de cierre del primitive.
    const { setMobileOpen } = renderSidebar({ mobileOpen: true });

    const close = screen.getByRole('button', { name: 'Cerrar menú de navegación' });
    fireEvent.click(close);
    expect(setMobileOpen).toHaveBeenCalledWith(false);
  });

  it('muestra el pie de versión como texto, sin enlace', () => {
    renderSidebar();
    const footer = screen.getByText(`v${APP_VERSION}`, { exact: false });
    expect(footer).toHaveTextContent(`iWana neXt v${APP_VERSION}`);
    expect(within(footer).queryByRole('link')).not.toBeInTheDocument();
  });

  it('contraído deja solo `v{versión}` a la vista: el prefijo pasa a sr-only con data-nav, sin ocultarlo al lector', () => {
    renderSidebar();
    const footer = screen.getByText(`v${APP_VERSION}`, { exact: false });
    const prefix = footer.querySelector('span')?.className ?? '';
    expect(prefix).toMatch(/in-data-\[nav=collapsed\]:sr-only/);
    expect(prefix).not.toMatch(/hidden/);
  });
});
