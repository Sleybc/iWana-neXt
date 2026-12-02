import { MigrationInterface, QueryRunner } from 'typeorm';

const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';
const OLD_READ = 'crm.subscribers.read';
const OLD_MANAGE = 'crm.subscribers.manage';
const BACKUP_TABLE = 'access_subscriber_keys_backup_228';

/**
 * Claves congeladas v1.1 de CRM Suscriptores: clave, acción, descripción y finalidad (null si no
 * expone datos personales). Los mismos textos que `access-control.constants.ts`.
 */
export const CRM_SUBSCRIBERS_228_CATALOG: ReadonlyArray<
  readonly [key: string, action: string, description: string, purpose: string | null]
> = [
  [
    'crm.subscribers.list',
    'list',
    'Ver el listado de suscriptores y buscar por nombre, con municipio y alias del servicio y, en la búsqueda global, los últimos 4 dígitos del documento. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
    'Ubicar al suscriptor en el listado para atender y gestionar su servicio.',
  ],
  [
    'crm.subscribers.lookup',
    'lookup',
    'Buscar suscriptores por documento, teléfono o correo',
    'Identificar al titular por su documento, teléfono o correo cuando contacta a la empresa.',
  ],
  [
    'crm.subscribers.read',
    'read',
    'Ver la ficha de cualquier suscriptor. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
    'Consultar la ficha del suscriptor para prestar y gestionar el servicio contratado.',
  ],
  [
    'crm.subscribers.read_assigned',
    'read_assigned',
    'Ver la ficha de los suscriptores con trabajo asignado. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
    'Consultar la ficha del suscriptor al que se presta un trabajo asignado.',
  ],
  [
    'crm.subscribers.lifecycle.read',
    'lifecycle.read',
    'Ver el historial de estados del suscriptor',
    'Consultar los cambios de estado del suscriptor para gestionar su servicio.',
  ],
  [
    'crm.subscribers.lifecycle.note.read',
    'lifecycle.note.read',
    'Ver la nota de cancelación en el historial',
    'Consultar el motivo registrado al cancelar el servicio del suscriptor.',
  ],
  ['crm.subscribers.dashboard.read', 'dashboard.read', 'Ver el resumen de suscriptores', null],
  [
    'crm.subscribers.documents.read',
    'documents.read',
    'Ver y descargar los documentos y contratos firmados del suscriptor',
    'Consultar los documentos y contratos firmados del suscriptor.',
  ],
  [
    'crm.subscribers.notes.read',
    'notes.read',
    'Ver las notas de cualquier suscriptor',
    'Consultar las notas de atención del suscriptor para dar continuidad a su servicio.',
  ],
  [
    'crm.subscribers.notes.read_assigned',
    'notes.read_assigned',
    'Ver las notas de los suscriptores con trabajo asignado',
    'Consultar las notas del suscriptor al que se presta un trabajo asignado.',
  ],
  ['crm.subscribers.tags.read', 'tags.read', 'Ver el catálogo de etiquetas de suscriptor', null],
  [
    'crm.subscribers.tax.read',
    'tax.read',
    'Ver el perfil tributario del suscriptor',
    'Consultar los datos tributarios del suscriptor para facturar el servicio.',
  ],
  [
    'crm.subscribers.create',
    'create',
    'Crear y editar suscriptores',
    'Registrar y actualizar los datos del suscriptor para prestar el servicio contratado.',
  ],
  [
    'crm.subscribers.delete',
    'delete',
    'Eliminar suscriptores',
    'Retirar el registro de un suscriptor creado por error o duplicado.',
  ],
  [
    'crm.subscribers.tags.manage',
    'tags.manage',
    'Administrar el catálogo de etiquetas de suscriptor',
    null,
  ],
  [
    'crm.subscribers.status.manage',
    'status.manage',
    'Cambiar el estado del suscriptor y de sus servicios',
    'Suspender, reactivar o terminar el servicio del suscriptor.',
  ],
  [
    'crm.subscribers.annotate',
    'annotate',
    'Agregar notas y etiquetas a los suscriptores',
    'Registrar notas y etiquetas sobre la atención del suscriptor.',
  ],
  [
    'crm.subscribers.tax.manage',
    'tax.manage',
    'Registrar el perfil tributario del suscriptor',
    'Registrar los datos tributarios del suscriptor para facturar el servicio.',
  ],
  [
    'crm.subscribers.override',
    'override',
    'Crear suscriptores fuera del flujo automático',
    'Registrar suscriptores fuera del flujo automático cuando la operación lo exige.',
  ],
  [
    'crm.billing_cycles.read',
    'billing_cycles.read',
    'Ver los ciclos de facturación y la agenda de cortes',
    'Consultar los cortes programados de los suscriptores para gestionar su cobro.',
  ],
  [
    'crm.expedientes.retry_conversion',
    'retry_conversion',
    'Reintentar la conversión de una oportunidad en suscriptor',
    'Completar el alta del suscriptor a partir de los datos de su oportunidad de venta.',
  ],
  [
    'crm.subscribers.contact.read',
    'contact.read',
    'Ver el contacto en la ficha de cualquier suscriptor. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
    'Contactar al suscriptor para atender y gestionar su servicio.',
  ],
  [
    'crm.subscribers.contact.read_assigned',
    'contact.read_assigned',
    'Ver el contacto en la ficha de los suscriptores con trabajo asignado. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
    'Contactar al suscriptor al que se presta un trabajo asignado.',
  ],
  [
    'crm.subscribers.contact.list',
    'contact.list',
    'Ver los teléfonos en el listado de suscriptores. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
    'Llamar al suscriptor desde el listado para atender su servicio.',
  ],
  [
    'crm.subscribers.contact.email.list',
    'contact.email.list',
    'Ver el correo en el listado de suscriptores. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
    'Escribir al suscriptor desde el listado para atender su servicio.',
  ],
  [
    'crm.subscribers.address.read',
    'address.read',
    'Ver la dirección en la ficha de cualquier suscriptor. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
    'Ubicar el domicilio del suscriptor para prestar el servicio contratado.',
  ],
  [
    'crm.subscribers.address.read_assigned',
    'address.read_assigned',
    'Ver la dirección en la ficha de los suscriptores con trabajo asignado. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
    'Ubicar el domicilio del suscriptor al que se presta un trabajo asignado.',
  ],
  [
    'crm.subscribers.address.list',
    'address.list',
    'Ver la dirección en el listado de suscriptores. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
    'Ubicar el domicilio del suscriptor desde el listado para despachar trabajo.',
  ],
  [
    'crm.subscribers.document.list',
    'document.list',
    'Ver el documento enmascarado en el listado de suscriptores. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
    'Distinguir al titular en el listado por los últimos dígitos de su documento.',
  ],
  [
    'crm.subscribers.personal.read',
    'personal.read',
    'Ver los datos complementarios del suscriptor. Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades.',
    'Consultar los datos complementarios del suscriptor para gestionar su servicio.',
  ],
];

const NEW_KEYS = CRM_SUBSCRIBERS_228_CATALOG.map(([key]) => key);

/**
 * Claves de cada plantilla estándar (`standard_template_role`): equivalencia de ADR-120 D7.2 con
 * P-1 y P-2. «Administrador general» recibe todas. La constante del API usa las mismas listas.
 */
export const CRM_SUBSCRIBERS_228_TEMPLATE_KEYS: Readonly<Record<string, readonly string[]>> = {
  ADMIN: NEW_KEYS,
  NOC: [
    'crm.subscribers.list',
    'crm.subscribers.lookup',
    'crm.subscribers.notes.read',
    'crm.subscribers.tags.read',
    'crm.billing_cycles.read',
  ],
  SUPPORT: [
    'crm.subscribers.list',
    'crm.subscribers.lookup',
    'crm.subscribers.read',
    'crm.subscribers.lifecycle.read',
    'crm.subscribers.lifecycle.note.read',
    'crm.subscribers.documents.read',
    'crm.subscribers.notes.read',
    'crm.subscribers.tags.read',
    'crm.billing_cycles.read',
    'crm.subscribers.status.manage',
    'crm.subscribers.annotate',
    'crm.subscribers.contact.read',
    'crm.subscribers.contact.list',
    'crm.subscribers.address.read',
    'crm.subscribers.address.list',
    'crm.subscribers.document.list',
    'crm.subscribers.personal.read',
  ],
  SALES: [
    'crm.subscribers.list',
    'crm.subscribers.lookup',
    'crm.subscribers.read',
    'crm.subscribers.lifecycle.read',
    'crm.subscribers.lifecycle.note.read',
    'crm.subscribers.dashboard.read',
    'crm.subscribers.documents.read',
    'crm.subscribers.notes.read',
    'crm.subscribers.tags.read',
    'crm.billing_cycles.read',
    'crm.subscribers.create',
    'crm.subscribers.annotate',
    'crm.subscribers.contact.read',
    'crm.subscribers.address.read',
    'crm.subscribers.personal.read',
  ],
  TECHNICIAN: [
    'crm.subscribers.read_assigned',
    'crm.subscribers.notes.read_assigned',
    'crm.subscribers.tags.read',
    'crm.subscribers.contact.read_assigned',
    'crm.subscribers.address.read_assigned',
    'crm.subscribers.personal.read',
  ],
  ACCOUNTANT: [
    'crm.subscribers.list',
    'crm.subscribers.lookup',
    'crm.subscribers.read',
    'crm.subscribers.lifecycle.read',
    'crm.subscribers.lifecycle.note.read',
    'crm.subscribers.dashboard.read',
    'crm.subscribers.documents.read',
    'crm.subscribers.notes.read',
    'crm.subscribers.tags.read',
    'crm.subscribers.tax.read',
    'crm.subscribers.tax.manage',
    'crm.billing_cycles.read',
    'crm.subscribers.contact.read',
    'crm.subscribers.address.read',
    'crm.subscribers.document.list',
    'crm.subscribers.personal.read',
  ],
  AUDITOR: [
    'crm.subscribers.read',
    'crm.subscribers.lifecycle.read',
    'crm.subscribers.documents.read',
    'crm.subscribers.notes.read',
    'crm.subscribers.tags.read',
    'crm.billing_cycles.read',
    'crm.subscribers.contact.read',
    'crm.subscribers.address.read',
    'crm.subscribers.personal.read',
  ],
};

/**
 * Perfiles que no son plantilla (SR-01): clave nueva ← clave antigua, y las categorías cuyo techo
 * de hoy la admite. ADMIN no cuenta. `crm.subscribers.read_assigned` para HR y CONTRACTOR no se
 * concede: queda pendiente de confirmación (D7.4, script `db:adr120:ola1-pending`).
 */
export const CRM_SUBSCRIBERS_228_PROFILE_RULES: ReadonlyArray<
  readonly [key: string, source: string, categories: readonly string[]]
> = [
  ['crm.subscribers.list', OLD_READ, ['NOC', 'SALES', 'SUPPORT', 'ACCOUNTANT']],
  ['crm.subscribers.lookup', OLD_READ, ['NOC', 'SALES', 'SUPPORT', 'ACCOUNTANT']],
  // El técnico con rol de empresa conserva «todos»: P-2 solo cambia su plantilla.
  ['crm.subscribers.read', OLD_READ, ['SALES', 'SUPPORT', 'ACCOUNTANT', 'AUDITOR', 'TECHNICIAN']],
  ['crm.subscribers.lifecycle.read', OLD_READ, ['SALES', 'SUPPORT', 'ACCOUNTANT', 'AUDITOR']],
  ['crm.subscribers.dashboard.read', OLD_READ, ['SALES', 'ACCOUNTANT']],
  ['crm.subscribers.documents.read', OLD_READ, ['SALES', 'SUPPORT', 'ACCOUNTANT', 'AUDITOR']],
  [
    'crm.subscribers.notes.read',
    OLD_READ,
    ['NOC', 'SUPPORT', 'SALES', 'TECHNICIAN', 'ACCOUNTANT', 'HR', 'CONTRACTOR', 'AUDITOR'],
  ],
  [
    'crm.subscribers.tags.read',
    OLD_READ,
    ['NOC', 'SUPPORT', 'SALES', 'TECHNICIAN', 'ACCOUNTANT', 'HR', 'CONTRACTOR', 'AUDITOR'],
  ],
  ['crm.subscribers.tax.read', OLD_READ, ['ACCOUNTANT']],
  ['crm.billing_cycles.read', OLD_READ, ['NOC', 'SALES', 'SUPPORT', 'ACCOUNTANT', 'AUDITOR']],
  [
    'crm.subscribers.contact.read',
    OLD_READ,
    ['SALES', 'SUPPORT', 'ACCOUNTANT', 'AUDITOR', 'TECHNICIAN'],
  ],
  [
    'crm.subscribers.address.read',
    OLD_READ,
    ['SALES', 'SUPPORT', 'ACCOUNTANT', 'AUDITOR', 'TECHNICIAN'],
  ],
  [
    'crm.subscribers.personal.read',
    OLD_READ,
    ['SALES', 'SUPPORT', 'ACCOUNTANT', 'AUDITOR', 'TECHNICIAN'],
  ],
  ['crm.subscribers.contact.list', OLD_READ, ['SUPPORT']],
  ['crm.subscribers.address.list', OLD_READ, ['SUPPORT']],
  ['crm.subscribers.document.list', OLD_READ, ['SUPPORT', 'ACCOUNTANT']],
  ['crm.subscribers.create', OLD_MANAGE, ['SALES']],
  ['crm.subscribers.status.manage', OLD_MANAGE, ['SUPPORT']],
  ['crm.subscribers.annotate', OLD_MANAGE, ['SALES', 'SUPPORT']],
  ['crm.subscribers.tax.manage', OLD_MANAGE, ['ACCOUNTANT']],
  [
    'crm.subscribers.lifecycle.note.read',
    OLD_MANAGE,
    ['SALES', 'SUPPORT', 'ACCOUNTANT', 'AUDITOR'],
  ],
];

/** Categorías de un perfil (SR-01) dentro de una consulta: asignados que no son ADMIN, o su categoría. */
export const PROFILE_CATEGORIES_228_SQL = `
  SELECT p.id AS profile_id, p.tenant_id,
         COALESCE(
           (SELECT array_agg(DISTINCT u.role::text ORDER BY u.role::text)
              FROM user_access_profiles a JOIN users u ON u.id = a.user_id
             WHERE a.profile_id = p.id AND a.is_active AND u.deleted_at IS NULL
               AND u.role::text <> 'ADMIN'),
           CASE WHEN p.base_role_constraint IS NOT NULL AND p.base_role_constraint <> 'ADMIN'
                THEN ARRAY[p.base_role_constraint::text] ELSE ARRAY[]::text[] END
         ) AS categories
    FROM access_profiles p
   WHERE p.standard_template_role IS NULL`;

/**
 * Migración tenant 228 — ADR-120 ola 1: divide `crm.subscribers.manage` y cambia el significado de
 * `crm.subscribers.read` (ahora la ficha) en el catálogo y en todos los perfiles (D7.2, SR-01).
 *
 * - Catálogo: alta de las claves congeladas v1.1; `manage` queda inactiva.
 * - Plantillas estándar: reciben las listas de `CRM_SUBSCRIBERS_228_TEMPLATE_KEYS`.
 * - Resto de perfiles (de sistema y propios): cada clave antigua se traduce a las nuevas que el
 *   techo de hoy admite para todas sus categorías (intersección). Las categorías son las de sus
 *   asignados que no son ADMIN; sin asignados, su `base_role_constraint`; si es nula o ADMIN,
 *   ninguna clave. Las externas no reciben nada.
 *
 * `access_subscriber_keys_backup_228` guarda fila a fila lo que `up()` quita (`REMOVED`) y lo que
 * añade (`ADDED`). `down()` borra las claves nuevas y restaura las antiguas con su id. Si un
 * administrador escribió claves nuevas en un rol de empresa después de la 228, `down()` se niega
 * salvo `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true`. Depende de la 225 (columnas de finalidad).
 */
export class AccessSubscriberKeysSplit2280000000228 implements MigrationInterface {
  name = 'AccessSubscriberKeysSplit2280000000228';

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
       SELECT tenant.tenant_id, seed.key, 'crm', seed.action, seed.description, 'MOD00_ACCESS_V2',
              'ASSIGNABLE', seed.purpose IS NOT NULL, seed.purpose, true, true
         FROM (SELECT DISTINCT tenant_id FROM access_permission_catalog) tenant
        CROSS JOIN unnest($1::text[], $2::text[], $3::text[], $4::text[])
              AS seed(key, action, description, purpose)
       ON CONFLICT (tenant_id, permission_key) DO UPDATE
          SET module_key = EXCLUDED.module_key, action = EXCLUDED.action,
              description = EXCLUDED.description, catalog_version = EXCLUDED.catalog_version,
              availability = EXCLUDED.availability, personal_data = EXCLUDED.personal_data,
              purpose = EXCLUDED.purpose, is_system = true, is_active = true`,
      [
        CRM_SUBSCRIBERS_228_CATALOG.map(([key]) => key),
        CRM_SUBSCRIBERS_228_CATALOG.map(([, action]) => action),
        CRM_SUBSCRIBERS_228_CATALOG.map(([, , description]) => description),
        CRM_SUBSCRIBERS_228_CATALOG.map(([, , , purpose]) => purpose),
      ],
    );
    await queryRunner.query(
      `UPDATE access_permission_catalog SET is_active = false WHERE permission_key = $1`,
      [OLD_MANAGE],
    );

    // Las antiguas salen antes de insertar: la nueva `read` reutiliza el nombre.
    await queryRunner.query(
      `WITH removed AS (
         DELETE FROM access_profile_permissions WHERE permission_key = ANY($1::text[])
         RETURNING id, tenant_id, profile_id, permission_key
       )
       INSERT INTO ${BACKUP_TABLE} (id, tenant_id, profile_id, permission_key, change)
       SELECT id, tenant_id, profile_id, permission_key, 'REMOVED' FROM removed
       ON CONFLICT (id) DO NOTHING`,
      [[OLD_READ, OLD_MANAGE]],
    );

    const templateRoles = Object.keys(CRM_SUBSCRIBERS_228_TEMPLATE_KEYS);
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
        templateRoles.flatMap((role) => CRM_SUBSCRIBERS_228_TEMPLATE_KEYS[role]!.map(() => role)),
        templateRoles.flatMap((role) => [...CRM_SUBSCRIBERS_228_TEMPLATE_KEYS[role]!]),
      ],
    );

    await queryRunner.query(
      `WITH rules AS (
         SELECT key, source, string_to_array(categories, ',') AS categories
           FROM unnest($1::text[], $2::text[], $3::text[]) AS rule(key, source, categories)
       ), profiles AS (${PROFILE_CATEGORIES_228_SQL}), added AS (
         INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
         SELECT DISTINCT profiles.tenant_id, profiles.profile_id, rules.key
           FROM profiles
           JOIN ${BACKUP_TABLE} old
             ON old.profile_id = profiles.profile_id AND old.change = 'REMOVED'
           JOIN rules ON rules.source = old.permission_key
          WHERE cardinality(profiles.categories) > 0
            AND profiles.categories <@ rules.categories
         ON CONFLICT (tenant_id, profile_id, permission_key) DO NOTHING
         RETURNING id, tenant_id, profile_id, permission_key
       )
       INSERT INTO ${BACKUP_TABLE} (id, tenant_id, profile_id, permission_key, change)
       SELECT id, tenant_id, profile_id, permission_key, 'ADDED' FROM added`,
      [
        CRM_SUBSCRIBERS_228_PROFILE_RULES.map(([key]) => key),
        CRM_SUBSCRIBERS_228_PROFILE_RULES.map(([, source]) => source),
        CRM_SUBSCRIBERS_228_PROFILE_RULES.map(([, , categories]) => categories.join(',')),
      ],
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
            'Migración 228: hay roles de empresa con claves nuevas de suscriptores escritas después de la 228 y down() las borraría. ' +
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
      `DELETE FROM access_permission_catalog WHERE permission_key = ANY($1::text[])`,
      [NEW_KEYS.filter((key) => key !== OLD_READ)],
    );
    await queryRunner.query(
      `UPDATE access_permission_catalog SET description = 'Ver Suscriptores', action = 'read'
        WHERE permission_key = $1`,
      [OLD_READ],
    );
    await queryRunner.query(
      `UPDATE access_permission_catalog SET is_active = true WHERE permission_key = $1`,
      [OLD_MANAGE],
    );
  }
}
