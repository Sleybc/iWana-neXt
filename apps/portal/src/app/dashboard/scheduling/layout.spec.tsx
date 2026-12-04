// Gate por subruta de Programación (ADR-120 D2, H-11): visit_requests.read abre solo Visitas
// pendientes; agenda y visitas sin realizar siguen exigiendo schedule.read.
import { render, screen } from '@testing-library/react';
import { AccessPermissionKey } from '@iwana/shared';
import AgendaLayout from './agenda/layout';
import PendingVisitsLayout from './pending-visits/layout';
import UnrealizedVisitsLayout from './unrealized-visits/layout';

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

function grant(...permissions: AccessPermissionKey[]) {
  mockUsePermissions.mockReturnValue({
    status: 'ready',
    hasPermission: (permission: AccessPermissionKey) => permissions.includes(permission),
    hasAnyPermission: (required: readonly AccessPermissionKey[]) =>
      required.some((permission) => permissions.includes(permission)),
    retry: jest.fn(),
  });
}

const LAYOUTS = [
  ['agenda', AgendaLayout, false],
  ['visitas sin realizar', UnrealizedVisitsLayout, false],
  ['visitas pendientes', PendingVisitsLayout, true],
] as const;

describe.each(LAYOUTS)('scheduling/%s/layout', (_name, Layout, opensWithVisitRequests) => {
  function renderLayout() {
    render(
      <Layout>
        <p>contenido</p>
      </Layout>,
    );
  }

  it('con wfm.schedule.read abre la subruta', () => {
    grant(AccessPermissionKey.WFM_SCHEDULE_READ);
    renderLayout();
    expect(screen.getByText('contenido')).toBeInTheDocument();
  });

  it(`con solo wfm.visit_requests.read ${opensWithVisitRequests ? 'abre' : 'restringe'} la subruta`, () => {
    grant(AccessPermissionKey.WFM_VISIT_REQUESTS_READ);
    renderLayout();
    if (opensWithVisitRequests) {
      expect(screen.getByText('contenido')).toBeInTheDocument();
    } else {
      expect(screen.queryByText('contenido')).not.toBeInTheDocument();
      expect(screen.getByText('No tienes acceso a esta sección')).toBeInTheDocument();
    }
  });

  it('sin ninguna de las dos claves muestra el acceso restringido', () => {
    grant(AccessPermissionKey.WFM_PLANNING_READ);
    renderLayout();
    expect(screen.queryByText('contenido')).not.toBeInTheDocument();
    expect(screen.getByText('No tienes acceso a esta sección')).toBeInTheDocument();
  });
});
