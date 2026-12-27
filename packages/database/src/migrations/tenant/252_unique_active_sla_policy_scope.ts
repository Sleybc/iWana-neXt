import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migracion 252: una sola regla de tiempos de atención activa por tipo y prioridad (MOD00 §14.6).
 * Entre duplicadas queda activa la más reciente: cuál ganaba antes no se puede saber (`getOne()`
 * sin orden). No borra filas. El `down()` solo quita el índice: NO reactiva lo desactivado.
 */
export class UniqueActiveSlaPolicyScope2520000000252 implements MigrationInterface {
  name = 'UniqueActiveSlaPolicyScope2520000000252';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Nadie puede crear una regla entre la limpieza y el índice.
    await queryRunner.query(`LOCK TABLE ticket_sla_policies IN SHARE ROW EXCLUSIVE MODE`);
    await queryRunner.query(`
      WITH deactivated AS (
        UPDATE ticket_sla_policies
           SET is_active = FALSE, updated_at = NOW()
         WHERE id IN (
           SELECT id FROM (
             SELECT id, ROW_NUMBER() OVER (
                      PARTITION BY tenant_id, applies_to_type, applies_to_priority
                      ORDER BY created_at DESC, id DESC
                    ) AS position
               FROM ticket_sla_policies
              WHERE is_active
           ) ranked
           WHERE position > 1
         )
        RETURNING id, tenant_id
      )
      INSERT INTO audit_logs (tenant_id, action, entity_type, entity_id, old_value, new_value)
      SELECT tenant_id, 'UPDATE', 'TicketSlaPolicy', id::text,
             '{"isActive": true}'::jsonb,
             '{"isActive": false, "reason": "MIGRACION_252", "_auditChangedFields": ["isActive"]}'::jsonb
        FROM deactivated
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_ticket_sla_policies_active_scope
        ON ticket_sla_policies (tenant_id, applies_to_type, applies_to_priority)
        NULLS NOT DISTINCT
        WHERE is_active
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS uq_ticket_sla_policies_active_scope`);
  }
}
