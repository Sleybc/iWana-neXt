import { MigrationInterface, QueryRunner } from 'typeorm';

import { PROFILE_CATEGORIES_228_SQL } from './228_access_subscriber_keys_split';
import { SUSPENSIONS_TABLE_230 } from './230_access_ola2_keys_suspensions';

const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';
const BACKUP_TABLE = 'access_tasks_assurance_keys_backup_232';

const TASKS = 'operations.tasks';
const ORDERS = 'operations.execution_orders';
const TICKETS = 'assurance.tickets';

/**
 * Claves de la ola 4 de ADR-120 (tareas, órdenes de ejecución y soporte): clave, módulo, acción,
 * descripción y finalidad (null si no expone datos personales). Los mismos textos que
 * `access-control.constants.ts`. Incluye las cinco claves que cambian de significado (`tasks.read`,
 * `tasks.manage`, `execution_orders.read`, `tickets.read` y `tickets.manage`): se actualizan en
 * lugar de crearse.
 */
export const ACCESS_OLA4_232_CATALOG: ReadonlyArray<
  readonly [
    key: string,
    moduleKey: string,
    action: string,
    description: string,
    purpose: string | null,
  ]
> = [
  [
    `${TASKS}.read`,
    'operations',
    'read',
    'Ver todas las tareas operativas de la empresa',
    'Consultar las tareas operativas y a sus responsables.',
  ],
  [
    `${TASKS}.read_assigned`,
    'operations',
    'read_assigned',
    'Ver solo las tareas operativas en las que el usuario es el responsable',
    'Consultar las tareas que el usuario tiene asignadas para ejecutarlas.',
  ],
  [
    `${TASKS}.read_own`,
    'operations',
    'read_own',
    'Ver solo las instalaciones desde CRM que el usuario creó',
    'Consultar las instalaciones que el usuario solicitó desde CRM para darles seguimiento.',
  ],
  [
    `${TASKS}.create`,
    'operations',
    'create',
    'Crear tareas operativas de cualquier tipo',
    'Crear tareas operativas para el personal.',
  ],
  [
    `${TASKS}.create_crm_installation`,
    'operations',
    'create_crm_installation',
    'Crear tareas de instalación originadas desde CRM y dirigidas a prospectos o suscriptores',
    'Solicitar la instalación del servicio a un prospecto o a un suscriptor.',
  ],
  [
    `${TASKS}.manage`,
    'operations',
    'manage',
    'Editar, reasignar y vincular las tareas operativas',
    'Asignar y actualizar tareas operativas al personal.',
  ],
  [
    `${TASKS}.transition`,
    'operations',
    'transition',
    'Cambiar el estado de cualquier tarea operativa',
    'Actualizar el estado de las tareas operativas.',
  ],
  [
    `${TASKS}.transition_assigned`,
    'operations',
    'transition_assigned',
    'Cambiar el estado de las tareas propias, solo a los destinos del trabajo de campo',
    'Actualizar el estado de las tareas que el usuario tiene asignadas.',
  ],
  [
    `${ORDERS}.read`,
    'operations',
    'read',
    'Consultar todas las órdenes de ejecución, para coordinarlas. No permite ejecutarlas en campo',
    'Consultar las órdenes de trabajo con la dirección y el contacto del cliente.',
  ],
  [
    `${ORDERS}.read_assigned`,
    'operations',
    'read_assigned',
    'Consultar las órdenes de ejecución asignadas al usuario y la bolsa sin asignar, salvo las recién creadas',
    'Consultar las órdenes de trabajo asignadas, con la dirección y el contacto del cliente.',
  ],
  [
    `${ORDERS}.relay_health.read`,
    'operations',
    'relay_health.read',
    'Ver el estado del envío de eventos de las órdenes de ejecución',
    null,
  ],
  [
    `${ORDERS}.reconcile`,
    'operations',
    'reconcile',
    'Consultar la conciliación de inventario de una orden de ejecución',
    null,
  ],
  [
    `${TICKETS}.read`,
    'assurance',
    'read',
    'Ver todos los tickets y PQR',
    'Consultar los casos de soporte de los clientes para darles seguimiento.',
  ],
  [
    `${TICKETS}.read_assigned`,
    'assurance',
    'read_assigned',
    'Ver solo los tickets y PQR cuyo responsable asignado es el usuario',
    'Consultar los casos de soporte asignados al usuario para darles seguimiento.',
  ],
  [
    `${TICKETS}.internal_comments.read`,
    'assurance',
    'internal_comments.read',
    'Ver los comentarios internos de los tickets, sus adjuntos y el resumen del listado',
    'Consultar las notas internas de los casos de soporte para darles continuidad.',
  ],
  [
    `${TICKETS}.manage`,
    'assurance',
    'manage',
    'Gestionar todos los tickets y PQR',
    'Registrar y atender los casos de soporte de los clientes.',
  ],
  [
    `${TICKETS}.manage_assigned`,
    'assurance',
    'manage_assigned',
    'Gestionar solo los tickets y PQR cuyo responsable asignado es el usuario',
    'Registrar y atender los casos de soporte asignados al usuario.',
  ],
  [
    `${TICKETS}.pqr_received_at.correct`,
    'assurance',
    'pqr_received_at.correct',
    'Corregir la fecha de radicación de una PQR; mueve su plazo de respuesta',
    null,
  ],
  [
    'assurance.dashboard.read',
    'assurance',
    'dashboard.read',
    'Ver el panel y el resumen de soporte',
    null,
  ],
  [
    'assurance.dashboard.series.read',
    'assurance',
    'dashboard.series.read',
    'Ver las series históricas del panel de soporte',
    null,
  ],
  [
    'assurance.sla_policies.read',
    'assurance',
    'sla_policies.read',
    'Ver las políticas de SLA',
    null,
  ],
  [
    'assurance.sla_policies.manage',
    'assurance',
    'sla_policies.manage',
    'Crear políticas de SLA; mueve los plazos de atención',
    null,
  ],
];

/**
 * Claves que cambian de significado: lo que `up()` sobrescribe de cada una (descripción, finalidad,
 * módulo y acción) con lo que tenían antes de la 232, que `down()` restaura junto con la versión
 * del catálogo, la disponibilidad y las marcas de sistema y activa (siempre `MOD00_ACCESS_V2`,
 * `ASSIGNABLE`, sistema y activa: así las sembró la 119). El nombre no cambia, así que no se borran del catálogo.
 */
export const ACCESS_OLA4_232_REDEFINED_PREVIOUS: ReadonlyArray<
  readonly [key: string, description: string, purpose: string, moduleKey: string, action: string]
> = [
  [
    `${TASKS}.read`,
    'Ver tareas operativas de la empresa',
    'Consultar las tareas operativas y a sus responsables.',
    'operations',
    'read',
  ],
  [
    `${TASKS}.manage`,
    'Crear, asignar y actualizar tareas operativas',
    'Crear y asignar tareas operativas al personal.',
    'operations',
    'manage',
  ],
  [
    `${ORDERS}.read`,
    'Consultar órdenes de ejecución asignadas y supervisadas',
    'Consultar las órdenes de trabajo con la dirección y el contacto del cliente.',
    'operations',
    'read',
  ],
  [
    `${TICKETS}.read`,
    'Ver tickets y PQR',
    'Consultar los casos de soporte de los clientes para darles seguimiento.',
    'assurance',
    'read',
  ],
  [
    `${TICKETS}.manage`,
    'Gestionar tickets y PQR',
    'Registrar y atender los casos de soporte de los clientes.',
    'assurance',
    'manage',
  ],
];

const REDEFINED_KEYS = ACCESS_OLA4_232_REDEFINED_PREVIOUS.map(([key]) => key);
const NEW_KEYS = ACCESS_OLA4_232_CATALOG.map(([key]) => key).filter(
  (key) => !REDEFINED_KEYS.includes(key),
);

/**
 * Claves que la 232 añade a cada plantilla estándar (`standard_template_role`). «Administrador
 * general» recibe todas las nuevas. Los mismos listados que `ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2`.
 */
export const ACCESS_OLA4_232_TEMPLATE_ADDED: Readonly<Record<string, readonly string[]>> = {
  ADMIN: NEW_KEYS,
  NOC: [
    `${TASKS}.create`,
    `${TASKS}.transition`,
    `${ORDERS}.reconcile`,
    `${ORDERS}.relay_health.read`,
    `${TICKETS}.internal_comments.read`,
    'assurance.dashboard.read',
    'assurance.dashboard.series.read',
    'assurance.sla_policies.read',
  ],
  SUPPORT: [
    `${TASKS}.create`,
    `${TASKS}.transition`,
    `${TICKETS}.internal_comments.read`,
    'assurance.dashboard.read',
    'assurance.dashboard.series.read',
    'assurance.sla_policies.read',
  ],
  SALES: [`${TASKS}.read_own`, `${TASKS}.create_crm_installation`],
  TECHNICIAN: [
    `${ORDERS}.read_assigned`,
    `${TASKS}.read_assigned`,
    `${TASKS}.transition_assigned`,
    `${TICKETS}.read_assigned`,
  ],
  CONTRACTOR: [`${ORDERS}.read_assigned`, `${TASKS}.read_assigned`, `${TICKETS}.read_assigned`],
  AUDITOR: [
    `${TICKETS}.internal_comments.read`,
    'assurance.dashboard.read',
    'assurance.sla_policies.read',
  ],
};

/** Claves que salen de las plantillas: su alcance de hoy pasa a las nuevas con alcance. */
export const ACCESS_OLA4_232_TEMPLATE_REMOVED: Readonly<Record<string, readonly string[]>> = {
  SALES: [`${TASKS}.read`, `${TASKS}.manage`],
  TECHNICIAN: [`${ORDERS}.read`, `${TASKS}.read`, `${TASKS}.manage`, `${TICKETS}.read`],
  CONTRACTOR: [`${ORDERS}.read`, `${TASKS}.read`, `${TICKETS}.read`],
};

const NOC_SUPPORT = ['NOC', 'SUPPORT'];
const NOC_SUPPORT_AUDITOR = ['NOC', 'SUPPORT', 'AUDITOR'];
const FIELD = ['TECHNICIAN', 'CONTRACTOR'];

/**
 * Perfiles que no son plantilla (SR-01): clave nueva ← clave antigua, y las categorías cuyo techo
 * de hoy la admite. ADMIN no cuenta. Con asignados de varias categorías se aplica la unión (basta
 * que una categoría de las asignadas esté en la regla); la suspensión por usuario recorta a cada
 * uno. La clave antigua que cambia de significado se quita del perfil si ninguna de sus categorías
 * está en la regla de su mismo nombre. `execute`, `supervise`, plantillas de órdenes y `redrive`
 * conservan su nombre y su significado: no se tocan y las ordena la suspensión.
 */
export const ACCESS_OLA4_232_PROFILE_RULES: ReadonlyArray<
  readonly [key: string, source: string, categories: readonly string[]]
> = [
  [`${TASKS}.read`, `${TASKS}.read`, NOC_SUPPORT],
  [`${TASKS}.read_assigned`, `${TASKS}.read`, FIELD],
  [`${TASKS}.read_own`, `${TASKS}.read`, ['SALES']],
  [`${TASKS}.create`, `${TASKS}.manage`, NOC_SUPPORT],
  [`${TASKS}.create_crm_installation`, `${TASKS}.manage`, ['SALES']],
  [`${TASKS}.manage`, `${TASKS}.manage`, NOC_SUPPORT],
  [`${TASKS}.transition`, `${TASKS}.manage`, NOC_SUPPORT],
  [`${TASKS}.transition_assigned`, `${TASKS}.manage`, ['TECHNICIAN']],
  [`${ORDERS}.read`, `${ORDERS}.read`, NOC_SUPPORT],
  [`${ORDERS}.read_assigned`, `${ORDERS}.read`, FIELD],
  [`${ORDERS}.relay_health.read`, `${ORDERS}.read`, ['NOC']],
  [`${ORDERS}.reconcile`, `${ORDERS}.supervise`, ['NOC']],
  [`${TICKETS}.read`, `${TICKETS}.read`, NOC_SUPPORT_AUDITOR],
  [`${TICKETS}.read_assigned`, `${TICKETS}.read`, FIELD],
  [`${TICKETS}.internal_comments.read`, `${TICKETS}.read`, NOC_SUPPORT_AUDITOR],
  ['assurance.dashboard.read', `${TICKETS}.read`, NOC_SUPPORT_AUDITOR],
  ['assurance.dashboard.series.read', `${TICKETS}.read`, NOC_SUPPORT],
  ['assurance.sla_policies.read', `${TICKETS}.read`, NOC_SUPPORT_AUDITOR],
  [`${TICKETS}.manage`, `${TICKETS}.manage`, NOC_SUPPORT],
  [`${TICKETS}.manage_assigned`, `${TICKETS}.manage`, FIELD],
];

/**
 * Techo de hoy (`@Roles` de las rutas de tareas y soporte) de cada clave de la ola, sin ADMIN, que
 * lo tiene todo. Un usuario cuya categoría no está aquí y que recibe la clave por un perfil activo
 * queda suspendido al migrar (D7.4, SR4-01), también en las claves que no cambian de nombre y por
 * las plantillas. `apps/api` los espeja en `SUSPENSION_CEILINGS`.
 */
export const OLA4_232_CEILINGS: Readonly<Record<string, readonly string[]>> = {
  [`${TASKS}.read`]: NOC_SUPPORT,
  [`${TASKS}.read_assigned`]: FIELD,
  [`${TASKS}.read_own`]: ['SALES'],
  [`${TASKS}.create`]: NOC_SUPPORT,
  [`${TASKS}.create_crm_installation`]: ['SALES'],
  [`${TASKS}.manage`]: NOC_SUPPORT,
  [`${TASKS}.transition`]: NOC_SUPPORT,
  [`${TASKS}.transition_assigned`]: ['TECHNICIAN'],
  [`${ORDERS}.read`]: NOC_SUPPORT,
  [`${ORDERS}.read_assigned`]: FIELD,
  [`${ORDERS}.relay_health.read`]: ['NOC'],
  [`${ORDERS}.execute`]: FIELD,
  [`${ORDERS}.reconcile`]: ['NOC'],
  [`${ORDERS}.supervise`]: NOC_SUPPORT,
  'operations.execution_order_templates.read': NOC_SUPPORT,
  'operations.execution_order_templates.manage': ['NOC'],
  'operations.execution_events.redrive': ['NOC'],
  [`${TICKETS}.read`]: NOC_SUPPORT_AUDITOR,
  [`${TICKETS}.read_assigned`]: FIELD,
  [`${TICKETS}.internal_comments.read`]: NOC_SUPPORT_AUDITOR,
  [`${TICKETS}.manage`]: NOC_SUPPORT,
  [`${TICKETS}.manage_assigned`]: FIELD,
  [`${TICKETS}.pqr_received_at.correct`]: [],
  'assurance.dashboard.read': NOC_SUPPORT_AUDITOR,
  'assurance.dashboard.series.read': NOC_SUPPORT,
  'assurance.sla_policies.read': NOC_SUPPORT_AUDITOR,
  'assurance.sla_policies.manage': [],
};

/**
 * Migración tenant 232 — ADR-120 ola 4: claves por techo y alcance de tareas operativas, órdenes de
 * ejecución y soporte, y suspensión por usuario de lo que ganaría efecto al retirar el techo
 * (D7.4, SR4-01).
 *
 * - Catálogo: alta de las claves nuevas y nueva descripción y finalidad de las cinco que cambian de
 *   significado. `down()` restaura las de antes.
 * - Plantillas estándar: las listas de `ACCESS_OLA4_232_TEMPLATE_ADDED` y `_REMOVED`.
 * - Resto de perfiles (de sistema y propios): cada clave antigua se traduce a las nuevas cuya regla
 *   comparte alguna categoría con el perfil (unión), y la clave antigua que cambia de significado
 *   se quita si ninguna categoría la necesita con su significado nuevo. Las categorías son las de
 *   sus asignados que no son ADMIN; sin asignados, su `base_role_constraint`; si es nula o ADMIN,
 *   ninguna: no se concede nada y se quita la clave antigua.
 * - `access_permission_suspensions` (230): (usuario, clave) de `OLA4_232_CEILINGS` que el usuario
 *   recibe por un perfil activo cuando su categoría no está en el techo. `down()` las borra.
 *
 * `access_tasks_assurance_keys_backup_232` guarda fila a fila lo que `up()` quita (`REMOVED`) y lo
 * que añade (`ADDED`). `down()` borra las claves nuevas y restaura las quitadas con su id. Si un
 * administrador escribió una clave nueva en un rol de empresa después de la 232, `down()` se
 * niega salvo `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true`. Lo que la 232 suspende queda en la lista
 * de pendientes (`pnpm db:adr120:ola4-pending`). La caché de permisos la vacía el API al arrancar.
 */
export class AccessTasksAssuranceKeys2320000000232 implements MigrationInterface {
  name = 'AccessTasksAssuranceKeys2320000000232';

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
        ACCESS_OLA4_232_CATALOG.map(([key]) => key),
        ACCESS_OLA4_232_CATALOG.map(([, moduleKey]) => moduleKey),
        ACCESS_OLA4_232_CATALOG.map(([, , action]) => action),
        ACCESS_OLA4_232_CATALOG.map(([, , , description]) => description),
        ACCESS_OLA4_232_CATALOG.map(([, , , , purpose]) => purpose),
      ],
    );

    const added = Object.entries(ACCESS_OLA4_232_TEMPLATE_ADDED).flatMap(([role, keys]) =>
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

    const removed = Object.entries(ACCESS_OLA4_232_TEMPLATE_REMOVED).flatMap(([role, keys]) =>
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

    const rules = ACCESS_OLA4_232_PROFILE_RULES;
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
    const ceilingKeys = Object.keys(OLA4_232_CEILINGS);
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
      [ceilingKeys, ceilingKeys.map((key) => OLA4_232_CEILINGS[key]!.join(','))],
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
            'Migración 232: hay roles de empresa con claves nuevas de tareas, órdenes o soporte escritas después de la 232 y down() las borraría. ' +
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
      [Object.keys(OLA4_232_CEILINGS)],
    );
    await queryRunner.query(
      `DELETE FROM access_permission_catalog WHERE permission_key = ANY($1::text[])`,
      [NEW_KEYS],
    );
    // atajo: restaura los valores canónicos de la 119 en las cinco claves, no un respaldo por fila de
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
        ACCESS_OLA4_232_REDEFINED_PREVIOUS.map(([key]) => key),
        ACCESS_OLA4_232_REDEFINED_PREVIOUS.map(([, description]) => description),
        ACCESS_OLA4_232_REDEFINED_PREVIOUS.map(([, , purpose]) => purpose),
        ACCESS_OLA4_232_REDEFINED_PREVIOUS.map(([, , , moduleKey]) => moduleKey),
        ACCESS_OLA4_232_REDEFINED_PREVIOUS.map(([, , , , action]) => action),
      ],
    );
  }
}
