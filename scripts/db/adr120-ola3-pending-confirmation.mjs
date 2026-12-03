/**
 * Cálculo por tenant de ADR-120 D7.4 para la ola 3 (inventario, facturación y organización,
 * migración 231) y SR3-01. Se ejecuta después de la 231 y antes de retirar los techos `@Roles`.
 *
 * - `entre_categorias`: asignaciones con `base_role_constraint` distinto de la categoría del
 *   usuario (mismo conteo que `db:adr120:cross-category-count`).
 * - `d3_no_concedido`: perfiles que no son plantilla con `billing.invoices.read` y
 *   `billing.payments.read`, sin `billing.dashboard.read`, cuyas categorías mezclan {SALES,
 *   ACCOUNTANT} con otras: sus usuarios de esas dos categorías pierden el resumen.
 * - `d4_no_concedido`: perfiles que no son plantilla a los que la 231 quitó `organization.sites.read`
 *   y que mezclan {NOC, SUPPORT, ACCOUNTANT, HR} con otras categorías o no tienen ninguna.
 * - `d2_afectados`: perfiles que no son plantilla con `inventory.purchasing.read` y sin
 *   `inventory.purchasing.manage`, con usuarios NOC o SUPPORT: `GET purchasing/tax-presets` pasa a
 *   exigir `manage`.
 * - `ganan_acceso`: cada par (usuario no ADMIN, ruta de las 137 o grupo de búsqueda de D-7) que
 *   gana acceso al retirar el techo: el usuario `ACTIVE` tiene todas las claves de la ruta con sus
 *   perfiles activos y vigentes (plantillas, de sistema y propios), sin claves suspendidas, y su
 *   categoría no estaba en el techo de `5a93937f` (`adr120-ola3-ceilings.json`). Se calcula por
 *   ruta y no por clave: `hours.manage` tiene dos techos.
 * - `latentes`: lo mismo para quien hoy no tiene efecto y lo ganaría al activarse: asignación con
 *   inicio futuro o usuario que no está `ACTIVE` ni `INACTIVE`. También cuentan para el código 2.
 *
 * Las categorías de un perfil siguen SR-01: las de sus asignados que no son ADMIN; sin asignados,
 * su `base_role_constraint`; si es nulo o ADMIN, ninguna. Solo lectura, una transacción
 * `READ ONLY` por tenant. Sin PII: ids de perfil, usuario y ruta, y claves.
 *
 * Uso (desde la raíz; lee `.env` si existe):
 *   pnpm db:adr120:ola3-pending
 *   pnpm db:adr120:ola3-pending --tenant <slug|schema>
 *
 * Código de salida 2 si hay algún caso: B4 no se despliega en ese tenant hasta que el
 * administrador lo confirme con finalidad.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const requireFromDb = createRequire(join(root, 'packages/database/package.json'));
const { Client } = requireFromDb('pg');

const TENANT_SCHEMA = /^tenant_[a-z][a-z0-9_]{0,54}$/u;
const BACKUP_TABLE = 'access_ola3_keys_backup_231';
const INVOICES_READ = 'billing.invoices.read';
const PAYMENTS_READ = 'billing.payments.read';
const DASHBOARD_READ = 'billing.dashboard.read';
const SITES_READ = 'organization.sites.read';
const PURCHASING_READ = 'inventory.purchasing.read';
const PURCHASING_MANAGE = 'inventory.purchasing.manage';
const DASHBOARD_CATEGORIES = ['SALES', 'ACCOUNTANT'];
const SITES_CATEGORIES = ['NOC', 'SUPPORT', 'ACCOUNTANT', 'HR'];
const D2_CATEGORIES = ['NOC', 'SUPPORT'];
// Categorías internas (`isInternalUserRole`): las externas no tienen perfiles efectivos.
const INTERNAL_ROLES_SQL = [
  'ADMIN',
  'NOC',
  'SUPPORT',
  'SALES',
  'TECHNICIAN',
  'ACCOUNTANT',
  'HR',
  'CONTRACTOR',
  'AUDITOR',
]
  .map((role) => `'${role}'`)
  .join(', ');

for (const file of ['.env.development.local', '.env.development', '.env']) {
  try {
    process.loadEnvFile(join(root, file));
  } catch {
    // Fichero ausente: las variables pueden venir del entorno.
  }
}

const { routes: ROUTES } = JSON.parse(
  readFileSync(join(__dirname, 'adr120-ola3-ceilings.json'), 'utf8'),
);

function tenantFilter() {
  const index = process.argv.indexOf('--tenant');
  return index >= 0 ? (process.argv[index + 1] ?? '') : null;
}

const intersects = (left, right) => left.some((item) => right.includes(item));
const within = (left, right) => left.length > 0 && left.every((item) => right.includes(item));

const CROSS_CATEGORY_SQL = (schema) => `
  SELECT count(*)::int AS total
    FROM "${schema}".user_access_profiles a
    JOIN "${schema}".access_profiles p ON p.id = a.profile_id
    JOIN "${schema}".users u ON u.id = a.user_id
   WHERE p.base_role_constraint IS DISTINCT FROM u.role::text`;

/** Perfiles que no son plantilla con sus claves y categorías (SR-01), igual que la 231. */
const PROFILES_SQL = (schema) => `
  SELECT p.id,
         COALESCE(
           (SELECT array_agg(DISTINCT u.role::text)
              FROM "${schema}".user_access_profiles a JOIN "${schema}".users u ON u.id = a.user_id
             WHERE a.profile_id = p.id AND a.is_active AND u.deleted_at IS NULL
               AND u.role::text <> 'ADMIN'),
           CASE WHEN p.base_role_constraint IS NOT NULL AND p.base_role_constraint <> 'ADMIN'
                THEN ARRAY[p.base_role_constraint::text] ELSE ARRAY[]::text[] END
         ) AS categories,
         COALESCE((SELECT array_agg(DISTINCT app.permission_key)
                     FROM "${schema}".access_profile_permissions app
                    WHERE app.profile_id = p.id), ARRAY[]::text[]) AS keys
    FROM "${schema}".access_profiles p
   WHERE p.standard_template_role IS NULL AND p.deleted_at IS NULL
   ORDER BY p.id`;

/**
 * Claves por usuario no ADMIN con perfiles activos de categoría interna, sin las suspendidas por la
 * 230 o la 231 (si existe la tabla). Es una aproximación SQL de `effectiveAccessProfileSql`
 * (`@iwana/db`), no su gemelo: la fecha civil de Bogotá se toma en la base y `valid_from` se parte
 * en dos modos. `active`: usuario `ACTIVE` con asignación vigente hoy. `latent`: asignación futura
 * o usuario que no está `ACTIVE` ni `INACTIVE`; hoy no tienen efecto y lo ganarían al activarse.
 */
const USER_KEYS_SQL = (schema, mode, withSuspensions) => `
  SELECT u.id AS user_id, u.role::text AS role,
         array_agg(DISTINCT app.permission_key) AS keys
    FROM "${schema}".users u
    JOIN "${schema}".user_access_profiles a ON a.user_id = u.id
    JOIN "${schema}".access_profiles p ON p.id = a.profile_id
    JOIN "${schema}".access_profile_permissions app ON app.profile_id = p.id
   WHERE u.deleted_at IS NULL AND u.role::text <> 'ADMIN'
     AND p.is_active = TRUE AND p.deleted_at IS NULL
     AND a.is_active = TRUE
     AND (a.valid_to IS NULL OR a.valid_to >= (now() AT TIME ZONE 'America/Bogota')::date)
     AND u.role::text IN (${INTERNAL_ROLES_SQL})
     AND ${
       mode === 'active'
         ? `u.status::text = 'ACTIVE' AND a.valid_from <= (now() AT TIME ZONE 'America/Bogota')::date`
         : `u.status::text NOT IN ('INACTIVE') AND (u.status::text <> 'ACTIVE'
            OR a.valid_from > (now() AT TIME ZONE 'America/Bogota')::date)`
     }
     ${
       withSuspensions
         ? `AND NOT EXISTS (SELECT 1 FROM "${schema}".access_permission_suspensions s
                 WHERE s.tenant_id = u.tenant_id AND s.user_id = u.id
                   AND s.permission_key = app.permission_key)`
         : ''
     }
   GROUP BY u.id, u.role
   ORDER BY u.id`;

/** Lo que la 231 quitó, si existe su respaldo; si no, las claves actuales (antes de migrar). */
async function removedSitesReadProfiles(client, schema) {
  const { rows } = await client.query(`SELECT to_regclass($1) IS NOT NULL AS present`, [
    `"${schema}".${BACKUP_TABLE}`,
  ]);
  if (rows[0]?.present) {
    return new Set(
      (
        await client.query(
          `SELECT profile_id FROM "${schema}".${BACKUP_TABLE}
            WHERE change = 'REMOVED' AND permission_key = $1`,
          [SITES_READ],
        )
      ).rows.map((row) => row.profile_id),
    );
  }
  return null;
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
        const profiles = (await client.query(PROFILES_SQL(schema))).rows;
        const removed = await removedSitesReadProfiles(client, schema);

        const d3 = profiles
          .filter(
            (profile) =>
              profile.keys.includes(INVOICES_READ) &&
              profile.keys.includes(PAYMENTS_READ) &&
              !profile.keys.includes(DASHBOARD_READ) &&
              intersects(profile.categories, DASHBOARD_CATEGORIES) &&
              !within(profile.categories, DASHBOARD_CATEGORIES),
          )
          .map((profile) => ({ perfil: profile.id, clave: DASHBOARD_READ }));
        const d4 = profiles
          .filter(
            (profile) =>
              (removed ? removed.has(profile.id) : profile.keys.includes(SITES_READ)) &&
              (profile.categories.length === 0 ||
                intersects(profile.categories, SITES_CATEGORIES)) &&
              !within(profile.categories, SITES_CATEGORIES),
          )
          .map((profile) => ({ perfil: profile.id, clave: SITES_READ }));
        const d2 = profiles
          .filter(
            (profile) =>
              profile.keys.includes(PURCHASING_READ) &&
              !profile.keys.includes(PURCHASING_MANAGE) &&
              intersects(profile.categories, D2_CATEGORIES),
          )
          .map((profile) => ({ perfil: profile.id, clave: PURCHASING_MANAGE }));

        const { rows: suspensionTable } = await client.query(
          `SELECT to_regclass($1) IS NOT NULL AS present`,
          [`"${schema}".access_permission_suspensions`],
        );
        const withSuspensions = Boolean(suspensionTable[0]?.present);
        const reach = async (mode) => {
          const found = [];
          let total = 0;
          for (const user of (await client.query(USER_KEYS_SQL(schema, mode, withSuspensions)))
            .rows) {
            const reached = ROUTES.filter(
              (route) =>
                route.permissions.every((key) => user.keys.includes(key)) &&
                !route.ceiling.includes(user.role),
            ).map((route) => route.id);
            if (reached.length > 0) {
              total += reached.length;
              found.push({ usuario: user.user_id, categoria: user.role, rutas: reached });
            }
          }
          return { found, total };
        };
        const { found: gains, total: pares } = await reach('active');
        const { found: latentes, total: paresLatentes } = await reach('latent');

        flagged += cross + d3.length + d4.length + d2.length + pares + paresLatentes;
        console.log(
          JSON.stringify({
            tenant: tenant.slug,
            schema,
            entre_categorias: cross,
            d3_no_concedido: d3,
            d4_no_concedido: d4,
            d2_afectados: d2,
            pares,
            ganan_acceso: gains,
            pares_latentes: paresLatentes,
            latentes,
          }),
        );
      } finally {
        await client.query('ROLLBACK');
      }
    }
    console.log(JSON.stringify({ tenants: tenants.length, marcados: flagged }));
    if (flagged > 0) {
      console.error(
        'ADR-120 D7.4 y SR3-01: hay claves pendientes, asignaciones entre categorías o usuarios que ganarían acceso. B4 no se despliega en ese tenant hasta que el administrador lo confirme.',
      );
      process.exitCode = 2;
    }
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
