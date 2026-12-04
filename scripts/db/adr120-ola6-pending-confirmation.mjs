/**
 * Cálculo por tenant de ADR-120 D7.4 para la ola 6 (comercial e impuestos, migración 234). Copia
 * `db:adr120:ola5-pending`, acotado a las claves de `adr120-ola6-keys.json`.
 *
 * - `suspensiones` y `usuarios`: como en la ola 2, solo para las claves de la ola 6. Incluye las
 *   plantillas asignadas a otra categoría (SR6-01): un SALES con la plantilla Contable aparece con
 *   `taxation.manage` y `commercial.pricing.manage`.
 * - `pierden_clave_antigua`: usuarios con un perfil activo al que la 234 quitó
 *   `commercial.catalog.manage` (perfiles propios que no son de ADMIN).
 * - `plantilla_de_otra_categoria`: usuarios cuyo perfil es una plantilla estándar de una categoría
 *   distinta de la suya.
 * - `pierden_rutas_por_plantilla`: ACCOUNTANT o SALES sin la plantilla estándar de su categoría ni
 *   la clave por otro perfil. Hoy abren impuestos o el simulador solo por el rol; las claves de
 *   impuestos solo entran por plantilla y pierden la ruta al migrar.
 * - `aplicada_234: false` si el schema aún no tiene la copia de seguridad de la 234; entonces solo
 *   reporta `pierden_rutas_por_plantilla`, que es el conteo previo al corte.
 *
 * Solo lectura, una transacción `READ ONLY` por tenant. Sin PII: ids de usuario y perfil, y claves.
 *
 * Uso (desde la raíz; lee `.env` si existe):
 *   pnpm db:adr120:ola6-pending
 *   pnpm db:adr120:ola6-pending --tenant <slug|schema>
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
const BACKUP_TABLE = 'access_commercial_keys_backup_234';

export const OLA6_KEYS = JSON.parse(readFileSync(join(__dirname, 'adr120-ola6-keys.json'), 'utf8'));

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

/** Usuarios con perfil activo al que la 234 quitó una clave antigua (copia de seguridad `REMOVED`). */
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
        // No depende de la 234: sirve como conteo previo al corte en el estable.
        const sinPlantilla = usersLosingTemplateOnlyRoutes(
          (
            await client.query(TEMPLATE_ONLY_SQL(schema), [
              Object.keys(OLA6_KEYS.templateOnlyCeilings),
            ])
          ).rows,
          OLA6_KEYS.templateOnlyCeilings,
        );
        if (!present[0]?.present) {
          flagged += sinPlantilla.length;
          console.log(
            JSON.stringify({
              tenant: tenant.slug,
              schema,
              aplicada_234: false,
              pierden_rutas_por_plantilla: sinPlantilla,
            }),
          );
          continue;
        }
        const summary = summarizeSuspensions(
          (await client.query(SUSPENSIONS_SQL(schema, true), [OLA6_KEYS.keys])).rows,
        );
        const otraCategoria = (await client.query(OTHER_TEMPLATE_SQL(schema))).rows.map((row) => ({
          usuario: row.user_id,
          perfil: row.profile_id,
        }));
        const pierdenAntigua = (
          await client.query(LOST_OLD_KEY_SQL(schema), [OLA6_KEYS.oldKeys])
        ).rows.map((row) => ({ usuario: row.user_id, claves: row.keys }));
        flagged +=
          summary.usuarios.length +
          pierdenAntigua.length +
          otraCategoria.length +
          sinPlantilla.length;
        console.log(
          JSON.stringify({
            tenant: tenant.slug,
            schema,
            aplicada_234: true,
            ...summary,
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
        'ADR-120 D7.4 (ola 6): hay claves suspendidas, usuarios que pierden la clave antigua o una ruta de impuestos, o plantillas de otra categoría pendientes de que el administrador los confirme.',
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
      `Cálculo ADR-120 ola 6 fallido: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  });
}
