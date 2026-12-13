import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migración 239: llaves de idempotencia de `POST /tasks`.
 *
 * Reenviar «Nueva visita» desde Programación repetía la creación de la tarea. La llave
 * (`Idempotency-Key`) se guarda como HMAC junto al HMAC del cuerpo, en la misma transacción que
 * crea la tarea, y es única por tenant y llave. `ON DELETE CASCADE`: el registro no sobrevive a
 * su tarea (la tarea es el dato; la llave solo apunta a ella y no guarda PII).
 *
 * Schema: tenant. Reversible: `down()` solo borra la tabla de llaves, que se puede regenerar
 * (una llave perdida solo vuelve a permitir una creación nueva).
 */
export class CreateOperationalTaskIdempotencyRecords2390000000239 implements MigrationInterface {
  name = 'CreateOperationalTaskIdempotencyRecords2390000000239';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS operational_task_idempotency_records (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL,
        key_hmac CHAR(64) NOT NULL,
        payload_hmac CHAR(64) NOT NULL,
        task_id UUID NOT NULL
          CONSTRAINT fk_operational_task_idempotency_task
          REFERENCES operational_tasks(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_operational_task_idempotency_key
        ON operational_task_idempotency_records (tenant_id, key_hmac)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_operational_task_idempotency_task
        ON operational_task_idempotency_records (task_id)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS operational_task_idempotency_records`);
  }
}
