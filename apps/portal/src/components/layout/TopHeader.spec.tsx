import React from 'react';
import { render as renderComponent, screen } from '@testing-library/react';
import { TooltipProvider } from '@iwana/ui';
import type { ReactElement } from 'react';
import userEvent from '@testing-library/user-event';
import { AccessPermissionKey } from '@iwana/shared';
import { TopHeader } from './TopHeader';

const render = (element: ReactElement) => renderComponent(element, { wrapper: TooltipProvider });

// §3.38: el cableado entre capas vive en TopHeader; los campos reales se prueban en sus propias specs.
jest.mock('@/components/search/GlobalSearch', () => ({
  GlobalSearch: ({
    open,
    onOpenChange,
    onSheetOpenChange,
  }: {
    open: boolean;
    onOpenChange: (next: boolean) => void;
    onSheetOpenChange: (next: boolean) => void;
  }) => (
    <div data-testid="global-search" data-open={String(open)}>
      <button type="button" onClick={() => onOpenChange(!open)}>
        Alternar búsqueda
      </button>
      <button type="button" onClick={() => onSheetOpenChange(true)}>
        Abrir hoja
      </button>
    </div>
  ),
}));

jest.mock('./NotificationBell', () => ({
  NotificationBell: ({
    open,
    onOpenChange,
  }: {
    open: boolean;
    onOpenChange: (next: boolean) => void;
  }) => (
    <div data-testid="notification-bell" data-open={String(open)}>
      <button type="button" onClick={() => onOpenChange(!open)}>
        Alternar campana
      </button>
    </div>
  ),
}));

jest.mock('./DropdownUser', () => ({
  DropdownUser: () => <div data-testid="dropdown-user" />,
}));

jest.mock('./ThemeToggle', () => ({
  ThemeToggle: () => <div data-testid="theme-toggle" />,
}));

// Contexto estable por conjunto de permisos: un objeto nuevo por render relanzaría efectos.
const mockSearchPermissions = {
  current: new Set<string>([AccessPermissionKey.PORTAL_SEARCH_USE]),
};
const mockPermissionsStatus = { current: 'ready' };
const mockContexts = new WeakMap<Set<string>, unknown>();
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => {
    const permissions = mockSearchPermissions.current;
    const key = `${mockPermissionsStatus.current}`;
    const cache = mockContexts.get(permissions) as Record<string, unknown> | undefined;
    if (!cache?.[key]) {
      mockContexts.set(permissions, {
        ...cache,
        [key]: {
          status: key,
          hasPermission: (permission: string) => permissions.has(permission),
        },
      });
    }
    return (mockContexts.get(permissions) as Record<string, unknown>)[key];
  },
}));

const renderHeader = (props: Partial<React.ComponentProps<typeof TopHeader>> = {}) =>
  render(<TopHeader mobileOpen={false} setMobileOpen={jest.fn()} {...props} />);

describe('TopHeader', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSearchPermissions.current = new Set([AccessPermissionKey.PORTAL_SEARCH_USE]);
    mockPermissionsStatus.current = 'ready';
  });

  it('con `portal.search.use` ofrece la búsqueda; sin ella no hay búsqueda (ADR-120 ola 8, D-8)', () => {
    const { unmount } = renderHeader();
    expect(screen.getByTestId('global-search')).toBeInTheDocument();
    unmount();

    mockSearchPermissions.current = new Set();
    renderHeader();
    expect(screen.queryByTestId('global-search')).not.toBeInTheDocument();
  });

  it('mientras los permisos cargan reserva el campo (h-10, max-w-lg) y no monta la búsqueda', () => {
    mockSearchPermissions.current = new Set();
    mockPermissionsStatus.current = 'loading';
    renderHeader();

    const fallback = screen.getByTestId('search-field-fallback');
    expect(fallback).toHaveClass('max-w-lg', 'lg:block');
    expect(fallback.firstElementChild).toHaveClass('h-10');
    expect(screen.queryByTestId('global-search')).not.toBeInTheDocument();
  });

  it('en modo degradado, sin la clave confirmada, no ofrece búsqueda ni marcador', () => {
    mockSearchPermissions.current = new Set();
    mockPermissionsStatus.current = 'degraded';
    renderHeader();

    expect(screen.queryByTestId('global-search')).not.toBeInTheDocument();
    expect(screen.queryByTestId('search-field-fallback')).not.toBeInTheDocument();
  });

  it('§3.7: el menú del cajón y las ranuras de acciones salen de ShellHeader', async () => {
    const user = userEvent.setup();
    const setMobileOpen = jest.fn();
    renderHeader({ setMobileOpen });

    await user.click(screen.getByRole('button', { name: 'Abrir menú de navegación' }));

    expect(setMobileOpen).toHaveBeenCalledWith(true);
    expect(screen.getByRole('button', { name: /menú lateral/ })).toBeInTheDocument();
    expect(screen.getByTestId('theme-toggle')).toBeInTheDocument();
    expect(screen.getByTestId('notification-bell')).toBeInTheDocument();
    expect(screen.getByTestId('dropdown-user')).toBeInTheDocument();
  });

  it('§3.38: abrir la campana cierra la búsqueda y al revés', async () => {
    const user = userEvent.setup();
    renderHeader();
    const search = screen.getByTestId('global-search');
    const bell = screen.getByTestId('notification-bell');

    await user.click(screen.getByRole('button', { name: 'Alternar búsqueda' }));
    expect(search).toHaveAttribute('data-open', 'true');

    await user.click(screen.getByRole('button', { name: 'Alternar campana' }));
    expect(bell).toHaveAttribute('data-open', 'true');
    expect(search).toHaveAttribute('data-open', 'false');

    await user.click(screen.getByRole('button', { name: 'Alternar búsqueda' }));
    expect(search).toHaveAttribute('data-open', 'true');
    expect(bell).toHaveAttribute('data-open', 'false');
  });

  it('§3.38: con la hoja de búsqueda abierta la cabecera sube a --z-shell-raised', async () => {
    const user = userEvent.setup();
    const { container } = renderHeader();
    const header = container.querySelector('header');
    expect(header?.className).toMatch(/z-\(--z-sticky\)/);

    await user.click(screen.getByRole('button', { name: 'Abrir hoja' }));

    expect(header?.className).toMatch(/z-\(--z-shell-raised\)/);
    expect(header?.className).not.toMatch(/z-\(--z-sticky\)/);
  });

  it('no usa hex de marca en el encabezado', () => {
    const { container } = renderHeader();

    expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}/);
  });

  it('con un drawer modal abierto el header queda inerte y aria-hidden', () => {
    const { container } = renderHeader({ modalDrawerOpen: true });

    const header = container.querySelector('header');
    expect(header).toHaveAttribute('inert');
    expect(header).toHaveAttribute('aria-hidden', 'true');
    expect(header?.className).toMatch(/z-\(--z-sticky\)/);
  });
});
