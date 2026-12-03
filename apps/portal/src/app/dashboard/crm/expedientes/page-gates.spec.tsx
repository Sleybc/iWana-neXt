// apps/portal/src/app/dashboard/crm/expedientes/page-gates.spec.tsx
// Puertas de Oportunidades (ADR-120 ola 5): el listado exige `crm.expedientes.list` y la ficha
// `crm.expedientes.read`; una no abre la otra.
import { render, screen } from '@testing-library/react';
import { AccessPermissionKey } from '@iwana/shared';
import ExpedientesPage from './page';
import ExpedienteDetailLayout from './[id]/layout';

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
jest.mock('@/components/crm/expedientes/ExpedientesLandingClient', () => ({
  ExpedientesLandingClient: () => <p>listado</p>,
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

describe('crm/expedientes: puertas de página', () => {
  it('el listado abre con crm.expedientes.list', () => {
    grant(AccessPermissionKey.CRM_EXPEDIENTES_LIST);
    render(<ExpedientesPage />);
    expect(screen.getByText('listado')).toBeInTheDocument();
  });

  it('el listado no abre con solo crm.expedientes.read', () => {
    grant(AccessPermissionKey.CRM_EXPEDIENTES_READ);
    render(<ExpedientesPage />);
    expect(screen.queryByText('listado')).not.toBeInTheDocument();
  });

  it('la ficha abre con crm.expedientes.read', () => {
    grant(AccessPermissionKey.CRM_EXPEDIENTES_READ);
    render(
      <ExpedienteDetailLayout>
        <p>ficha</p>
      </ExpedienteDetailLayout>,
    );
    expect(screen.getByText('ficha')).toBeInTheDocument();
  });

  it('la ficha no abre con solo crm.expedientes.list (NOC)', () => {
    grant(AccessPermissionKey.CRM_EXPEDIENTES_LIST);
    render(
      <ExpedienteDetailLayout>
        <p>ficha</p>
      </ExpedienteDetailLayout>,
    );
    expect(screen.queryByText('ficha')).not.toBeInTheDocument();
  });
});
