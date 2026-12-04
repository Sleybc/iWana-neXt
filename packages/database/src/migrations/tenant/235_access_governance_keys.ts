import { MigrationInterface, QueryRunner } from 'typeorm';

import { SUSPENSIONS_TABLE_230 } from './230_access_ola2_keys_suspensions';

const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';
const BACKUP_TABLE = 'access_governance_keys_backup_235';

const USERS_READ = 'users.read';
const USERS_EXPORT = 'users.export';
const USERS_SECURITY_READ = 'users.security.read';
const USERS_DATA_MANAGE = 'users.data.manage';
const ACCESS_PERMISSIONS_READ = 'access.permissions.read';
const ACCESS_PROFILES_READ = 'access.profiles.read';
const SETTINGS_PRIORITY_READ = 'settings.priority.read';
const AUDIT_READ = 'audit.logs.read';
const AUDIT_EXPORT = 'audit.logs.export';
const TENANT_READ = 'tenant.read';
const TENANT_SUMMARY_READ = 'tenant.summary.read';
const TENANT_PROFILE_MANAGE = 'tenant.profile.manage';
const TENANT_SETTINGS_MANAGE = 'tenant.settings.manage';
const TENANT_BRANDING_MANAGE = 'tenant.branding.manage';
const TENANT_CATALOG_MANAGE = 'tenant.catalog.manage';
const TENANT_COVERAGE_MANAGE = 'tenant.coverage.manage';
const MEDIA_GENERIC_READ = 'media.generic.read';
const PARTIES_READ = 'parties.read';
const PARTIES_MANAGE = 'parties.manage';
// Ya existe (228): AUDITOR la recibe para conservar la búsqueda por documento de expedientes (D-8bis).
const SUBSCRIBERS_LOOKUP = 'crm.subscribers.lookup';

/**
 * Claves de la ola 7 de ADR-120 (gobierno y transversales): clave, módulo, acción, descripción,
 * finalidad (null si no expone datos personales) y disponibilidad. Los mismos textos que
 * `access-control.constants.ts`. `users.read` ya existía: se actualiza en lugar de crearse.
 * `tenant.settings.manage` es `ADMIN_ONLY` (D-5): solo la da el acceso completo de ADMIN.
 */
export const ACCESS_OLA7_235_CATALOG: ReadonlyArray<
  readonly [
    key: string,
    moduleKey: string,
    action: string,
    description: string,
    purpose: string | null,
    availability: 'ASSIGNABLE' | 'ADMIN_ONLY',
  ]
> = [
  [
    USERS_READ,
    'users',
    'read',
    'Ver el listado y la ficha de los usuarios internos de la empresa, sin sus datos de seguridad',
    'Consultar los datos de contacto del personal interno para coordinar la operación.',
    'ASSIGNABLE',
  ],
  [
    USERS_EXPORT,
    'users',
    'export',
    'Exportar el listado de usuarios internos a un archivo',
    'Exportar el listado del personal interno para su gestión administrativa.',
    'ASSIGNABLE',
  ],
  [
    USERS_SECURITY_READ,
    'users',
    'security.read',
    'Ver los datos de seguridad de las cuentas: categoría, MFA, verificación de correo, último ingreso y administrador principal',
    'Consultar el estado de seguridad de las cuentas del personal interno para revisar su acceso.',
    'ASSIGNABLE',
  ],
  [
    USERS_DATA_MANAGE,
    'users',
    'data.manage',
    'Editar los datos de contacto del personal interno: nombre, apellido, teléfono, cargo, documento y avatar',
    'Mantener al día los datos de contacto del personal interno de la empresa.',
    'ASSIGNABLE',
  ],
  [
    SETTINGS_PRIORITY_READ,
    'settings',
    'priority.read',
    'Ver la prioridad de configuración que el centro de configuración sugiere a la empresa',
    null,
    'ASSIGNABLE',
  ],
  [
    AUDIT_READ,
    'audit',
    'logs.read',
    'Ver el historial de auditoría de la empresa: quién hizo qué y cuándo',
    'Consultar quién hizo qué en el sistema para controlar su uso y revisar incidentes.',
    'ASSIGNABLE',
  ],
  [
    AUDIT_EXPORT,
    'audit',
    'logs.export',
    'Exportar el historial de auditoría de la empresa a un archivo',
    'Exportar el historial de auditoría para revisarlo fuera del sistema.',
    'ASSIGNABLE',
  ],
  [
    TENANT_READ,
    'tenant',
    'read',
    'Ver la ficha de la empresa, sus ajustes, planes, productos adicionales y cobertura',
    null,
    'ASSIGNABLE',
  ],
  [
    TENANT_SUMMARY_READ,
    'tenant',
    'summary.read',
    'Ver el resumen de uso y estado de la empresa',
    null,
    'ASSIGNABLE',
  ],
  [
    TENANT_PROFILE_MANAGE,
    'tenant',
    'profile.manage',
    'Editar la identidad legal de la empresa',
    null,
    'ASSIGNABLE',
  ],
  [
    TENANT_SETTINGS_MANAGE,
    'tenant',
    'settings.manage',
    'Cambiar los ajustes generales de la empresa, incluida la exigencia de MFA a todos los usuarios',
    null,
    'ADMIN_ONLY',
  ],
  [
    TENANT_BRANDING_MANAGE,
    'tenant',
    'branding.manage',
    'Editar la marca de la empresa y subir o borrar sus archivos de uso genérico',
    null,
    'ASSIGNABLE',
  ],
  [
    TENANT_CATALOG_MANAGE,
    'tenant',
    'catalog.manage',
    'Crear, editar y eliminar los planes y productos adicionales de la empresa',
    null,
    'ASSIGNABLE',
  ],
  [
    TENANT_COVERAGE_MANAGE,
    'tenant',
    'coverage.manage',
    'Crear, editar y eliminar los nodos y zonas de cobertura de la empresa',
    null,
    'ASSIGNABLE',
  ],
  [
    MEDIA_GENERIC_READ,
    'media',
    'generic.read',
    'Obtener el enlace de descarga de los archivos de uso genérico, como el logo y las imágenes de marca',
    null,
    'ASSIGNABLE',
  ],
  [
    PARTIES_READ,
    'parties',
    'read',
    'Ver los terceros de la empresa y sus contactos',
    'Consultar los datos de los terceros y sus contactos para gestionar la relación con ellos.',
    'ASSIGNABLE',
  ],
  [
    PARTIES_MANAGE,
    'parties',
    'manage',
    'Crear, editar y dar de baja terceros, sus contactos y sus roles',
    'Registrar y mantener los datos de los terceros y sus contactos para gestionar la relación con ellos.',
    'ASSIGNABLE',
  ],
];

/**
 * Clave que ya existía: lo que `up()` sobrescribe (descripción y finalidad) con lo que tenía antes
 * de la 235 (migración 225), que `down()` restaura.
 */
export const ACCESS_OLA7_235_REDEFINED_PREVIOUS: ReadonlyArray<
  readonly [
    key: string,
    description: string,
    purpose: string | null,
    moduleKey: string,
    action: string,
  ]
> = [
  [
    USERS_READ,
    'Ver usuarios internos de la empresa',
    'Consultar los datos de contacto del personal interno para coordinar la operación.',
    'users',
    'read',
  ],
];

const EXISTING_KEYS = ACCESS_OLA7_235_REDEFINED_PREVIOUS.map(([key]) => key);
const NEW_KEYS = ACCESS_OLA7_235_CATALOG.map(([key]) => key).filter(
  (key) => !EXISTING_KEYS.includes(key),
);

/**
 * Claves que la 235 añade a cada plantilla estándar (`standard_template_role`). «Administrador
 * general» recibe las asignables nuevas, no la `ADMIN_ONLY`: esa la da el acceso completo (SR-2).
 * Los mismos listados que `ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2`.
 */
export const ACCESS_OLA7_235_TEMPLATE_ADDED: Readonly<Record<string, readonly string[]>> = {
  ADMIN: ACCESS_OLA7_235_CATALOG.filter(
    ([key, , , , , availability]) => availability === 'ASSIGNABLE' && NEW_KEYS.includes(key),
  ).map(([key]) => key),
  NOC: [TENANT_READ, MEDIA_GENERIC_READ],
  SUPPORT: [TENANT_READ, MEDIA_GENERIC_READ],
  ACCOUNTANT: [TENANT_READ, MEDIA_GENERIC_READ],
  AUDITOR: [AUDIT_READ, SUBSCRIBERS_LOOKUP],
};

/**
 * Claves que salen de las plantillas (D7.2): `users.read` de SUPPORT, HR y AUDITOR, y las dos
 * lecturas de access-control de AUDITOR. Hoy el techo `@Roles(ADMIN)` ya las dejaba sin efecto, así
 * que ninguna categoría pierde acceso.
 */
export const ACCESS_OLA7_235_TEMPLATE_REMOVED: Readonly<Record<string, readonly string[]>> = {
  SUPPORT: [USERS_READ],
  HR: [USERS_READ],
  AUDITOR: [USERS_READ, ACCESS_PERMISSIONS_READ, ACCESS_PROFILES_READ],
};

/**
 * Techo de hoy (`@Roles` de las rutas de la ola 7) de cada clave asignable de la ola, sin ADMIN, que
 * lo tiene todo. Un usuario cuya categoría no está aquí y que recibe la clave por un perfil activo,
 * plantillas incluidas, queda suspendido al migrar (D7.4). `apps/api` los espeja en
 * `SUSPENSION_CEILINGS`. `tenant.settings.manage` no figura: es `ADMIN_ONLY`.
 */
export const OLA7_235_CEILINGS: Readonly<Record<string, readonly string[]>> = {
  [USERS_READ]: [],
  [USERS_EXPORT]: [],
  [USERS_SECURITY_READ]: [],
  [USERS_DATA_MANAGE]: [],
  [ACCESS_PERMISSIONS_READ]: [],
  [ACCESS_PROFILES_READ]: [],
  [SETTINGS_PRIORITY_READ]: [],
  [AUDIT_READ]: ['AUDITOR'],
  [AUDIT_EXPORT]: [],
  [TENANT_READ]: ['NOC', 'SUPPORT', 'ACCOUNTANT'],
  [TENANT_SUMMARY_READ]: [],
  [TENANT_PROFILE_MANAGE]: [],
  [TENANT_BRANDING_MANAGE]: [],
  [TENANT_CATALOG_MANAGE]: [],
  [TENANT_COVERAGE_MANAGE]: [],
  [MEDIA_GENERIC_READ]: ['NOC', 'SUPPORT', 'ACCOUNTANT'],
  [PARTIES_READ]: [],
  [PARTIES_MANAGE]: [],
};

/**
 * Migración tenant 235 — ADR-120 ola 7: claves por techo de gobierno y transversales (usuarios,
 * access-control, configuración, auditoría, tenant, media y parties), y suspensión por usuario de
 * lo que ganaría efecto al retirar el techo (D7.4). Copia el patrón de la 234.
 *
 * - Catálogo: alta de las 16 claves nuevas y nueva descripción de `users.read`. `down()` la restaura.
 * - Plantillas estándar: las listas de `ACCESS_OLA7_235_TEMPLATE_ADDED` y `_REMOVED`. AUDITOR recibe
 *   además `crm.subscribers.lookup` (clave de la 228), que conserva su búsqueda por documento en
 *   expedientes y oportunidades (P5-4, ADR-120 D-8bis); `down()` la quita solo donde la 235 la puso.
 * - Perfiles propios y de sistema que no son plantilla: no se traduce nada (SR7-11). Ninguna clave
 *   nueva tiene una antigua de la que heredar: `users.read` y `settings.read` conservan su
 *   significado y los techos de hoy son `@Roles` sin clave. Un perfil propio con `users.read` queda
 *   como estaba y su usuario, si no es ADMIN, queda suspendido.
 * - `access_permission_suspensions` (230): (usuario, clave) de `OLA7_235_CEILINGS` que el usuario
 *   recibe por un perfil activo cuando su categoría no está en el techo. Cubre también las
 *   plantillas asignadas a otra categoría (SR6-01) y el grupo «usuarios» de la búsqueda (SR7-11).
 *   `down()` las borra.
 *
 * `access_governance_keys_backup_235` guarda fila a fila lo que `up()` quita (`REMOVED`) y lo que
 * añade (`ADDED`). `down()` borra las claves nuevas y restaura las quitadas con su id. Si un
 * administrador escribió una clave nueva en un rol de empresa después de la 235, `down()` se niega
 * salvo `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true`. Lo que la 235 suspende queda en la lista de
 * pendientes (`pnpm db:adr120:ola7-pending`). La caché de permisos del tenant la vacía el API al
 * arrancar y expira por TTL (ADR-120 D8); la migración no la toca.
 */
export class AccessGovernanceKeys2350000000235 implements MigrationInterface {
  name = 'AccessGovernanceKeys2350000000235';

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
              'MOD00_ACCESS_V2', seed.availability, seed.purpose IS NOT NULL, seed.purpose,
              true, true
         FROM (SELECT DISTINCT tenant_id FROM access_permission_catalog) tenant
        CROSS JOIN unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[])
              AS seed(key, module_key, action, description, purpose, availability)
       ON CONFLICT (tenant_id, permission_key) DO UPDATE
          SET module_key = EXCLUDED.module_key, action = EXCLUDED.action,
              description = EXCLUDED.description, catalog_version = EXCLUDED.catalog_version,
              availability = EXCLUDED.availability, personal_data = EXCLUDED.personal_data,
              purpose = EXCLUDED.purpose, is_system = true, is_active = true`,
      [
        ACCESS_OLA7_235_CATALOG.map(([key]) => key),
        ACCESS_OLA7_235_CATALOG.map(([, moduleKey]) => moduleKey),
        ACCESS_OLA7_235_CATALOG.map(([, , action]) => action),
        ACCESS_OLA7_235_CATALOG.map(([, , , description]) => description),
        ACCESS_OLA7_235_CATALOG.map(([, , , , purpose]) => purpose),
        ACCESS_OLA7_235_CATALOG.map(([, , , , , availability]) => availability),
      ],
    );

    const added = Object.entries(ACCESS_OLA7_235_TEMPLATE_ADDED).flatMap(([role, keys]) =>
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

    const removed = Object.entries(ACCESS_OLA7_235_TEMPLATE_REMOVED).flatMap(([role, keys]) =>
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

    // D7.4: lo que ganaría efecto al retirar el techo queda suspendido hasta que se confirme.
    const ceilingKeys = Object.keys(OLA7_235_CEILINGS);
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
      [ceilingKeys, ceilingKeys.map((key) => OLA7_235_CEILINGS[key]!.join(','))],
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
            'Migración 235: hay roles de empresa con claves nuevas de usuarios, auditoría, empresa, archivos o terceros escritas después de la 235 y down() las borraría. ' +
              `Para continuar de forma destructiva, exporte ${DESTRUCTIVE_DOWN_ENV_VAR}=true.`,
          );
        }
      }
      await queryRunner.query(
        `DELETE FROM access_profile_permissions WHERE permission_key = ANY($1::text[])`,
        [NEW_KEYS],
      );
      // Claves que ya existían y la 235 añadió a una plantilla: solo esas filas, por el respaldo.
      await queryRunner.query(
        `DELETE FROM access_profile_permissions app
          USING ${BACKUP_TABLE} b
          WHERE b.id = app.id AND b.change = 'ADDED' AND b.permission_key <> ALL($1::text[])`,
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
      [Object.keys(OLA7_235_CEILINGS)],
    );
    await queryRunner.query(
      `DELETE FROM access_permission_catalog WHERE permission_key = ANY($1::text[])`,
      [NEW_KEYS],
    );
    // atajo: restaura los valores canónicos de la 225 en `users.read`, no un respaldo por fila de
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
        ACCESS_OLA7_235_REDEFINED_PREVIOUS.map(([key]) => key),
        ACCESS_OLA7_235_REDEFINED_PREVIOUS.map(([, description]) => description),
        ACCESS_OLA7_235_REDEFINED_PREVIOUS.map(([, , purpose]) => purpose),
        ACCESS_OLA7_235_REDEFINED_PREVIOUS.map(([, , , moduleKey]) => moduleKey),
        ACCESS_OLA7_235_REDEFINED_PREVIOUS.map(([, , , , action]) => action),
      ],
    );
  }
}
