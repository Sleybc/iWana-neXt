import { MigrationInterface, QueryRunner } from 'typeorm';

import { PROFILE_CATEGORIES_228_SQL } from './228_access_subscriber_keys_split';
import { SUSPENSIONS_TABLE_230 } from './230_access_ola2_keys_suspensions';

const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';
const BACKUP_TABLE = 'access_ola3_keys_backup_231';

const STOCK_ADJUST = 'inventory.stock.adjust';
const DASHBOARD_READ = 'billing.dashboard.read';
const SITES_READ = 'organization.sites.read';
const INVOICES_READ = 'billing.invoices.read';
const PAYMENTS_READ = 'billing.payments.read';

/**
 * Claves nuevas de la ola 3 de ADR-120 (inventario, facturación y organización): clave, módulo,
 * acción y descripción. Ninguna expone datos personales; los mismos textos que
 * `access-control.constants.ts`.
 */
export const ACCESS_OLA3_231_CATALOG: ReadonlyArray<
  readonly [key: string, moduleKey: string, action: string, description: string]
> = [
  [
    STOCK_ADJUST,
    'inventory',
    'adjust',
    'Ajustar existencias, cerrar conteos y aprobar o rechazar bajas',
  ],
  [DASHBOARD_READ, 'billing', 'dashboard.read', 'Ver el resumen de facturación del inicio'],
];

/**
 * Claves que la 231 añade a cada plantilla estándar (`standard_template_role`). «Administrador
 * general» (ADMIN) recibe las dos (SR3-02); `stock.adjust` no se traduce desde `stock.manage`
 * porque el techo era ADMIN (D-1).
 */
export const ACCESS_OLA3_231_TEMPLATE_ADDED: Readonly<Record<string, readonly string[]>> = {
  ADMIN: [STOCK_ADJUST, DASHBOARD_READ],
  SALES: [DASHBOARD_READ],
  ACCOUNTANT: [DASHBOARD_READ],
};

/** `organization.sites.read` sale de estas plantillas (D-4): su techo de hoy no las admitía. */
export const ACCESS_OLA3_231_TEMPLATE_REMOVED: Readonly<Record<string, readonly string[]>> = {
  SALES: [SITES_READ],
  TECHNICIAN: [SITES_READ],
  CONTRACTOR: [SITES_READ],
  AUDITOR: [SITES_READ],
};

/** Categorías que el techo de hoy admitía en `GET billing/dashboard/summary` (sin ADMIN). */
export const ACCESS_OLA3_231_DASHBOARD_CATEGORIES: readonly string[] = ['SALES', 'ACCOUNTANT'];

/** Categorías que el techo de hoy admitía en las tres rutas de `sites.read` (sin ADMIN). */
export const ACCESS_OLA3_231_SITES_READ_CATEGORIES: readonly string[] = [
  'NOC',
  'SUPPORT',
  'ACCOUNTANT',
  'HR',
];

/**
 * Techo de hoy (`@Roles` de 5a93937f) de cada clave de la ola 3 con un solo techo, sin ADMIN, que
 * lo tiene todo (SR3-02). Un usuario cuya categoría no está aquí y que recibe la clave por un
 * perfil activo queda suspendido al migrar (D7.4). `organization.hours.manage` no está: sus rutas
 * tenían dos techos distintos y su control es `db:adr120:ola3-pending` por ruta más el corte de
 * despliegue. `apps/api` los espeja en `SUSPENSION_CEILINGS`.
 */
export const OLA3_231_CEILINGS: Readonly<Record<string, readonly string[]>> = {
  'billing.courtesies.manage': ['ACCOUNTANT'],
  'billing.dashboard.read': ['ACCOUNTANT', 'SALES'],
  'billing.invoices.manage': ['ACCOUNTANT'],
  'billing.invoices.read': ['ACCOUNTANT', 'AUDITOR', 'SALES', 'SUPPORT'],
  'billing.payments.read': ['ACCOUNTANT', 'AUDITOR', 'SALES', 'SUPPORT'],
  'billing.payments.register': ['ACCOUNTANT', 'AUDITOR', 'SALES', 'SUPPORT'],
  'billing.policy.manage': [],
  'inventory.purchasing.manage': ['NOC', 'SUPPORT'],
  'inventory.purchasing.read': ['AUDITOR', 'NOC', 'SUPPORT'],
  'inventory.stock.adjust': [],
  'inventory.stock.manage': ['NOC', 'SUPPORT'],
  'inventory.stock.read': ['AUDITOR', 'NOC', 'SUPPORT', 'TECHNICIAN'],
  'organization.sites.manage': [],
  'organization.sites.read': ['ACCOUNTANT', 'HR', 'NOC', 'SUPPORT'],
};

const NEW_KEYS = ACCESS_OLA3_231_CATALOG.map(([key]) => key);

/**
 * Migración tenant 231 — ADR-120 ola 3: claves nuevas `inventory.stock.adjust` y
 * `billing.dashboard.read`, y `organization.sites.read` fuera de las plantillas que su techo no
 * admitía (D-1, D-3, D-4, SR3-02).
 *
 * - Catálogo: alta de las dos claves.
 * - `access_permission_suspensions` (230): (usuario, clave) de `OLA3_231_CEILINGS` que el usuario
 *   recibe por un perfil activo cuando su categoría no está en el techo; el cálculo de permisos
 *   las descarta hasta que el administrador las confirme. `down()` las borra.
 * - Plantillas estándar: las listas de `ACCESS_OLA3_231_TEMPLATE_ADDED` y `_REMOVED`.
 * - Perfiles que no son plantilla (de sistema y propios, SR-01): `dashboard.read` a quien tenga
 *   `invoices.read` y `payments.read` si todas sus categorías están en {SALES, ACCOUNTANT}; y
 *   `sites.read` se quita si alguna categoría no está en {NOC, SUPPORT, ACCOUNTANT, HR}. Las
 *   categorías son las de sus asignados que no son ADMIN; sin asignados, su
 *   `base_role_constraint`; si es nulo o ADMIN, ninguna: D-3 no concede y D-4 quita `sites.read`
 *   con respaldo.
 *
 * `access_ola3_keys_backup_231` guarda fila a fila lo que `up()` quita (`REMOVED`) y lo que añade
 * (`ADDED`). `down()` borra las claves nuevas y restaura las quitadas con su id. Si un
 * administrador escribió una clave nueva en un rol de empresa después de la 231, `down()` se
 * niega salvo `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true`. Lo que la 231 quita queda en la lista de
 * pendientes (`pnpm db:adr120:ola3-pending`).
 */
export class AccessInventoryBillingOrgKeys2310000000231 implements MigrationInterface {
  name = 'AccessInventoryBillingOrgKeys2310000000231';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ${BACKUP_TABLE} (
        id UUID PRIMARY KEY,
        tenant_id UUID NOT NULL,
        profile_id UUID NOT NULL,
        permission_key VARCHAR(120) NOT NULL,
        change VARCHAR(10) NOT NULL CHECK (change IN ('REMOVED', 'ADDED'))
      )
    `);

    await queryRunner.query(
      `INSERT INTO access_permission_catalog
         (tenant_id, permission_key, module_key, action, description, catalog_version,
          availability, personal_data, purpose, is_system, is_active)
       SELECT tenant.tenant_id, seed.key, seed.module_key, seed.action, seed.description,
              'MOD00_ACCESS_V2', 'ASSIGNABLE', false, NULL, true, true
         FROM (SELECT DISTINCT tenant_id FROM access_permission_catalog) tenant
        CROSS JOIN unnest($1::text[], $2::text[], $3::text[], $4::text[])
              AS seed(key, module_key, action, description)
       ON CONFLICT (tenant_id, permission_key) DO UPDATE
          SET module_key = EXCLUDED.module_key, action = EXCLUDED.action,
              description = EXCLUDED.description, catalog_version = EXCLUDED.catalog_version,
              availability = EXCLUDED.availability, personal_data = false, purpose = NULL,
              is_system = true, is_active = true`,
      [
        ACCESS_OLA3_231_CATALOG.map(([key]) => key),
        ACCESS_OLA3_231_CATALOG.map(([, moduleKey]) => moduleKey),
        ACCESS_OLA3_231_CATALOG.map(([, , action]) => action),
        ACCESS_OLA3_231_CATALOG.map(([, , , description]) => description),
      ],
    );

    const added = Object.entries(ACCESS_OLA3_231_TEMPLATE_ADDED).flatMap(([role, keys]) =>
      keys.map((key) => [role, key] as const),
    );
    await queryRunner.query(
      `WITH seed AS (
         SELECT role, key FROM unnest($1::text[], $2::text[]) AS seed(role, key)
       ), added AS (
         INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
         SELECT p.tenant_id, p.id, seed.key
           FROM access_profiles p JOIN seed ON seed.role = p.standard_template_role
          WHERE p.is_system
         ON CONFLICT (tenant_id, profile_id, permission_key) DO NOTHING
         RETURNING id, tenant_id, profile_id, permission_key
       )
       INSERT INTO ${BACKUP_TABLE} (id, tenant_id, profile_id, permission_key, change)
       SELECT id, tenant_id, profile_id, permission_key, 'ADDED' FROM added`,
      [added.map(([role]) => role), added.map(([, key]) => key)],
    );

    const removed = Object.entries(ACCESS_OLA3_231_TEMPLATE_REMOVED).flatMap(([role, keys]) =>
      keys.map((key) => [role, key] as const),
    );
    await queryRunner.query(
      `WITH seed AS (
         SELECT role, key FROM unnest($1::text[], $2::text[]) AS seed(role, key)
       ), removed AS (
         DELETE FROM access_profile_permissions app
          USING access_profiles p, seed
          WHERE p.id = app.profile_id AND p.is_system
            AND seed.role = p.standard_template_role AND seed.key = app.permission_key
         RETURNING app.id, app.tenant_id, app.profile_id, app.permission_key
       )
       INSERT INTO ${BACKUP_TABLE} (id, tenant_id, profile_id, permission_key, change)
       SELECT id, tenant_id, profile_id, permission_key, 'REMOVED' FROM removed
       ON CONFLICT (id) DO NOTHING`,
      [removed.map(([role]) => role), removed.map(([, key]) => key)],
    );

    // D-3: quien ya leía facturas y pagos y solo es de las categorías del techo de hoy.
    await queryRunner.query(
      `WITH profiles AS (${PROFILE_CATEGORIES_228_SQL}), added AS (
         INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
         SELECT profiles.tenant_id, profiles.profile_id, $1
           FROM profiles
          WHERE cardinality(profiles.categories) > 0
            AND profiles.categories <@ $2::text[]
            AND (SELECT count(DISTINCT app.permission_key)
                   FROM access_profile_permissions app
                  WHERE app.profile_id = profiles.profile_id
                    AND app.permission_key = ANY($3::text[])) = 2
         ON CONFLICT (tenant_id, profile_id, permission_key) DO NOTHING
         RETURNING id, tenant_id, profile_id, permission_key
       )
       INSERT INTO ${BACKUP_TABLE} (id, tenant_id, profile_id, permission_key, change)
       SELECT id, tenant_id, profile_id, permission_key, 'ADDED' FROM added`,
      [DASHBOARD_READ, [...ACCESS_OLA3_231_DASHBOARD_CATEGORIES], [INVOICES_READ, PAYMENTS_READ]],
    );

    // D-4: `sites.read` sale de los perfiles con alguna categoría que el techo de hoy no admitía y de
    // los que no tienen ninguna (sin asignados y `base_role_constraint` nula o ADMIN), como D-3.
    await queryRunner.query(
      `WITH profiles AS (${PROFILE_CATEGORIES_228_SQL}), removed AS (
         DELETE FROM access_profile_permissions app
          USING profiles
          WHERE app.profile_id = profiles.profile_id AND app.permission_key = $1
            AND (cardinality(profiles.categories) = 0 OR NOT profiles.categories <@ $2::text[])
         RETURNING app.id, app.tenant_id, app.profile_id, app.permission_key
       )
       INSERT INTO ${BACKUP_TABLE} (id, tenant_id, profile_id, permission_key, change)
       SELECT id, tenant_id, profile_id, permission_key, 'REMOVED' FROM removed
       ON CONFLICT (id) DO NOTHING`,
      [SITES_READ, [...ACCESS_OLA3_231_SITES_READ_CATEGORIES]],
    );

    // D7.4: lo que ganaría efecto al retirar el techo queda suspendido hasta que se confirme.
    const ceilingKeys = Object.keys(OLA3_231_CEILINGS);
    await queryRunner.query(
      `WITH ceiling AS (
         SELECT key, string_to_array(roles, ',') AS roles
           FROM unnest($1::text[], $2::text[]) AS rule(key, roles)
       )
       INSERT INTO ${SUSPENSIONS_TABLE_230} (tenant_id, user_id, permission_key)
       SELECT DISTINCT a.tenant_id, u.id, app.permission_key
         FROM user_access_profiles a
         JOIN users u ON u.id = a.user_id
         JOIN access_profiles p ON p.id = a.profile_id AND p.is_active
         JOIN access_profile_permissions app ON app.profile_id = p.id
         JOIN ceiling ON ceiling.key = app.permission_key
        WHERE a.is_active AND u.deleted_at IS NULL AND u.role::text <> 'ADMIN'
          AND NOT (u.role::text = ANY(ceiling.roles))
       ON CONFLICT DO NOTHING`,
      [ceilingKeys, ceilingKeys.map((key) => OLA3_231_CEILINGS[key]!.join(','))],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const backup = (await queryRunner.query(
      `SELECT to_regclass('${BACKUP_TABLE}') IS NOT NULL AS present`,
    )) as Array<{ present: boolean }>;

    if (backup[0]?.present) {
      if (process.env[DESTRUCTIVE_DOWN_ENV_VAR] !== 'true') {
        // Las plantillas se reescriben desde la constante: solo cuentan los roles de empresa.
        const written = (await queryRunner.query(
          `SELECT 1
             FROM access_profile_permissions app
             JOIN access_profiles p ON p.id = app.profile_id
            WHERE app.permission_key = ANY($1::text[])
              AND p.standard_template_role IS NULL
              AND NOT EXISTS (SELECT 1 FROM ${BACKUP_TABLE} b WHERE b.id = app.id AND b.change = 'ADDED')
            LIMIT 1`,
          [NEW_KEYS],
        )) as unknown[];
        if (written.length > 0) {
          throw new Error(
            'Migración 231: hay roles de empresa con claves nuevas (inventory.stock.adjust o billing.dashboard.read) escritas después de la 231 y down() las borraría. ' +
              `Para continuar de forma destructiva, exporte ${DESTRUCTIVE_DOWN_ENV_VAR}=true.`,
          );
        }
      }
      await queryRunner.query(
        `DELETE FROM access_profile_permissions WHERE permission_key = ANY($1::text[])`,
        [NEW_KEYS],
      );
      await queryRunner.query(
        `INSERT INTO access_profile_permissions (id, tenant_id, profile_id, permission_key)
         SELECT id, tenant_id, profile_id, permission_key FROM ${BACKUP_TABLE}
          WHERE change = 'REMOVED'
         ON CONFLICT DO NOTHING`,
      );
      await queryRunner.query(`DROP TABLE ${BACKUP_TABLE}`);
    }

    await queryRunner.query(
      `DELETE FROM ${SUSPENSIONS_TABLE_230} WHERE permission_key = ANY($1::text[])`,
      [Object.keys(OLA3_231_CEILINGS)],
    );
    await queryRunner.query(
      `DELETE FROM access_permission_catalog WHERE permission_key = ANY($1::text[])`,
      [NEW_KEYS],
    );
  }
}
