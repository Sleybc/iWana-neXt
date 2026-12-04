import { MigrationInterface, QueryRunner } from 'typeorm';

import { PROFILE_CATEGORIES_228_SQL } from './228_access_subscriber_keys_split';
import { SUSPENSIONS_TABLE_230 } from './230_access_ola2_keys_suspensions';

const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';
const BACKUP_TABLE = 'access_commercial_keys_backup_234';

const CAT_READ = 'commercial.catalog.read';
const CAT_MANAGE = 'commercial.catalog.manage';
const OFFERS_READ = 'commercial.offers.read';
const PRICES_READ = 'commercial.prices.read';
const COMPAT_READ = 'commercial.compatibility.read';
const PRICING_MANAGE = 'commercial.pricing.manage';
const TAX_READ = 'taxation.read';
const TAX_MANAGE = 'taxation.manage';
const TAX_DELETE = 'taxation.definitions.delete';
const TAX_SIMULATE = 'taxation.simulate';

/**
 * Claves de la ola 6 de ADR-120 (comercial e impuestos): clave, módulo, acción y descripción.
 * Ninguna expone datos personales (sin finalidad). Los mismos textos que
 * `access-control.constants.ts` (SR6-03). Incluye las dos claves que ya existían: se actualizan
 * en lugar de crearse.
 */
export const ACCESS_OLA6_234_CATALOG: ReadonlyArray<
  readonly [key: string, moduleKey: string, action: string, description: string]
> = [
  [
    CAT_READ,
    'commercial',
    'read',
    'Ver el catálogo comercial: planes, productos y servicios con su precio vigente, y el resumen comercial, que incluye nombres de promociones y combos y conteos tributarios',
  ],
  [
    CAT_MANAGE,
    'commercial',
    'manage',
    'Gestionar la estructura del catálogo comercial: planes, productos, servicios, combos y reglas de compatibilidad',
  ],
  [
    OFFERS_READ,
    'commercial',
    'offers.read',
    'Ver los combos y las promociones del catálogo comercial',
  ],
  [
    PRICES_READ,
    'commercial',
    'prices.read',
    'Ver el historial de precios de los planes y el precio de los combos; el precio vigente se ve con «Ver el catálogo comercial»',
  ],
  [
    COMPAT_READ,
    'commercial',
    'compatibility.read',
    'Ver las reglas de compatibilidad del catálogo y validar una combinación de planes y adicionales',
  ],
  [
    PRICING_MANAGE,
    'commercial',
    'pricing.manage',
    'Registrar los precios de los planes y gestionar las promociones',
  ],
  [
    TAX_READ,
    'taxation',
    'read',
    'Ver el catálogo de impuestos, las reglas tributarias y sus aplicaciones',
  ],
  [
    TAX_MANAGE,
    'taxation',
    'manage',
    'Gestionar impuestos: crear y editar definiciones, reglas tributarias y sus aplicaciones; cambia los impuestos que se aplican al facturar',
  ],
  [
    TAX_DELETE,
    'taxation',
    'definitions.delete',
    'Eliminar una definición de impuesto; desactivarla al editarla sigue con «Gestionar impuestos»',
  ],
  [
    TAX_SIMULATE,
    'taxation',
    'simulate',
    'Simular los impuestos de una venta con las reglas tributarias vigentes',
  ],
];

/**
 * Claves que ya existían: lo que `up()` sobrescribe de cada una (descripción, finalidad, módulo y
 * acción) con lo que tenían antes de la 234 (migración 119), que `down()` restaura.
 */
export const ACCESS_OLA6_234_REDEFINED_PREVIOUS: ReadonlyArray<
  readonly [
    key: string,
    description: string,
    purpose: string | null,
    moduleKey: string,
    action: string,
  ]
> = [
  [CAT_READ, 'Ver catálogo comercial', null, 'commercial', 'read'],
  [CAT_MANAGE, 'Gestionar catálogo comercial', null, 'commercial', 'manage'],
];

/**
 * Claves que cambian de significado: se quitan del perfil que no es plantilla si ninguna de sus
 * categorías está en la regla de su mismo nombre. `commercial.catalog.read` conserva el
 * significado y no se quita: la suspensión por usuario recorta a quien no cuadra.
 */
export const ACCESS_OLA6_234_MEANING_CHANGED: readonly string[] = [CAT_MANAGE];

const EXISTING_KEYS = ACCESS_OLA6_234_REDEFINED_PREVIOUS.map(([key]) => key);
const NEW_KEYS = ACCESS_OLA6_234_CATALOG.map(([key]) => key).filter(
  (key) => !EXISTING_KEYS.includes(key),
);

/**
 * Claves que la 234 añade a cada plantilla estándar (`standard_template_role`). «Administrador
 * general» recibe todas las nuevas. Los mismos listados que `ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2`.
 */
export const ACCESS_OLA6_234_TEMPLATE_ADDED: Readonly<Record<string, readonly string[]>> = {
  ADMIN: NEW_KEYS,
  SUPPORT: [OFFERS_READ, COMPAT_READ],
  SALES: [OFFERS_READ, PRICES_READ, COMPAT_READ, TAX_SIMULATE],
  ACCOUNTANT: [OFFERS_READ, PRICES_READ, PRICING_MANAGE, TAX_READ, TAX_MANAGE, TAX_SIMULATE],
  AUDITOR: [OFFERS_READ, PRICES_READ, COMPAT_READ],
};

/** Claves que salen de las plantillas: ACCOUNTANT cambia la estructura por los precios. */
export const ACCESS_OLA6_234_TEMPLATE_REMOVED: Readonly<Record<string, readonly string[]>> = {
  ACCOUNTANT: [CAT_MANAGE],
};

const CATALOG_READ_CATEGORIES = ['NOC', 'SUPPORT', 'SALES', 'ACCOUNTANT', 'AUDITOR'];
const OFFERS_READ_CATEGORIES = ['SUPPORT', 'SALES', 'ACCOUNTANT', 'AUDITOR'];
const PRICES_READ_CATEGORIES = ['SALES', 'ACCOUNTANT', 'AUDITOR'];
const COMPAT_READ_CATEGORIES = ['SUPPORT', 'SALES', 'AUDITOR'];

/**
 * Perfiles que no son plantilla (D-1): clave nueva ← clave antigua, y las categorías cuyo techo de
 * hoy la admite. ADMIN no cuenta. Con asignados de varias categorías se aplica la unión; la
 * suspensión por usuario recorta a cada uno. Las rutas de impuestos no tenían clave: sus claves
 * solo entran por plantilla.
 */
export const ACCESS_OLA6_234_PROFILE_RULES: ReadonlyArray<
  readonly [key: string, source: string, categories: readonly string[]]
> = [
  [CAT_READ, CAT_READ, CATALOG_READ_CATEGORIES],
  [OFFERS_READ, CAT_READ, OFFERS_READ_CATEGORIES],
  [PRICES_READ, CAT_READ, PRICES_READ_CATEGORIES],
  [COMPAT_READ, CAT_READ, COMPAT_READ_CATEGORIES],
  [CAT_MANAGE, CAT_MANAGE, []],
  [PRICING_MANAGE, CAT_MANAGE, ['ACCOUNTANT']],
];

/**
 * Techo de hoy (`@Roles` de las rutas de comercial e impuestos) de cada clave de la ola, sin ADMIN,
 * que lo tiene todo. Un usuario cuya categoría no está aquí y que recibe la clave por un perfil
 * activo, plantillas incluidas, queda suspendido al migrar (D7.4, SR6-01). `apps/api` los espeja
 * en `SUSPENSION_CEILINGS`.
 */
export const OLA6_234_CEILINGS: Readonly<Record<string, readonly string[]>> = {
  [CAT_READ]: CATALOG_READ_CATEGORIES,
  [OFFERS_READ]: OFFERS_READ_CATEGORIES,
  [PRICES_READ]: PRICES_READ_CATEGORIES,
  [COMPAT_READ]: COMPAT_READ_CATEGORIES,
  [CAT_MANAGE]: [],
  [PRICING_MANAGE]: ['ACCOUNTANT'],
  [TAX_READ]: ['ACCOUNTANT'],
  [TAX_MANAGE]: ['ACCOUNTANT'],
  [TAX_DELETE]: [],
  [TAX_SIMULATE]: ['SALES', 'ACCOUNTANT'],
};

/**
 * Migración tenant 234 — ADR-120 ola 6: claves por techo de comercial e impuestos, y suspensión por
 * usuario de lo que ganaría efecto al retirar el techo (D7.4). Copia el patrón de la 233.
 *
 * - Catálogo: alta de las 8 claves nuevas y nueva descripción de `commercial.catalog.read` y
 *   `manage`; `manage` pasa a «estructura del catálogo». `down()` restaura las de antes.
 * - Plantillas estándar: las listas de `ACCESS_OLA6_234_TEMPLATE_ADDED` y `_REMOVED`.
 * - Resto de perfiles (de sistema y propios): cada clave antigua se traduce a las nuevas cuya regla
 *   comparte alguna categoría con el perfil (unión), y `commercial.catalog.manage` se quita si
 *   ninguna categoría la necesita con su significado nuevo (su regla está vacía). Las categorías
 *   son las de sus asignados que no son ADMIN; sin asignados, su `base_role_constraint`; si es
 *   nula o ADMIN, ninguna.
 * - `access_permission_suspensions` (230): (usuario, clave) de `OLA6_234_CEILINGS` que el usuario
 *   recibe por un perfil activo cuando su categoría no está en el techo. `down()` las borra.
 *
 * `access_commercial_keys_backup_234` guarda fila a fila lo que `up()` quita (`REMOVED`) y lo que
 * añade (`ADDED`). `down()` borra las claves nuevas y restaura las quitadas con su id. Si un
 * administrador escribió una clave nueva en un rol de empresa después de la 234, `down()` se niega
 * salvo `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true`. Lo que la 234 suspende queda en la lista de
 * pendientes (`pnpm db:adr120:ola6-pending`). La caché de permisos del tenant la vacía el API al
 * arrancar y expira por TTL (ADR-120 D8, SR6-02); la migración no la toca.
 */
export class AccessCommercialKeys2340000000234 implements MigrationInterface {
  name = 'AccessCommercialKeys2340000000234';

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
        ACCESS_OLA6_234_CATALOG.map(([key]) => key),
        ACCESS_OLA6_234_CATALOG.map(([, moduleKey]) => moduleKey),
        ACCESS_OLA6_234_CATALOG.map(([, , action]) => action),
        ACCESS_OLA6_234_CATALOG.map(([, , , description]) => description),
      ],
    );

    const added = Object.entries(ACCESS_OLA6_234_TEMPLATE_ADDED).flatMap(([role, keys]) =>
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

    const removed = Object.entries(ACCESS_OLA6_234_TEMPLATE_REMOVED).flatMap(([role, keys]) =>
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

    const rules = ACCESS_OLA6_234_PROFILE_RULES;
    const ruleParams = [
      rules.map(([key]) => key),
      rules.map(([, source]) => source),
      rules.map(([, , categories]) => categories.join(',')),
    ];

    // Primero se traduce, con las claves antiguas todavía en el perfil; después se quitan.
    await queryRunner.query(
      `WITH rules AS (
         SELECT key, source, string_to_array(categories, ',') AS categories
           FROM unnest($1::text[], $2::text[], $3::text[]) AS rule(key, source, categories)
       ), profiles AS (${PROFILE_CATEGORIES_228_SQL}), added AS (
         INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
         SELECT DISTINCT profiles.tenant_id, profiles.profile_id, rules.key
           FROM profiles
           JOIN access_profile_permissions old ON old.profile_id = profiles.profile_id
           JOIN rules ON rules.source = old.permission_key
          WHERE profiles.categories && rules.categories
         ON CONFLICT (tenant_id, profile_id, permission_key) DO NOTHING
         RETURNING id, tenant_id, profile_id, permission_key
       )
       INSERT INTO ${BACKUP_TABLE} (id, tenant_id, profile_id, permission_key, change)
       SELECT id, tenant_id, profile_id, permission_key, 'ADDED' FROM added`,
      ruleParams,
    );

    await queryRunner.query(
      `WITH rules AS (
         SELECT key, source, string_to_array(categories, ',') AS categories
           FROM unnest($1::text[], $2::text[], $3::text[]) AS rule(key, source, categories)
       ), profiles AS (${PROFILE_CATEGORIES_228_SQL}), removed AS (
         DELETE FROM access_profile_permissions app
          USING profiles
          WHERE app.profile_id = profiles.profile_id AND app.permission_key = ANY($4::text[])
            AND NOT EXISTS (
              SELECT 1 FROM rules
               WHERE rules.key = app.permission_key AND rules.source = app.permission_key
                 AND profiles.categories && rules.categories)
         RETURNING app.id, app.tenant_id, app.profile_id, app.permission_key
       )
       INSERT INTO ${BACKUP_TABLE} (id, tenant_id, profile_id, permission_key, change)
       SELECT id, tenant_id, profile_id, permission_key, 'REMOVED' FROM removed
       ON CONFLICT (id) DO NOTHING`,
      [...ruleParams, ACCESS_OLA6_234_MEANING_CHANGED],
    );

    // D7.4: lo que ganaría efecto al retirar el techo queda suspendido hasta que se confirme.
    const ceilingKeys = Object.keys(OLA6_234_CEILINGS);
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
      [ceilingKeys, ceilingKeys.map((key) => OLA6_234_CEILINGS[key]!.join(','))],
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
            'Migración 234: hay roles de empresa con claves nuevas de comercial o impuestos escritas después de la 234 y down() las borraría. ' +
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
      [Object.keys(OLA6_234_CEILINGS)],
    );
    await queryRunner.query(
      `DELETE FROM access_permission_catalog WHERE permission_key = ANY($1::text[])`,
      [NEW_KEYS],
    );
    // atajo: restaura los valores canónicos de la 119 en las dos claves, no un respaldo por fila de
    // cada tenant; subir a respaldo por fila si un tenant puede haber desactivado una clave de sistema.
    await queryRunner.query(
      `UPDATE access_permission_catalog c
          SET description = seed.description, purpose = seed.purpose,
              personal_data = seed.purpose IS NOT NULL, module_key = seed.module_key,
              action = seed.action, catalog_version = 'MOD00_ACCESS_V2',
              availability = 'ASSIGNABLE', is_system = true, is_active = true
         FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[])
              AS seed(key, description, purpose, module_key, action)
        WHERE c.permission_key = seed.key`,
      [
        ACCESS_OLA6_234_REDEFINED_PREVIOUS.map(([key]) => key),
        ACCESS_OLA6_234_REDEFINED_PREVIOUS.map(([, description]) => description),
        ACCESS_OLA6_234_REDEFINED_PREVIOUS.map(([, , purpose]) => purpose),
        ACCESS_OLA6_234_REDEFINED_PREVIOUS.map(([, , , moduleKey]) => moduleKey),
        ACCESS_OLA6_234_REDEFINED_PREVIOUS.map(([, , , , action]) => action),
      ],
    );
  }
}
