import '@testing-library/jest-dom';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { GlobalSearch } from './GlobalSearch';
import { globalSearchApi } from '@/lib/api-client';

const pushMock = jest.fn();
let pathnameMock = '/dashboard';
let searchParamsMock = new URLSearchParams();

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: Record<string, unknown> | undefined;
    return () => (router ??= { push: pushMock });
  })(),
  usePathname: () => pathnameMock,
  useSearchParams: () => searchParamsMock,
}));

jest.mock('@/lib/api-client', () => ({
  globalSearchApi: {
    search: jest.fn(),
  },
  ApiError: class ApiError extends Error {
    constructor(
      public readonly status: number,
      public readonly code: string,
      message: string,
    ) {
      super(message);
      this.name = 'ApiError';
    }
  },
}));

const useAuthMock = jest.fn();
jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: () => useAuthMock(),
}));

const usePermissionsMock = jest.fn();
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => usePermissionsMock(),
}));

function mockAccess(role: UserRole, permissions: AccessPermissionKey[]) {
  useAuthMock.mockReturnValue({ user: { role } });
  usePermissionsMock.mockReturnValue({
    status: 'ready',
    effectivePermissions: new Set(permissions),
    hasAnyPermission: (required: readonly AccessPermissionKey[]) =>
      required.some((permission) => permissions.includes(permission)),
  });
}

describe('GlobalSearch', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    pathnameMock = '/dashboard';
    searchParamsMock = new URLSearchParams();
    mockAccess(UserRole.ADMIN, Object.values(AccessPermissionKey));
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('should consultar la búsqueda global y navegar al resultado seleccionado', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    (globalSearchApi.search as jest.Mock).mockResolvedValue({
      query: 'lili',
      tookMs: 12,
      groups: [
        {
          type: 'users',
          label: 'Usuarios',
          total: 1,
          items: [
            {
              id: 'user-1',
              type: 'user',
              title: 'Liliana Ruiz',
              subtitle: 'lili@empresa.com · NOC',
              meta: 'ADMIN',
              route: '/dashboard/users?search=lili%40empresa.com',
              highlights: ['<mark>lili</mark>@empresa.com'],
            },
          ],
        },
      ],
    });

    render(<GlobalSearch />);

    const input = screen.getByLabelText('Buscar en el portal empresarial');
    await user.click(input);
    await user.type(input, 'lili');

    await act(async () => {
      jest.advanceTimersByTime(200);
    });

    expect(globalSearchApi.search).toHaveBeenCalledWith('lili', 5, expect.any(Object));

    await screen.findByText('Liliana Ruiz');
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/dashboard/users?search=lili%40empresa.com');
    });
  });

  it('should abrir el buscador con Ctrl+K', async () => {
    render(<GlobalSearch />);

    const input = screen.getByLabelText('Buscar en el portal empresarial');
    expect(document.activeElement).not.toBe(input);

    await act(async () => {
      const keyboardEvent = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true });
      document.dispatchEvent(keyboardEvent);
    });

    await waitFor(() => {
      expect(document.activeElement).toBe(input);
    });
  });

  it('muestra Ctrl+K fuera de Apple', () => {
    render(<GlobalSearch />);
    expect(screen.getByText('Ctrl')).toBeInTheDocument();
    expect(screen.getByText('K')).toBeInTheDocument();
  });

  it('should mostrar error recuperable cuando falla la consulta', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    (globalSearchApi.search as jest.Mock).mockRejectedValue(new Error('No fue posible buscar'));

    render(<GlobalSearch />);

    const input = screen.getByLabelText('Buscar en el portal empresarial');
    await user.click(input);
    await user.type(input, 'lili');

    await act(async () => {
      jest.advanceTimersByTime(200);
    });

    await screen.findByText('No fue posible buscar');
  });

  it('should limpiar la búsqueda al cambiar de ruta', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const { rerender } = render(<GlobalSearch />);

    const input = screen.getByLabelText('Buscar en el portal empresarial');
    await user.click(input);
    await user.type(input, 'lili');

    expect(input).toHaveValue('lili');

    pathnameMock = '/dashboard/users';
    searchParamsMock = new URLSearchParams('search=lili%40empresa.com');
    rerender(<GlobalSearch />);

    await waitFor(() => {
      expect(input).toHaveValue('');
    });
  });

  it('CA-8: los atajos salen del menú y omiten los ítems que el rol no ve', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    mockAccess(UserRole.SUPPORT, [
      AccessPermissionKey.CRM_SUBSCRIBERS_READ,
      AccessPermissionKey.SETTINGS_READ,
    ]);

    render(<GlobalSearch />);
    await user.click(screen.getByLabelText('Buscar en el portal empresarial'));

    const shortcuts = screen
      .getAllByRole('link')
      .map((link) => [link.textContent, link.getAttribute('href')]);
    expect(shortcuts).toEqual([
      ['Inicio', '/dashboard'],
      ['Suscriptores', '/dashboard/crm/subscribers'],
      ['Configuración', '/dashboard/settings'],
    ]);
    expect(screen.queryByRole('link', { name: 'Usuarios' })).not.toBeInTheDocument();
  });

  it('CA-8: con permisos en carga solo muestra el atajo que el menú ya muestra', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    usePermissionsMock.mockReturnValue({
      status: 'loading',
      effectivePermissions: new Set(),
      hasAnyPermission: () => false,
    });

    render(<GlobalSearch />);
    await user.click(screen.getByLabelText('Buscar en el portal empresarial'));

    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual(['Inicio']);
  });
});
