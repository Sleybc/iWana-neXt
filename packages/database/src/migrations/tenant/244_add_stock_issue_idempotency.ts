import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migracion 244: reintento seguro del alta de una salida (MOD12). `idempotency_key` es la clave
 * de la petición y `creation_request_hash`, su huella SHA-256. Aditiva, nullable y sin relleno;
 * el `down()` solo descarta esos dos datos de reintento.
 */
export class AddStockIssueIdempotency2440000000244 implements MigrationInterface {
  name = 'AddStockIssueIdempotency2440000000244';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE stock_issues
        ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(160) NULL,
        ADD COLUMN IF NOT EXISTS creation_request_hash VARCHAR(64) NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_issues_tenant_idempotency_key
        ON stock_issues (tenant_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS uq_stock_issues_tenant_idempotency_key`);
    await queryRunner.query(`
      ALTER TABLE stock_issues
        DROP COLUMN IF EXISTS creation_request_hash,
        DROP COLUMN IF EXISTS idempotency_key
    `);
  }
}
