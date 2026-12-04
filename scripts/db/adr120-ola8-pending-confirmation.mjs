/**
 * Cálculo por tenant de ADR-120 D7.4 para la ola 8 (WFM y búsqueda global, migración 236). Reutiliza
 * el recorrido de `db:adr120:ola2-pending` y el cálculo de pérdida por plantilla de la ola 5, acotados
 * a las claves de `adr120-ola8-keys.json`.
 *
 * - `suspensiones` y `usuarios`: como en la ola 2, solo para las 10 claves de la ola 8 (SR8-04).
 * - `pierden_rutas_sin_plantilla` (D-7, SR8-06): usuarios de una categoría que hoy abre las rutas de
 *   WFM o la búsqueda global por su rol y que no tendrán la clave por un perfil efectivo de empresa.
 *   Efectivo = asignación y perfil activos, vigentes en la fecha de Bogotá y sin sede; una plantilla
 *   asignada solo con sede, inactiva o vencida no cuenta. Si la 236 aún no corrió, la plantilla
 *   estándar de la categoría del usuario cuenta con lo que la 236 le añade. Una plantilla alterada por
 *   el administrador cuenta por las claves que conserva.
 * - `pierden_bandejas_despacho` (SR8-06): NOC y SUPPORT que hoy abren `GET visit-requests` o
 *   `upcoming-visits` con `wfm.schedule.read` de un perfil propio y no tendrán `wfm.dispatch.read`.
 * - `aplicada_236: false` si el schema aún no tiene la copia de seguridad de la 236; entonces no hay
 *   suspensiones que reportar.
 *
 * Solo lectura, una transacción `READ ONLY` por tenant. Sin PII: ids de usuario y perfil, y claves.
 *
 * Uso (desde la raíz; lee `.env` si existe). Correr en el estable antes de desplegar la ola 8; si
 * marca algo, se escala antes del despliegue:
 *   pnpm db:adr120:ola8-pending
 *   pnpm db:adr120:ola8-pending --tenant <slug|schema>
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
const BACKUP_TABLE = 'access_wfm_search_keys_backup_236';
const SCHEDULE_READ = 'wfm.schedule.read';
const DISPATCH_READ = 'wfm.dispatch.read';

export const OLA8_KEYS = JSON.parse(readFileSync(join(__dirname, 'adr120-ola8-keys.json'), 'utf8'));

/**
 * Por usuario interno sin ADMIN: claves de la ola efectivas a nivel de empresa, si tiene la plantilla
 * estándar de su categoría efectiva y si recibe `wfm.schedule.read` de un perfil que no es plantilla.
 */
export const EFFECTIVE_SQL = (schema) => `
  WITH today AS (SELECT (now() AT TIME ZONE 'America/Bogota')::date AS d),
  grants AS (
    SELECT a.user_id, app.permission_key,
           CASE WHEN p.is_system THEN p.standard_template_role END AS template_role
      FROM "${schema}".user_access_profiles a
      JOIN "${schema}".access_profiles p
        ON p.id = a.profile_id AND p.is_active AND p.deleted_at IS NULL AND p.scope_site_id IS NULL
      LEFT JOIN "${schema}".access_profile_permissions app ON app.profile_id = p.id
      CROSS JOIN today
     WHERE a.is_active AND a.valid_from::date <= today.d
       AND (a.valid_to IS NULL OR a.valid_to::date >= today.d)
  )
  SELECT u.id::text AS user_id, u.role::text AS role,
         COALESCE(bool_or(g.template_role = u.role::text), false) AS has_template,
         COALESCE(array_agg(DISTINCT g.permission_key) FILTER (
           WHERE g.permission_key = ANY($1::text[])
             AND NOT EXISTS (SELECT 1 FROM "${schema}".access_permission_suspensions s
                              WHERE s.user_id = u.id AND s.permission_key = g.permission_key)
         ), '{}') AS held,
         COALESCE(bool_or(g.permission_key = '${SCHEDULE_READ}' AND g.template_role IS NULL), false)
           AS schedule_read_own
    FROM "${schema}".users u
    LEFT JOIN grants g ON g.user_id = u.id
   WHERE u.deleted_at IS NULL AND u.role::text NOT IN ('ADMIN', 'SUBSCRIBER', 'PARTNER', 'INVESTOR')
   GROUP BY u.id, u.role`;

/** Lo que el usuario tendrá tras la 236: si no corrió aún, su plantilla trae lo que la 236 le añade. */
function heldAfter(row, applied) {
  const added = !applied && row.has_template ? (OLA8_KEYS.templateAdded[row.role] ?? []) : [];
  return [...new Set([...row.held, ...added])];
}

/**
 * Techo de las rutas que hoy se abren solo por rol. `wfm.schedule.manage` queda fuera: su única ruta
 * (`POST visit-requests`) ya la exigía antes de la ola 8, así que nadie pierde acceso por ella.
 */
export const ROLE_ROUTE_CEILINGS = Object.fromEntries(
  Object.entries(OLA8_KEYS.ceilings).filter(([key]) => key !== 'wfm.schedule.manage'),
);

/** D-7: quien abre hoy una ruta de la ola por su rol y no tendrá la clave (plantilla alterada incluida). */
export function usersLosingRoleRoutes(rows, applied) {
  return usersLosingTemplateOnlyRoutes(
    rows.map((row) => ({ ...row, has_template: false, held: heldAfter(row, applied) })),
    ROLE_ROUTE_CEILINGS,
  );
}

/** SR8-06: NOC y SUPPORT que entran a las bandejas con `schedule.read` propio y no tendrán `dispatch.read`. */
export function usersLosingDispatchInbox(rows, applied) {
  return rows
    .filter(
      (row) =>
        ['NOC', 'SUPPORT'].includes(row.role) &&
        row.schedule_read_own &&
        !heldAfter(row, applied).includes(DISPATCH_READ),
    )
    .map((row) => row.user_id)
    .sort();
}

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
        const applied = Boolean(present[0]?.present);
        const rows = (await client.query(EFFECTIVE_SQL(schema), [OLA8_KEYS.keys])).rows;
        const sinPlantilla = usersLosingRoleRoutes(rows, applied);
        const bandejas = usersLosingDispatchInbox(rows, applied);
        const summary = applied
          ? summarizeSuspensions(
              (await client.query(SUSPENSIONS_SQL(schema, true), [OLA8_KEYS.keys])).rows,
            )
          : { suspensiones: {}, usuarios: [] };
        flagged += summary.usuarios.length + sinPlantilla.length + bandejas.length;
        console.log(
          JSON.stringify({
            tenant: tenant.slug,
            schema,
            aplicada_236: applied,
            ...summary,
            pierden_rutas_sin_plantilla: sinPlantilla,
            pierden_bandejas_despacho: bandejas,
          }),
        );
      } finally {
        await client.query('ROLLBACK');
      }
    }
    console.log(JSON.stringify({ tenants: tenants.length, marcados: flagged }));
    if (flagged > 0) {
      console.error(
        'ADR-120 D7.4 (ola 8): hay claves suspendidas o usuarios que pierden una ruta de agenda, despacho o búsqueda global por no tener la clave en un perfil de empresa vigente, pendientes de que el administrador los confirme.',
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
      `Cálculo ADR-120 ola 8 fallido: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  });
}
