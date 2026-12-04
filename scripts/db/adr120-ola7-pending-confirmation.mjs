/**
 * Cálculo por tenant de ADR-120 D7.4 para la ola 7 (gobierno y transversales, migración 235). Copia
 * `db:adr120:ola6-pending`, acotado a las claves de `adr120-ola7-keys.json`.
 *
 * - `suspensiones` y `usuarios`: como en la ola 2, solo para las claves de la ola 7. Incluye
 *   `users.read` y las dos lecturas de access-control en perfiles propios o de sistema de quien no
 *   es ADMIN, y las plantillas asignadas a otra categoría (SR6-01, SR7-11).
 * - `plantilla_de_otra_categoria`: usuarios cuyo perfil es una plantilla estándar de una categoría
 *   distinta de la suya.
 * - `pierden_rutas_por_plantilla` (SR7-13): usuarios internos sin la plantilla estándar de su
 *   categoría ni la clave por otro perfil. Hoy abren `tenants/me`, `settings-sections`,
 *   `signed-url` o `audit-logs` solo por el rol; esas claves entran por plantilla y pierden la ruta
 *   al retirar el techo. Es el conteo previo al corte en el estable.
 * - `pierden_busqueda_documento` (D-8bis, P5-4): conteo por categoría de los usuarios internos que
 *   hoy tienen `crm.expedientes.list` efectivo y no tendrán `crm.subscribers.lookup` tras la 235.
 *   Efectivo = como `EffectivePermissionsService`: asignación y perfil activos y vigentes, sin
 *   claves suspendidas; cuenta la plantilla estándar, los roles propios y los de sistema. ADMIN lo
 *   tiene todo. La 235 solo añade `lookup` a la plantilla de AUDITOR (se simula si aún no corrió);
 *   el permiso de los roles propios lo decide el administrador. Sin ids ni datos personales.
 * - `aplicada_235: false` si el schema aún no tiene la copia de seguridad de la 235; entonces solo
 *   reporta `pierden_rutas_por_plantilla`.
 *
 * Solo lectura, una transacción `READ ONLY` por tenant. Sin PII: ids de usuario y perfil, y claves.
 *
 * Uso (desde la raíz; lee `.env` si existe):
 *   pnpm db:adr120:ola7-pending
 *   pnpm db:adr120:ola7-pending --tenant <slug|schema>
 *
 * Código de salida 2 si hay algo que el administrador deba confirmar.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SUSPENSIONS_SQL,
  TENANT_SCHEMA,
  createDbClient,
  loadEnv,
  summarizeSuspensions,
  tenantFilter,
} from './adr120-ola2-pending-confirmation.mjs';
import { usersLosingTemplateOnlyRoutes } from './adr120-ola5-pending-confirmation.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BACKUP_TABLE = 'access_governance_keys_backup_235';

export const OLA7_KEYS = JSON.parse(readFileSync(join(__dirname, 'adr120-ola7-keys.json'), 'utf8'));

/** Por usuario: su categoría, si tiene la plantilla estándar de su categoría y las claves solo-plantilla que posee. */
const TEMPLATE_ONLY_SQL = (schema) => `
  SELECT u.id::text AS user_id, u.role::text AS role,
         COALESCE(bool_or(p.standard_template_role = u.role::text), false) AS has_template,
         COALESCE(array_agg(DISTINCT app.permission_key)
                  FILTER (WHERE app.permission_key = ANY($1::text[])), '{}') AS held
    FROM "${schema}".users u
    LEFT JOIN "${schema}".user_access_profiles a ON a.user_id = u.id AND a.is_active
    LEFT JOIN "${schema}".access_profiles p ON p.id = a.profile_id AND p.is_active
    LEFT JOIN "${schema}".access_profile_permissions app ON app.profile_id = p.id
   WHERE u.deleted_at IS NULL
   GROUP BY u.id, u.role`;

const OTHER_TEMPLATE_SQL = (schema) => `
  SELECT u.id::text AS user_id, p.id::text AS profile_id
    FROM "${schema}".user_access_profiles a
    JOIN "${schema}".users u ON u.id = a.user_id AND u.deleted_at IS NULL
    JOIN "${schema}".access_profiles p ON p.id = a.profile_id
   WHERE a.is_active AND p.standard_template_role IS NOT NULL
     AND p.standard_template_role <> u.role::text AND u.role::text <> 'ADMIN'
   ORDER BY u.id, p.id`;

const LIST_KEY = 'crm.expedientes.list';
const LOOKUP_KEY = 'crm.subscribers.lookup';

/**
 * Por usuario interno (sin ADMIN): si tiene `list` efectivo y si tendrá `lookup` tras la 235. Solo
 * devuelve categoría y banderas, nunca ids. La plantilla de AUDITOR cuenta como `lookup` aunque la
 * 235 aún no corra: la 235 se lo añade.
 */
export const DOCUMENT_SEARCH_SQL = (schema) => `
  WITH today AS (SELECT (now() AT TIME ZONE 'America/Bogota')::date AS d),
  held AS (
    SELECT u.id AS user_id, u.role::text AS role, app.permission_key,
           (p.is_system AND p.standard_template_role = 'AUDITOR') AS auditor_template,
           EXISTS (SELECT 1 FROM "${schema}".access_permission_suspensions s
                    WHERE s.user_id = u.id AND s.permission_key = app.permission_key) AS suspended
      FROM "${schema}".users u
      JOIN "${schema}".user_access_profiles a ON a.user_id = u.id AND a.is_active
      JOIN "${schema}".access_profiles p ON p.id = a.profile_id AND p.is_active AND p.deleted_at IS NULL
      JOIN "${schema}".access_profile_permissions app ON app.profile_id = p.id
      CROSS JOIN today
     WHERE u.deleted_at IS NULL AND u.role::text NOT IN ('ADMIN', 'SUBSCRIBER', 'PARTNER', 'INVESTOR')
       AND a.valid_from::date <= today.d AND (a.valid_to IS NULL OR a.valid_to::date >= today.d)
  )
  SELECT role,
         bool_or(permission_key = '${LIST_KEY}' AND NOT suspended) AS has_list,
         bool_or(permission_key = '${LOOKUP_KEY}' AND NOT suspended) OR bool_or(auditor_template) AS has_lookup
    FROM held
   GROUP BY user_id, role`;

/** Conteo por categoría de quienes buscan hoy por documento en expedientes y dejarán de poder. */
export function usersLosingDocumentSearch(rows) {
  const lost = {};
  for (const row of rows) {
    if (row.has_list && !row.has_lookup) lost[row.role] = (lost[row.role] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(lost).sort(([a], [b]) => a.localeCompare(b)));
}

const total = (counts) => Object.values(counts).reduce((sum, n) => sum + n, 0);

async function main() {
  loadEnv();
  const client = createDbClient();
  await client.connect();
  try {
    const filter = tenantFilter();
    const { rows: tenants } = await client.query(
      `SELECT slug, schema_name FROM public.tenants
        WHERE deleted_at IS NULL AND ($1::text IS NULL OR slug = $1 OR schema_name = $1)
        ORDER BY schema_name`,
      [filter],
    );
    let flagged = 0;
    for (const tenant of tenants) {
      const schema = tenant.schema_name;
      if (!TENANT_SCHEMA.test(schema)) {
        console.log(JSON.stringify({ tenant: tenant.slug, error: 'schema no válido, omitido' }));
        continue;
      }
      await client.query('BEGIN TRANSACTION READ ONLY');
      try {
        const { rows: present } = await client.query(
          `SELECT to_regclass($1) IS NOT NULL AS present`,
          [`"${schema}".${BACKUP_TABLE}`],
        );
        // No depende de la 235: sirve como conteo previo al corte en el estable.
        const sinPlantilla = usersLosingTemplateOnlyRoutes(
          (
            await client.query(TEMPLATE_ONLY_SQL(schema), [
              Object.keys(OLA7_KEYS.templateOnlyCeilings),
            ])
          ).rows,
          OLA7_KEYS.templateOnlyCeilings,
        );
        const pierdenBusqueda = usersLosingDocumentSearch(
          (await client.query(DOCUMENT_SEARCH_SQL(schema))).rows,
        );
        if (!present[0]?.present) {
          flagged += sinPlantilla.length + total(pierdenBusqueda);
          console.log(
            JSON.stringify({
              tenant: tenant.slug,
              schema,
              aplicada_235: false,
              pierden_rutas_por_plantilla: sinPlantilla,
              pierden_busqueda_documento: pierdenBusqueda,
            }),
          );
          continue;
        }
        const summary = summarizeSuspensions(
          (await client.query(SUSPENSIONS_SQL(schema, true), [OLA7_KEYS.keys])).rows,
        );
        const otraCategoria = (await client.query(OTHER_TEMPLATE_SQL(schema))).rows.map((row) => ({
          usuario: row.user_id,
          perfil: row.profile_id,
        }));
        flagged +=
          summary.usuarios.length +
          otraCategoria.length +
          sinPlantilla.length +
          total(pierdenBusqueda);
        console.log(
          JSON.stringify({
            tenant: tenant.slug,
            schema,
            aplicada_235: true,
            ...summary,
            plantilla_de_otra_categoria: otraCategoria,
            pierden_rutas_por_plantilla: sinPlantilla,
            pierden_busqueda_documento: pierdenBusqueda,
          }),
        );
      } finally {
        await client.query('ROLLBACK');
      }
    }
    console.log(JSON.stringify({ tenants: tenants.length, marcados: flagged }));
    if (flagged > 0) {
      console.error(
        'ADR-120 D7.4 (ola 7): hay claves suspendidas, usuarios que pierden una ruta transversal por no tener la plantilla de su categoría, usuarios que pierden la búsqueda por documento de expedientes, o plantillas de otra categoría pendientes de que el administrador los confirme.',
      );
      process.exitCode = 2;
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(
      `Cálculo ADR-120 ola 7 fallido: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  });
}
