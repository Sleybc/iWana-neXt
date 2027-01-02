import { MigrationInterface, QueryRunner } from 'typeorm';
import { TRANSITION_RETENTION_ANONYMIZED_SENTINEL } from './134_anonymize_execution_order_transition_retention';

/** Función de purga tal como la dejó la 134; con `clearNote`, el paso 6 vacía además la nota. */
export const purgeFunctionSql = (clearNote: boolean): string => `
      CREATE OR REPLACE FUNCTION purge_execution_order_retention_batch(batch_size INTEGER DEFAULT 500)
       RETURNS TABLE (
         idempotency_records_deleted BIGINT,
         outbox_events_deleted BIGINT,
         inbox_events_deleted BIGINT,
         audit_intents_deleted BIGINT,
         evidence_upload_intents_deleted BIGINT,
         status_transitions_anonymized BIGINT
       )
       LANGUAGE plpgsql
       AS $function$
       DECLARE
         deleted_count BIGINT;
         idempotency_deleted BIGINT := 0;
         outbox_deleted BIGINT := 0;
         inbox_deleted BIGINT := 0;
         audit_deleted BIGINT := 0;
         evidence_deleted BIGINT := 0;
         transitions_anonymized BIGINT := 0;
       BEGIN
         IF batch_size IS NULL OR batch_size < 1 OR batch_size > 10000 THEN
           RAISE EXCEPTION 'batch_size must be between 1 and 10000';
         END IF;

         WITH victims AS (
           SELECT id FROM execution_order_idempotency_records
           WHERE expires_at <= NOW()
             AND (
               result_status <> 'PENDING'
               OR created_at <= NOW() - INTERVAL '90 days'
             )
           ORDER BY expires_at, id
           LIMIT batch_size
         )
         DELETE FROM execution_order_idempotency_records target
         USING victims
         WHERE target.id = victims.id;
         GET DIAGNOSTICS deleted_count = ROW_COUNT;
         idempotency_deleted := deleted_count;

         WITH victims AS (
           SELECT id FROM execution_order_outbox_events
           WHERE published_at IS NOT NULL
             AND published_at <= NOW() - INTERVAL '30 days'
           ORDER BY published_at, id
           LIMIT batch_size
         )
         DELETE FROM execution_order_outbox_events target
         USING victims
         WHERE target.id = victims.id;
         GET DIAGNOSTICS deleted_count = ROW_COUNT;
         outbox_deleted := deleted_count;

         WITH victims AS (
           SELECT id FROM execution_order_inbox_events
           WHERE processed_at IS NOT NULL
             AND processed_at <= NOW() - INTERVAL '30 days'
           ORDER BY processed_at, id
           LIMIT batch_size
         )
         DELETE FROM execution_order_inbox_events target
         USING victims
         WHERE target.id = victims.id;
         GET DIAGNOSTICS deleted_count = ROW_COUNT;
         inbox_deleted := deleted_count;

         WITH victims AS (
           SELECT id FROM execution_order_audit_intents
           WHERE delivered_at IS NOT NULL
             AND delivered_at <= NOW() - INTERVAL '30 days'
           ORDER BY delivered_at, id
           LIMIT batch_size
         )
         DELETE FROM execution_order_audit_intents target
         USING victims
         WHERE target.id = victims.id;
         GET DIAGNOSTICS deleted_count = ROW_COUNT;
         audit_deleted := deleted_count;

         WITH victims AS (
           SELECT intent.id
           FROM execution_order_evidence_upload_intents intent
           WHERE intent.expires_at IS NOT NULL
             AND intent.expires_at <= NOW()
             AND NOT EXISTS (
               SELECT 1
               FROM execution_order_idempotency_records idem
               WHERE idem.evidence_upload_intent_id = intent.id
             )
           ORDER BY intent.expires_at, intent.id
           LIMIT batch_size
         )
         DELETE FROM execution_order_evidence_upload_intents target
         USING victims
         WHERE target.id = victims.id;
         GET DIAGNOSTICS deleted_count = ROW_COUNT;
         evidence_deleted := deleted_count;

         -- Paso 6 (MOD11 retención, dictamen B3 exigencia 3): anonimiza los
         -- asientos de OT vencidas. Vence a los 24 meses del cierre o
         -- cancelación: último asiento terminal no-corrección, en su defecto
         -- closed_at de la OT. La OT abierta nunca vence (filtro por estado
         -- del padre, no por antigüedad de la fila). Solo pierde el vínculo
         -- personal (actor + motivo${clearNote ? ' + nota' : ''}); la forma temporal sobrevive.
         WITH victims AS (
           SELECT t.id
           FROM execution_order_status_transitions t
           JOIN execution_orders o
             ON o.id = t.execution_order_id
            AND o.tenant_id = t.tenant_id
           WHERE t.changed_by IS NOT NULL
             AND t.changed_by <> '${TRANSITION_RETENTION_ANONYMIZED_SENTINEL}'::uuid
             AND o.status IN ('COMPLETED', 'COMPLETED_WITH_OBSERVATIONS', 'NOT_EXECUTED', 'CANCELLED')
             AND COALESCE(
               (
                 SELECT MAX(s.changed_at)
                 FROM execution_order_status_transitions s
                 WHERE s.execution_order_id = o.id
                   AND s.tenant_id = o.tenant_id
                   AND s.to_status IN ('COMPLETED', 'COMPLETED_WITH_OBSERVATIONS', 'NOT_EXECUTED', 'CANCELLED')
                   AND s.correction_of_id IS NULL
               ),
               o.closed_at
             ) <= NOW() - INTERVAL '24 months'
           ORDER BY t.changed_at, t.id
           LIMIT batch_size
         )
          UPDATE execution_order_status_transitions target
          SET changed_by = '${TRANSITION_RETENTION_ANONYMIZED_SENTINEL}'::uuid,
              reason = NULL${clearNote ? ', note = NULL' : ''}
          FROM victims
          WHERE target.id = victims.id;
         GET DIAGNOSTICS deleted_count = ROW_COUNT;
         transitions_anonymized := deleted_count;

         RETURN QUERY SELECT idempotency_deleted, outbox_deleted, inbox_deleted,
           audit_deleted, evidence_deleted, transitions_anonymized;
       END
       $function$`;

/**
 * Migración 257: la purga de retención vacía también la nota de un bloqueo o desbloqueo.
 *
 * La nota (256) vence con el motivo y el autor: 24 meses desde el cierre o la cancelación de la
 * orden. Mismas víctimas, plazo, centinela y tipo de retorno que la 134, así que basta
 * `CREATE OR REPLACE`.
 *
 * Schema: tenant. Reversible: `down()` restaura la función de la 134; las notas ya vaciadas no se
 * recuperan.
 */
export class PurgeExecutionOrderTransitionNote2570000000257 implements MigrationInterface {
  name = 'PurgeExecutionOrderTransitionNote2570000000257';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(purgeFunctionSql(true));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(purgeFunctionSql(false));
  }
}
