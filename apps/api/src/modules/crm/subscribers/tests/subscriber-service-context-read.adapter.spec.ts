import { TenantContext } from '@iwana/db';
import type { DataSource } from 'typeorm';
import type { PlanCatalogReadPort } from '../../../commercial/ports/plan-catalog-read.port';
import { SubscriberServiceContextReadAdapter } from '../subscriber-service-context-read.adapter';

const mockRunInTenantSchema = jest.fn();

jest.mock('@iwana/db', () => ({
  TenantContext: { getOrThrow: jest.fn() },
  runInTenantSchema: (...args: unknown[]) => mockRunInTenantSchema(...args),
}));

describe('SubscriberServiceContextReadAdapter · velocidades del plan', () => {
  const planPort = {
    getPlanById: jest.fn(),
    getPlanForExistingContract: jest.fn(),
  };
  let adapter: SubscriberServiceContextReadAdapter;
  let manager: { findOne: jest.Mock; find: jest.Mock };
  const findExpedientePlan = (interestedPlanId: string) =>
    manager.findOne.mockImplementation(async (entity: { name?: string }) =>
      entity?.name === 'ExpedienteRecord'
        ? { id: 'exp-1', interestedPlanId }
        : { id: 'sub-1', expedienteId: 'exp-1' },
    );

  beforeEach(() => {
    jest.clearAllMocks();
    (TenantContext.getOrThrow as jest.Mock).mockReturnValue({
      tenantId: 'ten-1',
      schemaName: 'tenant_test',
    });
    manager = {
      findOne: jest.fn().mockResolvedValue({ id: 'sub-1', expedienteId: null }),
      find: jest.fn().mockResolvedValue([
        {
          id: 'ctr-1',
          alias: 'Servicio',
          status: 'ACTIVE',
          planId: 'plan-1',
          billingCycleDay: 5,
          createdAt: new Date('2026-01-01T00:00:00Z'),
        },
      ]),
    };
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) => cb({ manager }));
    adapter = new SubscriberServiceContextReadAdapter(
      {} as DataSource,
      planPort as unknown as PlanCatalogReadPort,
    );
  });

  it('entrega las velocidades del plan aunque esté inactivo, sin usar la lectura de contratos nuevos', async () => {
    planPort.getPlanById.mockResolvedValue(null);
    planPort.getPlanForExistingContract.mockResolvedValue({
      id: 'plan-1',
      isActive: false,
      downloadSpeedMbps: 300,
      uploadSpeedMbps: 100,
    });

    const context = await adapter.getForSubscriber('sub-1');

    expect(context).toMatchObject({ downloadMbps: 300, uploadMbps: 100 });
    expect(planPort.getPlanForExistingContract).toHaveBeenCalledWith(
      'ten-1',
      'tenant_test',
      'plan-1',
    );
    expect(planPort.getPlanById).not.toHaveBeenCalled();
  });

  it('plan de interés inactivo que ningún contrato usa: no entrega velocidades', async () => {
    findExpedientePlan('plan-interes');
    planPort.getPlanById.mockResolvedValue(null);
    planPort.getPlanForExistingContract.mockResolvedValue({
      id: 'plan-interes',
      isActive: false,
      downloadSpeedMbps: 500,
      uploadSpeedMbps: 200,
    });

    const context = await adapter.getForSubscriber('sub-1');

    expect(context).toMatchObject({ downloadMbps: null, uploadMbps: null });
    expect(planPort.getPlanForExistingContract).not.toHaveBeenCalled();
    expect(planPort.getPlanById).toHaveBeenCalledWith('ten-1', 'tenant_test', 'plan-interes');
  });

  it('deja las velocidades en null si el plan no se encuentra', async () => {
    planPort.getPlanForExistingContract.mockResolvedValue(null);

    await expect(adapter.getForSubscriber('sub-1')).resolves.toMatchObject({
      downloadMbps: null,
      uploadMbps: null,
    });
  });
});
