import { render, screen } from '@testing-library/react';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { FieldOperationsSettingsClient } from './FieldOperationsSettingsClient';

const useAuthMock = jest.fn();
const usePermissionsMock = jest.fn();

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => usePermissionsMock(),
}));

function grant(permissions: AccessPermissionKey[]) {
  usePermissionsMock.mockReturnValue({
    status: 'ready',
    hasPermission: (permission: AccessPermissionKey) => permissions.includes(permission),
  });
}

jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: () => useAuthMock(),
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

describe('FieldOperationsSettingsClient', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    grant([]);
  });

  it('should render the field operations page with link to calendar for admins', () => {
    useAuthMock.mockReturnValue({
      user: { id: 'user-1', role: UserRole.ADMIN },
      isLoading: false,
    });

    render(<FieldOperationsSettingsClient />);

    expect(screen.getByText('Operaciones de campo')).toBeInTheDocument();
    expect(screen.getByText('Horarios y jornadas')).toBeInTheDocument();
    expect(screen.getByText('Ir a Calendario operativo y jornadas →')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Ir a Calendario operativo y jornadas →' }),
    ).toHaveAttribute('href', '/dashboard/settings/calendar');
  });

  it('a 390 px la tarjeta apila el texto y el enlace, y el enlace puede partir su texto', () => {
    render(<FieldOperationsSettingsClient />);
    const link = screen.getByRole('link', { name: /Ir a Calendario operativo y jornadas/ });
    // El Link simulado no pasa className: la tarjeta es lo comprobable aquí; el enlace, en navegador.
    expect(link.closest('div[class*="max-sm"], div[class*="flex-col"]')?.className).toContain(
      'sm:flex-row',
    );
  });

  it('should show an unavailable session state when no portal session is resolved', () => {
    useAuthMock.mockReturnValue({
      user: null,
      isLoading: false,
    });

    render(<FieldOperationsSettingsClient />);

    expect(screen.getByText('Acceso requerido')).toBeInTheDocument();
    expect(screen.getByText('Vista temporalmente no disponible')).toBeInTheDocument();
  });

  it('F-05: la ayuda de edición sigue a organization.hours.manage y no a la categoría', () => {
    useAuthMock.mockReturnValue({
      user: { id: 'user-2', role: UserRole.SUPPORT },
      isLoading: false,
    });
    grant([AccessPermissionKey.ORGANIZATION_HOURS_MANAGE]);
    const { unmount } = render(<FieldOperationsSettingsClient />);
    expect(
      screen.getByText('Edita horarios y cierres desde el Calendario operativo.'),
    ).toBeVisible();
    unmount();

    useAuthMock.mockReturnValue({ user: { id: 'user-1', role: UserRole.ADMIN }, isLoading: false });
    grant([]);
    render(<FieldOperationsSettingsClient />);
    expect(
      screen.getByText('Consulta los horarios y cierres en el Calendario operativo.'),
    ).toBeVisible();
  });
});
