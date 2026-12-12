import '@testing-library/jest-dom';
import React from 'react';
import { render as renderComponent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@iwana/ui';
import { TopHeader } from './TopHeader';

const render = (element: React.ReactElement) =>
  renderComponent(element, { wrapper: TooltipProvider });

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

jest.mock('@iwana/ui', () => ({
  ...jest.requireActual<typeof import('@iwana/ui')>('@iwana/ui'),
  ThemeToggle: () => <div data-testid="theme-toggle" />,
}));

jest.mock('./DropdownUser', () => ({
  DropdownUser: () => <div data-testid="dropdown-user" />,
}));

const renderHeader = (props: Partial<React.ComponentProps<typeof TopHeader>> = {}) =>
  render(<TopHeader mobileOpen={false} setMobileOpen={jest.fn()} {...props} />);

describe('TopHeader de la consola', () => {
  it('§3.7: monta una sola búsqueda y el menú del cajón y las acciones salen de ShellHeader', async () => {
    const user = userEvent.setup();
    const setMobileOpen = jest.fn();
    renderHeader({ setMobileOpen });

    await user.click(screen.getByRole('button', { name: 'Abrir menú de navegación' }));

    expect(setMobileOpen).toHaveBeenCalledWith(true);
    expect(screen.getAllByTestId('global-search')).toHaveLength(1);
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

  it('no usa hex de marca ni la sombra literal en la cabecera', () => {
    const { container } = renderHeader();

    expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}/);
    expect(container.innerHTML).not.toMatch(/rounded-\[28px\]|shadow-\[/);
  });
});
