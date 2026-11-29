import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migración 222 — columnas de importación de órdenes de trabajo (UISP ola D, tareas por API;
 * ADR-110 D18, plan 2026-11-28 Tarea 2).
 *
 * Schema tenant. Cambios:
 * - `work_orders.external_id varchar(64) NULL` con índice único parcial
 *   `uq_work_orders_tenant_external_id (tenant_id, external_id) WHERE external_id IS NOT NULL`:
 *   idempotencia de la OT importada de UISP.
 * - `work_orders.import_batch_id uuid NULL` con índice parcial `idx_work_orders_import_batch`:
 *   identifica las OT de un lote para revertirlo.
 * - Enum `work_order_source_context`: añade `MIGRATION` (patrón de la 152). Lo usan
 *   `work_orders.source_context` y `visit_requests.origin_context`.
 * - `ticket_work_order_links.import_batch_id uuid NULL` con índice parcial
 *   `idx_ticket_wo_links_import_batch`: los enlaces importados no bloquean la reversión del
 *   propio lote.
 * - `migration_staging_records`: el CHECK `chk_migration_staging_records_entity` (194) se
 *   reemplaza por uno que añade `TAREA`.
 *
 * Transacción: corre en la transacción por migración del runner. `ALTER TYPE … ADD VALUE` es
 * válido dentro de ella mientras el valor nuevo no se use antes del commit; esta migración no
 * lo usa. La guarda filtra por `current_schema()` para no ver el enum de otro tenant (ver 058
 * y 152).
 *
 * Reversibilidad: `down()` aborta con error claro, sin borrar nada, si existen filas
 * `source_context = 'MIGRATION'` (en `work_orders` o `visit_requests`) o intermedias con
 * `entity = 'TAREA'`. Sin ellas, retira índices y columnas, recrea el enum sin `MIGRATION`
 * (PostgreSQL no permite DROP VALUE) y restaura el CHECK de la 194. Sin backfill.
 */
export class WorkOrderImportColumns2220000000222 implements MigrationInterface {
  name = 'WorkOrderImportColumns2220000000222';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE work_orders
        ADD COLUMN IF NOT EXISTS external_id varchar(64) NULL,
        ADD COLUMN IF NOT EXISTS import_batch_id uuid NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_work_orders_tenant_external_id
        ON work_orders (tenant_id, external_id) WHERE external_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_work_orders_import_batch
        ON work_orders (import_batch_id) WHERE import_batch_id IS NOT NULL
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_enum e
          JOIN pg_type t ON t.oid = e.enumtypid
          WHERE t.typname = 'work_order_source_context'
            AND t.typnamespace = current_schema()::regnamespace
            AND e.enumlabel = 'MIGRATION'
        ) THEN
          ALTER TYPE work_order_source_context ADD VALUE 'MIGRATION';
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      ALTER TABLE ticket_work_order_links
        ADD COLUMN IF NOT EXISTS import_batch_id uuid NULL
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_ticket_wo_links_import_batch
        ON ticket_work_order_links (import_batch_id) WHERE import_batch_id IS NOT NULL
    `);

    await queryRunner.query(
      `ALTER TABLE migration_staging_records DROP CONSTRAINT IF EXISTS chk_migration_staging_records_entity`,
    );
    await queryRunner.query(`
      ALTER TABLE migration_staging_records
        ADD CONSTRAINT chk_migration_staging_records_entity
        CHECK (entity IN ('SUSCRIPTOR','CONTRATO','DOCUMENTO_COBRO','PAGO','TICKET','SOPORTE_DOCUMENTAL','TAREA'))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const usage = (await queryRunner.query(`
      SELECT
        (SELECT COUNT(*)::int FROM work_orders WHERE source_context::text = 'MIGRATION') AS "workOrders",
        (SELECT COUNT(*)::int FROM visit_requests WHERE origin_context::text = 'MIGRATION') AS "visitRequests",
        (SELECT COUNT(*)::int FROM migration_staging_records WHERE entity = 'TAREA') AS "staging"
    `)) as Array<{ workOrders: number; visitRequests: number; staging: number }>;
    const workOrders = usage[0]?.workOrders ?? 0;
    const visitRequests = usage[0]?.visitRequests ?? 0;
    const staging = usage[0]?.staging ?? 0;

    if (workOrders > 0 || visitRequests > 0 || staging > 0) {
      throw new Error(
        `Rollback de WorkOrderImportColumns bloqueado: hay datos de tareas importadas ` +
          `(work_orders con origen MIGRATION=${workOrders}, visit_requests con origen MIGRATION=${visitRequests}, ` +
          `intermedias con entidad TAREA=${staging}). Revierta o purgue esos lotes antes de bajar la migración.`,
      );
    }

    await queryRunner.query(
      `ALTER TABLE migration_staging_records DROP CONSTRAINT IF EXISTS chk_migration_staging_records_entity`,
    );
    await queryRunner.query(`
      ALTER TABLE migration_staging_records
        ADD CONSTRAINT chk_migration_staging_records_entity
        CHECK (entity IN ('SUSCRIPTOR','CONTRATO','DOCUMENTO_COBRO','PAGO','TICKET','SOPORTE_DOCUMENTAL'))
    `);

    await queryRunner.query('DROP INDEX IF EXISTS idx_ticket_wo_links_import_batch');
    await queryRunner.query(
      `ALTER TABLE ticket_work_order_links DROP COLUMN IF EXISTS import_batch_id`,
    );

    await queryRunner.query('DROP INDEX IF EXISTS idx_work_orders_import_batch');
    await queryRunner.query('DROP INDEX IF EXISTS uq_work_orders_tenant_external_id');
    await queryRunner.query(`
      ALTER TABLE work_orders
        DROP COLUMN IF EXISTS import_batch_id,
        DROP COLUMN IF EXISTS external_id
    `);

    await queryRunner.query(`
      ALTER TYPE work_order_source_context
      RENAME TO work_order_source_context_old
    `);
    await queryRunner.query(`
      CREATE TYPE work_order_source_context AS ENUM (
        'CRM', 'ASSURANCE', 'PROVISIONING', 'TASKS', 'MANUAL'
      )
    `);
    await queryRunner.query(`
      ALTER TABLE work_orders
      ALTER COLUMN source_context TYPE work_order_source_context
      USING source_context::text::work_order_source_context
    `);
    await queryRunner.query(`
      ALTER TABLE visit_requests
      ALTER COLUMN origin_context TYPE work_order_source_context
      USING origin_context::text::work_order_source_context
    `);
    await queryRunner.query(`DROP TYPE IF EXISTS work_order_source_context_old`);
  }
}
