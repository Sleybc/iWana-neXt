import { TenantContext } from '@iwana/db';
import type { DataSource } from 'typeorm';
import { ContractStatus } from '../../enums/contract-status.enum';
import type { PlanCatalogReadPort } from '../../../commercial/ports/plan-catalog-read.port';
import { SubscriberServiceContextReadAdapter } from '../subscriber-service-context-read.adapter';

// Ids de plan sintéticos.
const PLAN_1 = '11111111-1111-4111-8111-111111111111';
const PLAN_INTERES = '99999999-9999-4999-8999-999999999999';
const PLAN_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PLAN_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PLAN_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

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
          planId: PLAN_1,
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
      id: PLAN_1,
      isActive: false,
      downloadSpeedMbps: 300,
      uploadSpeedMbps: 100,
    });

    const context = await adapter.getForSubscriber('sub-1');

    expect(context).toMatchObject({ downloadMbps: 300, uploadMbps: 100 });
    expect(planPort.getPlanForExistingContract).toHaveBeenCalledWith(
      'ten-1',
      'tenant_test',
      PLAN_1,
    );
    expect(planPort.getPlanById).not.toHaveBeenCalled();
  });

  it.each([PLAN_1, PLAN_INTERES])(
    'plan de interés inactivo que ningún contrato vigente usa (terminado de %s): sin velocidades',
    async (terminatedPlanId) => {
      findExpedientePlan(PLAN_INTERES);
      manager.find.mockResolvedValue([
        { id: 'ctr-1', status: ContractStatus.TERMINATED, planId: terminatedPlanId },
      ]);
      planPort.getPlanById.mockResolvedValue(null);
      planPort.getPlanForExistingContract.mockResolvedValue({
        id: PLAN_INTERES,
        isActive: false,
        downloadSpeedMbps: 500,
        uploadSpeedMbps: 200,
      });

      const context = await adapter.getForSubscriber('sub-1');

      expect(context).toMatchObject({ downloadMbps: null, uploadMbps: null });
      expect(planPort.getPlanForExistingContract).not.toHaveBeenCalled();
      expect(planPort.getPlanById).toHaveBeenCalledWith('ten-1', 'tenant_test', PLAN_INTERES);
    },
  );

  it('deja las velocidades en null si el plan no se encuentra', async () => {
    planPort.getPlanForExistingContract.mockResolvedValue(null);

    await expect(adapter.getForSubscriber('sub-1')).resolves.toMatchObject({
      downloadMbps: null,
      uploadMbps: null,
    });
  });

  describe('plan de interés frente al plan del contrato', () => {
    const speeds: Record<string, [number, number]> = {
      [PLAN_A]: [100, 50],
      [PLAN_B]: [500, 200],
      [PLAN_C]: [900, 400],
    };
    const readPlan = async (_tenantId: string, _schema: string, id: string) => ({
      id,
      isActive: true,
      downloadSpeedMbps: speeds[id]![0],
      uploadSpeedMbps: speeds[id]![1],
    });
    const contract = (id: string, status: ContractStatus, planId: string) => ({
      id,
      status,
      planId,
    });
    // Del más reciente al más antiguo, como los entrega la consulta.
    const draftB = contract('ctr-draft', ContractStatus.DRAFT, PLAN_B);
    const activeA = contract('ctr-active', ContractStatus.ACTIVE, PLAN_A);
    const activeB = contract('ctr-active-b', ContractStatus.ACTIVE, PLAN_B);
    const suspendedA = contract('ctr-suspended', ContractStatus.SUSPENDED, PLAN_A);
    const terminated = contract('ctr-terminated', ContractStatus.TERMINATED, PLAN_B);
    const archived = contract('ctr-archived', ContractStatus.ARCHIVED, PLAN_B);

    beforeEach(() => {
      planPort.getPlanById.mockImplementation(readPlan);
      planPort.getPlanForExistingContract.mockImplementation(readPlan);
      findExpedientePlan(PLAN_C);
    });

    it.each([
      ['solo ACTIVE', [activeA], undefined, activeA],
      ['solo DRAFT', [draftB], undefined, draftB],
      ['solo SUSPENDED', [suspendedA], undefined, suspendedA],
      ['ACTIVE sobre un DRAFT más reciente', [draftB, activeA], undefined, activeA],
      ['el elegido sobre el ACTIVE', [draftB, activeA], 'ctr-draft', draftB],
      ['un elegido terminado', [activeA, terminated], 'ctr-terminated', terminated],
      ['un elegido ajeno se ignora', [activeA], 'ctr-ajeno', activeA],
      ['el más reciente sin ACTIVE', [suspendedA, draftB], undefined, suspendedA],
      ['DRAFT más reciente que SUSPENDED', [draftB, suspendedA], undefined, draftB],
      ['salta el terminado', [terminated, suspendedA], undefined, suspendedA],
    ])('%s', async (_case, contracts, chosenId, expected) => {
      manager.find.mockResolvedValue(contracts);

      await expect(adapter.getForSubscriber('sub-1', chosenId)).resolves.toMatchObject({
        contractId: expected.id,
        planId: expected.planId,
        downloadMbps: speeds[expected.planId]![0],
        uploadMbps: speeds[expected.planId]![1],
      });
    });

    it.each([
      ['ACTIVE guardado sobre otro ACTIVE', [activeB, activeA], undefined, 'ctr-active', activeA],
      ['DRAFT guardado sobre el ACTIVE', [draftB, activeA], undefined, 'ctr-draft', draftB],
      [
        'guardado terminado cede al ACTIVE',
        [terminated, activeA],
        undefined,
        terminated.id,
        activeA,
      ],
      [
        'elegido terminado sobre el guardado',
        [terminated, activeA],
        terminated.id,
        activeA.id,
        terminated,
      ],
    ])('%s', async (_case, contracts, chosenId, linkedId, expected) => {
      manager.find.mockResolvedValue(contracts);

      await expect(adapter.getForSubscriber('sub-1', chosenId, linkedId)).resolves.toMatchObject({
        contractId: expected.id,
        planId: expected.planId,
      });
    });

    it('guardado terminado y sin otro: usa el plan de interés', async () => {
      manager.find.mockResolvedValue([terminated]);

      await expect(
        adapter.getForSubscriber('sub-1', undefined, terminated.id),
      ).resolves.toMatchObject({ contractId: null, planId: PLAN_C });
    });

    it.each([
      ['sin contratos', []],
      ['solo TERMINATED', [terminated]],
      ['solo ARCHIVED', [archived]],
    ])('%s: usa el plan de interés', async (_case, contracts) => {
      manager.find.mockResolvedValue(contracts);

      await expect(adapter.getForSubscriber('sub-1')).resolves.toMatchObject({
        contractId: null,
        planId: PLAN_C,
        downloadMbps: 900,
        uploadMbps: 400,
      });
    });

    it('solo TERMINATED y sin plan de interés: ni plan ni contrato', async () => {
      manager.findOne.mockResolvedValue({ id: 'sub-1', expedienteId: null });
      manager.find.mockResolvedValue([terminated]);

      await expect(adapter.getForSubscriber('sub-1')).resolves.toMatchObject({
        contractId: null,
        planId: null,
        downloadMbps: null,
        uploadMbps: null,
      });
    });

    it('pide los contratos del más reciente al más antiguo, con desempate por id', async () => {
      manager.find.mockResolvedValue([activeA]);

      await adapter.getForSubscriber('sub-1');

      expect(manager.find).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ order: { createdAt: 'DESC', id: 'DESC' } }),
      );
    });

    it('contrato vigente con plan inactivo: entrega sus velocidades', async () => {
      planPort.getPlanById.mockResolvedValue(null);
      manager.find.mockResolvedValue([draftB]);

      await expect(adapter.getForSubscriber('sub-1')).resolves.toMatchObject({
        downloadMbps: 500,
        uploadMbps: 200,
      });
    });
  });

  describe('plan heredado que no es UUID', () => {
    it.each([
      ['de un contrato, con interés UUID', 'ctr-1', 'plan-heredado', PLAN_INTERES],
      ['de interés, sin contrato', null, null, 'plan-heredado'],
    ])('%s: sin plan ni consulta al catálogo', async (_case, contractId, planId, interest) => {
      findExpedientePlan(interest);
      manager.find.mockResolvedValue(
        contractId ? [{ id: contractId, status: ContractStatus.ACTIVE, planId }] : [],
      );

      await expect(adapter.getForSubscriber('sub-1')).resolves.toMatchObject({
        contractId,
        planId: null,
        downloadMbps: null,
        uploadMbps: null,
      });
      expect(planPort.getPlanById).not.toHaveBeenCalled();
      expect(planPort.getPlanForExistingContract).not.toHaveBeenCalled();
    });
  });
});
