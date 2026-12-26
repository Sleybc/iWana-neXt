import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migracion 246: reintento seguro de la recepción de una orden de compra (MOD12), igual que la 244
 * en las salidas. `idempotency_key` es la clave de la petición y `creation_request_hash`, su huella
 * SHA-256. Aditiva, nullable y sin relleno; el `down()` solo descarta esos dos datos de reintento.
 */
export class AddGoodsReceiptIdempotency2460000000246 implements MigrationInterface {
  name = 'AddGoodsReceiptIdempotency2460000000246';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE goods_receipts
        ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(160) NULL,
        ADD COLUMN IF NOT EXISTS creation_request_hash VARCHAR(64) NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_goods_receipts_tenant_idempotency_key
        ON goods_receipts (tenant_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS uq_goods_receipts_tenant_idempotency_key`);
    await queryRunner.query(`
      ALTER TABLE goods_receipts
        DROP COLUMN IF EXISTS creation_request_hash,
        DROP COLUMN IF EXISTS idempotency_key
    `);
  }
}
