// apps/portal/src/app/dashboard/crm/subscribers/layout.spec.tsx
// Gate de Suscriptores (ADR-120 ola 1): el listado (`list`) o la ficha (`read`, `read_assigned`)
// abren el módulo; las demás claves del suscriptor no lo abren.
import { render, screen } from '@testing-library/react';
import { AccessPermissionKey } from '@iwana/shared';
import CrmSubscribersLayout from './layout';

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
    <CrmSubscribersLayout>
      <p>contenido</p>
    </CrmSubscribersLayout>,
  );
}

describe('crm/subscribers/layout', () => {
  it.each([
    AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
    AccessPermissionKey.CRM_SUBSCRIBERS_READ,
    AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED,
  ])('abre el módulo con %s', (permission) => {
    grant(permission);

    renderLayout();

    expect(screen.getByText('contenido')).toBeInTheDocument();
  });

  it.each([
    AccessPermissionKey.CRM_SUBSCRIBERS_TAGS_READ,
    AccessPermissionKey.CRM_SUBSCRIBERS_CREATE,
    AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP,
  ])('con solo %s muestra el acceso restringido', (permission) => {
    grant(permission);

    renderLayout();

    expect(screen.queryByText('contenido')).not.toBeInTheDocument();
    expect(screen.getByText('No tienes acceso a esta sección')).toBeInTheDocument();
  });
});
