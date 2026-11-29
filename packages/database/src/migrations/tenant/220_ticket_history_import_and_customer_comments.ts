import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migración 220: historial importado del ticket y comentario del cliente (spec 2026-11-28
 * ola B §4). Los eventos importados llevan su lote para revertirlos y reconstruirlos; un
 * comentario del cliente (D-B1) no tiene usuario de iWana.
 */
export class TicketHistoryImportAndCustomerComments2200000000220 implements MigrationInterface {
  name = 'TicketHistoryImportAndCustomerComments2200000000220';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE ticket_timeline_events ADD COLUMN import_batch_id uuid`);
    await queryRunner.query(
      `CREATE INDEX idx_ticket_timeline_import_batch ON ticket_timeline_events (import_batch_id)
        WHERE import_batch_id IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE ticket_comments
         ADD COLUMN author_kind varchar(16) NOT NULL DEFAULT 'STAFF',
         ALTER COLUMN author_user_id DROP NOT NULL,
         ADD CONSTRAINT chk_ticket_comments_author_kind CHECK (author_kind IN ('STAFF', 'CUSTOMER')),
         ADD CONSTRAINT chk_ticket_comments_author_user
           CHECK ((author_kind = 'CUSTOMER') = (author_user_id IS NULL))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const rows = (await queryRunner.query(
      `SELECT COUNT(*)::int AS n FROM ticket_comments WHERE author_kind = 'CUSTOMER'`,
    )) as Array<{ n: number }>;
    if (Number(rows[0]?.n ?? 0) > 0) {
      throw new Error(
        'Migración 220: hay comentarios del cliente sin usuario; revertir los lotes de importación antes de bajar.',
      );
    }
    await queryRunner.query(
      `ALTER TABLE ticket_comments
         DROP CONSTRAINT chk_ticket_comments_author_user,
         DROP CONSTRAINT chk_ticket_comments_author_kind,
         ALTER COLUMN author_user_id SET NOT NULL,
         DROP COLUMN author_kind`,
    );
    await queryRunner.query(`DROP INDEX idx_ticket_timeline_import_batch`);
    await queryRunner.query(`ALTER TABLE ticket_timeline_events DROP COLUMN import_batch_id`);
  }
}
