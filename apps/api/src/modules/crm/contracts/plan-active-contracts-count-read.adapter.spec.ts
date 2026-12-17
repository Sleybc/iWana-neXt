import type { DataSource } from 'typeorm';
import { PlanActiveContractsCountReadAdapter } from './plan-active-contracts-count-read.adapter';

const mockQuery = jest.fn();
const mockGetOrThrow = jest.fn();

jest.mock('@iwana/db', () => ({
  TenantContext: { getOrThrow: () => mockGetOrThrow() },
  runInTenantSchema: async (
    _dataSource: unknown,
    schemaName: string,
    callback: (qr: { query: typeof mockQuery }) => Promise<unknown>,
  ) => {
    mockSchemaName(schemaName);
    return callback({ query: mockQuery });
  },
}));
const mockSchemaName = jest.fn();

const PLAN_A = '0aaaaaaa-0000-4000-8000-00000000000a';
const PLAN_B = '0bbbbbbb-0000-4000-8000-00000000000b';

describe('PlanActiveContractsCountReadAdapter', () => {
  const adapter = new PlanActiveContractsCountReadAdapter({} as DataSource);

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetOrThrow.mockReturnValue({ tenantId: 'tenant-ctx', schemaName: 'tenant_ctx' });
  });

  it('sin planes no consulta', async () => {
    expect((await adapter.countActiveByPlanIds([])).size).toBe(0);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('una consulta agrupada, con tenant y schema del contexto, y cero para el plan sin contratos', async () => {
    mockQuery.mockResolvedValue([{ plan_id: PLAN_A, total: 4 }]);

    const counts = await adapter.countActiveByPlanIds([PLAN_A, PLAN_B, PLAN_A]);

    expect(mockQuery).toHaveBeenCalledTimes(1);
    const [sql, params] = mockQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toMatch(/c\.tenant_id = \$1/u);
    expect(sql).toMatch(/c\.deleted_at IS NULL/u);
    expect(sql).toMatch(/GROUP BY lower\(c\.plan_id\)/u);
    expect(params).toEqual(['tenant-ctx', 'ACTIVE', [PLAN_A, PLAN_B]]);
    expect(mockSchemaName).toHaveBeenCalledWith('tenant_ctx');
    expect(counts.get(PLAN_A)).toBe(4);
    expect(counts.get(PLAN_B)).toBe(0);
  });

  it('compara en minúsculas: un plan_id guardado en mayúsculas cuenta para el plan', async () => {
    mockQuery.mockResolvedValue([{ plan_id: PLAN_A, total: 1 }]);

    const counts = await adapter.countActiveByPlanIds([PLAN_A.toUpperCase()]);

    expect((mockQuery.mock.calls[0] as [string, unknown[]])[1][2]).toEqual([PLAN_A]);
    expect(counts.get(PLAN_A)).toBe(1);
  });

  it('un id que no es UUID viaja como texto y no rompe la consulta', async () => {
    mockQuery.mockResolvedValue([]);

    const counts = await adapter.countActiveByPlanIds(['plan-heredado']);

    expect((mockQuery.mock.calls[0] as [string, unknown[]])[0]).toContain('::text[]');
    expect(counts.get('plan-heredado')).toBe(0);
  });

  it('propaga el error de la lectura: quien consume decide degradar', async () => {
    mockQuery.mockRejectedValue(new Error('falla'));

    await expect(adapter.countActiveByPlanIds([PLAN_A])).rejects.toThrow('falla');
  });

  it('sin contexto de tenant falla antes de consultar', async () => {
    mockGetOrThrow.mockImplementation(() => {
      throw new Error('sin tenant');
    });

    await expect(adapter.countActiveByPlanIds([PLAN_A])).rejects.toThrow('sin tenant');
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
