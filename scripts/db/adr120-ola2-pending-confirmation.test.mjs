import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { summarizeSuspensions } from './adr120-ola2-pending-confirmation.mjs';

const script = fileURLToPath(new URL('./adr120-ola2-pending-confirmation.mjs', import.meta.url));
const USER_A = randomUUID();
const USER_B = randomUUID();
const PROFILE_162 = randomUUID();
const PROFILE_147 = randomUUID();

describe('db:adr120:ola2-pending — resumen', () => {
  it('cuenta por clave y agrupa por usuario con los perfiles que dan cada clave', () => {
    const summary = summarizeSuspensions([
      { user_id: USER_A, permission_key: 'network.catalog.read', profile_ids: [PROFILE_162] },
      { user_id: USER_A, permission_key: 'privacy.read', profile_ids: [PROFILE_147] },
      { user_id: USER_B, permission_key: 'network.catalog.read', profile_ids: [] },
    ]);
    assert.deepEqual(summary.suspensiones, { 'network.catalog.read': 2, 'privacy.read': 1 });
    assert.deepEqual(summary.usuarios, [
      {
        usuario: USER_A,
        claves: [
          { clave: 'network.catalog.read', perfiles: [PROFILE_162] },
          { clave: 'privacy.read', perfiles: [PROFILE_147] },
        ],
      },
      { usuario: USER_B, claves: [{ clave: 'network.catalog.read', perfiles: [] }] },
    ]);
  });

  it('sin suspensiones devuelve un resumen vacío', () => {
    assert.deepEqual(summarizeSuspensions([]), { suspensiones: {}, usuarios: [] });
  });
});

// Solo contra una base de integración (`iwana_it_*` o `test`): crea y borra un schema efímero.
const dbName = process.env.DB_NAME ?? '';
const withDb =
  process.env.IWANA_DB_INTEGRATION_AVAILABLE === 'true' &&
  /^(test|iwana_it_[a-z0-9_]+)$/u.test(dbName);

describe('db:adr120:ola2-pending — PostgreSQL real', { skip: !withDb }, () => {
  const { Client } = createRequire(
    new URL('../../packages/database/package.json', import.meta.url),
  )('pg');
  const tenantId = randomUUID();
  const schema = `tenant_ola2pend_${tenantId.slice(0, 8)}`;
  const slug = `ola2pend-${tenantId.slice(0, 8)}`;
  let client;

  before(async () => {
    client = new Client({
      host: process.env.DB_HOST ?? 'localhost',
      port: Number(process.env.DB_PORT ?? '5432'),
      database: dbName,
      user: process.env.DB_MIGRATOR_USER || process.env.DB_USER,
      password: process.env.DB_MIGRATOR_USER
        ? process.env.DB_MIGRATOR_PASSWORD
        : process.env.DB_PASSWORD,
    });
    await client.connect();
    await client.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Ola 2 pendientes sintético', $2, $3, 'ACTIVE', 'ola2pend@example.invalid')`,
      [tenantId, slug, schema],
    );
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`
      CREATE TABLE "${schema}".access_profiles (id uuid PRIMARY KEY, is_active boolean NOT NULL);
      CREATE TABLE "${schema}".access_profile_permissions (
        profile_id uuid NOT NULL, permission_key varchar(120) NOT NULL);
      CREATE TABLE "${schema}".user_access_profiles (
        user_id uuid NOT NULL, profile_id uuid NOT NULL, is_active boolean NOT NULL);
      CREATE TABLE "${schema}".access_permission_suspensions (
        tenant_id uuid NOT NULL, user_id uuid NOT NULL, permission_key varchar(120) NOT NULL)`);
    await client.query(`INSERT INTO "${schema}".access_profiles VALUES ($1, true), ($2, true)`, [
      PROFILE_162,
      PROFILE_147,
    ]);
    await client.query(
      `INSERT INTO "${schema}".access_profile_permissions VALUES
         ($1, 'network.catalog.read'), ($2, 'privacy.read')`,
      [PROFILE_162, PROFILE_147],
    );
    await client.query(
      `INSERT INTO "${schema}".user_access_profiles VALUES ($1, $2, true), ($1, $3, true)`,
      [USER_A, PROFILE_162, PROFILE_147],
    );
    await client.query(
      `INSERT INTO "${schema}".access_permission_suspensions VALUES
         ($1, $2, 'network.catalog.read'), ($1, $2, 'privacy.read')`,
      [tenantId, USER_A],
    );
  });

  after(async () => {
    if (!client) return;
    try {
      await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await client.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await client.end();
    }
  });

  it('reporta por clave y usuario sin PII, no escribe y sale con 2', async () => {
    const countBefore = (
      await client.query(`SELECT count(*)::int AS n FROM "${schema}".access_permission_suspensions`)
    ).rows[0].n;
    const result = spawnSync(process.execPath, [script, '--tenant', slug], {
      encoding: 'utf8',
      env: process.env,
      timeout: 30_000,
    });
    assert.equal(result.status, 2, result.stderr);
    const [line] = result.stdout.trim().split('\n');
    assert.deepEqual(JSON.parse(line), {
      tenant: slug,
      schema,
      aplicada_230: true,
      suspensiones: { 'network.catalog.read': 1, 'privacy.read': 1 },
      usuarios: [
        {
          usuario: USER_A,
          claves: [
            { clave: 'network.catalog.read', perfiles: [PROFILE_162] },
            { clave: 'privacy.read', perfiles: [PROFILE_147] },
          ],
        },
      ],
    });
    assert.doesNotMatch(result.stdout, /@/u);
    const afterCount = (
      await client.query(`SELECT count(*)::int AS n FROM "${schema}".access_permission_suspensions`)
    ).rows[0].n;
    assert.equal(afterCount, countBefore);
  });
});
