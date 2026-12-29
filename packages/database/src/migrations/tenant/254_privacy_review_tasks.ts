import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migracion 254: dos tareas de revisión humana en las solicitudes de datos personales (D-EXP-2).
 * `REVISAR_SUPRESION_NEGADA` la crea el vencimiento al terminar el contrato que impidió suprimir;
 * `CERTIFICAR_REVISION_FICHAS` guarda quién certificó que ninguna ficha hallada impide cerrar.
 * El `down()` no borra decisiones: se detiene si existe alguna.
 */
export class PrivacyReviewTasks2540000000254 implements MigrationInterface {
  name = 'PrivacyReviewTasks2540000000254';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE data_subject_request_tasks
        DROP CONSTRAINT IF EXISTS ck_data_subject_request_tasks_kind
    `);
    await queryRunner.query(`
      ALTER TABLE data_subject_request_tasks
        ADD CONSTRAINT ck_data_subject_request_tasks_kind
          CHECK (kind IN ('SUSPENDER_COBRO_EXTERNO', 'ENTREGAR_COPIA_DOCUMENTOS',
            'FORMULAR_DENUNCIA_OPERADOR', 'COMUNICAR_PLAZO_DENUNCIA',
            'CLASIFICAR_DESTINO_TRASLADO', 'REVISAR_SUPRESION_NEGADA',
            'CERTIFICAR_REVISION_FICHAS'))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const rows = (await queryRunner.query(`
      SELECT COUNT(*)::int AS count FROM data_subject_request_tasks
       WHERE kind IN ('REVISAR_SUPRESION_NEGADA', 'CERTIFICAR_REVISION_FICHAS')
    `)) as Array<{ count: number }>;
    const count = rows[0]?.count ?? 0;
    if (count > 0) {
      throw new Error(
        `No se puede revertir la migración 254: existen ${count} tareas nuevas; no se eliminó ninguna fila.`,
      );
    }
    await queryRunner.query(`
      ALTER TABLE data_subject_request_tasks
        DROP CONSTRAINT IF EXISTS ck_data_subject_request_tasks_kind
    `);
    await queryRunner.query(`
      ALTER TABLE data_subject_request_tasks
        ADD CONSTRAINT ck_data_subject_request_tasks_kind
          CHECK (kind IN ('SUSPENDER_COBRO_EXTERNO', 'ENTREGAR_COPIA_DOCUMENTOS',
            'FORMULAR_DENUNCIA_OPERADOR', 'COMUNICAR_PLAZO_DENUNCIA',
            'CLASIFICAR_DESTINO_TRASLADO'))
    `);
  }
}
