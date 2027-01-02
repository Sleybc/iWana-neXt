import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  PurgeExecutionOrderTransitionNote2570000000257,
  purgeFunctionSql,
} from './257_purge_execution_order_transition_note';

const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';

/** Lo que cambia en la función de purga respecto de la 257; cada texto aparece una sola vez. */
const PURGE_CHANGES: ReadonlyArray<readonly [from: RegExp, to: string]> = [
  [
    /-- asientos de OT vencidas\. Vence a los 24 meses del cierre o/u,
    '-- asientos de OT vencidas. Vence a los 24 meses (más los ampliados) del cierre o',
  ],
  [
    /COALESCE\([^;]*?o\.closed_at\s+\) <= NOW\(\) - INTERVAL '24 months'/u,
    `execution_order_history_expires_at(
               o.tenant_id, o.id, o.closed_at, o.retention_extension_months
             ) <= NOW()`,
  ],
  [
    /ORDER BY t\.changed_at, t\.id\s+LIMIT batch_size/u,
    `ORDER BY t.changed_at, t.id
           LIMIT batch_size
           -- Una orden ocupada se trata en la corrida siguiente; al bloquearla se releen sus meses.
           FOR UPDATE OF o SKIP LOCKED`,
  ],
];

function purgeWithExtensionSql(): string {
  return PURGE_CHANGES.reduce((sql, [from, to]) => {
    // Sin esta comprobación, la purga quedaría sin las ampliaciones y las borraría en silencio.
    if (!from.test(sql)) throw new Error(`Migración 258: la función de la 257 no contiene ${from}`);
    return sql.replace(from, to);
  }, purgeFunctionSql(true));
}

/**
 * Migración 258: ampliación, orden por orden, del plazo que conserva motivo, autor y nota.
 *
 * - `execution_orders.retention_extension_months`: meses sumados a los 24, de 0 a 24.
 * - `execution_order_history_expires_at`: único cálculo del vencimiento, que comparten la purga y
 *   la API. Recibe los datos de la orden en vez de leerla, para que la purga use los de la fila que
 *   acaba de bloquear. Suma en UTC y en un solo intervalo; nulo si el cierre no se puede calcular.
 * - La purga usa ese vencimiento y salta las órdenes que otra transacción tiene bloqueadas.
 *
 * Con 0 meses equivale a la 257, salvo un cierre de 29 de febrero, que vence un día antes.
 *
 * Schema: tenant. Reversible: `down()` restaura la función de la 257 y quita la columna. Se pierden
 * las ampliaciones y la purga siguiente borra lo que retenían, así que si hay alguna se niega,
 * salvo `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true`.
 */
export class ExtendExecutionOrderRetention2580000000258 implements MigrationInterface {
  name = 'ExtendExecutionOrderRetention2580000000258';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE execution_orders
        ADD COLUMN IF NOT EXISTS retention_extension_months SMALLINT NOT NULL DEFAULT 0
          CONSTRAINT chk_execution_orders_retention_extension
          CHECK (retention_extension_months BETWEEN 0 AND 24)
    `);
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION execution_order_history_expires_at(
        p_tenant_id UUID,
        p_order_id UUID,
        p_closed_at TIMESTAMPTZ,
        p_extension_months INTEGER
      )
       RETURNS TIMESTAMPTZ
       LANGUAGE sql
       STABLE
       AS $function$
         SELECT (
           COALESCE(
             (
               SELECT MAX(s.changed_at)
               FROM execution_order_status_transitions s
               WHERE s.execution_order_id = p_order_id
                 AND s.tenant_id = p_tenant_id
                 AND s.to_status IN ('COMPLETED', 'COMPLETED_WITH_OBSERVATIONS', 'NOT_EXECUTED', 'CANCELLED')
                 AND s.correction_of_id IS NULL
             ),
             p_closed_at
           ) AT TIME ZONE 'UTC' + make_interval(months => 24 + p_extension_months)
         ) AT TIME ZONE 'UTC'
       $function$
    `);
    await queryRunner.query(purgeWithExtensionSql());
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (process.env[DESTRUCTIVE_DOWN_ENV_VAR] !== 'true') {
      const [found] = (await queryRunner.query(`
        SELECT COUNT(*)::int AS total FROM execution_orders WHERE retention_extension_months > 0
      `)) as Array<{ total: number }>;
      if (found && found.total > 0) {
        throw new Error(
          `Migración 258: ${found.total} órdenes tienen el plazo ampliado y down() lo quitaría. ` +
            `Para continuar de forma destructiva, exporte ${DESTRUCTIVE_DOWN_ENV_VAR}=true.`,
        );
      }
    }
    await new PurgeExecutionOrderTransitionNote2570000000257().up(queryRunner);
    await queryRunner.query(`
      DROP FUNCTION IF EXISTS execution_order_history_expires_at(UUID, UUID, TIMESTAMPTZ, INTEGER)
    `);
    await queryRunner.query(`
      ALTER TABLE execution_orders DROP COLUMN IF EXISTS retention_extension_months
    `);
  }
}
