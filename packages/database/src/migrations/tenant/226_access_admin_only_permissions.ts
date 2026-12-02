import { MigrationInterface, QueryRunner } from 'typeorm';

/** Claves de gobierno del contrato v1.0 de ADR-120 (RF-ACC-24). */
const ADMIN_ONLY_KEYS: readonly string[] = [
  'access.profiles.manage',
  'access.assignments.manage',
  'users.manage',
  'migration.import.manage',
  'organization.assignments.manage',
];

/**
 * Migración tenant 226 — las claves de gobierno pasan a `ADMIN_ONLY` (ADR-120 D3.1, RF-ACC-24,
 * SR-2). Las da solo el acceso completo de ADMIN, así que se quitan de todos los roles de empresa,
 * «Administrador general» incluido.
 *
 * Cada fila quitada de `access_profile_permissions` se guarda con su id en
 * `access_admin_only_backup_226`, y `down()` las restaura fila a fila. En el catálogo, `down()`
 * devuelve las cinco claves a `ASSIGNABLE`, su única disponibilidad anterior. Depende de la 225,
 * que amplía el CHECK.
 */
export class AccessAdminOnlyPermissions2260000000226 implements MigrationInterface {
  name = 'AccessAdminOnlyPermissions2260000000226';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS access_admin_only_backup_226 (
        id UUID PRIMARY KEY,
        tenant_id UUID NOT NULL,
        profile_id UUID NOT NULL,
        permission_key VARCHAR(120) NOT NULL
      )
    `);
    await queryRunner.query(
      `UPDATE access_permission_catalog SET availability = 'ADMIN_ONLY'
        WHERE permission_key = ANY($1::text[])`,
      [ADMIN_ONLY_KEYS],
    );
    await queryRunner.query(
      `INSERT INTO access_admin_only_backup_226 (id, tenant_id, profile_id, permission_key)
       SELECT id, tenant_id, profile_id, permission_key
         FROM access_profile_permissions
        WHERE permission_key = ANY($1::text[])
       ON CONFLICT (id) DO NOTHING`,
      [ADMIN_ONLY_KEYS],
    );
    await queryRunner.query(
      `DELETE FROM access_profile_permissions WHERE permission_key = ANY($1::text[])`,
      [ADMIN_ONLY_KEYS],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE access_permission_catalog SET availability = 'ASSIGNABLE'
        WHERE permission_key = ANY($1::text[]) AND availability = 'ADMIN_ONLY'`,
      [ADMIN_ONLY_KEYS],
    );
    // Sin la tabla de respaldo no hay filas que restaurar (up() no llegó a crearla).
    const backup = (await queryRunner.query(
      `SELECT to_regclass('access_admin_only_backup_226') IS NOT NULL AS present`,
    )) as Array<{ present: boolean }>;
    if (!backup[0]?.present) return;

    await queryRunner.query(`
      INSERT INTO access_profile_permissions (id, tenant_id, profile_id, permission_key)
      SELECT id, tenant_id, profile_id, permission_key FROM access_admin_only_backup_226
      ON CONFLICT DO NOTHING
    `);
    await queryRunner.query(`DROP TABLE access_admin_only_backup_226`);
  }
}
