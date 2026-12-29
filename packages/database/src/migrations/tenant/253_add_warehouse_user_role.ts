import { MigrationInterface, QueryRunner } from 'typeorm';

const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';
const CONSTRAINT_NAME = 'chk_users_role_tenant_domain';
const ROLE = 'WAREHOUSE';

/** Dominio de la migración 085, que `down()` restaura. */
const PREVIOUS_ROLE_DOMAIN = [
  'ADMIN',
  'NOC',
  'SUPPORT',
  'SALES',
  'TECHNICIAN',
  'ACCOUNTANT',
  'HR',
  'SUBSCRIBER',
  'CONTRACTOR',
  'PARTNER',
  'AUDITOR',
  'INVESTOR',
] as const;

/** Claves de «Acceso estándar Compras y almacén»; el mismo texto y claves que la constante del API. */
export const WAREHOUSE_253_TEMPLATE = {
  name: 'Acceso estándar Compras y almacén',
  description: 'Para registrar productos, bodegas, existencias, proveedores y compras.',
  purpose: 'Gestionar las compras y el almacén de la empresa junto con su personal.',
  keys: [
    'commercial.catalog.read',
    'inventory.costs.read',
    'inventory.purchasing.manage',
    'inventory.purchasing.read',
    'inventory.stock.manage',
    'inventory.stock.read',
    'users.read',
  ],
} as const;

/** La categoría entra en el techo de sus claves: el API levanta con él las suspensiones D7.4. */
export const WAREHOUSE_253_CEILINGS: Readonly<Record<string, readonly string[]>> =
  Object.fromEntries(WAREHOUSE_253_TEMPLATE.keys.map((key) => [key, [ROLE]]));

const domainSql = (roles: readonly string[]) => roles.map((role) => `'${role}'`).join(', ');

/**
 * Migracion 253: categoría interna `WAREHOUSE` («Compras y almacén») y su plantilla estándar.
 *
 * La plantilla se siembra aquí porque el alta la busca por `standard_template_role` aunque nadie
 * haya abierto la pantalla de Accesos (RF-ACC-26). Un rol propio con nombre parecido no se toca.
 *
 * `down()` aborta si queda algún usuario de la categoría (también borrado lógicamente) y no
 * reasigna a nadie. Si la plantilla está asignada a alguien de otra categoría, se niega salvo
 * `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true`.
 */
export class AddWarehouseUserRole2530000000253 implements MigrationInterface {
  name = 'AddWarehouseUserRole2530000000253';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Mismo predicado que `uq_access_profiles_tenant_name`: sin esto, el INSERT da un 23505 opaco.
    const clash = (await queryRunner.query(
      `SELECT 1 FROM access_profiles p
        WHERE p.name = $1 AND p.deleted_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM access_profiles keyed
             WHERE keyed.tenant_id = p.tenant_id
               AND keyed.standard_template_role = $2
               AND keyed.deleted_at IS NULL)
        LIMIT 1`,
      [WAREHOUSE_253_TEMPLATE.name, ROLE],
    )) as unknown[];
    if (clash.length > 0) {
      throw new Error(
        `Migración 253: ya existe un rol llamado «${WAREHOUSE_253_TEMPLATE.name}», que es el nombre de la plantilla estándar. ` +
          'Renombre ese rol desde Accesos y vuelva a ejecutar la migración; no se adopta ni se renombra solo.',
      );
    }
    await queryRunner.query(`
      ALTER TABLE users
        DROP CONSTRAINT IF EXISTS ${CONSTRAINT_NAME},
        ADD CONSTRAINT ${CONSTRAINT_NAME}
          CHECK (role IN (${domainSql([...PREVIOUS_ROLE_DOMAIN, ROLE])}))
    `);
    await queryRunner.query(
      `INSERT INTO access_profiles
         (tenant_id, name, description, base_role_constraint, standard_template_role, purpose,
          scope_site_id, is_system, is_active)
       SELECT tenant.tenant_id, $2, $3, $1::varchar, $1::varchar, $4, NULL, true, true
         FROM (SELECT DISTINCT tenant_id FROM access_permission_catalog) tenant
        WHERE NOT EXISTS (
          SELECT 1 FROM access_profiles p
           WHERE p.tenant_id = tenant.tenant_id
             AND p.standard_template_role = $1::varchar
             AND p.deleted_at IS NULL)`,
      [
        ROLE,
        WAREHOUSE_253_TEMPLATE.name,
        WAREHOUSE_253_TEMPLATE.description,
        WAREHOUSE_253_TEMPLATE.purpose,
      ],
    );
    await queryRunner.query(
      `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
       SELECT p.tenant_id, p.id, seed.key
         FROM access_profiles p CROSS JOIN unnest($2::text[]) AS seed(key)
        WHERE p.is_system AND p.standard_template_role = $1 AND p.deleted_at IS NULL
       ON CONFLICT (tenant_id, profile_id, permission_key) DO NOTHING`,
      [ROLE, [...WAREHOUSE_253_TEMPLATE.keys]],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      DECLARE
        remaining bigint;
      BEGIN
        SELECT COUNT(*) INTO remaining FROM users WHERE role = '${ROLE}';
        IF remaining > 0 THEN
          RAISE EXCEPTION
            '253: % usuario(s) de la categoría ${ROLE} en el schema % (incluidos los borrados lógicamente); cambie su categoría antes de revertir',
            remaining, current_schema();
        END IF;
      END
      $$;
    `);
    if (process.env[DESTRUCTIVE_DOWN_ENV_VAR] !== 'true') {
      const assigned = (await queryRunner.query(
        `SELECT 1 FROM user_access_profiles uap
           JOIN access_profiles p ON p.id = uap.profile_id
          WHERE p.standard_template_role = $1 AND uap.is_active
          LIMIT 1`,
        [ROLE],
      )) as unknown[];
      if (assigned.length > 0) {
        throw new Error(
          'Migración 253: la plantilla «Acceso estándar Compras y almacén» está asignada a usuarios y down() la quitaría. ' +
            `Para continuar de forma destructiva, exporte ${DESTRUCTIVE_DOWN_ENV_VAR}=true.`,
        );
      }
    }
    for (const table of ['user_access_profiles', 'access_profile_permissions']) {
      await queryRunner.query(
        `DELETE FROM ${table}
          WHERE profile_id IN (SELECT id FROM access_profiles WHERE standard_template_role = $1)`,
        [ROLE],
      );
    }
    await queryRunner.query(`DELETE FROM access_profiles WHERE standard_template_role = $1`, [
      ROLE,
    ]);
    await queryRunner.query(`
      ALTER TABLE users
        DROP CONSTRAINT IF EXISTS ${CONSTRAINT_NAME},
        ADD CONSTRAINT ${CONSTRAINT_NAME} CHECK (role IN (${domainSql(PREVIOUS_ROLE_DOMAIN)}))
    `);
  }
}
