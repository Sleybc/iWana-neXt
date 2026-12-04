import { render, screen } from '@testing-library/react';
import { AccessPermissionKey, UserRole } from '@iwana/shared';
import type { EffectivePermissionsSummary } from '@/lib/api-client';
import { EffectivePermissionsPanel } from './EffectivePermissionsPanel';

function renderPanel(summary: EffectivePermissionsSummary) {
  render(
    <EffectivePermissionsPanel
      summary={summary}
      catalog={null}
      availableProfiles={[]}
      isLoading={false}
      hasError={false}
      onRetry={jest.fn()}
    />,
  );
}

describe('EffectivePermissionsPanel', () => {
  it('SEC7-01: sin `role` ni `profileSources` (sin users.security.read) no pinta undefined y dice «Restringido por tu rol»', () => {
    renderPanel({
      userId: 'user-1',
      effectivePermissions: [AccessPermissionKey.SETTINGS_READ],
      recoveryPermissions: [],
    });

    expect(document.body.textContent).not.toMatch(/undefined/);
    expect(screen.getAllByText('Restringido por tu rol')).toHaveLength(2);
    expect(screen.getByText('Accesos asignados')).toBeInTheDocument();
  });

  it('con `role` y `profileSources` muestra la categoría base y el origen', () => {
    renderPanel({
      userId: 'user-1',
      role: UserRole.ADMIN,
      effectivePermissions: [],
      recoveryPermissions: [],
      profileSources: [{ profileId: 'p-1', profileName: 'Perfil comercial', permissions: [] }],
    });

    expect(screen.queryByText('Restringido por tu rol')).not.toBeInTheDocument();
    expect(screen.getByText('Perfil comercial')).toBeInTheDocument();
  });
});
