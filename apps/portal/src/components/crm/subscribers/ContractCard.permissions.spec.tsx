// Acciones del servicio por permiso (ADR-120 ola 5): activar y borrar borrador exigen
// `crm.contracts.manage`; suspender, reactivar y terminar, `crm.subscribers.status.manage`;
// archivar, `crm.contracts.override`.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccessPermissionKey } from '@iwana/shared';
import type { Contract } from '@/lib/api-client';
import { commercialApi } from '@/lib/api-client';
import { ContractCard } from './ContractCard';

const mockUsePermissions = jest.fn();
jest.mock('@/components/access-control/permissions-context', () => ({
  usePermissions: () => mockUsePermissions(),
}));

function grant(...permissions: AccessPermissionKey[]) {
  mockUsePermissions.mockReturnValue({
    status: 'ready',
    effectivePermissions: new Set(permissions),
    hasPermission: (permission: AccessPermissionKey) => permissions.includes(permission),
    hasAnyPermission: (required: readonly AccessPermissionKey[]) =>
      required.some((permission) => permissions.includes(permission)),
    retry: jest.fn(),
  });
}

const contract = (status: Contract['status']): Contract =>
  ({
    id: 'contract-1',
    status,
    planId: 'plan-1',
    planSnapshotJson: { name: 'Plan Fibra', downloadSpeedMbps: 300, uploadSpeedMbps: 100 },
    alias: 'Sede principal',
    titularAnonymizedAt: null,
    billingCycleDay: null,
  }) as unknown as Contract;

function renderCard(status: Contract['status']) {
  render(
    <ContractCard
      contract={contract(status)}
      onTransition={jest.fn()}
      onRemove={jest.fn()}
      onViewDetail={jest.fn()}
    />,
  );
}

beforeEach(() => {
  jest
    .spyOn(commercialApi, 'getPlanById')
    .mockResolvedValue({} as Awaited<ReturnType<typeof commercialApi.getPlanById>>);
});
afterEach(() => jest.restoreAllMocks());

describe('ContractCard: acciones por permiso', () => {
  it('borrador: sin crm.contracts.manage no ofrece activar ni eliminar', async () => {
    grant(AccessPermissionKey.CRM_CONTRACTS_READ);
    renderCard('DRAFT');
    expect(screen.queryByRole('button', { name: 'Activar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Acciones de/ })).not.toBeInTheDocument();
  });

  it('borrador: con crm.contracts.manage ofrece activar y eliminar', async () => {
    grant(AccessPermissionKey.CRM_CONTRACTS_MANAGE);
    renderCard('DRAFT');
    expect(screen.getByRole('button', { name: 'Activar' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Acciones de/ }));
    expect(await screen.findByRole('menuitem', { name: /Eliminar borrador/ })).toBeInTheDocument();
  });

  it('activo: suspender y terminar siguen a crm.subscribers.status.manage', async () => {
    grant(AccessPermissionKey.CRM_CONTRACTS_MANAGE);
    renderCard('ACTIVE');
    expect(screen.queryByRole('button', { name: /Acciones de/ })).not.toBeInTheDocument();
  });

  it('terminado: archivar exige crm.contracts.override', async () => {
    grant(AccessPermissionKey.CRM_SUBSCRIBERS_STATUS_MANAGE);
    renderCard('TERMINATED');
    expect(screen.queryByRole('button', { name: /Acciones de/ })).not.toBeInTheDocument();
  });

  it('terminado: con crm.contracts.override ofrece archivar', async () => {
    grant(AccessPermissionKey.CRM_CONTRACTS_OVERRIDE);
    renderCard('TERMINATED');
    await userEvent.click(screen.getByRole('button', { name: /Acciones de/ }));
    expect(await screen.findByRole('menuitem', { name: /Archivar/ })).toBeInTheDocument();
  });
});
