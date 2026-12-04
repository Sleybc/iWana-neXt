import React from 'react';
import { act, render as renderComponent, screen, waitFor } from '@testing-library/react';
import { TooltipProvider } from '@iwana/ui';
import type { ReactElement } from 'react';
import userEvent from '@testing-library/user-event';
import { AccessPermissionKey } from '@iwana/shared';
import { TopHeader } from './TopHeader';

const render = (element: ReactElement) => renderComponent(element, { wrapper: TooltipProvider });

jest.mock('@/components/search/GlobalSearch', () => ({
  GlobalSearch: ({
    variant = 'popover',
    onNavigate,
  }: {
    variant?: 'popover' | 'sheet';
    onNavigate?: () => void;
  }) => (
    <div data-testid="global-search" data-variant={variant}>
      <input role="combobox" aria-label="Buscar en el portal" />
      <button type="button" onClick={onNavigate}>
        Abrir resultado
      </button>
    </div>
  ),
}));

/** Simula `matchMedia` con un único corte (1024 px) que se puede cruzar en la prueba. */
function mockViewport(isDesktop: boolean) {
  const listeners = new Set<() => void>();
  const mediaQuery = {
    matches: isDesktop,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: jest.fn().mockReturnValue(mediaQuery),
  });

  return {
    setDesktop: (value: boolean) => {
      mediaQuery.matches = value;
      act(() => listeners.forEach((listener) => listener()));
    },
  };
}

// Contexto estable por conjunto de permisos: un objeto nuevo por render relanzaría efectos.
const mockSearchPermissions = {
  current: new Set<string>([AccessPermissionKey.PORTAL_SEARCH_USE]),
  status: 'ready' as 'loading' | 'ready' | 'degraded',
};
const mockPermissionContexts = new WeakMap<Set<string>, Map<string, unknown>>();
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => {
    const permissions = mockSearchPermissions.current;
    const key = `${mockSearchPermissions.status}`;
    const contexts = mockPermissionContexts.get(permissions) ?? new Map<string, unknown>();
    mockPermissionContexts.set(permissions, contexts);
    if (!contexts.has(key)) {
      contexts.set(key, {
        status: mockSearchPermissions.status,
        hasPermission: (permission: string) => permissions.has(permission),
      });
    }
    return contexts.get(key);
  },
}));

jest.mock('./DropdownUser', () => ({
  DropdownUser: () => <div data-testid="dropdown-user" />,
}));

jest.mock('./ThemeToggle', () => ({
  ThemeToggle: () => <div data-testid="theme-toggle" />,
}));

jest.mock('./NotificationBell', () => ({
  NotificationBell: () => <div data-testid="notification-bell" />,
}));

describe('TopHeader', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSearchPermissions.current = new Set([AccessPermissionKey.PORTAL_SEARCH_USE]);
    mockSearchPermissions.status = 'ready';
  });

  describe('visibilidad de la búsqueda global (ADR-120 ola 8, D-8)', () => {
    afterEach(() => {
      Reflect.deleteProperty(window, 'matchMedia');
    });

    it.each([
      ['escritorio', true],
      ['móvil', false],
    ])('sin `portal.search.use` no ofrece búsqueda en %s', (_label, isDesktop) => {
      mockSearchPermissions.current = new Set();
      mockViewport(isDesktop);
      render(
        <TopHeader
          desktopCollapsed={false}
          setDesktopCollapsed={jest.fn()}
          mobileOpen={false}
          setMobileOpen={jest.fn()}
        />,
      );

      expect(screen.queryByTestId('global-search')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Buscar' })).not.toBeInTheDocument();
    });

    it('mientras los permisos cargan muestra el marcador del campo y no la búsqueda', () => {
      mockSearchPermissions.current = new Set();
      mockSearchPermissions.status = 'loading';
      mockViewport(true);
      render(
        <TopHeader
          desktopCollapsed={false}
          setDesktopCollapsed={jest.fn()}
          mobileOpen={false}
          setMobileOpen={jest.fn()}
        />,
      );

      expect(screen.getByTestId('search-field-fallback')).toBeInTheDocument();
      expect(screen.queryByTestId('global-search')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Buscar' })).not.toBeInTheDocument();
    });

    it('en modo degradado, sin la clave confirmada, no ofrece búsqueda ni marcador', () => {
      mockSearchPermissions.current = new Set();
      mockSearchPermissions.status = 'degraded';
      mockViewport(true);
      render(
        <TopHeader
          desktopCollapsed={false}
          setDesktopCollapsed={jest.fn()}
          mobileOpen={false}
          setMobileOpen={jest.fn()}
        />,
      );

      expect(screen.queryByTestId('global-search')).not.toBeInTheDocument();
      expect(screen.queryByTestId('search-field-fallback')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Buscar' })).not.toBeInTheDocument();
    });

    it('con `portal.search.use` ofrece la búsqueda de escritorio', () => {
      mockViewport(true);
      render(
        <TopHeader
          desktopCollapsed={false}
          setDesktopCollapsed={jest.fn()}
          mobileOpen={false}
          setMobileOpen={jest.fn()}
        />,
      );

      expect(screen.getByTestId('global-search')).toBeInTheDocument();
    });
  });

  it('expone targets táctiles ≥ 44 px en hamburger, home mobile y buscar', () => {
    render(
      <TopHeader
        desktopCollapsed={false}
        setDesktopCollapsed={jest.fn()}
        mobileOpen={false}
        setMobileOpen={jest.fn()}
      />,
    );

    const openMenu = screen.getByRole('button', { name: 'Abrir menú' });
    expect(openMenu.className).toMatch(/h-11/);
    expect(openMenu.className).toMatch(/w-14/);

    const home = screen.getByRole('link', { name: 'Ir al inicio' });
    expect(home.className).toMatch(/min-h-11/);
    expect(home.className).toMatch(/min-w-11/);

    const searchTrigger = screen.getByRole('button', { name: 'Buscar' });
    expect(searchTrigger.className).toMatch(/h-11|min-h-11/);
  });

  describe('hoja de búsqueda móvil (ShellSearchSheet)', () => {
    const renderHeader = () =>
      render(
        <TopHeader
          desktopCollapsed={false}
          setDesktopCollapsed={jest.fn()}
          mobileOpen={false}
          setMobileOpen={jest.fn()}
        />,
      );

    afterEach(() => {
      Reflect.deleteProperty(window, 'matchMedia');
    });

    it('en escritorio hay una sola instancia de búsqueda en el encabezado y ninguna hoja', () => {
      mockViewport(true);
      renderHeader();

      expect(screen.getAllByTestId('global-search')).toHaveLength(1);
      expect(screen.getByTestId('global-search')).toHaveAttribute('data-variant', 'popover');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('Búsqueda CA-10: bajo 1024 px abre una hoja modal con foco en el campo y una sola instancia', async () => {
      const user = userEvent.setup();
      mockViewport(false);
      renderHeader();
      expect(screen.queryByTestId('global-search')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Buscar' }));

      const dialog = screen.getByRole('dialog', { name: 'Buscar' });
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      expect(screen.getByRole('button', { name: 'Cerrar búsqueda' }).className).toMatch(/h-11/);
      expect(screen.getAllByTestId('global-search')).toHaveLength(1);
      expect(screen.getByTestId('global-search')).toHaveAttribute('data-variant', 'sheet');
      await waitFor(() => expect(screen.getByRole('combobox')).toHaveFocus());
    });

    it('Búsqueda CA-10: Tab y Shift+Tab no salen de la hoja', async () => {
      const user = userEvent.setup();
      mockViewport(false);
      renderHeader();
      await user.click(screen.getByRole('button', { name: 'Buscar' }));
      await waitFor(() => expect(screen.getByRole('combobox')).toHaveFocus());

      screen.getByRole('button', { name: 'Abrir resultado' }).focus();
      await user.tab();
      expect(screen.getByRole('button', { name: 'Cerrar búsqueda' })).toHaveFocus();

      await user.tab({ shift: true });
      expect(screen.getByRole('button', { name: 'Abrir resultado' })).toHaveFocus();
    });

    it('Búsqueda CA-10: Esc cierra la hoja y el foco vuelve al botón Buscar', async () => {
      const user = userEvent.setup();
      mockViewport(false);
      renderHeader();
      const trigger = screen.getByRole('button', { name: 'Buscar' });
      await user.click(trigger);
      await waitFor(() => expect(screen.getByRole('combobox')).toHaveFocus());

      await user.keyboard('{Escape}');

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });

    it('Búsqueda CA-10: al llegar a 1024 px la hoja se cierra y queda el campo del encabezado', async () => {
      const user = userEvent.setup();
      const viewport = mockViewport(false);
      renderHeader();
      await user.click(screen.getByRole('button', { name: 'Buscar' }));
      expect(screen.getByRole('dialog')).toBeInTheDocument();

      viewport.setDesktop(true);

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getAllByTestId('global-search')).toHaveLength(1);
      expect(screen.getByTestId('global-search')).toHaveAttribute('data-variant', 'popover');
    });

    it('abrir un resultado cierra la hoja', async () => {
      const user = userEvent.setup();
      mockViewport(false);
      renderHeader();
      await user.click(screen.getByRole('button', { name: 'Buscar' }));

      await user.click(screen.getByRole('button', { name: 'Abrir resultado' }));

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('Ctrl+K abre la hoja cuando el campo del encabezado no se ve', async () => {
      mockViewport(false);
      renderHeader();

      act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
      });

      expect(await screen.findByRole('dialog', { name: 'Buscar' })).toBeInTheDocument();
    });

    it('el botón Buscar declara la hoja que controla', async () => {
      const user = userEvent.setup();
      mockViewport(false);
      renderHeader();
      const trigger = screen.getByRole('button', { name: 'Buscar' });
      expect(trigger).toHaveAttribute('aria-expanded', 'false');

      await user.click(trigger);

      expect(trigger).toHaveAttribute('aria-expanded', 'true');
      expect(trigger).toHaveAttribute('aria-controls', 'shell-search-sheet');
    });
  });

  it('al cerrar el menú móvil el disparador hamburger recupera el foco', async () => {
    const setMobileOpen = jest.fn();
    const { rerender } = render(
      <TopHeader
        desktopCollapsed={false}
        setDesktopCollapsed={jest.fn()}
        mobileOpen={false}
        setMobileOpen={setMobileOpen}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'Abrir menú' });
    act(() => trigger.focus());
    expect(trigger).toHaveFocus();

    rerender(
      <TopHeader
        desktopCollapsed={false}
        setDesktopCollapsed={jest.fn()}
        mobileOpen
        setMobileOpen={setMobileOpen}
      />,
    );

    rerender(
      <TopHeader
        desktopCollapsed={false}
        setDesktopCollapsed={jest.fn()}
        mobileOpen={false}
        setMobileOpen={setMobileOpen}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Abrir menú' })).toHaveFocus();
    });
  });

  it('no usa hex de marca en el encabezado', () => {
    const { container } = render(
      <TopHeader
        desktopCollapsed={false}
        setDesktopCollapsed={jest.fn()}
        mobileOpen={false}
        setMobileOpen={jest.fn()}
      />,
    );

    expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}/);
    expect(container.innerHTML).toMatch(/z-\(--z-sticky\)/);
  });

  it('con un drawer modal abierto el header sigue en z-sticky bajo el velo y queda inerte', () => {
    const { container } = render(
      <TopHeader
        desktopCollapsed={false}
        setDesktopCollapsed={jest.fn()}
        mobileOpen={false}
        setMobileOpen={jest.fn()}
        modalDrawerOpen
      />,
    );

    const header = container.querySelector('header');
    expect(header).toHaveAttribute('inert');
    expect(header).toHaveAttribute('aria-hidden', 'true');
    expect(header?.className).toMatch(/z-\(--z-sticky\)/);
    expect(header?.className).not.toMatch(/z-\(--z-shell-panel\)/);
  });
});
