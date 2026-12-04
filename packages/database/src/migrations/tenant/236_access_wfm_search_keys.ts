import { MigrationInterface, QueryRunner } from 'typeorm';

import { SUSPENSIONS_TABLE_230 } from './230_access_ola2_keys_suspensions';

const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';
const BACKUP_TABLE = 'access_wfm_search_keys_backup_236';

const SCHEDULE_READ = 'wfm.schedule.read';
const SCHEDULE_MANAGE = 'wfm.schedule.manage';
const WORK_ORDERS_EXECUTE = 'wfm.work_orders.execute';
const DISPATCH_READ = 'wfm.dispatch.read';
const DISPATCH_MANAGE = 'wfm.dispatch.manage';
const VISIT_REQUESTS_READ = 'wfm.visit_requests.read';
const VISIT_REQUESTS_MANAGE = 'wfm.visit_requests.manage';
const PLANNING_READ = 'wfm.planning.read';
const EVENTUALITIES_MANAGE = 'wfm.eventualities.manage';
const PORTAL_SEARCH_USE = 'portal.search.use';

/**
 * Claves de la ola 8 de ADR-120 (WFM y búsqueda global): clave, módulo, acción, descripción y
 * finalidad. Todas `ASSIGNABLE` y con datos personales (SR8-07). Los mismos textos que
 * `access-control.constants.ts`. `wfm.schedule.manage` y `wfm.work_orders.execute` ya existían: se
 * actualizan (finalidad y, en `execute`, descripción sin «asignadas»).
 */
export const ACCESS_OLA8_236_CATALOG: ReadonlyArray<
  readonly [key: string, moduleKey: string, action: string, description: string, purpose: string]
> = [
  [
    SCHEDULE_MANAGE,
    'wfm',
    'manage',
    'Gestionar agenda de visitas',
    'Registrar las solicitudes de visita al domicilio de los clientes.',
  ],
  [
    WORK_ORDERS_EXECUTE,
    'wfm',
    'execute',
    'Cambiar el estado de las visitas y órdenes de trabajo propias, y de las de otros con wfm.dispatch.manage; trae la dirección del cliente',
    'Ejecutar las visitas en el domicilio del cliente y registrar su resultado.',
  ],
  [
    DISPATCH_READ,
    'wfm',
    'dispatch.read',
    'Ver la agenda y las solicitudes de visita de todo el personal y de todos los orígenes, con dirección, ubicación y nombre del cliente, y la disponibilidad y ausencias del personal',
    'Coordinar la agenda de visitas de todo el personal en el domicilio de los clientes.',
  ],
  [
    DISPATCH_MANAGE,
    'wfm',
    'dispatch.manage',
    'Reagendar, editar, retirar y eliminar visitas, revisar sus causas, registrar la disponibilidad del personal y cambiar el estado de visitas y órdenes de otros; trae la dirección del cliente',
    'Reprogramar y supervisar las visitas del personal en el domicilio de los clientes.',
  ],
  [
    VISIT_REQUESTS_READ,
    'wfm',
    'visit_requests.read',
    'Ver una solicitud de visita con la dirección, la ubicación y el nombre del cliente',
    'Consultar las solicitudes de visita de los clientes para darles seguimiento.',
  ],
  [
    VISIT_REQUESTS_MANAGE,
    'wfm',
    'visit_requests.manage',
    'Completar, recomendar, agendar, cancelar y rechazar solicitudes de visita y crear visitas en la agenda; las respuestas traen la dirección y la ubicación del cliente',
    'Gestionar y agendar las solicitudes de visita de los clientes.',
  ],
  [
    PLANNING_READ,
    'wfm',
    'planning.read',
    'Ver los responsables operativos elegibles, con su nombre, correo y cargo, y la ventana operativa para planear la agenda',
    'Consultar los datos de contacto del personal operativo para asignarle visitas.',
  ],
  [
    EVENTUALITIES_MANAGE,
    'wfm',
    'eventualities.manage',
    'Registrar, cambiar de estado y eliminar las eventualidades operativas del personal, con su motivo',
    'Registrar las ausencias y eventualidades del personal para planear la agenda.',
  ],
  [
    PORTAL_SEARCH_USE,
    'search',
    'use',
    'Usar la búsqueda global del portal; cada grupo de resultados exige además el permiso de su listado',
    'Buscar clientes y documentos por nombre o identificador para atenderlos.',
  ],
];

/**
 * Claves que ya existían: lo que `up()` sobrescribe con lo que tenían antes de la 236 (migraciones
 * 119 y 225), que `down()` restaura.
 */
export const ACCESS_OLA8_236_REDEFINED_PREVIOUS: ReadonlyArray<
  readonly [
    key: string,
    description: string,
    purpose: string | null,
    moduleKey: string,
    action: string,
  ]
> = [
  [SCHEDULE_MANAGE, 'Gestionar agenda de visitas', null, 'wfm', 'manage'],
  [WORK_ORDERS_EXECUTE, 'Ejecutar órdenes de trabajo asignadas', null, 'wfm', 'execute'],
];

const EXISTING_KEYS = ACCESS_OLA8_236_REDEFINED_PREVIOUS.map(([key]) => key);
const NEW_KEYS = ACCESS_OLA8_236_CATALOG.map(([key]) => key).filter(
  (key) => !EXISTING_KEYS.includes(key),
);

const NOC_SUPPORT = [
  WORK_ORDERS_EXECUTE,
  DISPATCH_READ,
  DISPATCH_MANAGE,
  VISIT_REQUESTS_READ,
  VISIT_REQUESTS_MANAGE,
  PLANNING_READ,
  PORTAL_SEARCH_USE,
];

/**
 * Claves que la 236 añade a cada plantilla estándar (`standard_template_role`). «Administrador
 * general» recibe las 7 nuevas. NOC y SUPPORT reciben además `wfm.work_orders.execute` (techo T-C).
 * Los mismos listados que `ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2`. Ninguna plantilla pierde claves.
 */
export const ACCESS_OLA8_236_TEMPLATE_ADDED: Readonly<Record<string, readonly string[]>> = {
  ADMIN: NEW_KEYS,
  NOC: NOC_SUPPORT,
  SUPPORT: NOC_SUPPORT,
  SALES: [VISIT_REQUESTS_READ, VISIT_REQUESTS_MANAGE, PLANNING_READ, PORTAL_SEARCH_USE],
  TECHNICIAN: [PLANNING_READ, PORTAL_SEARCH_USE],
  CONTRACTOR: [PLANNING_READ, PORTAL_SEARCH_USE],
  ACCOUNTANT: [PORTAL_SEARCH_USE],
  AUDITOR: [PORTAL_SEARCH_USE],
};

/**
 * Techo de hoy (`@Roles` de las rutas de la ola 8) de cada clave, sin ADMIN, que lo tiene todo
 * (SR8-04). Incluye las tres de WFM que ya existían (SEC5-01): reciben rutas sin techo. Un usuario
 * cuya categoría no está aquí y que recibe la clave por un perfil activo, plantillas incluidas,
 * queda suspendido al migrar (D7.4). `apps/api` los espeja en `SUSPENSION_CEILINGS`.
 */
export const OLA8_236_CEILINGS: Readonly<Record<string, readonly string[]>> = {
  [SCHEDULE_READ]: ['NOC', 'SUPPORT', 'TECHNICIAN', 'CONTRACTOR'],
  [WORK_ORDERS_EXECUTE]: ['NOC', 'SUPPORT', 'TECHNICIAN', 'CONTRACTOR'],
  [SCHEDULE_MANAGE]: ['NOC', 'SUPPORT', 'SALES'],
  [VISIT_REQUESTS_READ]: ['NOC', 'SUPPORT', 'SALES'],
  [VISIT_REQUESTS_MANAGE]: ['NOC', 'SUPPORT', 'SALES'],
  [DISPATCH_READ]: ['NOC', 'SUPPORT'],
  [DISPATCH_MANAGE]: ['NOC', 'SUPPORT'],
  [PLANNING_READ]: ['NOC', 'SUPPORT', 'SALES', 'TECHNICIAN', 'CONTRACTOR'],
  [EVENTUALITIES_MANAGE]: [],
  [PORTAL_SEARCH_USE]: [
    'NOC',
    'SUPPORT',
    'SALES',
    'TECHNICIAN',
    'ACCOUNTANT',
    'CONTRACTOR',
    'AUDITOR',
  ],
};

/**
 * Migración tenant 236 — ADR-120 ola 8: claves por techo de WFM y de la búsqueda global del
 * portal, y suspensión por usuario de lo que ganaría efecto al retirar el techo (D7.4, SR8-04).
 * Copia el patrón de la 235.
 *
 * - Catálogo: alta de las 7 claves nuevas; `wfm.schedule.manage` y `wfm.work_orders.execute`
 *   pasan a declarar datos personales (SR8-07) y `execute` cambia su descripción. `down()` las
 *   restaura.
 * - Plantillas estándar: las listas de `ACCESS_OLA8_236_TEMPLATE_ADDED`. Perfiles propios: no se
 *   traduce nada; `wfm.schedule.read` de un perfil propio deja de abrir las dos bandejas de despacho
 *   (SR8-06), que cuenta `pnpm db:adr120:ola8-pending`.
 * - `access_permission_suspensions` (230): (usuario, clave) de `OLA8_236_CEILINGS` que el usuario
 *   recibe por un perfil activo cuando su categoría no está en el techo, plantillas de otra
 *   categoría y «Administrador general» incluidos. `down()` las borra.
 *
 * `access_wfm_search_keys_backup_236` guarda fila a fila lo que `up()` añade a las plantillas.
 * `down()` borra las claves nuevas de todos los perfiles y `execute` solo donde la 236 la puso. Si
 * un administrador escribió una clave nueva en un rol de empresa después de la 236, `down()` se
 * niega salvo `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true` (SR8-12). La caché de permisos del tenant
 * la vacía el API al arrancar y expira por TTL (ADR-120 D8); la migración no la toca.
 */
export class AccessWfmSearchKeys2360000000236 implements MigrationInterface {
  name = 'AccessWfmSearchKeys2360000000236';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ${BACKUP_TABLE} (
        id UUID PRIMARY KEY,
        tenant_id UUID NOT NULL,
        profile_id UUID NOT NULL,
        permission_key VARCHAR(120) NOT NULL,
        change VARCHAR(10) NOT NULL CHECK (change IN ('ADDED'))
      )
    `);

    await queryRunner.query(
      `INSERT INTO access_permission_catalog
         (tenant_id, permission_key, module_key, action, description, catalog_version,
          availability, personal_data, purpose, is_system, is_active)
       SELECT tenant.tenant_id, seed.key, seed.module_key, seed.action, seed.description,
              'MOD00_ACCESS_V2', 'ASSIGNABLE', true, seed.purpose, true, true
         FROM (SELECT DISTINCT tenant_id FROM access_permission_catalog) tenant
        CROSS JOIN unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[])
              AS seed(key, module_key, action, description, purpose)
       ON CONFLICT (tenant_id, permission_key) DO UPDATE
          SET module_key = EXCLUDED.module_key, action = EXCLUDED.action,
              description = EXCLUDED.description, catalog_version = EXCLUDED.catalog_version,
              availability = EXCLUDED.availability, personal_data = EXCLUDED.personal_data,
              purpose = EXCLUDED.purpose, is_system = true, is_active = true`,
      [
        ACCESS_OLA8_236_CATALOG.map(([key]) => key),
        ACCESS_OLA8_236_CATALOG.map(([, moduleKey]) => moduleKey),
        ACCESS_OLA8_236_CATALOG.map(([, , action]) => action),
        ACCESS_OLA8_236_CATALOG.map(([, , , description]) => description),
        ACCESS_OLA8_236_CATALOG.map(([, , , , purpose]) => purpose),
      ],
    );

    const added = Object.entries(ACCESS_OLA8_236_TEMPLATE_ADDED).flatMap(([role, keys]) =>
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

    // D7.4: lo que ganaría efecto al retirar el techo queda suspendido hasta que se confirme.
    const ceilingKeys = Object.keys(OLA8_236_CEILINGS);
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
      [ceilingKeys, ceilingKeys.map((key) => OLA8_236_CEILINGS[key]!.join(','))],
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
              AND NOT EXISTS (SELECT 1 FROM ${BACKUP_TABLE} b WHERE b.id = app.id)
            LIMIT 1`,
          [NEW_KEYS],
        )) as unknown[];
        if (written.length > 0) {
          throw new Error(
            'Migración 236: hay roles de empresa con claves nuevas de agenda, despacho o búsqueda escritas después de la 236 y down() las borraría. ' +
              `Para continuar de forma destructiva, exporte ${DESTRUCTIVE_DOWN_ENV_VAR}=true.`,
          );
        }
      }
      await queryRunner.query(
        `DELETE FROM access_profile_permissions WHERE permission_key = ANY($1::text[])`,
        [NEW_KEYS],
      );
      // `execute` ya existía: solo las filas que la 236 añadió a NOC y SUPPORT, por el respaldo.
      await queryRunner.query(
        `DELETE FROM access_profile_permissions app
          USING ${BACKUP_TABLE} b
          WHERE b.id = app.id AND b.permission_key <> ALL($1::text[])`,
        [NEW_KEYS],
      );
      await queryRunner.query(`DROP TABLE ${BACKUP_TABLE}`);
    }

    await queryRunner.query(
      `DELETE FROM ${SUSPENSIONS_TABLE_230} WHERE permission_key = ANY($1::text[])`,
      [Object.keys(OLA8_236_CEILINGS)],
    );
    await queryRunner.query(
      `DELETE FROM access_permission_catalog WHERE permission_key = ANY($1::text[])`,
      [NEW_KEYS],
    );
    // atajo: restaura los valores canónicos de la 119 y la 225, no un respaldo por fila de cada
    // tenant; subir a respaldo por fila si un tenant puede haber desactivado una clave de sistema.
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
        ACCESS_OLA8_236_REDEFINED_PREVIOUS.map(([key]) => key),
        ACCESS_OLA8_236_REDEFINED_PREVIOUS.map(([, description]) => description),
        ACCESS_OLA8_236_REDEFINED_PREVIOUS.map(([, , purpose]) => purpose),
        ACCESS_OLA8_236_REDEFINED_PREVIOUS.map(([, , , moduleKey]) => moduleKey),
        ACCESS_OLA8_236_REDEFINED_PREVIOUS.map(([, , , , action]) => action),
      ],
    );
  }
}
