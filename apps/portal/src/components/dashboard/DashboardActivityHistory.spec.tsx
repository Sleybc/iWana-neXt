import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import { DashboardActivityHistory } from './DashboardActivityHistory';

const useAuthMock = jest.fn();
const listPage = jest.fn();

jest.mock('@/components/auth/AuthProvider', () => ({ useAuth: () => useAuthMock() }));
jest.mock('@/lib/api-client', () => ({
  auditApi: { listPage: (...args: unknown[]) => listPage(...args) },
}));

/** Sin valor devuelve el contexto sin proveedor (degradado: rige el techo estático de antes). */
const mockUsePermissions = jest.fn();
jest.mock('@/components/access-control/permissions-context', () => {
  const actual = jest.requireActual<
    typeof import('@/components/access-control/permissions-context')
  >('@/components/access-control/permissions-context');
  return {
    ...actual,
    usePermissions: () =>
      (mockUsePermissions() as ReturnType<typeof actual.usePermissions> | undefined) ??
      actual.STATIC_FALLBACK_PERMISSIONS_CONTEXT,
  };
});

function grantPermissions(...keys: AccessPermissionKey[]) {
  grantWithStatus('ready', ...keys);
}

function grantWithStatus(status: 'ready' | 'degraded', ...keys: AccessPermissionKey[]) {
  mockUsePermissions.mockReturnValue({
    status,
    effectivePermissions: new Set(keys),
    hasPermission: (key: AccessPermissionKey) => keys.includes(key),
    hasAnyPermission: (required: readonly AccessPermissionKey[]) =>
      required.some((key) => keys.includes(key)),
    retry: () => undefined,
  });
}

beforeEach(() => {
  listPage.mockReset();
  mockUsePermissions.mockReset();
});

it('usa el cursor de la respuesta para pedir la siguiente página', async () => {
  useAuthMock.mockReturnValue({ isLoading: false, user: { id: 'admin-id', role: UserRole.ADMIN } });
  grantPermissions(AccessPermissionKey.AUDIT_LOGS_READ);
  listPage
    .mockResolvedValueOnce({ data: [], nextCursor: 'older-cursor', total: 21 })
    .mockResolvedValueOnce({ data: [], nextCursor: null, total: 21 });

  render(<DashboardActivityHistory />);
  await userEvent.click(await screen.findByRole('button', { name: 'Ver cambios anteriores' }));

  expect(listPage).toHaveBeenNthCalledWith(1, { limit: 20 });
  expect(listPage).toHaveBeenNthCalledWith(2, { limit: 20, cursor: 'older-cursor' });
  expect(
    await screen.findByRole('button', { name: 'Volver al inicio del historial' }),
  ).toBeVisible();
});

it('un perfil no autorizado no solicita el historial', () => {
  useAuthMock.mockReturnValue({
    isLoading: false,
    user: { id: 'support-id', role: UserRole.SUPPORT },
  });
  grantPermissions(AccessPermissionKey.SETTINGS_READ);
  render(<DashboardActivityHistory />);
  expect(screen.getByText('No tienes acceso a este historial')).toBeVisible();
  expect(listPage).not.toHaveBeenCalled();
});

it('ADR-120 ola 7 D-9: un auditor con audit.logs.read ve el historial', async () => {
  useAuthMock.mockReturnValue({
    isLoading: false,
    user: { id: 'auditor-id', role: UserRole.AUDITOR },
  });
  grantPermissions(AccessPermissionKey.AUDIT_LOGS_READ);
  listPage.mockResolvedValue({ data: [], nextCursor: null, total: 0 });

  render(<DashboardActivityHistory />);

  await waitFor(() => expect(listPage).toHaveBeenCalledWith({ limit: 20 }));
  expect(screen.queryByText('No tienes acceso a este historial')).not.toBeInTheDocument();
});

it('ADR-120 ola 7 D-9: un administrador sin audit.logs.read no solicita el historial', () => {
  useAuthMock.mockReturnValue({ isLoading: false, user: { id: 'admin-id', role: UserRole.ADMIN } });
  grantPermissions(AccessPermissionKey.SETTINGS_READ);

  render(<DashboardActivityHistory />);

  expect(screen.getByText('No tienes acceso a este historial')).toBeVisible();
  expect(listPage).not.toHaveBeenCalled();
});

it('mientras cargan los permisos no concluye que falte el acceso', () => {
  useAuthMock.mockReturnValue({ isLoading: false, user: { id: 'admin-id', role: UserRole.ADMIN } });
  mockUsePermissions.mockReturnValue({
    status: 'loading',
    effectivePermissions: new Set(),
    hasPermission: () => false,
    hasAnyPermission: () => false,
    retry: () => undefined,
  });

  render(<DashboardActivityHistory />);

  expect(screen.queryByText('No tienes acceso a este historial')).not.toBeInTheDocument();
  expect(listPage).not.toHaveBeenCalled();
});

it('F-06: degradado con un conjunto ya confirmado decide por la clave, no por el rol', () => {
  useAuthMock.mockReturnValue({ isLoading: false, user: { id: 'admin-id', role: UserRole.ADMIN } });
  grantWithStatus('degraded', AccessPermissionKey.SETTINGS_READ);

  render(<DashboardActivityHistory />);

  expect(screen.getByText('No tienes acceso a este historial')).toBeVisible();
  expect(listPage).not.toHaveBeenCalled();
});

it('F-06: degradado sin ningún conjunto confirmado deja decidir al API, sea cual sea el rol', async () => {
  useAuthMock.mockReturnValue({
    isLoading: false,
    user: { id: 'support-id', role: UserRole.SUPPORT },
  });
  listPage.mockResolvedValue({ data: [], nextCursor: null, total: 0 });
  grantWithStatus('degraded');

  render(<DashboardActivityHistory />);

  await waitFor(() => expect(listPage).toHaveBeenCalledWith({ limit: 20 }));
});
