import { TasksMigrationReferencesAdapter } from './tasks-migration-references.adapter';

const TENANT = '11111111-1111-4111-8111-111111111111';
const OT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const flat = (sql: string) => sql.replace(/\s+/g, ' ');

function ctx(rows: Array<{ total: number }>) {
  const query = jest.fn().mockResolvedValue(rows);
  return { query, ctx: { manager: { query }, tenantId: TENANT } as never };
}

describe('TasksMigrationReferencesAdapter', () => {
  const adapter = new TasksMigrationReferencesAdapter();

  it('sin titulares ni OT del lote no consulta', async () => {
    const { query, ctx: read } = ctx([]);
    await expect(
      adapter.countReferences(read, { subscriberIds: [], contractIds: [], workOrderIds: [] }),
    ).resolves.toBe(0);
    expect(query).not.toHaveBeenCalled();
  });

  it('cuenta las órdenes de ejecución sobre titulares importados, acotado por tenant', async () => {
    const { query, ctx: read } = ctx([{ total: 2 }]);
    await expect(
      adapter.countReferences(read, { subscriberIds: ['s1'], contractIds: [] }),
    ).resolves.toBe(2);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(flat(sql)).toContain('FROM execution_orders WHERE tenant_id = $1');
    expect(params).toEqual([TENANT, ['s1']]);
  });

  it('cuenta las tareas operativas cuyo work_order_id es una OT del lote (M-2)', async () => {
    const { query, ctx: read } = ctx([{ total: 3 }]);
    await expect(
      adapter.countReferences(read, { subscriberIds: [], contractIds: [], workOrderIds: [OT] }),
    ).resolves.toBe(3);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(flat(sql)).toContain('FROM operational_tasks WHERE tenant_id = $1');
    expect(flat(sql)).toContain('work_order_id = ANY($2::varchar[])');
    expect(params).toEqual([TENANT, [OT]]);
  });

  it('suma ambas referencias cuando hay titulares y OT del lote', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ total: 2 }])
      .mockResolvedValueOnce([{ total: 5 }]);
    await expect(
      adapter.countReferences({ manager: { query }, tenantId: TENANT } as never, {
        subscriberIds: ['s1'],
        contractIds: [],
        workOrderIds: [OT],
      }),
    ).resolves.toBe(7);
  });
});
