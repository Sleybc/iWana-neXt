import { MigrationInterface, QueryRunner } from 'typeorm';

const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';

/**
 * Migración 223 — CUN de la PQR (spec 2026-11-29 §3.1, D-6; Circular SIC 5 de 2022, 3.1.1).
 *
 * Schema tenant. Cambios:
 * - `support_tickets.pqr_cun varchar(16) NULL`: CUN compuesto; nulo fuera de PQR o con el IO
 *   pendiente. Índice único parcial por `(tenant_id, pqr_cun)`.
 * - `support_tickets.pqr_cun_year smallint NULL` y `pqr_cun_seq bigint NULL`: año (Bogotá) y
 *   consecutivo reservados al crear la PQR, aunque falte el IO (G0-5). Índice único parcial por
 *   `(tenant_id, pqr_cun_year, pqr_cun_seq)`. Índice parcial de pendientes por `tenant_id`.
 * - `pqr_cun_counters (tenant_id, year, last_seq)`: contador sin huecos; se incrementa con
 *   `INSERT … ON CONFLICT DO UPDATE` en la transacción que crea la PQR.
 * - Backfill (G0-4): reserva año y consecutivo a las PQR existentes por orden de `created_at`.
 *   El CUN queda pendiente: se compone cuando la empresa configura su IO.
 *
 * Sin NOT NULL, CHECK ni FK: no es excepción síncrona de ADR-107 D3 (G0-6).
 * Reversibilidad: `down()` retira tabla, índices y columnas. Si hay CUN emitidos (pueden estar ya
 * comunicados a usuarios y no se reutilizan, SIC 3.10), aborta salvo
 * `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true`; lo indicado es restaurar desde backup. Las
 * reservas sin CUN compuesto se pierden sin guarda: un nuevo `up()` las vuelve a numerar.
 */
/** PQR con CUN emitido; 0 si la columna ya no existe (down repetido). */
async function countEmittedCun(queryRunner: QueryRunner): Promise<number> {
  const column = (await queryRunner.query(
    `SELECT 1 FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = 'support_tickets' AND column_name = 'pqr_cun'`,
  )) as unknown[];
  if (column.length === 0) return 0;
  const rows = (await queryRunner.query(
    `SELECT COUNT(*)::int AS total FROM support_tickets WHERE pqr_cun IS NOT NULL`,
  )) as Array<{ total: number }>;
  return Number(rows[0]?.total ?? 0);
}

export class PqrCun2230000000223 implements MigrationInterface {
  name = 'PqrCun2230000000223';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE support_tickets
        ADD COLUMN IF NOT EXISTS pqr_cun varchar(16) NULL,
        ADD COLUMN IF NOT EXISTS pqr_cun_year smallint NULL,
        ADD COLUMN IF NOT EXISTS pqr_cun_seq bigint NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_support_tickets_tenant_pqr_cun
        ON support_tickets (tenant_id, pqr_cun) WHERE pqr_cun IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_support_tickets_tenant_pqr_cun_seq
        ON support_tickets (tenant_id, pqr_cun_year, pqr_cun_seq) WHERE pqr_cun_seq IS NOT NULL
    `);
    // Pendientes por empresa: cada creación con IO los busca para componerlos.
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS ix_support_tickets_pqr_cun_pending
        ON support_tickets (tenant_id) WHERE pqr_cun IS NULL AND pqr_cun_seq IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS pqr_cun_counters (
        tenant_id uuid NOT NULL,
        year smallint NOT NULL,
        last_seq bigint NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (tenant_id, year)
      )
    `);
    // G0-4: PQR existentes, en orden de radicación, con el año de Bogotá.
    await queryRunner.query(`
      WITH numbered AS (
        SELECT id,
               EXTRACT(YEAR FROM created_at AT TIME ZONE 'America/Bogota')::smallint AS y,
               ROW_NUMBER() OVER (
                 PARTITION BY tenant_id, EXTRACT(YEAR FROM created_at AT TIME ZONE 'America/Bogota')
                 ORDER BY created_at, id
               ) AS seq
          FROM support_tickets
         WHERE type::text = 'PQR' AND pqr_cun_seq IS NULL
      )
      UPDATE support_tickets st
         SET pqr_cun_year = n.y, pqr_cun_seq = n.seq
        FROM numbered n
       WHERE st.id = n.id
    `);
    await queryRunner.query(`
      INSERT INTO pqr_cun_counters (tenant_id, year, last_seq)
      SELECT tenant_id, pqr_cun_year, MAX(pqr_cun_seq)
        FROM support_tickets
       WHERE pqr_cun_seq IS NOT NULL
       GROUP BY tenant_id, pqr_cun_year
      ON CONFLICT (tenant_id, year) DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const total = await countEmittedCun(queryRunner);
    if (total > 0 && process.env[DESTRUCTIVE_DOWN_ENV_VAR] !== 'true') {
      throw new Error(
        `Rollback de PqrCun2230000000223 bloqueado: ${total} PQR con CUN emitido. ` +
          `Un CUN comunicado no se reutiliza ni se recalcula. Restaure backup, o exporte ` +
          `${DESTRUCTIVE_DOWN_ENV_VAR}=true para descartarlos.`,
      );
    }
    await queryRunner.query(`DROP TABLE IF EXISTS pqr_cun_counters`);
    await queryRunner.query(`DROP INDEX IF EXISTS ix_support_tickets_pqr_cun_pending`);
    await queryRunner.query(`DROP INDEX IF EXISTS uq_support_tickets_tenant_pqr_cun_seq`);
    await queryRunner.query(`DROP INDEX IF EXISTS uq_support_tickets_tenant_pqr_cun`);
    await queryRunner.query(`
      ALTER TABLE support_tickets
        DROP COLUMN IF EXISTS pqr_cun_seq,
        DROP COLUMN IF EXISTS pqr_cun_year,
        DROP COLUMN IF EXISTS pqr_cun
    `);
  }
}
