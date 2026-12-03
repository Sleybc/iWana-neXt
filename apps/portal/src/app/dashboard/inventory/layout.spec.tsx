// apps/portal/src/app/dashboard/inventory/layout.spec.tsx
// Gate de Inventario (ADR-120 ola 3, D-8): `inventory.stock.read` abre la página, sin techo de rol.
import { render, screen } from '@testing-library/react';
import { AccessPermissionKey } from '@iwana/shared';
import InventoryLayout from './layout';

const mockUsePermissions = jest.fn();

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockUsePermissions(),
}));
jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: (() => {
    let ctx: Record<string, unknown> | undefined;
    return () => (ctx ??= { user: { id: 'user-synthetic', role: 'TECHNICIAN' } });
  })(),
}));

function grant(...permissions: AccessPermissionKey[]) {
  mockUsePermissions.mockReturnValue({
    status: 'ready',
    hasPermission: (permission: AccessPermissionKey) => permissions.includes(permission),
    hasAnyPermission: (required: readonly AccessPermissionKey[]) =>
      required.some((permission) => permissions.includes(permission)),
    retry: jest.fn(),
  });
}

function renderLayout() {
  render(
    <InventoryLayout>
      <p>contenido</p>
    </InventoryLayout>,
  );
}

describe('inventory/layout', () => {
  it('abre Inventario a un técnico con inventory.stock.read', () => {
    grant(AccessPermissionKey.INVENTORY_STOCK_READ);

    renderLayout();

    expect(screen.getByText('contenido')).toBeInTheDocument();
  });

  it('con solo inventory.stock.adjust muestra el acceso restringido', () => {
    grant(AccessPermissionKey.INVENTORY_STOCK_ADJUST);

    renderLayout();

    expect(screen.queryByText('contenido')).not.toBeInTheDocument();
    expect(screen.getByText('No tienes acceso a esta sección')).toBeInTheDocument();
  });
});
