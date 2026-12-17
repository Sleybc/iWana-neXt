import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migración 241: responsable anterior y nuevo en el historial de reagendamientos.
 *
 * Reagendar puede cambiar de responsable (spec 2026-12-17-reagendar-visitas, N1 y N7); el
 * historial lo muestra («de … a …»). Dos columnas UUID opcionales, sin CHECK ni FK: los
 * registros anteriores quedan en NULL (no se reconstruye lo que no se guardó) y la lectura los
 * devuelve como `null`.
 *
 * Schema: tenant. Reversible: `down()` borra las dos columnas; solo pierde el responsable de los
 * registros posteriores a esta migración, que el horario y el motivo conservan.
 */
export class AddAssigneesToScheduleRescheduleLogs2410000000241 implements MigrationInterface {
  name = 'AddAssigneesToScheduleRescheduleLogs2410000000241';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE schedule_reschedule_logs
        ADD COLUMN IF NOT EXISTS from_assigned_user_id UUID,
        ADD COLUMN IF NOT EXISTS to_assigned_user_id UUID
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE schedule_reschedule_logs
        DROP COLUMN IF EXISTS to_assigned_user_id,
        DROP COLUMN IF EXISTS from_assigned_user_id
    `);
  }
}
