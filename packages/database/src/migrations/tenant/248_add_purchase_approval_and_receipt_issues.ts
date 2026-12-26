import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migracion 248: quién creó la orden, quién editó la solicitud por última vez, motivo de cierre con
 * saldo, faltantes y dañados por línea recibida, y huella SHA-256 de la petición de una compra de
 * mostrador en su movimiento (MOD12, RF-CMP-07 y RF-CMP-10). Aditiva y nullable. Las órdenes
 * pendientes guardaban a su creador como aprobador: `up()` lo pasa a su columna y `down()` lo
 * devuelve. En las demás órdenes el creador queda en `NULL` porque no se registró. El `down()`
 * descarta motivos, faltantes, dañados, el último editor y las huellas.
 */
export class AddPurchaseApprovalAndReceiptIssues2480000000248 implements MigrationInterface {
  name = 'AddPurchaseApprovalAndReceiptIssues2480000000248';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE purchase_orders
        ADD COLUMN IF NOT EXISTS created_by_user_id UUID NULL,
        ADD COLUMN IF NOT EXISTS close_reason TEXT NULL
    `);
    await queryRunner.query(`
      UPDATE purchase_orders
         SET created_by_user_id = approved_by_user_id, approved_by_user_id = NULL
       WHERE status = 'PENDING_APPROVAL' AND approved_by_user_id IS NOT NULL
    `);
    await queryRunner.query(`
      ALTER TABLE goods_receipt_lines
        ADD COLUMN IF NOT EXISTS quantity_shortage NUMERIC(12,2) NULL,
        ADD COLUMN IF NOT EXISTS quantity_damaged NUMERIC(12,2) NULL
    `);
    await queryRunner.query(`
      ALTER TABLE purchase_requests ADD COLUMN IF NOT EXISTS last_edited_by_user_id UUID NULL
    `);
    await queryRunner.query(`
      ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS creation_request_hash VARCHAR(64) NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE stock_movements DROP COLUMN IF EXISTS creation_request_hash
    `);
    await queryRunner.query(`
      ALTER TABLE purchase_requests DROP COLUMN IF EXISTS last_edited_by_user_id
    `);
    await queryRunner.query(`
      ALTER TABLE goods_receipt_lines
        DROP COLUMN IF EXISTS quantity_damaged,
        DROP COLUMN IF EXISTS quantity_shortage
    `);
    await queryRunner.query(`
      UPDATE purchase_orders
         SET approved_by_user_id = created_by_user_id
       WHERE status = 'PENDING_APPROVAL' AND approved_by_user_id IS NULL
    `);
    await queryRunner.query(`
      ALTER TABLE purchase_orders
        DROP COLUMN IF EXISTS close_reason,
        DROP COLUMN IF EXISTS created_by_user_id
    `);
  }
}
