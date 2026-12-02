/**
 * Cálculo por tenant de ADR-120 D7.4 para la ola 1 (CRM Suscriptores, migración 228).
 *
 * - `entre_categorias`: asignaciones con `base_role_constraint` distinto de la categoría del
 *   usuario (mismo conteo que `db:adr120:cross-category-count`).
 * - `pendientes`: roles de empresa con el `crm.subscribers.read` anterior cuyas categorías son
 *   solo HR o CONTRACTOR. La 228 no les concede `crm.subscribers.read_assigned`: queda pendiente
 *   de que el administrador lo confirme con finalidad (decisión AI-EM-ARCH, 2026-12-02).
 * - `interseccion`: roles de empresa con asignados de varias categorías; la 228 les dio la
 *   intersección (SR-01).
 *
 * Lee el respaldo de la 228 si existe; si no, las claves actuales (antes de migrar). Solo
 * lectura, una transacción `READ ONLY` por tenant. Sin PII: conteos e ids de perfil.
 *
 * Uso (desde la raíz; lee `.env` si existe):
 *   pnpm db:adr120:ola1-pending
 *   pnpm db:adr120:ola1-pending --tenant <slug|schema>
 *
 * Código de salida 2 si hay pendientes o asignaciones entre categorías: se reporta antes de B3.
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const requireFromDb = createRequire(join(root, 'packages/database/package.json'));
const { Client } = requireFromDb('pg');

const TENANT_SCHEMA = /^tenant_[a-z][a-z0-9_]{0,54}$/u;
const OLD_READ = 'crm.subscribers.read';
const OLD_MANAGE = 'crm.subscribers.manage';

for (const file of ['.env.development.local', '.env.development', '.env']) {
  try {
    process.loadEnvFile(join(root, file));
  } catch {
    // Fichero ausente: las variables pueden venir del entorno.
  }
}

function tenantFilter() {
  const index = process.argv.indexOf('--tenant');
  return index >= 0 ? (process.argv[index + 1] ?? '') : null;
}

const CROSS_CATEGORY_SQL = (schema) => `
  SELECT count(*)::int AS total
    FROM "${schema}".user_access_profiles a
    JOIN "${schema}".access_profiles p ON p.id = a.profile_id
    JOIN "${schema}".users u ON u.id = a.user_id
   WHERE p.base_role_constraint IS DISTINCT FROM u.role::text`;

/** Misma regla de categorías que la 228 (`PROFILE_CATEGORIES_228_SQL`). */
const PROFILES_SQL = (schema, source) => `
  WITH old AS (${source}),
  profiles AS (
    SELECT p.id,
           COALESCE(
             (SELECT array_agg(DISTINCT u.role::text)
                FROM "${schema}".user_access_profiles a JOIN "${schema}".users u ON u.id = a.user_id
               WHERE a.profile_id = p.id AND a.is_active AND u.deleted_at IS NULL
                 AND u.role::text <> 'ADMIN'),
             CASE WHEN p.base_role_constraint IS NOT NULL AND p.base_role_constraint <> 'ADMIN'
                  THEN ARRAY[p.base_role_constraint::text] ELSE ARRAY[]::text[] END
           ) AS categories,
           bool_or(old.permission_key = '${OLD_READ}') AS had_read
      FROM "${schema}".access_profiles p JOIN old ON old.profile_id = p.id
     WHERE p.standard_template_role IS NULL
     GROUP BY p.id
  )
  SELECT id, categories, had_read FROM profiles ORDER BY id`;

async function sourceSql(client, schema) {
  const { rows } = await client.query(`SELECT to_regclass($1) IS NOT NULL AS present`, [
    `"${schema}".access_subscriber_keys_backup_228`,
  ]);
  return rows[0]?.present
    ? `SELECT profile_id, permission_key FROM "${schema}".access_subscriber_keys_backup_228
        WHERE change = 'REMOVED'`
    : `SELECT profile_id, permission_key FROM "${schema}".access_profile_permissions
        WHERE permission_key IN ('${OLD_READ}', '${OLD_MANAGE}')`;
}

async function main() {
  const client = new Client({
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT ?? '5432'),
    database: process.env.DB_NAME ?? 'iwana',
    user: process.env.DB_MIGRATOR_USER || process.env.DB_USER || 'iwana',
    password: process.env.DB_MIGRATOR_USER
      ? process.env.DB_MIGRATOR_PASSWORD
      : process.env.DB_PASSWORD,
  });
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
        const cross = (await client.query(CROSS_CATEGORY_SQL(schema))).rows[0].total;
        const { rows } = await client.query(PROFILES_SQL(schema, await sourceSql(client, schema)));
        const pendientes = rows
          .filter(
            (row) =>
              row.had_read &&
              row.categories.length > 0 &&
              row.categories.every((role) => role === 'HR' || role === 'CONTRACTOR'),
          )
          .map((row) => ({ perfil: row.id, clave: 'crm.subscribers.read_assigned' }));
        const interseccion = rows
          .filter((row) => row.categories.length > 1)
          .map((row) => ({ perfil: row.id, categorias: row.categories }));
        flagged += cross + pendientes.length;
        console.log(
          JSON.stringify({
            tenant: tenant.slug,
            schema,
            entre_categorias: cross,
            pendientes,
            interseccion,
          }),
        );
      } finally {
        await client.query('ROLLBACK');
      }
    }
    console.log(JSON.stringify({ tenants: tenants.length, marcados: flagged }));
    if (flagged > 0) {
      console.error(
        'ADR-120 D7.4: hay claves pendientes de confirmación o asignaciones entre categorías. Reportar antes de B3.',
      );
      process.exitCode = 2;
    }
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(
    `Cálculo ADR-120 ola 1 fallido: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
