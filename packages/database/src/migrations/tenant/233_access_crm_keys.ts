import { MigrationInterface, QueryRunner } from 'typeorm';

import { PROFILE_CATEGORIES_228_SQL } from './228_access_subscriber_keys_split';
import { SUSPENSIONS_TABLE_230 } from './230_access_ola2_keys_suspensions';

const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';
const BACKUP_TABLE = 'access_crm_keys_backup_233';

const EXP = 'crm.expedientes';
const CON = 'crm.contracts';
const QUO = 'crm.quotes';

/**
 * Claves de la ola 5 de ADR-120 (oportunidades, contratos y cotizaciones): clave, módulo, acción,
 * descripción y finalidad (null si no expone datos personales). Los mismos textos que
 * `access-control.constants.ts`. Incluye las dos claves que cambian de significado (`read` y
 * `manage` de oportunidades): se actualizan en lugar de crearse.
 */
export const ACCESS_OLA5_233_CATALOG: ReadonlyArray<
  readonly [
    key: string,
    moduleKey: string,
    action: string,
    description: string,
    purpose: string | null,
  ]
> = [
  [
    `${EXP}.read`,
    'crm',
    'read',
    'Ver la ficha de la oportunidad, su actividad y el resumen del pipeline',
    'Consultar los datos del prospecto para evaluar y preparar la venta del servicio.',
  ],
  [
    `${EXP}.manage`,
    'crm',
    'manage',
    'Crear y editar oportunidades, sus secciones, intentos de contacto y soportes documentales',
    'Registrar los datos del prospecto y sus soportes para preparar la venta del servicio.',
  ],
  [
    `${EXP}.list`,
    'crm',
    'list',
    'Ver el listado de oportunidades y buscarlas desde la búsqueda global',
    'Ubicar al prospecto en el listado de oportunidades para darle seguimiento comercial.',
  ],
  [
    `${EXP}.transition`,
    'crm',
    'transition',
    'Cambiar el estado de una oportunidad y reactivarla',
    null,
  ],
  [
    `${EXP}.consents.manage`,
    'crm',
    'consents.manage',
    'Registrar las autorizaciones de tratamiento de datos de una oportunidad',
    'Registrar la autorización del prospecto para tratar sus datos personales.',
  ],
  [
    `${EXP}.consents.revoke`,
    'crm',
    'consents.revoke',
    'Revocar las autorizaciones de tratamiento de datos de una oportunidad',
    'Registrar la revocación de la autorización del titular para tratar sus datos personales.',
  ],
  [
    `${EXP}.supports.read`,
    'crm',
    'supports.read',
    'Ver y descargar los soportes documentales de una oportunidad, que incluyen copias del documento de identidad',
    'Consultar los documentos de identidad y de soporte del prospecto para validar su solicitud.',
  ],
  [
    `${EXP}.coverage.read`,
    'crm',
    'coverage.read',
    'Ver las verificaciones de cobertura de una oportunidad',
    'Consultar las verificaciones de cobertura hechas a la dirección del prospecto.',
  ],
  [
    `${EXP}.coverage.check`,
    'crm',
    'coverage.check',
    'Registrar una verificación de cobertura en una oportunidad',
    'Verificar si la dirección del prospecto tiene cobertura del servicio.',
  ],
  [
    `${EXP}.responsibility.read`,
    'crm',
    'responsibility.read',
    'Ver el responsable de una oportunidad y su historial de reasignaciones',
    null,
  ],
  [
    `${EXP}.responsibility.manage`,
    'crm',
    'responsibility.manage',
    'Reasignar el responsable de una oportunidad',
    null,
  ],
  [
    `${EXP}.attribution.read`,
    'crm',
    'attribution.read',
    'Ver el originador comercial de una oportunidad y su historial',
    null,
  ],
  [
    `${EXP}.attribution.manage`,
    'crm',
    'attribution.manage',
    'Crear, reatribuir y revocar el originador comercial de una oportunidad',
    null,
  ],
  [
    `${CON}.read`,
    'crm',
    'read',
    'Ver el listado y la ficha de los contratos, la evidencia de estrato y la permanencia',
    'Consultar los contratos de los suscriptores y su dirección de instalación para atender el servicio.',
  ],
  [
    `${CON}.manage`,
    'crm',
    'manage',
    'Crear, editar y activar contratos, cambiar de plan y registrar la permanencia',
    'Crear y actualizar el contrato del suscriptor con su dirección de instalación.',
  ],
  [
    `${CON}.override`,
    'crm',
    'override',
    'Activar un contrato de forma manual y archivar contratos',
    null,
  ],
  [
    `${CON}.sign`,
    'crm',
    'sign',
    'Generar el documento del contrato y firmarlo en la visita de instalación',
    'Generar el contrato del titular y recoger su firma durante la visita de instalación.',
  ],
  [
    `${QUO}.read`,
    'crm',
    'read',
    'Ver el listado y el detalle de las cotizaciones',
    'Consultar las cotizaciones hechas a los clientes y prospectos.',
  ],
  [
    `${QUO}.manage`,
    'crm',
    'manage',
    'Crear y editar cotizaciones',
    'Preparar y actualizar las cotizaciones hechas a los clientes y prospectos.',
  ],
  [`${QUO}.accept`, 'crm', 'accept', 'Aceptar una cotización', null],
];

/**
 * Claves que cambian de significado: lo que `up()` sobrescribe de cada una (descripción, finalidad,
 * módulo y acción) con lo que tenían antes de la 233, que `down()` restaura. El nombre no cambia,
 * así que no se borran del catálogo.
 */
export const ACCESS_OLA5_233_REDEFINED_PREVIOUS: ReadonlyArray<
  readonly [key: string, description: string, purpose: string, moduleKey: string, action: string]
> = [
  [
    `${EXP}.read`,
    'Ver Oportunidades',
    'Consultar los datos del prospecto para evaluar y preparar la venta del servicio.',
    'crm',
    'read',
  ],
  [
    `${EXP}.manage`,
    'Gestionar Oportunidades',
    'Registrar los datos del prospecto y sus soportes para preparar la venta del servicio.',
    'crm',
    'manage',
  ],
];

const REDEFINED_KEYS = ACCESS_OLA5_233_REDEFINED_PREVIOUS.map(([key]) => key);
const NEW_KEYS = ACCESS_OLA5_233_CATALOG.map(([key]) => key).filter(
  (key) => !REDEFINED_KEYS.includes(key),
);

/**
 * Claves que la 233 añade a cada plantilla estándar (`standard_template_role`). «Administrador
 * general» recibe todas las nuevas. Los mismos listados que `ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2`.
 */
export const ACCESS_OLA5_233_TEMPLATE_ADDED: Readonly<Record<string, readonly string[]>> = {
  ADMIN: NEW_KEYS,
  NOC: [`${EXP}.list`],
  SUPPORT: [
    `${EXP}.list`,
    `${EXP}.supports.read`,
    `${EXP}.responsibility.read`,
    `${EXP}.responsibility.manage`,
    `${EXP}.attribution.read`,
    `${CON}.read`,
    `${CON}.manage`,
    `${QUO}.read`,
    `${QUO}.manage`,
  ],
  SALES: [
    `${EXP}.list`,
    `${EXP}.transition`,
    `${EXP}.consents.manage`,
    `${EXP}.supports.read`,
    `${EXP}.coverage.read`,
    `${EXP}.coverage.check`,
    `${EXP}.responsibility.read`,
    `${EXP}.responsibility.manage`,
    `${EXP}.attribution.read`,
    `${CON}.read`,
    `${CON}.manage`,
    `${QUO}.read`,
    `${QUO}.manage`,
    `${QUO}.accept`,
  ],
  TECHNICIAN: [
    `${EXP}.coverage.check`,
    `${EXP}.responsibility.read`,
    `${EXP}.responsibility.manage`,
    `${CON}.sign`,
  ],
  AUDITOR: [`${EXP}.list`, `${EXP}.supports.read`, `${CON}.read`, `${QUO}.read`],
};

/** Claves que salen de las plantillas: NOC solo lista (SR5-03); su ficha no la abría. */
export const ACCESS_OLA5_233_TEMPLATE_REMOVED: Readonly<Record<string, readonly string[]>> = {
  NOC: [`${EXP}.read`],
};

const LIST_CATEGORIES = ['NOC', 'SUPPORT', 'SALES', 'AUDITOR'];
const READ_CATEGORIES = ['SUPPORT', 'SALES', 'AUDITOR'];
const WRITE_CATEGORIES = ['SUPPORT', 'SALES'];
const SALES_ONLY = ['SALES'];

/**
 * Perfiles que no son plantilla (SR-01): clave nueva ← clave antigua, y las categorías cuyo techo
 * de hoy la admite. ADMIN no cuenta. Con asignados de varias categorías se aplica la unión (basta
 * que una categoría de las asignadas esté en la regla); la suspensión por usuario recorta a cada
 * uno. La clave antigua que cambia de significado se quita del perfil si ninguna de sus categorías
 * está en la regla de su mismo nombre (SR5-03: nunca se deja `read` a NOC). Las rutas de
 * responsabilidad, atribución y cobertura no tenían clave: sus claves nuevas solo entran por
 * plantilla. `crm.contracts.sign` sale de `execute`, que se conserva.
 */
export const ACCESS_OLA5_233_PROFILE_RULES: ReadonlyArray<
  readonly [key: string, source: string, categories: readonly string[]]
> = [
  [`${EXP}.list`, `${EXP}.read`, LIST_CATEGORIES],
  [`${EXP}.read`, `${EXP}.read`, READ_CATEGORIES],
  [`${EXP}.supports.read`, `${EXP}.read`, READ_CATEGORIES],
  [`${EXP}.coverage.read`, `${EXP}.read`, SALES_ONLY],
  [`${CON}.read`, `${EXP}.read`, READ_CATEGORIES],
  [`${QUO}.read`, `${EXP}.read`, READ_CATEGORIES],
  [`${EXP}.manage`, `${EXP}.manage`, WRITE_CATEGORIES],
  [`${EXP}.transition`, `${EXP}.manage`, SALES_ONLY],
  [`${EXP}.consents.manage`, `${EXP}.manage`, SALES_ONLY],
  [`${CON}.manage`, `${EXP}.manage`, WRITE_CATEGORIES],
  [`${QUO}.manage`, `${EXP}.manage`, WRITE_CATEGORIES],
  [`${QUO}.accept`, `${EXP}.manage`, SALES_ONLY],
  [`${CON}.sign`, 'operations.execution_orders.execute', ['SUPPORT', 'TECHNICIAN']],
];

/**
 * Techo de hoy (`@Roles` de las rutas de oportunidades, contratos y cotizaciones) de cada clave de
 * la ola, sin ADMIN, que lo tiene todo. Un usuario cuya categoría no está aquí y que recibe la
 * clave por un perfil activo queda suspendido al migrar (D7.4), también en las claves que no
 * cambian de nombre y por las plantillas. `apps/api` los espeja en `SUSPENSION_CEILINGS`.
 */
export const OLA5_233_CEILINGS: Readonly<Record<string, readonly string[]>> = {
  [`${EXP}.list`]: LIST_CATEGORIES,
  [`${EXP}.read`]: READ_CATEGORIES,
  [`${EXP}.manage`]: WRITE_CATEGORIES,
  [`${EXP}.transition`]: SALES_ONLY,
  [`${EXP}.consents.manage`]: SALES_ONLY,
  [`${EXP}.consents.revoke`]: [],
  [`${EXP}.supports.read`]: READ_CATEGORIES,
  [`${EXP}.coverage.read`]: SALES_ONLY,
  [`${EXP}.coverage.check`]: ['SALES', 'TECHNICIAN'],
  [`${EXP}.responsibility.read`]: ['SALES', 'SUPPORT', 'TECHNICIAN'],
  [`${EXP}.responsibility.manage`]: ['SALES', 'SUPPORT', 'TECHNICIAN'],
  [`${EXP}.attribution.read`]: WRITE_CATEGORIES,
  [`${EXP}.attribution.manage`]: [],
  [`${EXP}.retry_conversion`]: [],
  [`${CON}.read`]: READ_CATEGORIES,
  [`${CON}.manage`]: WRITE_CATEGORIES,
  [`${CON}.override`]: [],
  [`${CON}.sign`]: ['SUPPORT', 'TECHNICIAN'],
  [`${QUO}.read`]: READ_CATEGORIES,
  [`${QUO}.manage`]: WRITE_CATEGORIES,
  [`${QUO}.accept`]: SALES_ONLY,
  // SEC5-01: claves que ya existían y que la ola 5 hace efectivas al retirar el techo de roles.
  'crm.subscribers.status.manage': ['SUPPORT'],
  'crm.billing_cycles.read': ['NOC', 'SALES', 'SUPPORT', 'ACCOUNTANT', 'AUDITOR'],
};

/**
 * Migración tenant 233 — ADR-120 ola 5: claves por techo de oportunidades, contratos y cotizaciones
 * (resto de CRM), y suspensión por usuario de lo que ganaría efecto al retirar el techo (D7.4).
 *
 * - Catálogo: alta de las claves nuevas y nueva descripción de `crm.expedientes.read` y `manage`,
 *   que cambian de significado. `down()` restaura las de antes.
 * - Plantillas estándar: las listas de `ACCESS_OLA5_233_TEMPLATE_ADDED` y `_REMOVED`.
 * - Resto de perfiles (de sistema y propios): cada clave antigua se traduce a las nuevas cuya regla
 *   comparte alguna categoría con el perfil (unión), y la clave antigua que cambia de significado
 *   se quita si ninguna categoría la necesita con su significado nuevo (SR5-03). Las categorías
 *   son las de sus asignados que no son ADMIN; sin asignados, su `base_role_constraint`; si es
 *   nula o ADMIN, ninguna: no se concede nada y se quita la clave antigua.
 * - `access_permission_suspensions` (230): (usuario, clave) de `OLA5_233_CEILINGS` que el usuario
 *   recibe por un perfil activo cuando su categoría no está en el techo. `down()` las borra.
 *
 * `access_crm_keys_backup_233` guarda fila a fila lo que `up()` quita (`REMOVED`) y lo que añade
 * (`ADDED`). `down()` borra las claves nuevas y restaura las quitadas con su id. Si un
 * administrador escribió una clave nueva en un rol de empresa después de la 233, `down()` se
 * niega salvo `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true`. Lo que la 233 suspende queda en la lista
 * de pendientes (`pnpm db:adr120:ola5-pending`). La caché de permisos del tenant la vacía el API al
 * arrancar y expira por TTL (ADR-120 D8); la migración no la toca.
 */
export class AccessCrmKeys2330000000233 implements MigrationInterface {
  name = 'AccessCrmKeys2330000000233';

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
              'MOD00_ACCESS_V2', 'ASSIGNABLE', seed.purpose IS NOT NULL, seed.purpose, true, true
         FROM (SELECT DISTINCT tenant_id FROM access_permission_catalog) tenant
        CROSS JOIN unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[])
              AS seed(key, module_key, action, description, purpose)
       ON CONFLICT (tenant_id, permission_key) DO UPDATE
          SET module_key = EXCLUDED.module_key, action = EXCLUDED.action,
              description = EXCLUDED.description, catalog_version = EXCLUDED.catalog_version,
              availability = EXCLUDED.availability, personal_data = EXCLUDED.personal_data,
              purpose = EXCLUDED.purpose, is_system = true, is_active = true`,
      [
        ACCESS_OLA5_233_CATALOG.map(([key]) => key),
        ACCESS_OLA5_233_CATALOG.map(([, moduleKey]) => moduleKey),
        ACCESS_OLA5_233_CATALOG.map(([, , action]) => action),
        ACCESS_OLA5_233_CATALOG.map(([, , , description]) => description),
        ACCESS_OLA5_233_CATALOG.map(([, , , , purpose]) => purpose),
      ],
    );

    const added = Object.entries(ACCESS_OLA5_233_TEMPLATE_ADDED).flatMap(([role, keys]) =>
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

    const removed = Object.entries(ACCESS_OLA5_233_TEMPLATE_REMOVED).flatMap(([role, keys]) =>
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

    const rules = ACCESS_OLA5_233_PROFILE_RULES;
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
      [...ruleParams, REDEFINED_KEYS],
    );

    // D7.4: lo que ganaría efecto al retirar el techo queda suspendido hasta que se confirme.
    const ceilingKeys = Object.keys(OLA5_233_CEILINGS);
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
      [ceilingKeys, ceilingKeys.map((key) => OLA5_233_CEILINGS[key]!.join(','))],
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
            'Migración 233: hay roles de empresa con claves nuevas de oportunidades, contratos o cotizaciones escritas después de la 233 y down() las borraría. ' +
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
      [Object.keys(OLA5_233_CEILINGS)],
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
        ACCESS_OLA5_233_REDEFINED_PREVIOUS.map(([key]) => key),
        ACCESS_OLA5_233_REDEFINED_PREVIOUS.map(([, description]) => description),
        ACCESS_OLA5_233_REDEFINED_PREVIOUS.map(([, , purpose]) => purpose),
        ACCESS_OLA5_233_REDEFINED_PREVIOUS.map(([, , , moduleKey]) => moduleKey),
        ACCESS_OLA5_233_REDEFINED_PREVIOUS.map(([, , , , action]) => action),
      ],
    );
  }
}
