import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migración 256: nota del bloqueo y del desbloqueo de una orden.
 *
 * Hasta ahora la API recibía la nota y la descartaba. Va en columna propia, aparte de `reason`
 * (código), porque es texto libre: no viaja en eventos ni en auditoría y la supresión del titular
 * la borra. Los registros anteriores quedan en NULL.
 *
 * Schema: tenant. Reversible: `down()` borra la columna y solo pierde las notas.
 */
export class AddExecutionOrderTransitionNote2560000000256 implements MigrationInterface {
  name = 'AddExecutionOrderTransitionNote2560000000256';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE execution_order_status_transitions
        ADD COLUMN IF NOT EXISTS note VARCHAR(500)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE execution_order_status_transitions
        DROP COLUMN IF EXISTS note
    `);
  }
}
