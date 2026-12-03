import { MigrationInterface, QueryRunner } from 'typeorm';

import { PROFILE_CATEGORIES_228_SQL } from './228_access_subscriber_keys_split';

const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';
const BACKUP_TABLE = 'access_ola2_keys_backup_230';
export const SUSPENSIONS_TABLE_230 = 'access_permission_suspensions';

const OLD_IMPORT = 'migration.import.manage';
const PRIVACY_MANAGE = 'privacy.manage';
const REFERENCE_READ = 'privacy.reference.read';
const SENSITIVE_READ = 'privacy.requests.sensitive.read';
const CLIENTS_IMPORT = 'migration.clients.import.manage';

/**
 * Claves nuevas de la ola 2: clave, acción, descripción, disponibilidad y finalidad (null si no
 * expone datos personales). Los mismos textos que `access-control.constants.ts`.
 */
export const OLA2_230_CATALOG: ReadonlyArray<
  readonly [
    key: string,
    module: string,
    action: string,
    description: string,
    availability: 'ASSIGNABLE' | 'ADMIN_ONLY',
    purpose: string | null,
  ]
> = [
  [
    REFERENCE_READ,
    'privacy',
    'reference.read',
    'Consultar los textos legales vigentes y las finalidades de tratamiento',
    'ASSIGNABLE',
    null,
  ],
  [
    SENSITIVE_READ,
    'privacy',
    'requests.sensitive.read',
    'Ver los datos del solicitante, la vista previa de supresión y la evidencia de las solicitudes de los titulares',
    'ASSIGNABLE',
    'Verificar la identidad del solicitante y la evidencia al responder las solicitudes de los titulares.',
  ],
  [
    CLIENTS_IMPORT,
    'migration',
    'clients.import.manage',
    'Importar clientes desde otro sistema por lotes: simular, promover, conciliar y revertir. Escribe en CRM, facturación, soporte y órdenes de trabajo, y complementa a los titulares que ya existen.',
    'ASSIGNABLE',
    'Importar los datos de los clientes desde otro sistema al iniciar la operación.',
  ],
  [
    'migration.users.import.manage',
    'migration',
    'users.import.manage',
    'Importar usuarios desde otro sistema e invitarlos a la empresa',
    'ADMIN_ONLY',
    'Importar las cuentas del personal desde otro sistema al iniciar la operación.',
  ],
  [
    'migration.uisp_connection.manage',
    'migration',
    'uisp_connection.manage',
    'Configurar la conexión con el sistema de origen de la importación',
    'ADMIN_ONLY',
    null,
  ],
];

const NEW_KEYS = OLA2_230_CATALOG.map(([key]) => key);
const TEMPLATE_ROLES = [
  'ADMIN',
  'NOC',
  'SUPPORT',
  'SALES',
  'TECHNICIAN',
  'ACCOUNTANT',
  'HR',
  'CONTRACTOR',
  'AUDITOR',
] as const;

/**
 * Claves nuevas de cada plantilla estándar: `privacy.reference.read` en todas (D-4) y, en
 * «Administrador general», todas las asignables. La constante del API usa las mismas listas.
 */
export const OLA2_230_TEMPLATE_KEYS: Readonly<Record<string, readonly string[]>> =
  Object.fromEntries(
    TEMPLATE_ROLES.map((role) => [
      role,
      role === 'ADMIN' ? [REFERENCE_READ, SENSITIVE_READ, CLIENTS_IMPORT] : [REFERENCE_READ],
    ]),
  );

/**
 * Techo de hoy de cada clave de la ola (SR2-05), sin ADMIN, que lo tiene todo. Un usuario cuya
 * categoría no está aquí y que recibe la clave por cualquier perfil activo queda suspendido.
 * `privacy.reference.read` no está: hoy la usa cualquier usuario del tenant.
 */
export const OLA2_230_CEILINGS: Readonly<Record<string, readonly string[]>> = {
  'network.catalog.read': ['NOC'],
  'network.catalog.manage': ['NOC'],
  'network.provisioning.read': ['NOC'],
  'network.provisioning.execute': ['NOC'],
  'network.provisioning.certify': ['NOC'],
  'network.provisioning.regularize': ['NOC'],
  'privacy.read': ['AUDITOR'],
  [PRIVACY_MANAGE]: ['AUDITOR'],
  [SENSITIVE_READ]: ['AUDITOR'],
  [CLIENTS_IMPORT]: [],
};

/**
 * Migración tenant 230 — ADR-120 ola 2 (red, migración y privacidad): claves D-3 y D-4,
 * plantillas y suspensiones por usuario de D7.4 (SR2-05).
 *
 * - Catálogo: alta de las cinco claves; `migration.import.manage` queda inactiva.
 * - Perfiles: `migration.import.manage` sale (la 226 ya la quitó de los roles de empresa; la
 *   importación de clientes solo la da el acceso completo de ADMIN). `privacy.manage` se traduce
 *   en `+ privacy.requests.sensitive.read` cuando todas las categorías del perfil caben en el techo
 *   de hoy (AUDITOR), como el perfil 147. `privacy.reference.read` entra en todos los perfiles del
 *   tenant (plantillas, sistema y propios, con o sin categoría, activos o inactivos), para que
 *   nadie pierda los textos legales ni las finalidades.
 * - `access_permission_suspensions`: (usuario, clave) de las claves de `OLA2_230_CEILINGS` que el
 *   usuario recibe por un perfil activo cuando su categoría no está en el techo. El cálculo de
 *   permisos efectivos las descarta hasta que el administrador las confirme reasignando el perfil
 *   o añadiendo la clave a un rol del usuario. La caché la vacía el API al arrancar.
 *
 * `access_ola2_keys_backup_230` guarda lo que `up()` quita (`REMOVED`) y añade (`ADDED`). `down()`
 * borra las claves nuevas, restaura las quitadas y elimina las suspensiones. Si un administrador
 * escribió claves nuevas en un rol de empresa después de la 230, se niega salvo
 * `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true`.
 */
export class AccessOla2KeysSuspensions2300000000230 implements MigrationInterface {
  name = 'AccessOla2KeysSuspensions2300000000230';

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
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ${SUSPENSIONS_TABLE_230} (
        tenant_id UUID NOT NULL,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        permission_key VARCHAR(120) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (tenant_id, user_id, permission_key)
      )
    `);

    await queryRunner.query(
      `INSERT INTO access_permission_catalog
         (tenant_id, permission_key, module_key, action, description, catalog_version,
          availability, personal_data, purpose, is_system, is_active)
       SELECT tenant.tenant_id, seed.key, seed.module, seed.action, seed.description,
              'MOD00_ACCESS_V2', seed.availability, seed.purpose IS NOT NULL, seed.purpose, true, true
         FROM (SELECT DISTINCT tenant_id FROM access_permission_catalog) tenant
        CROSS JOIN unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[])
              AS seed(key, module, action, description, availability, purpose)
       ON CONFLICT (tenant_id, permission_key) DO UPDATE
          SET module_key = EXCLUDED.module_key, action = EXCLUDED.action,
              description = EXCLUDED.description, catalog_version = EXCLUDED.catalog_version,
              availability = EXCLUDED.availability, personal_data = EXCLUDED.personal_data,
              purpose = EXCLUDED.purpose, is_system = true, is_active = true`,
      [0, 1, 2, 3, 4, 5].map((index) => OLA2_230_CATALOG.map((entry) => entry[index])),
    );
    await queryRunner.query(
      `UPDATE access_permission_catalog SET is_active = false WHERE permission_key = $1`,
      [OLD_IMPORT],
    );

    await queryRunner.query(
      `WITH removed AS (
         DELETE FROM access_profile_permissions WHERE permission_key = $1
         RETURNING id, tenant_id, profile_id, permission_key
       )
       INSERT INTO ${BACKUP_TABLE} (id, tenant_id, profile_id, permission_key, change)
       SELECT id, tenant_id, profile_id, permission_key, 'REMOVED' FROM removed
       ON CONFLICT (id) DO NOTHING`,
      [OLD_IMPORT],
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
      [
        TEMPLATE_ROLES.flatMap((role) => OLA2_230_TEMPLATE_KEYS[role]!.map(() => role)),
        TEMPLATE_ROLES.flatMap((role) => [...OLA2_230_TEMPLATE_KEYS[role]!]),
      ],
    );

    // Referencia en todos los perfiles vivos del tenant, con o sin categoría, asignados o no,
    // activos o inactivos: hoy la lee cualquier usuario y no expone datos personales (D-4).
    // Lectura sensible en los roles de empresa que ya tramitan privacidad y cuyas categorías caben
    // todas en el techo de hoy.
    await queryRunner.query(
      `WITH profiles AS (${PROFILE_CATEGORIES_228_SQL}), added AS (
         INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
         SELECT p.tenant_id, p.id, $1::text
           FROM access_profiles p WHERE p.deleted_at IS NULL
         UNION
         SELECT profiles.tenant_id, profiles.profile_id, $2::text
           FROM profiles
          WHERE cardinality(profiles.categories) > 0
            AND profiles.categories <@ $4::text[]
            AND EXISTS (SELECT 1 FROM access_profile_permissions app
                         WHERE app.profile_id = profiles.profile_id AND app.permission_key = $3::text)
         ON CONFLICT (tenant_id, profile_id, permission_key) DO NOTHING
         RETURNING id, tenant_id, profile_id, permission_key
       )
       INSERT INTO ${BACKUP_TABLE} (id, tenant_id, profile_id, permission_key, change)
       SELECT id, tenant_id, profile_id, permission_key, 'ADDED' FROM added`,
      [REFERENCE_READ, SENSITIVE_READ, PRIVACY_MANAGE, [...OLA2_230_CEILINGS[SENSITIVE_READ]!]],
    );

    const ceilingKeys = Object.keys(OLA2_230_CEILINGS);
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
      [ceilingKeys, ceilingKeys.map((key) => OLA2_230_CEILINGS[key]!.join(','))],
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
            'Migración 230: hay roles de empresa con claves de la ola 2 escritas después de la 230 y down() las borraría. ' +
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

    await queryRunner.query(`DROP TABLE IF EXISTS ${SUSPENSIONS_TABLE_230}`);
    await queryRunner.query(
      `DELETE FROM access_permission_catalog WHERE permission_key = ANY($1::text[])`,
      [NEW_KEYS],
    );
    await queryRunner.query(
      `UPDATE access_permission_catalog SET is_active = true WHERE permission_key = $1`,
      [OLD_IMPORT],
    );
  }
}
