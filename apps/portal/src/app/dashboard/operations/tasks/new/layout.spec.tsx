// «Nueva tarea» exige alguna clave de alta; sin ella la página no monta el formulario.
import { render, screen } from '@testing-library/react';
import { AccessPermissionKey } from '@iwana/shared';
import NewTaskLayout from './layout';

const mockUsePermissions = jest.fn();

jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockUsePermissions(),
}));
jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: (() => {
    let ctx: Record<string, unknown> | undefined;
    return () => (ctx ??= { user: { id: 'user-synthetic' } });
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
    <NewTaskLayout>
      <p>contenido</p>
    </NewTaskLayout>,
  );
}

describe('operations/tasks/new/layout', () => {
  it.each([
    AccessPermissionKey.OPERATIONS_TASKS_CREATE,
    AccessPermissionKey.OPERATIONS_TASKS_CREATE_CRM_INSTALLATION,
  ])('con %s abre la página', (key) => {
    grant(key);
    renderLayout();
    expect(screen.getByText('contenido')).toBeInTheDocument();
  });

  it('con solo lectura de tareas muestra el acceso restringido', () => {
    grant(AccessPermissionKey.OPERATIONS_TASKS_READ);
    renderLayout();
    expect(screen.queryByText('contenido')).not.toBeInTheDocument();
    expect(screen.getByText('No tienes acceso a esta sección')).toBeInTheDocument();
  });
});
