import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migracion 251: la pérdida de un equipo en tránsito se solicita sin ubicación (MOD12), porque su
 * retiro ya descontó el origen. El material la sigue exigiendo. El `down()` pone en esas bajas la
 * última ubicación que registró el equipo, y falla sin cambiar nada si alguna no tiene.
 */
export class AllowWriteOffWithoutLocation2510000000251 implements MigrationInterface {
  name = 'AllowWriteOffWithoutLocation2510000000251';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE inventory_write_offs
        ALTER COLUMN location_id DROP NOT NULL,
        ADD CONSTRAINT chk_inventory_write_offs_location
          CHECK (location_id IS NOT NULL OR serialized_asset_id IS NOT NULL)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE inventory_write_offs w
         SET location_id = (
           SELECT e.location_id
             FROM asset_lifecycle_events e
            WHERE e.tenant_id = w.tenant_id
              AND e.serialized_asset_id = w.serialized_asset_id
              AND e.location_id IS NOT NULL
              AND e.created_at <= w.created_at
            ORDER BY e.created_at DESC
            LIMIT 1
         )
       WHERE w.location_id IS NULL
    `);
    await queryRunner.query(`
      ALTER TABLE inventory_write_offs
        DROP CONSTRAINT IF EXISTS chk_inventory_write_offs_location,
        ALTER COLUMN location_id SET NOT NULL
    `);
  }
}
