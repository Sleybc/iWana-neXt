import { WorkOrderImportColumns2220000000222 } from './222_work_order_import_columns';
import { isTenantMigrationTransactional } from './runner';

interface Usage {
  workOrders?: number;
  visitRequests?: number;
  staging?: number;
}

function fakeRunner(usage: Usage = {}) {
  const queries: string[] = [];
  const queryRunner = {
    query: jest.fn(async (sql: string) => {
      queries.push(sql);
      if (sql.includes('COUNT(*)')) {
        return [
          {
            workOrders: usage.workOrders ?? 0,
            visitRequests: usage.visitRequests ?? 0,
            staging: usage.staging ?? 0,
          },
        ];
      }
      return [];
    }),
  };
  return { queries, queryRunner };
}

describe('222_work_order_import_columns', () => {
  const migration = new WorkOrderImportColumns2220000000222();

  it('corre en la transacción por migración del runner', () => {
    expect(isTenantMigrationTransactional(migration)).toBe(true);
  });

  it('up añade columnas de importación, índices parciales, origen MIGRATION y entidad TAREA', async () => {
    const { queries, queryRunner } = fakeRunner();

    await migration.up(queryRunner as never);

    const sql = queries.join('\n');
    expect(sql).toContain('ALTER TABLE work_orders');
    expect(sql).toContain('external_id varchar(64) NULL');
    expect(sql).toContain('import_batch_id uuid NULL');
    expect(sql).toContain('uq_work_orders_tenant_external_id');
    expect(sql).toContain('(tenant_id, external_id)');
    expect(sql).toContain('WHERE external_id IS NOT NULL');
    expect(sql).toContain('idx_work_orders_import_batch');
    expect(sql).toContain("e.enumlabel = 'MIGRATION'");
    expect(sql).toContain("ADD VALUE 'MIGRATION'");
    expect(sql).toContain('t.typnamespace = current_schema()::regnamespace');
    expect(sql).toContain('ALTER TABLE ticket_work_order_links');
    expect(sql).toContain('idx_ticket_wo_links_import_batch');
    expect(sql).toContain('DROP CONSTRAINT IF EXISTS chk_migration_staging_records_entity');
    expect(sql).toContain("'SOPORTE_DOCUMENTAL','TAREA'");
  });

  it('up no usa el valor MIGRATION antes del commit (sin filas ni defaults con él)', async () => {
    const { queries, queryRunner } = fakeRunner();
    await migration.up(queryRunner as never);
    const usesValue = queries.filter(
      (q) => q.includes("'MIGRATION'") && !q.includes('ADD VALUE') && !q.includes('enumlabel'),
    );
    expect(usesValue).toEqual([]);
  });

  it.each([
    [{ workOrders: 2 }, /work_orders con origen MIGRATION=2/],
    [{ visitRequests: 1 }, /visit_requests con origen MIGRATION=1/],
    [{ staging: 3 }, /entidad TAREA=3/],
  ])('down aborta con error claro si hay datos que se perderían (%j)', async (usage, pattern) => {
    const { queries, queryRunner } = fakeRunner(usage);

    await expect(migration.down(queryRunner as never)).rejects.toThrow(pattern);
    expect(queries.every((q) => !/DROP|ALTER|CREATE/.test(q))).toBe(true);
  });

  it('down sin datos revierte columnas, índices, enum y CHECK', async () => {
    const { queries, queryRunner } = fakeRunner();

    await migration.down(queryRunner as never);

    const sql = queries.join('\n');
    expect(sql).toContain('DROP INDEX IF EXISTS idx_ticket_wo_links_import_batch');
    expect(sql).toContain('DROP INDEX IF EXISTS uq_work_orders_tenant_external_id');
    expect(sql).toContain('DROP INDEX IF EXISTS idx_work_orders_import_batch');
    expect(sql).toContain('DROP COLUMN IF EXISTS import_batch_id');
    expect(sql).toContain('DROP COLUMN IF EXISTS external_id');
    expect(sql).toContain("'CRM', 'ASSURANCE', 'PROVISIONING', 'MANUAL', 'TASKS'");
    expect(sql).not.toMatch(/CREATE TYPE[\s\S]*'MIGRATION'/);
    expect(sql).toContain(
      "'SUSCRIPTOR','CONTRATO','DOCUMENTO_COBRO','PAGO','TICKET','SOPORTE_DOCUMENTAL')",
    );
  });
});
