/**
 * Cálculo por tenant de ADR-120 D7.4 para la ola 5 (oportunidades, contratos, cotizaciones y resto
 * de CRM, migración 233, SR5-03). Reutiliza el recorrido de `db:adr120:ola2-pending`, acotado a las
 * claves de `adr120-ola5-keys.json`.
 *
 * - `suspensiones` y `usuarios`: como en la ola 2, solo para las claves de la ola 5.
 * - `perderian_acceso`: usuarios con `crm.expedientes.read` suspendida y sin `list` sin suspender:
 *   no abren la ficha ni ven el listado que ven hoy.
 * - `pierden_clave_antigua` (H-3): usuarios con un perfil activo al que la 233 quitó
 *   `crm.expedientes.read` o `manage` (p. ej. perfiles propios de NOC, TECHNICIAN, ACCOUNTANT).
 * - `plantilla_de_otra_categoria` (BL-5): usuarios cuyo perfil es una plantilla estándar de una
 *   categoría distinta de la suya, tras un cambio de rol.
 * - `pierden_rutas_por_plantilla` (SEC5-07, H-3): usuarios de una categoría que hoy abre las rutas de
 *   responsabilidad, atribución y cobertura por su rol, sin la plantilla estándar de su categoría ni
 *   la clave por otro perfil: esas claves solo entran por plantilla y pierden la ruta al migrar.
 * - `aplicada_233: false` si el schema aún no tiene la copia de seguridad de la 233.
 *
 * Solo lectura, una transacción `READ ONLY` por tenant. Sin PII: ids de usuario y perfil, y claves.
 *
 * Uso (desde la raíz; lee `.env` si existe):
 *   pnpm db:adr120:ola5-pending
 *   pnpm db:adr120:ola5-pending --tenant <slug|schema>
 *
 * Código de salida 2 si hay suspensiones, usuarios que perderían acceso o plantillas de otra
 * categoría: se reportan al administrador para que las confirme.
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

const __dirname = dirname(fileURLToPath(import.meta.url));
const BACKUP_TABLE = 'access_crm_keys_backup_233';

export const OLA5_KEYS = JSON.parse(readFileSync(join(__dirname, 'adr120-ola5-keys.json'), 'utf8'));

/** Usuarios con una clave «todos» suspendida y sin su equivalente con alcance entre las que conservan. */
export function usersLosingAccess(rows, scopedEquivalents) {
  const byUser = new Map();
  for (const row of rows) {
    const user = byUser.get(row.user_id) ?? { suspended: new Set(), held: new Set() };
    (row.suspended ? user.suspended : user.held).add(row.permission_key);
    byUser.set(row.user_id, user);
  }
  const lost = [];
  for (const [usuario, { suspended, held }] of byUser) {
    const claves = [...suspended]
      .filter((key) => scopedEquivalents[key] !== undefined)
      .filter((key) => !scopedEquivalents[key].some((scoped) => held.has(scoped)))
      .sort();
    if (claves.length > 0) lost.push({ usuario, claves });
  }
  return lost.sort((a, b) => a.usuario.localeCompare(b.usuario));
}

/**
 * Usuarios de una categoría que abre la ruta hoy (techo de la 233) y que sin la plantilla estándar
 * de su categoría no reciben la clave que solo entra por plantilla (ni la tienen por otro perfil).
 */
export function usersLosingTemplateOnlyRoutes(rows, ceilings) {
  const lost = [];
  for (const row of rows) {
    if (row.has_template || row.role === 'ADMIN') continue;
    const claves = Object.keys(ceilings)
      .filter((key) => ceilings[key].includes(row.role) && !row.held.includes(key))
      .sort();
    if (claves.length > 0) lost.push({ usuario: row.user_id, claves });
  }
  return lost.sort((a, b) => a.usuario.localeCompare(b.usuario));
}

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

/** Todas las claves de la ola de cada usuario, marcando las suspendidas; los perfiles inactivos no cuentan. */
const USER_KEYS_SQL = (schema) => `
  SELECT u.id::text AS user_id, app.permission_key,
         EXISTS (SELECT 1 FROM "${schema}".access_permission_suspensions s
                  WHERE s.user_id = u.id AND s.permission_key = app.permission_key) AS suspended
    FROM "${schema}".users u
    JOIN "${schema}".user_access_profiles a ON a.user_id = u.id AND a.is_active
    JOIN "${schema}".access_profiles p ON p.id = a.profile_id AND p.is_active
    JOIN "${schema}".access_profile_permissions app ON app.profile_id = p.id
   WHERE u.deleted_at IS NULL AND app.permission_key = ANY($1::text[])
   GROUP BY u.id, app.permission_key`;

/** Usuarios con perfil activo al que la 233 quitó una clave antigua (copia de seguridad `REMOVED`). */
const LOST_OLD_KEY_SQL = (schema) => `
  SELECT u.id::text AS user_id, array_agg(DISTINCT b.permission_key ORDER BY b.permission_key) AS keys
    FROM "${schema}".${BACKUP_TABLE} b
    JOIN "${schema}".user_access_profiles a ON a.profile_id = b.profile_id AND a.is_active
    JOIN "${schema}".users u ON u.id = a.user_id AND u.deleted_at IS NULL
   WHERE b.change = 'REMOVED' AND b.permission_key = ANY($1::text[])
   GROUP BY u.id ORDER BY u.id`;

const OTHER_TEMPLATE_SQL = (schema) => `
  SELECT u.id::text AS user_id, p.id::text AS profile_id
    FROM "${schema}".user_access_profiles a
    JOIN "${schema}".users u ON u.id = a.user_id AND u.deleted_at IS NULL
    JOIN "${schema}".access_profiles p ON p.id = a.profile_id
   WHERE a.is_active AND p.standard_template_role IS NOT NULL
     AND p.standard_template_role <> u.role::text AND u.role::text <> 'ADMIN'
   ORDER BY u.id, p.id`;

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
        if (!present[0]?.present) {
          console.log(JSON.stringify({ tenant: tenant.slug, schema, aplicada_233: false }));
          continue;
        }
        const summary = summarizeSuspensions(
          (await client.query(SUSPENSIONS_SQL(schema, true), [OLA5_KEYS.keys])).rows,
        );
        const perderianAcceso = usersLosingAccess(
          (await client.query(USER_KEYS_SQL(schema), [OLA5_KEYS.keys])).rows,
          OLA5_KEYS.scopedEquivalents,
        );
        const otraCategoria = (await client.query(OTHER_TEMPLATE_SQL(schema))).rows.map((row) => ({
          usuario: row.user_id,
          perfil: row.profile_id,
        }));
        const pierdenAntigua = (
          await client.query(LOST_OLD_KEY_SQL(schema), [OLA5_KEYS.oldKeys])
        ).rows.map((row) => ({ usuario: row.user_id, claves: row.keys }));
        const sinPlantilla = usersLosingTemplateOnlyRoutes(
          (
            await client.query(TEMPLATE_ONLY_SQL(schema), [
              Object.keys(OLA5_KEYS.templateOnlyCeilings),
            ])
          ).rows,
          OLA5_KEYS.templateOnlyCeilings,
        );
        flagged +=
          sinPlantilla.length +
          summary.usuarios.length +
          perderianAcceso.length +
          pierdenAntigua.length +
          otraCategoria.length;
        console.log(
          JSON.stringify({
            tenant: tenant.slug,
            schema,
            aplicada_233: true,
            ...summary,
            perderian_acceso: perderianAcceso,
            pierden_clave_antigua: pierdenAntigua,
            plantilla_de_otra_categoria: otraCategoria,
            pierden_rutas_por_plantilla: sinPlantilla,
          }),
        );
      } finally {
        await client.query('ROLLBACK');
      }
    }
    console.log(JSON.stringify({ tenants: tenants.length, marcados: flagged }));
    if (flagged > 0) {
      console.error(
        'ADR-120 D7.4 (ola 5): hay claves suspendidas, usuarios que perderían acceso, que pierden la clave antigua o plantillas de otra categoría pendientes de que el administrador los confirme.',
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
      `Cálculo ADR-120 ola 5 fallido: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  });
}
