import type { ReactNode } from 'react';
import { render, waitFor } from '@testing-library/react';
import { AccessPermissionKey } from '@iwana/shared';
import PortalDashboardLayout from './layout-client';

const getMeMock = jest.fn();
const getPublicBrandingMock = jest.fn();
const usePermissionsMock = jest.fn();
let currentAuth = { user: { id: 'user-1', role: 'ADMIN' }, isLoading: false };

const mockRouter = { replace: jest.fn() };
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));
jest.mock('@/components/auth/AuthProvider', () => ({ useAuth: () => currentAuth }));
jest.mock('@/lib/tenant-resolution', () => ({ resolveTenantSlug: () => ({ slug: 'demo' }) }));
jest.mock('@/lib/api-client', () => ({
  tenantSelfApi: {
    getMe: () => getMeMock(),
    getPublicBranding: (slug: string) => getPublicBrandingMock(slug),
  },
}));
jest.mock('@/components/access-control/permissions-context', () => ({
  PermissionsProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  usePermissions: () => usePermissionsMock(),
}));
// La recuperación de sesión tiene su propia spec; aquí el layout solo la monta.
jest.mock('@/components/auth/SessionRecoveryModal', () => ({ SessionRecoveryModal: () => null }));

jest.mock('@/components/layout/Sidebar', () => ({ Sidebar: () => <div /> }));
jest.mock('@/components/layout/TopHeader', () => ({ TopHeader: () => <div /> }));
jest.mock('@/components/layout/nav-counters', () => ({
  NavCountersProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

function grant(status: 'loading' | 'ready' | 'degraded', ...keys: AccessPermissionKey[]) {
  usePermissionsMock.mockReturnValue({
    status,
    hasPermission: (key: AccessPermissionKey) => keys.includes(key),
  });
}

describe('PortalDashboardLayout: perfil de la empresa por permiso (ADR-120 ola 7, D-9)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    currentAuth = { user: { id: 'user-1', role: 'ADMIN' }, isLoading: false };
    getMeMock.mockResolvedValue({ name: 'iWana', slug: 'demo' });
    getPublicBrandingMock.mockResolvedValue({ displayName: 'iWana' });
  });

  it('con tenant.read pide /tenants/me aunque la categoría no esté en el techo antiguo', async () => {
    currentAuth = { user: { id: 'user-2', role: 'TECHNICIAN' }, isLoading: false };
    grant('ready', AccessPermissionKey.TENANT_READ);

    render(<PortalDashboardLayout>contenido</PortalDashboardLayout>);

    await waitFor(() => expect(getMeMock).toHaveBeenCalledTimes(1));
    expect(getPublicBrandingMock).not.toHaveBeenCalled();
  });

  it('un ADMIN sin tenant.read usa la marca pública y no genera un 403', async () => {
    grant('ready', AccessPermissionKey.SETTINGS_READ);

    render(<PortalDashboardLayout>contenido</PortalDashboardLayout>);

    await waitFor(() => expect(getPublicBrandingMock).toHaveBeenCalledWith('demo'));
    expect(getMeMock).not.toHaveBeenCalled();
  });

  it('mientras cargan los permisos no consulta nada', () => {
    grant('loading');

    render(<PortalDashboardLayout>contenido</PortalDashboardLayout>);

    expect(getMeMock).not.toHaveBeenCalled();
    expect(getPublicBrandingMock).not.toHaveBeenCalled();
  });
});
