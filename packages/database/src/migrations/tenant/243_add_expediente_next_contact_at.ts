import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migracion 243: proximo contacto programado de la oportunidad (spec MOD05 ficha, seguimiento §7.1).
 * Aditiva y nullable; el `down()` solo descarta la fecha programada.
 */
export class AddExpedienteNextContactAt2430000000243 implements MigrationInterface {
  name = 'AddExpedienteNextContactAt2430000000243';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE expediente_records ADD COLUMN IF NOT EXISTS next_contact_at TIMESTAMPTZ NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE expediente_records DROP COLUMN IF EXISTS next_contact_at`);
  }
}
