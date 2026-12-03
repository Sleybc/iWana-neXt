import { OrganizationOperationalAccessAdapter } from './organization-operational-access.adapter';

function setup(siteFact: { id: string } | undefined, holds = true) {
  const builder = {
    leftJoin: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    setParameters: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    getRawOne: jest.fn().mockResolvedValue(siteFact),
  };
  const manager = { createQueryBuilder: jest.fn().mockReturnValue(builder) };
  const port = { holdsExecutionOrderSupervisionInSite: jest.fn().mockResolvedValue(holds) };
  return { builder, manager, port, adapter: new OrganizationOperationalAccessAdapter(port) };
}

const input = { tenantId: 'tenant-001', userId: 'user-001', organizationSiteId: 'site-001' };

describe('OrganizationOperationalAccessAdapter', () => {
  it('con el hecho de la sede vigente delega el permiso al puerto de access-control', async () => {
    const { adapter, builder, manager, port } = setup({ id: 'site-001' });

    await expect(adapter.canSuperviseExecutionOrder(manager as never, input)).resolves.toBe(true);

    expect(builder.setParameters).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-001',
        userId: 'user-001',
        siteId: 'site-001',
        supervisorAssignment: 'SUPERVISOR',
        fieldOperationsResponsibility: 'FIELD_OPERATIONS',
      }),
    );
    expect(builder.andWhere).toHaveBeenCalledWith(
      '(siteAssignment.id IS NOT NULL OR siteResponsibility.id IS NOT NULL)',
    );
    expect(port.holdsExecutionOrderSupervisionInSite).toHaveBeenCalledWith(manager, {
      tenantId: 'tenant-001',
      userId: 'user-001',
      siteId: 'site-001',
      asOf: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/u),
    });
  });

  it('falla cerrado sin hecho de sede y no consulta el permiso', async () => {
    const { adapter, manager, port } = setup(undefined);

    await expect(adapter.canSuperviseExecutionOrder(manager as never, input)).resolves.toBe(false);
    expect(port.holdsExecutionOrderSupervisionInSite).not.toHaveBeenCalled();
  });

  it('falla cerrado cuando el puerto niega el permiso', async () => {
    const { adapter, manager } = setup({ id: 'site-001' }, false);

    await expect(adapter.canSuperviseExecutionOrder(manager as never, input)).resolves.toBe(false);
  });
});
