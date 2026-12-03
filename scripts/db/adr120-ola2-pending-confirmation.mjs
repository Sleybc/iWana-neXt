/**
 * Suspensiones pendientes de confirmación por tenant de ADR-120 D7.4 para la ola 2 (red,
 * privacidad e importación de clientes, migración 230, SR2-05).
 *
 * - `suspensiones`: conteo por clave de `access_permission_suspensions`.
 * - `usuarios`: por usuario suspendido, sus claves y, por clave, los perfiles activos que se la
 *   dan (los que el administrador confirma reasignando o añadiendo la clave a un rol).
 * - `aplicada_230: false` si el schema aún no tiene la tabla (antes de migrar).
 *
 * Solo lectura, una transacción `READ ONLY` por tenant. Sin PII: conteos e ids de usuario y perfil.
 *
 * Uso (desde la raíz; lee `.env` si existe):
 *   pnpm db:adr120:ola2-pending
 *   pnpm db:adr120:ola2-pending --tenant <slug|schema>
 *
 * Código de salida 2 si hay suspensiones: se reportan al administrador para que las confirme.
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');

export const TENANT_SCHEMA = /^tenant_[a-z][a-z0-9_]{0,54}$/u;

/**
 * Con `filtered` solo las claves del parámetro `$1` (lo usa el script de la ola 4, que comparte este
 * recorrido); sin él, todas las suspensiones de la tabla.
 */
export const SUSPENSIONS_SQL = (schema, filtered = false) => `
  SELECT s.user_id::text AS user_id, s.permission_key,
         COALESCE(array_agg(DISTINCT grant_.profile_id::text)
                    FILTER (WHERE grant_.profile_id IS NOT NULL), ARRAY[]::text[]) AS profile_ids
    FROM "${schema}".access_permission_suspensions s
    LEFT JOIN (
      SELECT a.user_id, a.profile_id, app.permission_key
        FROM "${schema}".user_access_profiles a
        JOIN "${schema}".access_profiles p ON p.id = a.profile_id AND p.is_active
        JOIN "${schema}".access_profile_permissions app ON app.profile_id = a.profile_id
       WHERE a.is_active
    ) grant_ ON grant_.user_id = s.user_id AND grant_.permission_key = s.permission_key
   ${filtered ? 'WHERE s.permission_key = ANY($1::text[])' : ''}
   GROUP BY s.user_id, s.permission_key
   ORDER BY s.user_id, s.permission_key`;

/** Agrupa las filas (usuario, clave, perfiles) en el resumen del tenant. */
export function summarizeSuspensions(rows) {
  const suspensiones = {};
  const byUser = new Map();
  for (const row of rows) {
    suspensiones[row.permission_key] = (suspensiones[row.permission_key] ?? 0) + 1;
    const user = byUser.get(row.user_id) ?? { usuario: row.user_id, claves: [] };
    user.claves.push({ clave: row.permission_key, perfiles: [...row.profile_ids].sort() });
    byUser.set(row.user_id, user);
  }
  return { suspensiones, usuarios: [...byUser.values()] };
}

export function loadEnv() {
  for (const file of ['.env.development.local', '.env.development', '.env']) {
    try {
      process.loadEnvFile(join(root, file));
    } catch {
      // Fichero ausente: las variables pueden venir del entorno.
    }
  }
}

export function tenantFilter() {
  const index = process.argv.indexOf('--tenant');
  return index >= 0 ? (process.argv[index + 1] ?? '') : null;
}

/** Cliente `pg` con las variables de entorno de la base de migraciones. */
export function createDbClient() {
  const { Client } = createRequire(join(root, 'packages/database/package.json'))('pg');
  return new Client({
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT ?? '5432'),
    database: process.env.DB_NAME ?? 'iwana',
    user: process.env.DB_MIGRATOR_USER || process.env.DB_USER || 'iwana',
    password: process.env.DB_MIGRATOR_USER
      ? process.env.DB_MIGRATOR_PASSWORD
      : process.env.DB_PASSWORD,
  });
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
          [`"${schema}".access_permission_suspensions`],
        );
        if (!present[0]?.present) {
          console.log(JSON.stringify({ tenant: tenant.slug, schema, aplicada_230: false }));
          continue;
        }
        const summary = summarizeSuspensions((await client.query(SUSPENSIONS_SQL(schema))).rows);
        flagged += summary.usuarios.length;
        console.log(
          JSON.stringify({ tenant: tenant.slug, schema, aplicada_230: true, ...summary }),
        );
      } finally {
        await client.query('ROLLBACK');
      }
    }
    console.log(JSON.stringify({ tenants: tenants.length, usuarios_suspendidos: flagged }));
    if (flagged > 0) {
      console.error(
        'ADR-120 D7.4 (ola 2): hay claves suspendidas pendientes de que el administrador las confirme.',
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
      `Cálculo ADR-120 ola 2 fallido: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  });
}
