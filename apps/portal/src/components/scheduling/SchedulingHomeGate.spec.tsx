import { render, screen } from '@testing-library/react';
import { AccessPermissionKey } from '@iwana/shared';
import { SchedulingHomeGate } from './SchedulingHomeGate';

const mockUsePermissions = jest.fn();
const replaceMock = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: (() => {
    let router: { replace: jest.Mock } | undefined;
    return () => (router ??= { replace: replaceMock });
  })(),
}));
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockUsePermissions(),
}));
jest.mock('@/components/auth/AuthProvider', () => ({
  useAuth: (() => {
    let auth: { user: { id: string; role: string } } | undefined;
    return () => (auth ??= { user: { id: 'user-synthetic', role: 'SALES' } });
  })(),
}));

function grant(...permissions: AccessPermissionKey[]) {
  mockUsePermissions.mockReturnValue({
    status: 'ready',
    hasPermission: (permission: AccessPermissionKey) => permissions.includes(permission),
    retry: jest.fn(),
  });
}

describe('SchedulingHomeGate (ADR-120 D2, H-11)', () => {
  beforeEach(() => replaceMock.mockReset());

  it('con wfm.schedule.read muestra Programación sin redirigir', () => {
    grant(AccessPermissionKey.WFM_SCHEDULE_READ, AccessPermissionKey.WFM_VISIT_REQUESTS_READ);
    render(
      <SchedulingHomeGate>
        <p>contenido</p>
      </SchedulingHomeGate>,
    );
    expect(screen.getByText('contenido')).toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it('con solo wfm.visit_requests.read lleva a Visitas pendientes sin montar el contenido', () => {
    grant(AccessPermissionKey.WFM_VISIT_REQUESTS_READ);
    render(
      <SchedulingHomeGate>
        <p>contenido</p>
      </SchedulingHomeGate>,
    );
    expect(screen.queryByText('contenido')).not.toBeInTheDocument();
    expect(replaceMock).toHaveBeenCalledWith('/dashboard/scheduling/pending-visits');
  });

  it('sin ninguna de las dos claves muestra el acceso restringido', () => {
    grant(AccessPermissionKey.WFM_PLANNING_READ);
    render(
      <SchedulingHomeGate>
        <p>contenido</p>
      </SchedulingHomeGate>,
    );
    expect(screen.getByText('No tienes acceso a esta sección')).toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();
  });
});
