// «Nueva visita» exige las tres claves a la vez (B4); cada una tiene su compuerta.
import { render, screen } from '@testing-library/react';
import { AccessPermissionKey } from '@iwana/shared';
import NewVisitLayout from './layout';

const mockUsePermissions = jest.fn();

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockUsePermissions(),
}));
jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: (() => {
    let ctx: Record<string, unknown> | undefined;
    return () => (ctx ??= { user: { id: 'user-synthetic', role: 'SALES' } });
  })(),
}));

const KEYS = [
  AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE,
  AccessPermissionKey.OPERATIONS_TASKS_CREATE,
  AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
];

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
    <NewVisitLayout>
      <p>contenido</p>
    </NewVisitLayout>,
  );
}

describe('scheduling/agenda/new/layout', () => {
  it('con las tres claves abre la página', () => {
    grant(...KEYS);
    renderLayout();
    expect(screen.getByText('contenido')).toBeInTheDocument();
  });

  it.each(KEYS.map((missing) => [missing]))('sin %s no monta el formulario', (missing) => {
    grant(...KEYS.filter((key) => key !== missing));
    renderLayout();
    expect(screen.queryByText('contenido')).not.toBeInTheDocument();
    expect(screen.getByText('No tienes acceso a esta sección')).toBeInTheDocument();
  });
});
