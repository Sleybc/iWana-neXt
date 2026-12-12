import '@testing-library/jest-dom';
import { act, render as renderComponent, screen, waitFor, within } from '@testing-library/react';
import { TooltipProvider } from '@iwana/ui';
import type { ReactElement } from 'react';
import userEvent from '@testing-library/user-event';
import { AccessPermissionKey } from '@iwana/shared';
import { TopHeader } from './TopHeader';

const render = (element: ReactElement) => renderComponent(element, { wrapper: TooltipProvider });

// Aquí NO se mockea GlobalSearch: la hoja móvil se prueba con el combobox real.
jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { push: jest.fn() });
  })(),
  usePathname: () => '/dashboard',
  useSearchParams: (() => {
    let params: URLSearchParams | undefined;
    return () => (params ??= new URLSearchParams());
  })(),
}));

jest.mock('@/lib/api-client', () => ({
  globalSearchApi: { search: jest.fn() },
  ApiError: class ApiError extends Error {},
}));

jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: (() => {
    let auth: { user: { role: string } } | undefined;
    return () => (auth ??= { user: { role: 'ADMIN' } });
  })(),
}));

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: (() => {
    let permissions: Record<string, unknown> | undefined;
    return () =>
      (permissions ??= {
        status: 'ready',
        effectivePermissions: new Set(Object.values(AccessPermissionKey)),
        hasPermission: () => true,
        hasAnyPermission: () => true,
      });
  })(),
}));

jest.mock('./DropdownUser', () => ({ DropdownUser: () => <div /> }));
jest.mock('./ThemeToggle', () => ({ ThemeToggle: () => <div /> }));
jest.mock('./NotificationBell', () => ({ NotificationBell: () => <div /> }));

function mockMobileViewport() {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: jest.fn().mockReturnValue({
      matches: false,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    }),
  });
}

describe('TopHeader con la búsqueda real en la hoja móvil', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });

  afterEach(() => {
    Reflect.deleteProperty(window, 'matchMedia');
  });

  it('Búsqueda CA-10: abre la hoja con el combobox real enfocado y Esc la cierra devolviendo el foco', async () => {
    const user = userEvent.setup();
    mockMobileViewport();
    render(<TopHeader mobileOpen={false} setMobileOpen={jest.fn()} />);
    const trigger = screen.getByRole('button', { name: 'Buscar' });

    await user.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Buscar' });
    // jsdom no evalúa `lg:block`/`lg:hidden`: el campo del encabezado sigue en el DOM junto al de la hoja.
    const combobox = within(dialog).getByRole('combobox', { name: 'Buscar en el portal' });
    await waitFor(() => expect(combobox).toHaveFocus());
    expect(
      within(dialog).getByRole('listbox', { name: 'Resultados de búsqueda' }),
    ).toBeInTheDocument();

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('Búsqueda CA-10: elegir un módulo desde la hoja la cierra', async () => {
    const user = userEvent.setup();
    mockMobileViewport();
    render(<TopHeader mobileOpen={false} setMobileOpen={jest.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Buscar' }));
    const dialog = screen.getByRole('dialog', { name: 'Buscar' });
    await waitFor(() => expect(within(dialog).getByRole('combobox')).toHaveFocus());

    // §3.38 «Vacío inicial»: «Ir a» ofrece todas las secciones que el rol ve; se elige una por su nombre.
    await user.click(within(dialog).getByRole('option', { name: /^Configuración/ }));

    await act(async () => undefined);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
