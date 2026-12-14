import { act, render as renderComponent, screen, waitFor } from '@testing-library/react';
import { TooltipProvider } from '@iwana/ui';
import type { ReactElement } from 'react';
import userEvent from '@testing-library/user-event';
import { AccessPermissionKey } from '@iwana/shared';
import { NotificationBell } from './NotificationBell';
import { __resetAuditFeedCacheForTests } from '@/lib/audit-feed-cache';

const render = (element: ReactElement) => renderComponent(element, { wrapper: TooltipProvider });

const useAuthMock = jest.fn();
const auditList = jest.fn();

jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: () => useAuthMock(),
}));

jest.mock('@/lib/api-client', () => {
  class MockApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      Object.setPrototypeOf(this, MockApiError.prototype);
      this.name = 'ApiError';
      this.status = status;
    }
  }

  return {
    ApiError: MockApiError,
    auditApi: {
      list: (...args: unknown[]) => auditList(...args),
    },
  };
});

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
  mockUsePermissions.mockReturnValue({
    status: 'ready',
    effectivePermissions: new Set(keys),
    hasPermission: (key: AccessPermissionKey) => keys.includes(key),
    hasAnyPermission: (required: readonly AccessPermissionKey[]) =>
      required.some((key) => keys.includes(key)),
    retry: () => undefined,
  });
}

const entry = (overrides: Record<string, unknown> = {}) => ({
  id: 'a-1',
  tenantId: 't-1',
  userId: 'u-1',
  actor: { id: 'u-1', type: 'tenant', displayName: 'Ana Operaciones' },
  action: 'MFA_ENABLED',
  entityType: 'User',
  entityId: 'entity-uuid-should-not-render',
  oldValue: null,
  newValue: null,
  ipAddress: null,
  userAgent: null,
  requestId: null,
  createdAt: new Date().toISOString(),
  ...overrides,
});

const bellTrigger = () => screen.getByRole('button', { name: /^Actividad reciente/ });

describe('NotificationBell (ActivityBell del portal, §3.26)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUsePermissions.mockReset();
    __resetAuditFeedCacheForTests();
    useAuthMock.mockReturnValue({
      user: { id: 'u-1', role: 'ADMIN', tenantId: 't-1', displayName: 'Admin' },
      isLoading: false,
    });
    grantPermissions(AccessPermissionKey.AUDIT_LOGS_READ);
    auditList.mockResolvedValue([entry()]);
  });

  it('§3.26: enfocar no abre el panel; abrirlo y pulsar Escape lo cierra devolviendo el foco', async () => {
    const user = userEvent.setup();
    render(<NotificationBell />);
    await waitFor(() => expect(auditList).toHaveBeenCalledTimes(1));
    const trigger = bellTrigger();
    act(() => trigger.focus());
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    await user.keyboard('{Escape}');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();
  });

  it('ADR-120 ola 7 D-9: el historial sale de audit.logs.read, no del rol', async () => {
    // Un auditor con la clave carga la actividad.
    useAuthMock.mockReturnValue({
      user: { id: 'u-2', role: 'AUDITOR', tenantId: 't-1', displayName: 'Auditor' },
      isLoading: false,
    });
    const { unmount } = render(<NotificationBell />);
    await waitFor(() => expect(auditList).toHaveBeenCalledTimes(1));
    unmount();

    // Un administrador sin la clave no la pide ni dibuja la campana.
    auditList.mockClear();
    __resetAuditFeedCacheForTests();
    useAuthMock.mockReturnValue({
      user: { id: 'u-1', role: 'ADMIN', tenantId: 't-1', displayName: 'Admin' },
      isLoading: false,
    });
    grantPermissions(AccessPermissionKey.SETTINGS_READ);
    render(<NotificationBell />);
    await act(async () => undefined);
    expect(auditList).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^Actividad reciente/ })).not.toBeInTheDocument();
  });

  it('riesgo 98: sin conjunto confirmado (degradado) decide el API y un 403 no dibuja la campana', async () => {
    mockUsePermissions.mockReturnValue(undefined); // STATIC_FALLBACK: degradado y vacío
    const { ApiError } = jest.requireMock('@/lib/api-client') as {
      ApiError: new (status: number, message: string) => Error;
    };
    auditList.mockRejectedValue(new ApiError(403, 'Forbidden'));

    render(<NotificationBell />);

    await waitFor(() => expect(auditList).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /^Actividad reciente/ })).not.toBeInTheDocument(),
    );
  });

  it('riesgo 98: sin conjunto confirmado (degradado) y con un 200 decide el API y dibuja la campana', async () => {
    mockUsePermissions.mockReturnValue(undefined); // STATIC_FALLBACK: degradado y vacío

    render(<NotificationBell />);

    await waitFor(() => expect(auditList).toHaveBeenCalledTimes(1));
    expect(
      await screen.findByRole('button', { name: 'Actividad reciente, 1 evento reciente' }),
    ).toBeInTheDocument();
  });

  it('riesgo 98: degradado con un conjunto confirmado sin la clave no pide ni dibuja', async () => {
    mockUsePermissions.mockReturnValue({
      status: 'degraded',
      effectivePermissions: new Set([AccessPermissionKey.SETTINGS_READ]),
      hasPermission: () => false,
      hasAnyPermission: () => false,
      retry: () => undefined,
    });

    render(<NotificationBell />);
    await act(async () => undefined);

    expect(auditList).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^Actividad reciente/ })).not.toBeInTheDocument();
  });

  it('con los permisos cargando (`loading`) no pide ni dibuja la campana', async () => {
    mockUsePermissions.mockReturnValue({
      status: 'loading',
      effectivePermissions: new Set(),
      hasPermission: () => false,
      hasAnyPermission: () => false,
      retry: () => undefined,
    });

    render(<NotificationBell />);
    await act(async () => undefined);

    expect(auditList).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^Actividad reciente/ })).not.toBeInTheDocument();
  });

  it('con otra persona u otra empresa y la campana montada vuelve a pedir el historial', async () => {
    const view = render(<NotificationBell />);
    await waitFor(() => expect(auditList).toHaveBeenCalledTimes(1));

    // El AuthProvider vacía el feed al cambiar de sesión; la campana sigue montada.
    act(() => __resetAuditFeedCacheForTests());
    useAuthMock.mockReturnValue({
      user: { id: 'u-9', role: 'ADMIN', tenantId: 't-9', displayName: 'Admin' },
      isLoading: false,
    });
    view.rerender(<NotificationBell />);

    await waitFor(() => expect(auditList).toHaveBeenCalledTimes(2));
  });

  it('sin `user` no pide ni dibuja la campana, aunque tenga la clave', async () => {
    useAuthMock.mockReturnValue({ user: null, isLoading: false });

    render(<NotificationBell />);
    await act(async () => undefined);

    expect(auditList).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^Actividad reciente/ })).not.toBeInTheDocument();
  });

  it('muestra vocabulario amigable, sin enum ni identificador, y «Ver todo» lleva al historial', async () => {
    const user = userEvent.setup();
    render(<NotificationBell />);
    await waitFor(() => expect(auditList).toHaveBeenCalledTimes(1));

    await user.click(
      await screen.findByRole('button', { name: 'Actividad reciente, 1 evento reciente' }),
    );

    expect(screen.getByText(/Verificación en dos pasos activada/)).toBeInTheDocument();
    expect(screen.getByText(/Ana Operaciones/)).toBeInTheDocument();
    expect(screen.queryByText('MFA_ENABLED')).not.toBeInTheDocument();
    expect(screen.queryByText(/entity-uuid/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/ID:/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Historial de actividad/ })).toHaveAttribute(
      'href',
      '/dashboard/actividad',
    );
  });

  it('§3.26: pide el historial sin consultas a datos personales', async () => {
    auditList.mockResolvedValue([entry()]);
    render(<NotificationBell />);

    expect(
      await screen.findByRole('button', { name: 'Actividad reciente, 1 evento reciente' }),
    ).toBeInTheDocument();
    expect(auditList).toHaveBeenCalledWith(
      expect.objectContaining({ excludeAccessEvents: true }),
      undefined,
    );
  });

  it('con el historial vacío lo dice en el nombre y con el fallo ofrece reintentar sin lima ni amarillo', async () => {
    auditList.mockResolvedValue([]);
    const { unmount } = render(<NotificationBell />);
    expect(
      await screen.findByRole('button', { name: 'Actividad reciente, sin eventos' }),
    ).toBeInTheDocument();
    unmount();

    __resetAuditFeedCacheForTests();
    auditList.mockRejectedValue(new Error('boom'));
    render(<NotificationBell />);
    const trigger = await screen.findByRole('button', {
      name: 'Actividad reciente, no se pudo cargar',
    });
    expect(trigger.innerHTML).not.toMatch(/bg-iwana-secondary|amber/);
  });
});
