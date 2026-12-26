import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migracion 250: condición del saldo que lleva a cada equipo con serial (MOD12, bloque E), para no
 * ofrecer ni entregar los dañados. Rellena solo lo que el saldo dice sin ambigüedad: todo lo que
 * hay del producto en la ubicación del equipo, en su lote o sin lote, tiene una única condición.
 * El resto queda en `NULL` y lo resuelve `damagedAssetSql` al leer. El `down()` descarta la columna.
 */
export class AddSerializedAssetCondition2500000000250 implements MigrationInterface {
  name = 'AddSerializedAssetCondition2500000000250';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE serialized_assets
        ADD COLUMN IF NOT EXISTS condition stock_balance_condition NULL
    `);
    await queryRunner.query(`
      UPDATE serialized_assets a
         SET condition = (
           SELECT MIN(b.condition)
             FROM stock_balances b
            WHERE b.tenant_id = a.tenant_id
              AND b.item_id = a.inventory_item_id
              AND b.location_id = a.current_location_id
              AND (a.lot_id IS NULL OR b.lot_id IS NULL OR b.lot_id = a.lot_id)
              AND b.quantity_on_hand > 0
           HAVING COUNT(DISTINCT b.condition) = 1
         )
       WHERE a.condition IS NULL
         AND a.current_location_id IS NOT NULL
         AND a.current_status NOT IN ('SOLD', 'INTERNAL_CONSUMED', 'WRITTEN_OFF', 'LOST')
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE serialized_assets DROP COLUMN IF EXISTS condition`);
  }
}
