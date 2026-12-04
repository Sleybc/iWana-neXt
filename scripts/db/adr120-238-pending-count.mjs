/**
 * Conteo previo de la migración tenant 238 (BL6-01): cuántas suspensiones (usuario, clave) crearía en
 * cada schema tenant por perfiles o asignaciones inactivos. Solo lectura: una transacción `READ ONLY`
 * por tenant, sin escribir nada. Sin PII: conteos por clave e ids de usuario.
 *
 * - `suspensiones_a_crear`: filas que la 238 insertaría hoy (cero si ya corrió).
 * - `por_clave`: esas filas agrupadas por clave.
 * - `usuarios`: usuarios distintos a los que tocaría.
 * - `aplicada_238`: la tabla de procedencia existe; `registradas_238` son las filas que creó.
 * - `sin_plantilla_activa` (B-25): usuarios internos sin ninguna asignación cuya plantilla estándar está
 *   inactiva o no existe. La 237 no les asigna nada y entrarían sin permisos; por rol y con ids.
 * - `aplicada_230: false` si el schema no tiene `access_permission_suspensions`: no hay a qué sumar.
 *
 * Uso (desde la raíz; lee `.env` si existe), en el estable antes de desplegar:
 *   node scripts/db/adr120-238-pending-count.mjs
 *   node scripts/db/adr120-238-pending-count.mjs --tenant <slug|schema>
 *
 * Código de salida 2 si hay suspensiones por crear (informativo: la 238 las crea sola) o usuarios sin
 * plantilla activa (el administrador debe reactivar la plantilla o asignarles un perfil).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  TENANT_SCHEMA,
  createDbClient,
  loadEnv,
  tenantFilter,
} from './adr120-ola2-pending-confirmation.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROVENANCE_TABLE = 'access_suspension_backfill_238';

export const CEILINGS_238 = JSON.parse(
  readFileSync(join(__dirname, 'adr120-238-ceilings.json'), 'utf8'),
).ceilings;

/** Mismo texto que `SUSPENSION_238_CANDIDATES_SQL` de la migración; el test lo compara. */
export const CANDIDATES_SQL = `
  WITH ceiling AS (
    SELECT key, string_to_array(roles, ',') AS roles
      FROM unnest($1::text[], $2::text[]) AS rule(key, roles)
  )
  SELECT DISTINCT a.tenant_id, u.id AS user_id, app.permission_key
    FROM user_access_profiles a
    JOIN users u ON u.id = a.user_id
    JOIN access_profiles p ON p.id = a.profile_id AND p.deleted_at IS NULL
    JOIN access_profile_permissions app ON app.profile_id = p.id
    JOIN ceiling ON ceiling.key = app.permission_key
   WHERE (NOT a.is_active OR NOT p.is_active)
     AND u.deleted_at IS NULL AND u.role::text <> 'ADMIN'
     AND NOT (u.role::text = ANY(ceiling.roles))
     AND NOT EXISTS (
       SELECT 1
         FROM user_access_profiles a2
         JOIN access_profiles p2 ON p2.id = a2.profile_id AND p2.is_active AND p2.deleted_at IS NULL
         JOIN access_profile_permissions app2 ON app2.profile_id = p2.id
        WHERE a2.user_id = u.id AND a2.is_active AND app2.permission_key = app.permission_key)
     AND NOT EXISTS (
       SELECT 1 FROM access_permission_suspensions s
        WHERE s.tenant_id = a.tenant_id AND s.user_id = u.id AND s.permission_key = app.permission_key)`;

/** Usuarios que la 237 deja sin asignación: nunca tuvieron fila y su plantilla estándar no está activa. */
export const NO_ACTIVE_TEMPLATE_SQL = `
  SELECT u.id::text AS user_id, u.role::text AS role
    FROM users u
   WHERE u.deleted_at IS NULL
     AND u.role::text NOT IN ('ADMIN', 'SUBSCRIBER', 'PARTNER', 'INVESTOR')
     AND NOT EXISTS (
       SELECT 1 FROM user_access_profiles uap
        WHERE uap.tenant_id = u.tenant_id AND uap.user_id = u.id)
     AND NOT EXISTS (
       SELECT 1 FROM access_profiles ap
        WHERE ap.tenant_id = u.tenant_id AND ap.is_system AND ap.is_active
          AND ap.deleted_at IS NULL AND ap.standard_template_role = u.role::text)
   ORDER BY u.role, u.id`;

/** Parámetros de `CANDIDATES_SQL`: claves y techos (`rol,rol`). */
export function candidatesParams(ceilings = CEILINGS_238) {
  const keys = Object.keys(ceilings);
  return [keys, keys.map((key) => ceilings[key].join(','))];
}

/** Resume las filas (tenant, usuario, clave) en conteos. */
export function summarizeCandidates(rows) {
  const porClave = {};
  for (const row of rows) porClave[row.permission_key] = (porClave[row.permission_key] ?? 0) + 1;
  return {
    suspensiones_a_crear: rows.length,
    por_clave: Object.fromEntries(Object.entries(porClave).sort(([a], [b]) => a.localeCompare(b))),
    usuarios: new Set(rows.map((row) => row.user_id)).size,
  };
}

/** Agrupa por rol los usuarios sin plantilla activa. */
export function summarizeNoActiveTemplate(rows) {
  const porRol = {};
  for (const row of rows) (porRol[row.role] ??= []).push(row.user_id);
  return { usuarios: rows.length, por_rol: porRol };
}

async function main() {
  loadEnv();
  const client = createDbClient();
  await client.connect();
  try {
    const { rows: tenants } = await client.query(
      `SELECT slug, schema_name FROM public.tenants
        WHERE deleted_at IS NULL AND ($1::text IS NULL OR slug = $1 OR schema_name = $1)
        ORDER BY schema_name`,
      [tenantFilter()],
    );
    let pending = 0;
    let withoutTemplate = 0;
    for (const tenant of tenants) {
      const schema = tenant.schema_name;
      if (!TENANT_SCHEMA.test(schema)) {
        console.log(JSON.stringify({ tenant: tenant.slug, error: 'schema no válido, omitido' }));
        continue;
      }
      await client.query('BEGIN TRANSACTION READ ONLY');
      try {
        await client.query(`SET LOCAL search_path TO "${schema}"`);
        const { rows: present } = await client.query(
          `SELECT to_regclass('access_permission_suspensions') IS NOT NULL AS a230,
                  to_regclass('${PROVENANCE_TABLE}') IS NOT NULL AS a238`,
        );
        if (!present[0]?.a230) {
          console.log(JSON.stringify({ tenant: tenant.slug, schema, aplicada_230: false }));
          continue;
        }
        const { rows } = await client.query(CANDIDATES_SQL, candidatesParams());
        const summary = summarizeCandidates(rows);
        pending += summary.suspensiones_a_crear;
        const noTemplate = summarizeNoActiveTemplate(
          (await client.query(NO_ACTIVE_TEMPLATE_SQL)).rows,
        );
        withoutTemplate += noTemplate.usuarios;
        const registered = present[0].a238
          ? Number(
              (await client.query(`SELECT count(*)::int AS n FROM ${PROVENANCE_TABLE}`)).rows[0].n,
            )
          : null;
        console.log(
          JSON.stringify({
            tenant: tenant.slug,
            schema,
            aplicada_230: true,
            aplicada_238: present[0].a238,
            registradas_238: registered,
            ...summary,
            sin_plantilla_activa: noTemplate,
          }),
        );
      } finally {
        await client.query('ROLLBACK');
      }
    }
    console.log(
      JSON.stringify({
        tenants: tenants.length,
        suspensiones_a_crear: pending,
        usuarios_sin_plantilla_activa: withoutTemplate,
      }),
    );
    if (pending > 0) {
      console.error(
        'Migración 238: hay suspensiones por crear (perfiles o asignaciones inactivos con claves con techo).',
      );
      process.exitCode = 2;
    }
    if (withoutTemplate > 0) {
      console.error(
        'Migración 237 (B-25): hay usuarios internos sin asignación cuya plantilla estándar está inactiva o no existe; la 237 no les asigna nada.',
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
      `Conteo de la migración 238 fallido: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  });
}
