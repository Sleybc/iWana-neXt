import { MigrationInterface, QueryRunner } from 'typeorm';

const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';

/**
 * Migracion 229: una fila `SIN_DATOS` de `migration_uisp_users` puede llevar nombre cifrado
 * (spec 2026-11-15 «usuarios» v1.6 §2.2.1, «Importar nombres»). El CHECK de la 211 lo prohibia;
 * el correo, su HMAC y `is_active_in_uisp` siguen prohibidos.
 *
 * `down()` pone `display_name_encrypted = NULL` en las filas `SIN_DATOS` y restaura el CHECK de la
 * 211. Los nombres importados se pierden (se vuelven a importar desde el CSV), por eso se bloquea
 * si hay alguno salvo `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true`.
 */
export class MigrationUispUsersSinDatosName2290000000229 implements MigrationInterface {
  name = 'MigrationUispUsersSinDatosName2290000000229';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE migration_uisp_users
        DROP CONSTRAINT IF EXISTS chk_migration_uisp_users_sin_datos,
        ADD CONSTRAINT chk_migration_uisp_users_sin_datos
          CHECK (source <> 'SIN_DATOS'
                 OR (email_encrypted IS NULL AND email_hash IS NULL
                     AND is_active_in_uisp IS NULL))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (process.env[DESTRUCTIVE_DOWN_ENV_VAR] !== 'true') {
      const [row] = (await queryRunner.query(
        `SELECT COUNT(*)::int AS total FROM migration_uisp_users
          WHERE source = 'SIN_DATOS' AND display_name_encrypted IS NOT NULL`,
      )) as Array<{ total: number }>;
      if ((row?.total ?? 0) > 0) {
        throw new Error(
          `Migración 229 down bloqueada: hay ${row?.total} nombre(s) importado(s) en filas ` +
            `«sin datos». Para una reversión destructiva, exporte ${DESTRUCTIVE_DOWN_ENV_VAR}=true.`,
        );
      }
    }
    await queryRunner.query(
      `UPDATE migration_uisp_users SET display_name_encrypted = NULL WHERE source = 'SIN_DATOS'`,
    );
    await queryRunner.query(`
      ALTER TABLE migration_uisp_users
        DROP CONSTRAINT IF EXISTS chk_migration_uisp_users_sin_datos,
        ADD CONSTRAINT chk_migration_uisp_users_sin_datos
          CHECK (source <> 'SIN_DATOS'
                 OR (display_name_encrypted IS NULL AND email_encrypted IS NULL
                     AND email_hash IS NULL AND is_active_in_uisp IS NULL))
    `);
  }
}
