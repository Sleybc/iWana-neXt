import type { EntityManager } from 'typeorm';
import { WfmMigrationWorkOrderImportAdapter } from './wfm-migration-work-order-import.adapter';

const tenantId = '11111111-1111-4111-8111-111111111111';
const batchId = '22222222-2222-4222-8222-222222222222';
const promotedBy = '33333333-3333-4333-8333-333333333333';
const assignee = '44444444-4444-4444-8444-444444444444';
const workOrderId = '55555555-5555-4555-8555-555555555555';
const input = {
  tenantId,
  batchId,
  externalId: 'uisp:job:7001',
  closedAt: new Date('2024-03-09T15:00:00.000Z'),
  createdAt: new Date('2024-03-05T10:00:00.000Z'),
  assignedUserId: assignee,
  promotedBy,
};

type Call = { sql: string; params: unknown[] };

/** Manager falso: `existing` responde la búsqueda por external_id; `insertResult` el INSERT. */
function setup(opts: { existing?: Array<{ id: string }>; insertResult?: Array<{ id: string }> }) {
  const calls: Call[] = [];
  const counts: string[] = [];
  const getRawOne = jest.fn().mockResolvedValue({ count: '2' });
  const qb: Record<string, jest.Mock> = {};
  for (const m of ['select', 'from', 'where', 'andWhere']) qb[m] = jest.fn(() => qb);
  qb.getRawOne = getRawOne;
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes('pg_advisory_xact_lock')) return [];
    if (sql.includes('SELECT id::text AS id FROM work_orders')) return opts.existing ?? [];
    if (sql.includes('INSERT INTO work_orders')) return opts.insertResult ?? [{ id: workOrderId }];
    return [];
  });
  const manager = { query, createQueryBuilder: jest.fn(() => qb) } as unknown as EntityManager;
  return { manager, calls, counts, qb };
}

describe('WfmMigrationWorkOrderImportAdapter', () => {
  const adapter = new WfmMigrationWorkOrderImportAdapter();

  describe('createImportedWorkOrder', () => {
    it('inserta la OT cerrada con las reglas de la ola D y código por la fecha de cierre', async () => {
      const { manager, calls, qb } = setup({});

      const result = await adapter.createImportedWorkOrder(manager, input);

      expect(result).toEqual({ workOrderId, created: true });
      // Código: generador de WFM con AAAAMMDD de la fecha de cierre y consecutivo 3.
      expect(qb.where).toHaveBeenCalledWith('wo.code LIKE :prefix', { prefix: 'WO-20240309-%' });
      const insert = calls.find((c) => c.sql.includes('INSERT INTO work_orders'))!;
      expect(insert.sql).toContain("'SUPPORT'");
      expect(insert.sql).toContain("'DONE'");
      expect(insert.sql).toContain("'MIGRATION'");
      expect(insert.sql).toContain('NULL'); // notes, scheduled_event_id
      expect(insert.sql).toContain(
        'ON CONFLICT (tenant_id, external_id) WHERE external_id IS NOT NULL DO NOTHING',
      );
      expect(insert.params).toEqual([
        tenantId,
        'WO-20240309-003',
        assignee,
        'Tarea importada de UISP n.º 7001',
        promotedBy,
        input.closedAt,
        input.createdAt,
        'uisp:job:7001',
        batchId,
      ]);
    });

    it('closed_by es el asignado; sin notas, agenda, tareas ni outbox', async () => {
      const { manager, calls } = setup({});
      await adapter.createImportedWorkOrder(manager, input);

      const sql = calls.map((c) => c.sql).join('\n');
      expect(sql).toMatch(/\$5, \$3, \$6, \$7, \$7, \$8, \$9/); // created_by, closed_by = asignado
      expect(sql).not.toContain('work_order_tasks');
      expect(sql).not.toContain('outbox');
      expect(sql).not.toContain('schedule_events');
    });

    it('es idempotente: si ya existe devuelve su id con created:false sin insertar', async () => {
      const { manager, calls } = setup({ existing: [{ id: workOrderId }] });

      const result = await adapter.createImportedWorkOrder(manager, input);

      expect(result).toEqual({ workOrderId, created: false });
      expect(calls.some((c) => c.sql.includes('INSERT INTO work_orders'))).toBe(false);
    });

    it('ante carrera (ON CONFLICT sin fila) relee y devuelve el existente con created:false', async () => {
      let selects = 0;
      const { manager, calls } = setup({ insertResult: [] });
      (manager.query as jest.Mock).mockImplementation(async (sql: string, params: unknown[]) => {
        calls.push({ sql, params });
        if (sql.includes('SELECT id::text AS id FROM work_orders')) {
          selects += 1;
          return selects === 1 ? [] : [{ id: workOrderId }];
        }
        if (sql.includes('INSERT INTO work_orders')) return [];
        return [];
      });

      const result = await adapter.createImportedWorkOrder(manager, input);

      expect(result).toEqual({ workOrderId, created: false });
      expect(selects).toBe(2);
    });

    it('acota la búsqueda por tenant y external_id (parametrizada)', async () => {
      const { manager, calls } = setup({});
      await adapter.createImportedWorkOrder(manager, input);
      const select = calls.find((c) => c.sql.includes('SELECT id::text AS id FROM work_orders'))!;
      expect(select.sql).toContain('tenant_id = $1');
      expect(select.sql).toContain('external_id = $2');
      expect(select.params).toEqual([tenantId, 'uisp:job:7001']);
    });

    it('rechaza un external_id que no es de tarea de UISP', async () => {
      const { manager } = setup({});
      await expect(
        adapter.createImportedWorkOrder(manager, { ...input, externalId: 'uisp:ticket:1' }),
      ).rejects.toThrow(/external_id/);
    });
  });

  describe('refreshImportedAssignee', () => {
    const refresh = {
      tenantId,
      batchId,
      externalId: 'uisp:job:7001',
      fromUserId: promotedBy,
      toUserId: assignee,
    };

    it('cambia asignado y closed_by solo si el asignado sigue siendo fromUserId', async () => {
      const { manager, calls } = setup({});
      (manager.query as jest.Mock).mockImplementation(async (sql: string, params: unknown[]) => {
        calls.push({ sql, params });
        return [[{ id: workOrderId }], 1];
      });

      await expect(adapter.refreshImportedAssignee(manager, refresh)).resolves.toBe(true);

      const update = calls.find((c) => c.sql.includes('UPDATE work_orders'))!;
      expect(update.sql).toContain('assigned_user_id = $5');
      expect(update.sql).toContain('closed_by = $5');
      expect(update.sql).toContain('import_batch_id = $2');
      expect(update.sql).toContain('external_id = $3');
      expect(update.sql).toContain('assigned_user_id = $4');
      expect(update.params).toEqual([tenantId, batchId, 'uisp:job:7001', promotedBy, assignee]);
    });

    it('devuelve false si el asignado ya no es el importado', async () => {
      const { manager } = setup({});
      (manager.query as jest.Mock).mockResolvedValue([[], 0]);
      await expect(adapter.refreshImportedAssignee(manager, refresh)).resolves.toBe(false);
    });

    it('no consulta si no hay cambio de usuario', async () => {
      const { manager } = setup({});
      await expect(
        adapter.refreshImportedAssignee(manager, { ...refresh, toUserId: promotedBy }),
      ).resolves.toBe(false);
      expect(manager.query).not.toHaveBeenCalled();
    });
  });

  describe('revertBatch', () => {
    it('borra por import_batch_id y devuelve el conteo', async () => {
      const { manager, calls } = setup({});
      (manager.query as jest.Mock).mockImplementation(async (sql: string, params: unknown[]) => {
        calls.push({ sql, params });
        return [[{ id: 'a' }, { id: 'b' }], 2];
      });

      await expect(adapter.revertBatch(manager, { tenantId, batchId })).resolves.toBe(2);

      const del = calls[0]!;
      expect(del.sql).toContain('DELETE FROM work_orders');
      expect(del.sql).toContain('tenant_id = $1 AND import_batch_id = $2');
      expect(del.params).toEqual([tenantId, batchId]);
    });
  });

  describe('listBatchWorkOrderIds', () => {
    it('devuelve los ids de las OT del lote, acotado por tenant y lote', async () => {
      const { manager, calls } = setup({});
      (manager.query as jest.Mock).mockResolvedValueOnce([{ id: workOrderId }, { id: 'otra' }]);
      await expect(adapter.listBatchWorkOrderIds(manager, { tenantId, batchId })).resolves.toEqual([
        workOrderId,
        'otra',
      ]);
      void calls;
      const [sql, params] = (manager.query as jest.Mock).mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('FROM work_orders');
      expect(sql).toContain('tenant_id = $1 AND import_batch_id = $2');
      expect(params).toEqual([tenantId, batchId]);
    });
  });

  describe('countPostBatchReferences', () => {
    const flat = (sql: string) => sql.replace(/\s+/g, ' ');

    it('suma las referencias de las tablas de WFM sin FK a las OT del lote (M-2)', async () => {
      const { manager } = setup({});
      (manager.query as jest.Mock).mockResolvedValueOnce([{ total: 4 }]);
      await expect(adapter.countPostBatchReferences(manager, { tenantId, batchId })).resolves.toBe(
        4,
      );
      const [sql, params] = (manager.query as jest.Mock).mock.calls[0] as [string, unknown[]];
      for (const table of ['schedule_events', 'work_order_tasks', 'visit_requests']) {
        expect(flat(sql)).toMatch(new RegExp(`FROM ${table}[^)]*work_order_id IN`));
      }
      // Solo las OT del lote, siempre acotado por tenant.
      expect(flat(sql)).toContain('FROM work_orders WHERE tenant_id = $1 AND import_batch_id = $2');
      expect(params).toEqual([tenantId, batchId]);
    });

    it('sin referencias devuelve 0', async () => {
      const { manager } = setup({});
      (manager.query as jest.Mock).mockResolvedValueOnce([{ total: 0 }]);
      await expect(adapter.countPostBatchReferences(manager, { tenantId, batchId })).resolves.toBe(
        0,
      );
    });
  });
});
