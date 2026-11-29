import { randomBytes, randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import { WorkOrderImportColumns2220000000222 } from './222_work_order_import_columns';
import { applyTenantMigrationsInOrder, createTenantDataSource } from './runner';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 222: DB_NAME debe ser test o iwana_it_*; crea y elimina dos schemas tenant efímeros.',
  );
}

interface TenantFixture {
  schema: string;
  tenantId: string;
}

/** A recibe filas MIGRATION/TAREA y no baja; B queda limpio y sí baja (dos schemas tenant). */
const tenantA: TenantFixture = {
  schema: ephemeralSchemaName('tenant_wo_import_222_a_'),
  tenantId: randomUUID(),
};
const tenantB: TenantFixture = {
  schema: ephemeralSchemaName('tenant_wo_import_222_b_'),
  tenantId: randomUUID(),
};

const BASE_LABELS = ['CRM', 'ASSURANCE', 'PROVISIONING', 'MANUAL', 'TASKS'];

function quote(schema: string): string {
  return `"${schema.replaceAll('"', '""')}"`;
}

describeWithDb(
  'Migración 222 — columnas de importación de órdenes de trabajo sobre PostgreSQL real',
  () => {
    let dataSource: DataSource | undefined;
    const migration = new WorkOrderImportColumns2220000000222();

    function ds(): DataSource {
      if (!dataSource) throw new Error('DataSource de integración no inicializado.');
      return dataSource;
    }

    async function labels(schema: string): Promise<string[]> {
      const rows = (await ds().query(
        `SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
          WHERE t.typname = 'work_order_source_context' AND t.typnamespace = $1::regnamespace
          ORDER BY e.enumsortorder`,
        [schema],
      )) as Array<{ enumlabel: string }>;
      return rows.map((row) => row.enumlabel);
    }

    async function columns(schema: string): Promise<string[]> {
      const rows = (await ds().query(
        `SELECT table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' ||
                COALESCE(character_maximum_length::text, '') AS col
           FROM information_schema.columns
          WHERE table_schema = $1
            AND ((table_name = 'work_orders' AND column_name IN ('external_id', 'import_batch_id'))
              OR (table_name = 'ticket_work_order_links' AND column_name = 'import_batch_id'))
          ORDER BY 1`,
        [schema],
      )) as Array<{ col: string }>;
      return rows.map((row) => row.col);
    }

    async function indexes(schema: string): Promise<Record<string, string>> {
      const rows = (await ds().query(
        `SELECT indexname, indexdef FROM pg_indexes
          WHERE schemaname = $1
            AND indexname IN ('uq_work_orders_tenant_external_id', 'idx_work_orders_import_batch',
                              'idx_ticket_wo_links_import_batch')`,
        [schema],
      )) as Array<{ indexname: string; indexdef: string }>;
      return Object.fromEntries(rows.map((row) => [row.indexname, row.indexdef]));
    }

    async function entityCheck(schema: string): Promise<string | null> {
      const rows = (await ds().query(
        `SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
          WHERE c.conrelid = ($1 || '.migration_staging_records')::regclass
            AND c.conname = 'chk_migration_staging_records_entity'`,
        [quote(schema)],
      )) as Array<{ def: string }>;
      return rows[0]?.def ?? null;
    }

    async function oldTypeLeftovers(schema: string): Promise<number> {
      const rows = (await ds().query(
        `SELECT COUNT(*)::int AS total FROM pg_type
          WHERE typname = 'work_order_source_context_old' AND typnamespace = $1::regnamespace`,
        [schema],
      )) as Array<{ total: number }>;
      return rows[0]?.total ?? 0;
    }

    /** Ejecuta en una transacción con el search_path del tenant, como el runner. */
    async function inSchema<T>(schema: string, work: (qr: QueryRunner) => Promise<T>): Promise<T> {
      const qr = ds().createQueryRunner();
      await qr.connect();
      try {
        await qr.startTransaction();
        await qr.query(`SET LOCAL search_path TO ${quote(schema)}`);
        const result = await work(qr);
        await qr.commitTransaction();
        return result;
      } catch (error) {
        if (qr.isTransactionActive) await qr.rollbackTransaction();
        throw error;
      } finally {
        await qr.release();
      }
    }

    /** `externalId` ausente: omite la columna (para schemas donde la 222 ya se bajó). */
    async function insertMigrationWorkOrder(
      tenant: TenantFixture,
      externalId?: string | null,
    ): Promise<void> {
      const withExternal = externalId !== undefined;
      await inSchema(tenant.schema, (qr) =>
        qr.query(
          `INSERT INTO work_orders
             (tenant_id, code, type, assigned_user_id, source_context, source_ref, summary,
              created_by${withExternal ? ', external_id' : ''})
           VALUES ($1, $2, 'TECHNICAL_VISIT', $3, 'MIGRATION', $4, 'Orden ficticia', $3${
             withExternal ? ', $5' : ''
           })`,
          [
            tenant.tenantId,
            `WO-222-${randomBytes(3).toString('hex')}`,
            randomUUID(),
            randomUUID(),
            ...(withExternal ? [externalId] : []),
          ],
        ),
      );
    }

    async function insertMigrationVisitRequest(tenant: TenantFixture): Promise<void> {
      await inSchema(tenant.schema, (qr) =>
        qr.query(
          `INSERT INTO visit_requests
             (tenant_id, status, origin_context, origin_ref, work_type, priority, title,
              requested_by_user_id)
           VALUES ($1, 'PENDING', 'MIGRATION', $2, 'TECHNICAL_VISIT', 'NORMAL', 'Visita ficticia', $3)`,
          [tenant.tenantId, randomUUID(), randomUUID()],
        ),
      );
    }

    async function insertTareaStaging(tenant: TenantFixture): Promise<string> {
      const batchId = randomUUID();
      await inSchema(tenant.schema, async (qr) => {
        await qr.query(
          `INSERT INTO migration_batches (id, tenant_id, source, status, created_by)
           VALUES ($1, $2, 'UISP_ZIP', 'SIMULADO', $3)`,
          [batchId, tenant.tenantId, randomUUID()],
        );
        await qr.query(
          `INSERT INTO migration_staging_records
             (tenant_id, batch_id, entity, external_id, payload_encrypted)
           VALUES ($1, $2, 'TAREA', 'uisp:job:501', 'cifrado-sintetico')`,
          [tenant.tenantId, batchId],
        );
      });
      return batchId;
    }

    async function deleteImportedRows(tenant: TenantFixture, batchId?: string): Promise<void> {
      await inSchema(tenant.schema, async (qr) => {
        await qr.query(`DELETE FROM work_orders WHERE source_context::text = 'MIGRATION'`);
        await qr.query(`DELETE FROM visit_requests WHERE origin_context::text = 'MIGRATION'`);
        if (batchId) {
          await qr.query(`DELETE FROM migration_staging_records WHERE batch_id = $1`, [batchId]);
          await qr.query(`DELETE FROM migration_batches WHERE id = $1`, [batchId]);
        }
      });
    }

    async function rowCounts(schema: string): Promise<{ wo: number; vr: number; st: number }> {
      const rows = (await ds().query(
        `SELECT
           (SELECT COUNT(*)::int FROM ${quote(schema)}.work_orders
             WHERE source_context::text = 'MIGRATION') AS wo,
           (SELECT COUNT(*)::int FROM ${quote(schema)}.visit_requests
             WHERE origin_context::text = 'MIGRATION') AS vr,
           (SELECT COUNT(*)::int FROM ${quote(schema)}.migration_staging_records
             WHERE entity = 'TAREA') AS st`,
      )) as Array<{ wo: number; vr: number; st: number }>;
      return rows[0]!;
    }

    beforeAll(async () => {
      const credentials = resolveMigrationDbCredentials();
      dataSource = new DataSource({
        type: 'postgres',
        host: process.env['DB_HOST'] ?? 'localhost',
        port: Number.parseInt(process.env['DB_PORT'] ?? '5432', 10),
        username: credentials.username,
        password: credentials.password,
        database: process.env['DB_NAME'] ?? '',
        entities: [],
        migrations: [],
        synchronize: false,
        logging: false,
        extra: { max: 2, min: 1, connectionTimeoutMillis: 5_000 },
      });
      await dataSource.initialize();

      for (const tenant of [tenantA, tenantB]) {
        await dataSource.query(`CREATE SCHEMA ${quote(tenant.schema)}`);
        await dataSource.query(
          `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
           VALUES ($1, 'Migración 222 sintético', $2, $3, 'ACTIVE', 'm222@example.invalid')`,
          [tenant.tenantId, tenant.schema.replaceAll('_', '-'), tenant.schema],
        );
        const tenantDs = createTenantDataSource(dataSource, tenant.schema, `m222-${tenant.schema}`);
        await tenantDs.initialize();
        try {
          await applyTenantMigrationsInOrder(tenantDs);
        } finally {
          await tenantDs.destroy();
        }
      }
    }, 300_000);

    afterAll(async () => {
      if (!dataSource?.isInitialized) return;
      try {
        for (const tenant of [tenantA, tenantB]) {
          await dataSource.query(`DROP SCHEMA IF EXISTS ${quote(tenant.schema)} CASCADE`);
          await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenant.tenantId]);
        }
      } finally {
        await dataSource.destroy();
      }
    });

    it('up: la cadena del runner deja columnas, índices parciales, enum y CHECK en ambos schemas', async () => {
      for (const tenant of [tenantA, tenantB]) {
        expect(await columns(tenant.schema)).toEqual([
          'ticket_work_order_links.import_batch_id:uuid:YES:',
          'work_orders.external_id:character varying:YES:64',
          'work_orders.import_batch_id:uuid:YES:',
        ]);
        const found = await indexes(tenant.schema);
        expect(Object.keys(found).sort()).toEqual([
          'idx_ticket_wo_links_import_batch',
          'idx_work_orders_import_batch',
          'uq_work_orders_tenant_external_id',
        ]);
        expect(found['uq_work_orders_tenant_external_id']).toMatch(
          /UNIQUE INDEX .*\(tenant_id, external_id\) WHERE \(external_id IS NOT NULL\)/u,
        );
        expect(found['idx_work_orders_import_batch']).toMatch(
          /\(import_batch_id\) WHERE \(import_batch_id IS NOT NULL\)/u,
        );
        expect(found['idx_ticket_wo_links_import_batch']).toMatch(
          /\(import_batch_id\) WHERE \(import_batch_id IS NOT NULL\)/u,
        );
        expect(await labels(tenant.schema)).toEqual([...BASE_LABELS, 'MIGRATION']);
        expect(await entityCheck(tenant.schema)).toContain("'TAREA'");
      }
      const applied = (await ds().query(
        `SELECT COUNT(*)::int AS total FROM ${quote(tenantA.schema)}.typeorm_migrations WHERE name = $1`,
        [migration.name],
      )) as Array<{ total: number }>;
      expect(applied[0]?.total).toBe(1);
    });

    it('up es idempotente y el índice único impide repetir external_id solo dentro del tenant', async () => {
      await inSchema(tenantA.schema, (qr) => migration.up(qr));
      expect((await labels(tenantA.schema)).filter((label) => label === 'MIGRATION')).toHaveLength(
        1,
      );

      await insertMigrationWorkOrder(tenantA, 'uisp:job:9001');
      await expect(insertMigrationWorkOrder(tenantA, 'uisp:job:9001')).rejects.toMatchObject({
        driverError: { code: '23505' },
      });
      // Sin external_id (NULL) no hay colisión; otro tenant (otro schema) tampoco.
      await insertMigrationWorkOrder(tenantA, null);
      await insertMigrationWorkOrder(tenantA, null);
      await insertMigrationWorkOrder(tenantB, 'uisp:job:9001');
      await deleteImportedRows(tenantB);
    });

    it('down con una OT MIGRATION aborta con error claro y no cambia nada', async () => {
      expect((await rowCounts(tenantA.schema)).wo).toBeGreaterThan(0);
      const before = {
        columns: await columns(tenantA.schema),
        indexes: await indexes(tenantA.schema),
        labels: await labels(tenantA.schema),
        check: await entityCheck(tenantA.schema),
        counts: await rowCounts(tenantA.schema),
      };

      await expect(inSchema(tenantA.schema, (qr) => migration.down(qr))).rejects.toThrow(
        /Rollback de WorkOrderImportColumns bloqueado.*work_orders con origen MIGRATION=[1-9]/su,
      );

      expect({
        columns: await columns(tenantA.schema),
        indexes: await indexes(tenantA.schema),
        labels: await labels(tenantA.schema),
        check: await entityCheck(tenantA.schema),
        counts: await rowCounts(tenantA.schema),
      }).toEqual(before);
    });

    it('down con una solicitud de visita MIGRATION o una intermedia TAREA también aborta', async () => {
      await deleteImportedRows(tenantA);
      expect(await rowCounts(tenantA.schema)).toEqual({ wo: 0, vr: 0, st: 0 });

      await insertMigrationVisitRequest(tenantA);
      await expect(inSchema(tenantA.schema, (qr) => migration.down(qr))).rejects.toThrow(
        /visit_requests con origen MIGRATION=1/u,
      );
      await deleteImportedRows(tenantA);

      const batchId = await insertTareaStaging(tenantA);
      await expect(inSchema(tenantA.schema, (qr) => migration.down(qr))).rejects.toThrow(
        /intermedias con entidad TAREA=1/u,
      );
      expect(await labels(tenantA.schema)).toContain('MIGRATION');
      expect(await columns(tenantA.schema)).toHaveLength(3);
      await deleteImportedRows(tenantA, batchId);
    });

    it('down limpio retira columnas, índices, MIGRATION y TAREA sin tocar al otro tenant', async () => {
      const staged = await insertTareaStaging(tenantA);
      await inSchema(tenantB.schema, (qr) => migration.down(qr));

      expect(await columns(tenantB.schema)).toEqual([]);
      expect(await indexes(tenantB.schema)).toEqual({});
      expect(await labels(tenantB.schema)).toEqual(BASE_LABELS);
      expect(await oldTypeLeftovers(tenantB.schema)).toBe(0);
      const check = await entityCheck(tenantB.schema);
      expect(check).not.toBeNull();
      expect(check).not.toContain("'TAREA'");
      const typed = (await ds().query(
        `SELECT c.table_name || '.' || c.column_name || ':' || c.udt_schema || '.' || c.udt_name AS col
           FROM information_schema.columns c
          WHERE c.table_schema = $1
            AND ((c.table_name = 'work_orders' AND c.column_name = 'source_context')
              OR (c.table_name = 'visit_requests' AND c.column_name = 'origin_context'))
          ORDER BY 1`,
        [tenantB.schema],
      )) as Array<{ col: string }>;
      expect(typed.map((row) => row.col)).toEqual([
        `visit_requests.origin_context:${tenantB.schema}.work_order_source_context`,
        `work_orders.source_context:${tenantB.schema}.work_order_source_context`,
      ]);
      await expect(insertMigrationWorkOrder(tenantB)).rejects.toMatchObject({
        driverError: { code: '22P02' },
      });
      await expect(insertTareaStaging(tenantB)).rejects.toMatchObject({
        driverError: { code: '23514' },
      });

      // A conserva todo: el down de B no ve su enum ni su CHECK.
      expect(await columns(tenantA.schema)).toHaveLength(3);
      expect(await labels(tenantA.schema)).toEqual([...BASE_LABELS, 'MIGRATION']);
      expect(await entityCheck(tenantA.schema)).toContain("'TAREA'");
      expect((await rowCounts(tenantA.schema)).st).toBe(1);
      await deleteImportedRows(tenantA, staged);
    });

    it('up de nuevo en B restaura todo y vuelve a admitir OT MIGRATION e intermedias TAREA', async () => {
      await inSchema(tenantB.schema, (qr) => migration.up(qr));

      expect(await columns(tenantB.schema)).toHaveLength(3);
      expect(Object.keys(await indexes(tenantB.schema))).toHaveLength(3);
      expect(await labels(tenantB.schema)).toEqual([...BASE_LABELS, 'MIGRATION']);
      expect(await entityCheck(tenantB.schema)).toContain("'TAREA'");
      await expect(insertMigrationWorkOrder(tenantB, 'uisp:job:1')).resolves.toBeUndefined();
      const batchId = await insertTareaStaging(tenantB);
      expect(batchId).toMatch(/^[0-9a-f-]{36}$/u);
      await expect(insertMigrationWorkOrder(tenantB, 'uisp:job:1')).rejects.toMatchObject({
        driverError: { code: '23505' },
      });
    });
  },
);
