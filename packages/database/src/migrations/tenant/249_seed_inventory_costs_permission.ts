import { MigrationInterface, QueryRunner } from 'typeorm';

const KEY = 'inventory.costs.read';
const SOURCE_KEY = 'inventory.purchasing.read';
const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';
const BACKUP_TABLE = 'inventory_costs_permission_backup_249';

/** Techo de la clave, igual al de `inventory.purchasing.read`: el API levanta suspensiones con él. */
export const INVENTORY_COSTS_249_CEILINGS: Readonly<Record<string, readonly string[]>> = {
  [KEY]: ['AUDITOR', 'NOC', 'SUPPORT'],
};

/**
 * Migración tenant 249 — permiso `inventory.costs.read` (PRD MOD12, adenda 2026-12-25): los costos
 * dejan de salir con `inventory.stock.read`. Se concede a la plantilla «Administrador general» y a
 * todo rol, estándar o de empresa, que ya tenga `inventory.purchasing.read`. Mismo texto y mismas
 * plantillas que `access-control.constants.ts`.
 *
 * Quien tiene suspendida `inventory.purchasing.read` (ADR-120 D7.4) recibe también suspendida la
 * clave nueva: heredar el rol no le abre los costos.
 *
 * Reversa como la 242: `inventory_costs_permission_backup_249` guarda lo que `up()` concede. Si un
 * administrador dio la clave a un rol de empresa después de la 249, `down()` se niega salvo
 * `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true`. La caché de permisos la vacía el API al arrancar.
 */
export class SeedInventoryCostsPermission2490000000249 implements MigrationInterface {
  name = 'SeedInventoryCostsPermission2490000000249';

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
       SELECT tenant.tenant_id, $1, 'inventory', 'costs.read', 'Ver costos de inventario',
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
          WHERE (p.is_system AND p.standard_template_role = 'ADMIN')
             OR EXISTS (SELECT 1 FROM access_profile_permissions source
                         WHERE source.tenant_id = p.tenant_id
                           AND source.profile_id = p.id
                           AND source.permission_key = $2)
         ON CONFLICT (tenant_id, profile_id, permission_key) DO NOTHING
         RETURNING id, tenant_id, profile_id, permission_key
       )
       INSERT INTO ${BACKUP_TABLE} (id, tenant_id, profile_id, permission_key)
       SELECT id, tenant_id, profile_id, permission_key FROM added`,
      [KEY, SOURCE_KEY],
    );
    await queryRunner.query(
      `INSERT INTO access_permission_suspensions (tenant_id, user_id, permission_key)
       SELECT tenant_id, user_id, $1
         FROM access_permission_suspensions
        WHERE permission_key = $2
       ON CONFLICT DO NOTHING`,
      [KEY, SOURCE_KEY],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const backup = (await queryRunner.query(
      `SELECT to_regclass('${BACKUP_TABLE}') IS NOT NULL AS present`,
    )) as Array<{ present: boolean }>;

    if (process.env[DESTRUCTIVE_DOWN_ENV_VAR] !== 'true') {
      // Las plantillas estándar se reescriben desde la constante: solo cuentan los roles de empresa.
      // Se compara por rol y no por fila: editar un rol reescribe sus filas con otro id.
      const written = (await queryRunner.query(
        `SELECT 1
           FROM access_profile_permissions app
           JOIN access_profiles p ON p.id = app.profile_id
          WHERE app.permission_key = $1
            AND p.standard_template_role IS NULL
            ${backup[0]?.present ? `AND NOT EXISTS (SELECT 1 FROM ${BACKUP_TABLE} b WHERE b.profile_id = app.profile_id)` : ''}
          LIMIT 1`,
        [KEY],
      )) as unknown[];
      if (written.length > 0) {
        throw new Error(
          'Migración 249: hay roles de empresa con el permiso de costos de inventario asignado después de la 249 y down() lo quitaría. ' +
            `Para continuar de forma destructiva, exporte ${DESTRUCTIVE_DOWN_ENV_VAR}=true.`,
        );
      }
    }
    for (const table of [
      'access_permission_suspensions',
      'access_profile_permissions',
      'access_permission_catalog',
    ]) {
      await queryRunner.query(`DELETE FROM ${table} WHERE permission_key = $1`, [KEY]);
    }
    await queryRunner.query(`DROP TABLE IF EXISTS ${BACKUP_TABLE}`);
  }
}
