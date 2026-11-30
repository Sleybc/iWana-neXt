import { MigrationInterface, QueryRunner } from 'typeorm';

const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';

/**
 * Migración 224 — fecha de presentación de la PQR (spec 2026-11-29 §3.2, D-2).
 *
 * Schema tenant. Cambios:
 * - `support_tickets.pqr_received_at timestamptz NULL`: fecha de presentación; solo PQR. Se
 *   guarda aparte de `created_at` (abogado, 2026-11-30): el plazo corre desde la presentación.
 * - Backfill (§3.2.5): PQR existentes con `pqr_received_at = created_at` y
 *   `sla_resolve_by_at` = `deadline_at` de su registro `INITIAL_RESPONSE`. Así la bandeja ve
 *   el plazo legal que hoy queda solo en `ticket_pqr_records`.
 *
 * Sin NOT NULL, CHECK ni FK.
 * Reversibilidad: `down()` deja `sla_resolve_by_at` nulo en las PQR (estado anterior: el plazo
 * vivía solo en `ticket_pqr_records`) y retira la columna. Si alguna PQR tiene una fecha de
 * presentación distinta de su `created_at` (la puso o corrigió una persona y no se puede
 * reconstruir), aborta salvo `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true`; lo indicado es
 * restaurar desde backup.
 */
/** PQR con fecha de presentación propia; 0 si la columna ya no existe (down repetido). */
async function countManualReceivedAt(queryRunner: QueryRunner): Promise<number> {
  const column = (await queryRunner.query(
    `SELECT 1 FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = 'support_tickets' AND column_name = 'pqr_received_at'`,
  )) as unknown[];
  if (column.length === 0) return 0;
  const rows = (await queryRunner.query(
    `SELECT COUNT(*)::int AS total FROM support_tickets
      WHERE pqr_received_at IS NOT NULL AND pqr_received_at <> created_at`,
  )) as Array<{ total: number }>;
  return Number(rows[0]?.total ?? 0);
}

export class PqrReceivedAt2240000000224 implements MigrationInterface {
  name = 'PqrReceivedAt2240000000224';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS pqr_received_at timestamptz NULL
    `);
    await queryRunner.query(`
      UPDATE support_tickets SET pqr_received_at = created_at
       WHERE type::text = 'PQR' AND pqr_received_at IS NULL
    `);
    await queryRunner.query(`
      UPDATE support_tickets st SET sla_resolve_by_at = p.deadline_at
        FROM ticket_pqr_records p
       WHERE p.ticket_id = st.id AND p.tenant_id = st.tenant_id
         AND p.deadline_type::text = 'INITIAL_RESPONSE'
         AND st.type::text = 'PQR'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const total = await countManualReceivedAt(queryRunner);
    if (total > 0 && process.env[DESTRUCTIVE_DOWN_ENV_VAR] !== 'true') {
      throw new Error(
        `Rollback de PqrReceivedAt2240000000224 bloqueado: ${total} PQR con fecha de ` +
          `presentación distinta de su registro. Restaure backup, o exporte ` +
          `${DESTRUCTIVE_DOWN_ENV_VAR}=true para descartarlas.`,
      );
    }
    await queryRunner.query(`
      UPDATE support_tickets SET sla_resolve_by_at = NULL WHERE type::text = 'PQR'
    `);
    await queryRunner.query(`ALTER TABLE support_tickets DROP COLUMN IF EXISTS pqr_received_at`);
  }
}
