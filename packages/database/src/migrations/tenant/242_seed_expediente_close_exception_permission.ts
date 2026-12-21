import { MigrationInterface, QueryRunner } from 'typeorm';

const KEY = 'crm.expedientes.close_exception';
const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';
const BACKUP_TABLE = 'expediente_close_exception_backup_242';

/**
 * Migración tenant 242 — permiso `crm.expedientes.close_exception` (ADR-027, enmienda del
 * 2026-12-21): el paso manual de una oportunidad a «Cliente activo» es una excepción con motivo.
 * Se concede por defecto solo a la plantilla «Administrador general»; el administrador puede darlo
 * en un rol de empresa como cualquier otra clave. Mismo texto que `access-control.constants.ts`.
 *
 * Sigue el patrón de reversa de la 233 y la 236: `expediente_close_exception_backup_242` guarda
 * fila a fila lo que `up()` concede. Si un administrador dio la clave a un rol de empresa después
 * de la 242, `down()` se niega salvo `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true`, para no quitar en
 * silencio esa asignación. La caché de permisos la vacía el API al arrancar (ADR-120 D8).
 */
export class SeedExpedienteCloseExceptionPermission2420000000242 implements MigrationInterface {
  name = 'SeedExpedienteCloseExceptionPermission2420000000242';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ${BACKUP_TABLE} (
        id UUID PRIMARY KEY,
        tenant_id UUID NOT NULL,
        profile_id UUID NOT NULL,
        permission_key VARCHAR(120) NOT NULL
      )
    `);
    await queryRunner.query(
      `INSERT INTO access_permission_catalog
         (tenant_id, permission_key, module_key, action, description, catalog_version,
          availability, personal_data, purpose, is_system, is_active)
       SELECT tenant.tenant_id, $1, 'crm', 'close_exception',
              'Cerrar oportunidades como cliente activo',
              'MOD00_ACCESS_V2', 'ASSIGNABLE', false, NULL, true, true
         FROM (SELECT DISTINCT tenant_id FROM access_permission_catalog) tenant
       ON CONFLICT (tenant_id, permission_key) DO UPDATE
          SET module_key = EXCLUDED.module_key, action = EXCLUDED.action,
              description = EXCLUDED.description, catalog_version = EXCLUDED.catalog_version,
              availability = EXCLUDED.availability, personal_data = EXCLUDED.personal_data,
              purpose = EXCLUDED.purpose, is_system = true, is_active = true`,
      [KEY],
    );
    await queryRunner.query(
      `WITH added AS (
         INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
         SELECT p.tenant_id, p.id, $1
           FROM access_profiles p
          WHERE p.is_system AND p.standard_template_role = 'ADMIN'
         ON CONFLICT (tenant_id, profile_id, permission_key) DO NOTHING
         RETURNING id, tenant_id, profile_id, permission_key
       )
       INSERT INTO ${BACKUP_TABLE} (id, tenant_id, profile_id, permission_key)
       SELECT id, tenant_id, profile_id, permission_key FROM added`,
      [KEY],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const backup = (await queryRunner.query(
      `SELECT to_regclass('${BACKUP_TABLE}') IS NOT NULL AS present`,
    )) as Array<{ present: boolean }>;

    if (process.env[DESTRUCTIVE_DOWN_ENV_VAR] !== 'true') {
      // La plantilla ADMIN se reescribe desde la constante: solo cuentan los roles de empresa.
      const written = (await queryRunner.query(
        `SELECT 1
           FROM access_profile_permissions app
           JOIN access_profiles p ON p.id = app.profile_id
          WHERE app.permission_key = $1
            AND p.standard_template_role IS NULL
            ${backup[0]?.present ? `AND NOT EXISTS (SELECT 1 FROM ${BACKUP_TABLE} b WHERE b.id = app.id)` : ''}
          LIMIT 1`,
        [KEY],
      )) as unknown[];
      if (written.length > 0) {
        throw new Error(
          'Migración 242: hay roles de empresa con el permiso de cierre excepcional asignado después de la 242 y down() lo quitaría. ' +
            `Para continuar de forma destructiva, exporte ${DESTRUCTIVE_DOWN_ENV_VAR}=true.`,
        );
      }
    }
    await queryRunner.query(`DELETE FROM access_profile_permissions WHERE permission_key = $1`, [
      KEY,
    ]);
    await queryRunner.query(`DELETE FROM access_permission_catalog WHERE permission_key = $1`, [
      KEY,
    ]);
    await queryRunner.query(`DROP TABLE IF EXISTS ${BACKUP_TABLE}`);
  }
}
