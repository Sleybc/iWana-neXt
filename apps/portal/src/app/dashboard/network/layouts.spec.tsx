// Cada layout de Red exige su clave (lectura; gestión en «Nueva red IPv4»): con ella monta la página y
// sin ella muestra el estado restringido sin montar el contenido.
import { render, screen } from '@testing-library/react';
import { AccessPermissionKey } from '@iwana/shared';
import Ipv4NetworksLayout from './ipv4-networks/layout';
import NewIpv4NetworkLayout from './ipv4-networks/new/layout';
import NetworkProvisioningLayout from './provisioning/layout';
import RegularizeProvisioningLayout from './provisioning/regularize/layout';
import NetworkRoutersLayout from './routers/layout';
import NetworkSettingsLayout from './settings/layout';

const mockGranted = { current: new Set<AccessPermissionKey>() };
// Referencias estables entre renders, como los hooks reales (guarda jest-context-mocks-stable).
const mockPermissions = {
  status: 'ready',
  hasPermission: (key: AccessPermissionKey) => mockGranted.current.has(key),
  hasAnyPermission: () => false,
  retry: jest.fn(),
};
const mockAuth = { user: { id: 'user-1' } };
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockPermissions,
}));

jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: () => mockAuth,
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={typeof href === 'string' ? href : '#'} {...props}>
      {children}
    </a>
  ),
}));

const LAYOUTS = [
  ['ipv4-networks', Ipv4NetworksLayout, AccessPermissionKey.NETWORK_CATALOG_READ],
  ['ipv4-networks/new', NewIpv4NetworkLayout, AccessPermissionKey.NETWORK_CATALOG_MANAGE],
  ['provisioning', NetworkProvisioningLayout, AccessPermissionKey.NETWORK_PROVISIONING_READ],
  [
    'provisioning/regularize',
    RegularizeProvisioningLayout,
    AccessPermissionKey.NETWORK_PROVISIONING_REGULARIZE,
  ],
  ['routers', NetworkRoutersLayout, AccessPermissionKey.NETWORK_CATALOG_READ],
  ['settings', NetworkSettingsLayout, AccessPermissionKey.NETWORK_CATALOG_READ],
] as const;

describe.each(LAYOUTS)('network/%s/layout', (_name, Layout, key) => {
  beforeEach(() => {
    mockGranted.current = new Set();
  });

  it('con la clave de lectura monta el contenido', () => {
    mockGranted.current = new Set([key]);
    render(
      <Layout>
        <p>contenido de red</p>
      </Layout>,
    );
    expect(screen.getByText('contenido de red')).toBeInTheDocument();
  });

  it('sin la clave muestra el acceso restringido y no monta el contenido', () => {
    const other = new Set([
      AccessPermissionKey.NETWORK_CATALOG_READ,
      AccessPermissionKey.NETWORK_PROVISIONING_READ,
    ]);
    other.delete(key);
    mockGranted.current = other;
    render(
      <Layout>
        <p>contenido de red</p>
      </Layout>,
    );
    expect(screen.getByRole('heading', { name: 'No tienes acceso a esta sección' })).toBeVisible();
    expect(screen.queryByText('contenido de red')).not.toBeInTheDocument();
  });
});
