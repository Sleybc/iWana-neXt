import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import type { AuditLogEntry } from '@/lib/api-client';
import { DashboardActivityHistory } from './DashboardActivityHistory';

const useAuthMock = jest.fn();
const listPage = jest.fn();

jest.mock('@/components/auth/AuthProvider', () => ({ useAuth: () => useAuthMock() }));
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

function logEntry(id: string, overrides: Partial<AuditLogEntry> = {}): AuditLogEntry {
  return {
    id,
    tenantId: 't-1',
    userId: 'u-1',
    actor: { id: 'u-1', type: 'tenant', displayName: 'Ana Operaciones' },
    action: 'UPDATE',
    entityType: 'Subscriber',
    entityId: `sub-${id}`,
    oldValue: { secret: 'no-debe-verse' },
    newValue: null,
    ipAddress: '203.0.113.10',
    userAgent: 'Navegador sensible',
    requestId: 'req-sensible',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

it('usa el cursor de la respuesta para pedir el siguiente tramo y lo suma a lo cargado', async () => {
  useAuthMock.mockReturnValue({ isLoading: false, user: { id: 'admin-id', role: UserRole.ADMIN } });
  grantPermissions(AccessPermissionKey.AUDIT_LOGS_READ);
  listPage
    .mockResolvedValueOnce({ data: [logEntry('a')], nextCursor: 'older-cursor', total: 21 })
    .mockResolvedValueOnce({ data: [logEntry('b')], nextCursor: null, total: 21 });

  render(<DashboardActivityHistory />);
  await userEvent.click(await screen.findByRole('button', { name: 'Ver más eventos' }));

  expect(listPage).toHaveBeenNthCalledWith(1, { limit: 20 });
  expect(listPage).toHaveBeenNthCalledWith(2, { limit: 20, cursor: 'older-cursor' });
  expect(
    await screen.findByText(/Mostrando 2 eventos\. No hay eventos anteriores\./),
  ).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Ver más eventos' })).not.toBeInTheDocument();
  // Dos eventos del mismo día siguen bajo un solo encabezado de día.
  expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
});

it('agrupa por día, enlaza solo rutas seguras y no muestra valores, IP ni agente', async () => {
  useAuthMock.mockReturnValue({ isLoading: false, user: { id: 'admin-id', role: UserRole.ADMIN } });
  grantPermissions(AccessPermissionKey.AUDIT_LOGS_READ);
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  listPage.mockResolvedValue({
    data: [
      logEntry('a'),
      logEntry('b', { entityType: 'User', entityId: 'u-9', createdAt: yesterday }),
      logEntry('c', { action: 'RECORD_ACCESS', createdAt: yesterday }),
    ],
    nextCursor: null,
    total: 3,
  });

  render(<DashboardActivityHistory />);

  const headings = await screen.findAllByRole('heading', { level: 2 });
  expect(headings.map((heading) => heading.textContent)).toEqual([
    expect.stringMatching(/^Hoy · /),
    expect.stringMatching(/^Ayer · /),
  ]);
  expect(screen.getByRole('link', { name: /Actualización · suscriptor/ })).toHaveAttribute(
    'href',
    '/dashboard/crm/subscribers/sub-a',
  );
  expect(screen.getByText('Actualización · usuario')).toBeVisible();
  expect(screen.getByText('Consulta de ficha · suscriptor')).toBeVisible();
  expect(screen.getAllByText('Datos personales')).toHaveLength(1);
  expect(
    screen.queryByText(/no-debe-verse|203\.0\.113\.10|Navegador sensible|req-sensible/),
  ).toBeNull();
});

it('si «Ver más» falla conserva lo cargado y permite reintentar', async () => {
  useAuthMock.mockReturnValue({ isLoading: false, user: { id: 'admin-id', role: UserRole.ADMIN } });
  grantPermissions(AccessPermissionKey.AUDIT_LOGS_READ);
  listPage
    .mockResolvedValueOnce({ data: [logEntry('a')], nextCursor: 'c1', total: 2 })
    .mockRejectedValueOnce(new Error('red'))
    .mockResolvedValueOnce({ data: [logEntry('b')], nextCursor: null, total: 2 });

  render(<DashboardActivityHistory />);
  await userEvent.click(await screen.findByRole('button', { name: 'Ver más eventos' }));

  expect(await screen.findByText('No pudimos cargar más eventos')).toBeVisible();
  expect(screen.getAllByRole('listitem')).toHaveLength(1);

  await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  expect(await screen.findByText(/Mostrando 2 eventos/)).toBeVisible();
  expect(listPage).toHaveBeenNthCalledWith(3, { limit: 20, cursor: 'c1' });
});

it('si la primera carga falla ofrece reintentar y vuelve a pedir el primer tramo', async () => {
  useAuthMock.mockReturnValue({ isLoading: false, user: { id: 'admin-id', role: UserRole.ADMIN } });
  grantPermissions(AccessPermissionKey.AUDIT_LOGS_READ);
  listPage
    .mockRejectedValueOnce(new Error('red'))
    .mockResolvedValueOnce({ data: [], nextCursor: null, total: 0 });

  render(<DashboardActivityHistory />);
  await userEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));

  expect(await screen.findByText('Aún no hay actividad')).toBeVisible();
  expect(listPage).toHaveBeenCalledTimes(2);
});

it('un perfil no autorizado no solicita el historial', () => {
  useAuthMock.mockReturnValue({
    isLoading: false,
    user: { id: 'support-id', role: UserRole.SUPPORT },
  });
  grantPermissions(AccessPermissionKey.SETTINGS_READ);
  render(<DashboardActivityHistory />);
  expect(screen.getByText('No tienes permiso para ver el historial de actividad')).toBeVisible();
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
  expect(
    screen.queryByText('No tienes permiso para ver el historial de actividad'),
  ).not.toBeInTheDocument();
});

it('ADR-120 ola 7 D-9: un administrador sin audit.logs.read no solicita el historial', () => {
  useAuthMock.mockReturnValue({ isLoading: false, user: { id: 'admin-id', role: UserRole.ADMIN } });
  grantPermissions(AccessPermissionKey.SETTINGS_READ);

  render(<DashboardActivityHistory />);

  expect(screen.getByText('No tienes permiso para ver el historial de actividad')).toBeVisible();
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

  expect(
    screen.queryByText('No tienes permiso para ver el historial de actividad'),
  ).not.toBeInTheDocument();
  expect(listPage).not.toHaveBeenCalled();
});

it('F-06: degradado con un conjunto ya confirmado decide por la clave, no por el rol', () => {
  useAuthMock.mockReturnValue({ isLoading: false, user: { id: 'admin-id', role: UserRole.ADMIN } });
  grantWithStatus('degraded', AccessPermissionKey.SETTINGS_READ);

  render(<DashboardActivityHistory />);

  expect(screen.getByText('No tienes permiso para ver el historial de actividad')).toBeVisible();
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
