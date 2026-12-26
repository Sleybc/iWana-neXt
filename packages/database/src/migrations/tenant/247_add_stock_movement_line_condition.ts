import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migracion 247: condición del saldo que movió cada línea del kardex (MOD12), para que un reverso
 * la reponga. Aditiva, nullable y sin relleno: `NULL` es un movimiento anterior a esta regla. El
 * `down()` descarta la condición guardada y esos reversos vuelven a reponer como nuevo.
 */
export class AddStockMovementLineCondition2470000000247 implements MigrationInterface {
  name = 'AddStockMovementLineCondition2470000000247';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE stock_movement_lines
        ADD COLUMN IF NOT EXISTS condition stock_balance_condition NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE stock_movement_lines DROP COLUMN IF EXISTS condition`);
  }
}
