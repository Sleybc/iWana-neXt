/**
 * Conteo previo de ADR-120 (B4, SR-6, D7.4): por tenant, las asignaciones de roles de empresa
 * cuyo perfil tiene una categoría distinta de la del usuario (`base_role_constraint IS DISTINCT
 * FROM users.role`). Son las que empiezan a contar con el predicado único (diferencia 4 de la
 * ola 0).
 *
 * Cuenta todo, sin filtrar: perfiles y asignaciones inactivos o borrados, usuarios inactivos o
 * borrados y vigencias futuras. `vigentes_hoy` es el subconjunto que ganaría efecto hoy.
 *
 * Solo lectura: cada tenant se lee en una transacción `READ ONLY`. Sin PII: solo conteos.
 *
 * Uso (desde la raíz; lee `.env` si existe, igual que el resto de scripts de base):
 *   pnpm db:adr120:cross-category-count
 *   pnpm db:adr120:cross-category-count --tenant <slug|schema>
 *
 * Salida: una línea JSON por tenant y un total. Código de salida 2 si algún conteo es mayor
 * que 0: ADR-120 D7.4 manda suspender el corte y reportarlo.
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const requireFromDb = createRequire(join(root, 'packages/database/package.json'));
const { Client } = requireFromDb('pg');

const TENANT_SCHEMA = /^tenant_[a-z][a-z0-9_]{0,54}$/u;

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

const COUNT_SQL = (schema) => `
  SELECT count(*)::int AS distintas,
         count(*) FILTER (
           WHERE a.is_active AND p.is_active AND p.deleted_at IS NULL
             AND u.deleted_at IS NULL AND u.status = 'ACTIVE'
             AND a.valid_from <= current_date
             AND (a.valid_to IS NULL OR a.valid_to >= current_date)
         )::int AS vigentes_hoy
    FROM "${schema}".user_access_profiles a
    JOIN "${schema}".access_profiles p ON p.id = a.profile_id
    JOIN "${schema}".users u ON u.id = a.user_id
   WHERE p.base_role_constraint IS DISTINCT FROM u.role`;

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
    let total = 0;
    for (const tenant of tenants) {
      if (!TENANT_SCHEMA.test(tenant.schema_name)) {
        console.log(JSON.stringify({ tenant: tenant.slug, error: 'schema no válido, omitido' }));
        continue;
      }
      await client.query('BEGIN TRANSACTION READ ONLY');
      try {
        const { rows } = await client.query(COUNT_SQL(tenant.schema_name));
        const row = rows[0];
        total += row.distintas;
        console.log(JSON.stringify({ tenant: tenant.slug, schema: tenant.schema_name, ...row }));
      } finally {
        await client.query('ROLLBACK');
      }
    }
    console.log(JSON.stringify({ tenants: tenants.length, total }));
    if (total > 0) {
      console.error(
        'ADR-120 D7.4: hay asignaciones entre categorías distintas. Suspender y reportar.',
      );
      process.exitCode = 2;
    }
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(
    `Conteo ADR-120 fallido: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
