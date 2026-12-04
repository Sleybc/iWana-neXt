import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import {
  ACCESS_OLA8_236_CATALOG,
  ACCESS_OLA8_236_REDEFINED_PREVIOUS,
  ACCESS_OLA8_236_TEMPLATE_ADDED,
  AccessWfmSearchKeys2360000000236,
  OLA8_236_CEILINGS,
} from './236_access_wfm_search_keys';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_ola8_keys_236_');
const TENANT_ID = randomUUID();
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 236: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

const OTHER = 'settings.read';
const SR = 'wfm.schedule.read';
const SM = 'wfm.schedule.manage';
const EX = 'wfm.work_orders.execute';
const DISPATCH_READ = 'wfm.dispatch.read';
const EVENTUALITIES = 'wfm.eventualities.manage';
const SEARCH = 'portal.search.use';

interface ProfileSeed {
  name: string;
  base: string | null;
  template: string | null;
  isSystem: boolean;
  keys: string[];
  /** Categorías de los usuarios asignados. */
  assignees: string[];
}

const template = (role: string, keys: string[], assignees: string[] = []): ProfileSeed => ({
  name: `Plantilla ${role}`,
  base: role,
  template: role,
  isSystem: true,
  keys,
  assignees,
});

const own = (name: string, keys: string[], assignees: string[], base: string | null = null) => ({
  name,
  base,
  template: null,
  isSystem: false,
  keys,
  assignees,
});

/** Plantillas con lo que tenían de WFM antes de la 236 (matriz V2 de la ola 7). */
const PROFILES: ProfileSeed[] = [
  // SR8-04: un NOC con «Administrador general» y un SALES con la plantilla Técnico.
  template('ADMIN', [OTHER, SR, SM, EX], ['ADMIN', 'NOC']),
  template('NOC', [OTHER, SR], ['NOC']),
  template('SUPPORT', [OTHER, SR]),
  template('SALES', [OTHER]),
  template('TECHNICIAN', [OTHER, SR, EX], ['TECHNICIAN', 'SALES']),
  template('ACCOUNTANT', [OTHER], ['ACCOUNTANT']),
  template('HR', [OTHER]),
  template('CONTRACTOR', [OTHER, SR, EX]),
  template('AUDITOR', [OTHER]),
  // Perfil de sistema que no es plantilla y perfiles propios: la 236 no los traduce.
  { name: 'Sistema NOC', base: 'NOC', template: null, isSystem: true, keys: [SR], assignees: [] },
  // SEC5-01: `wfm.schedule.read` en un perfil propio de un ACCOUNTANT pasa a abrir rutas sin techo.
  own('Propio contable con agenda', [SR, OTHER], ['ACCOUNTANT']),
  own('Propio soporte con agenda', [SR, SM], ['SUPPORT'], 'SUPPORT'),
  own('Propio RR. HH. con ejecución', [EX], ['HR']),
];

const sorted = (keys: Iterable<string>): string[] => [...keys].sort();

/** Lo esperado tras la 236 para cada plantilla: lo que tenía más lo que entra; nada sale. */
function expectedTemplate(role: string, before: string[]): string[] {
  return sorted(new Set([...before, ...(ACCESS_OLA8_236_TEMPLATE_ADDED[role] ?? [])]));
}

function requireRunner(runner: QueryRunner | undefined): QueryRunner {
  if (!runner) throw new Error('QueryRunner de integración no inicializado.');
  return runner;
}

describeWithDb('Migración 236 — claves de WFM y búsqueda global', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new AccessWfmSearchKeys2360000000236();

  beforeAll(async () => {
    const credentials = resolveMigrationDbCredentials();
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? 'localhost',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5432', 10),
      username: credentials.username,
      password: credentials.password,
      database: process.env['DB_NAME'] ?? '',
      entities: [],
      migrations: [],
      synchronize: false,
      logging: false,
      extra: { max: 2, min: 1, connectionTimeoutMillis: 5_000 },
    });
    await dataSource.initialize();

    const bootstrap = dataSource.createQueryRunner();
    await bootstrap.connect();
    try {
      await bootstrap.query(`CREATE SCHEMA "${SCHEMA}"`);
    } finally {
      await bootstrap.release();
    }

    runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    await runner.query(`SET LOCAL search_path TO "${SCHEMA}"`);
    // Columnas de las migraciones 037, 225, 227 y 230 que la 236 toca.
    await runner.query(`
      CREATE TABLE access_permission_catalog (
        id uuid NOT NULL DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        permission_key varchar(120) NOT NULL, module_key varchar(60) NOT NULL,
        action varchar(60) NOT NULL, description varchar(240) NOT NULL,
        catalog_version varchar(40) NOT NULL, availability varchar(20) NOT NULL,
        is_system boolean NOT NULL DEFAULT true, is_active boolean NOT NULL DEFAULT true,
        personal_data boolean NOT NULL DEFAULT false, purpose varchar(500),
        PRIMARY KEY (id), UNIQUE (tenant_id, permission_key),
        CHECK (NOT personal_data OR purpose IS NOT NULL)
      )
    `);
    await runner.query(`
      CREATE TABLE access_profiles (
        id uuid NOT NULL DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        name varchar(120) NOT NULL, base_role_constraint varchar(30),
        standard_template_role varchar(30), is_system boolean NOT NULL DEFAULT false,
        is_active boolean NOT NULL DEFAULT true, deleted_at timestamptz, PRIMARY KEY (id)
      )
    `);
    await runner.query(`
      CREATE TABLE access_profile_permissions (
        id uuid NOT NULL DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        profile_id uuid NOT NULL, permission_key varchar(120) NOT NULL,
        PRIMARY KEY (id), UNIQUE (tenant_id, profile_id, permission_key)
      )
    `);
    await runner.query(`
      CREATE TABLE users (
        id uuid NOT NULL DEFAULT gen_random_uuid(), role varchar(30) NOT NULL,
        deleted_at timestamptz, PRIMARY KEY (id)
      )
    `);
    await runner.query(`
      CREATE TABLE access_permission_suspensions (
        tenant_id uuid NOT NULL,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        permission_key varchar(120) NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (tenant_id, user_id, permission_key)
      )
    `);
    await runner.query(`
      CREATE TABLE user_access_profiles (
        id uuid NOT NULL DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        user_id uuid NOT NULL, profile_id uuid NOT NULL,
        is_active boolean NOT NULL DEFAULT true, PRIMARY KEY (id)
      )
    `);
    // Las dos claves que ya existían, con su texto de la 119; `wfm.schedule.read` con el de la 225.
    await runner.query(
      `INSERT INTO access_permission_catalog
         (tenant_id, permission_key, module_key, action, description, purpose, personal_data,
          catalog_version, availability)
       SELECT $1, seed.key, seed.module_key, seed.action, seed.description, seed.purpose,
              seed.purpose IS NOT NULL, 'MOD00_ACCESS_V2', 'ASSIGNABLE'
         FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[])
              AS seed(key, description, purpose, module_key, action)`,
      [
        TENANT_ID,
        [...ACCESS_OLA8_236_REDEFINED_PREVIOUS.map(([key]) => key), SR],
        [
          ...ACCESS_OLA8_236_REDEFINED_PREVIOUS.map(([, description]) => description),
          'Ver agenda de visitas',
        ],
        [
          ...ACCESS_OLA8_236_REDEFINED_PREVIOUS.map(([, , purpose]) => purpose),
          'Consultar la agenda de visitas con la dirección del cliente.',
        ],
        [...ACCESS_OLA8_236_REDEFINED_PREVIOUS.map(([, , , moduleKey]) => moduleKey), 'wfm'],
        [...ACCESS_OLA8_236_REDEFINED_PREVIOUS.map(([, , , , action]) => action), 'read'],
      ],
    );
    await runner.query(
      `INSERT INTO access_permission_catalog
         (tenant_id, permission_key, module_key, action, description, catalog_version, availability)
       VALUES ($1, $2, 'settings', 'read', 'Clave de prueba', 'MOD00_ACCESS_V2', 'ASSIGNABLE')`,
      [TENANT_ID, OTHER],
    );
    for (const profile of PROFILES) {
      const created = (await runner.query(
        `INSERT INTO access_profiles
           (tenant_id, name, base_role_constraint, standard_template_role, is_system)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [TENANT_ID, profile.name, profile.base, profile.template, profile.isSystem],
      )) as Array<{ id: string }>;
      const profileId = created[0]!.id;
      await runner.query(
        `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
         SELECT $1, $2, key FROM unnest($3::text[]) AS key`,
        [TENANT_ID, profileId, profile.keys],
      );
      for (const role of profile.assignees) {
        await runner.query(
          `WITH u AS (INSERT INTO users (role) VALUES ($3) RETURNING id)
           INSERT INTO user_access_profiles (tenant_id, user_id, profile_id)
           SELECT $1, u.id, $2 FROM u`,
          [TENANT_ID, profileId, role],
        );
      }
    }
  });

  afterAll(async () => {
    try {
      if (runner && !runner.isReleased) {
        try {
          if (runner.isTransactionActive) await runner.rollbackTransaction();
        } finally {
          await runner.release();
        }
      }
    } finally {
      if (dataSource?.isInitialized) {
        const cleanup = dataSource.createQueryRunner();
        try {
          await cleanup.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
        } finally {
          await cleanup.release();
          await dataSource.destroy();
        }
      }
    }
  });

  async function keysByProfile(active: QueryRunner): Promise<Record<string, string[]>> {
    const rows = (await active.query(
      `SELECT p.name, array_remove(array_agg(app.permission_key ORDER BY app.permission_key), NULL) AS keys
         FROM access_profiles p LEFT JOIN access_profile_permissions app ON app.profile_id = p.id
        GROUP BY p.name`,
    )) as Array<{ name: string; keys: string[] }>;
    return Object.fromEntries(rows.map((row) => [row.name, sorted(row.keys)]));
  }

  async function permissionRows(active: QueryRunner): Promise<string[]> {
    const rows = (await active.query(
      `SELECT id, profile_id, permission_key FROM access_profile_permissions ORDER BY id`,
    )) as Array<{ id: string; profile_id: string; permission_key: string }>;
    return rows.map((row) => `${row.id}|${row.profile_id}|${row.permission_key}`);
  }

  async function catalogState(active: QueryRunner): Promise<string[]> {
    const rows = (await active.query(
      `SELECT permission_key, module_key, action, description, catalog_version, availability,
              is_system, is_active, personal_data, purpose
         FROM access_permission_catalog ORDER BY permission_key`,
    )) as Array<Record<string, unknown>>;
    return rows.map((row) => Object.values(row).join('|'));
  }

  async function suspensions(active: QueryRunner, profileName: string): Promise<string[]> {
    const rows = (await active.query(
      `SELECT DISTINCT u.role, s.permission_key
         FROM access_permission_suspensions s
         JOIN users u ON u.id = s.user_id
         JOIN user_access_profiles a ON a.user_id = u.id
         JOIN access_profiles p ON p.id = a.profile_id
        WHERE p.name = $1 ORDER BY u.role, s.permission_key`,
      [profileName],
    )) as Array<{ role: string; permission_key: string }>;
    return rows.map((row) => `${row.role}|${row.permission_key}`).sort();
  }

  let rowsBefore: string[] = [];
  let catalogBefore: string[] = [];
  let keysBefore: Record<string, string[]> = {};

  it('up añade a las 9 plantillas sus claves y no toca los demás perfiles', async () => {
    const active = requireRunner(runner);
    rowsBefore = await permissionRows(active);
    catalogBefore = await catalogState(active);
    keysBefore = await keysByProfile(active);

    await migration.up(active);

    const after = await keysByProfile(active);
    const templates = PROFILES.filter((candidate) => candidate.template);
    expect(templates).toHaveLength(9);
    for (const profile of templates) {
      expect({ name: profile.name, keys: after[profile.name] }).toEqual({
        name: profile.name,
        keys: expectedTemplate(profile.template!, keysBefore[profile.name]!),
      });
    }
    for (const profile of PROFILES.filter((candidate) => !candidate.template)) {
      expect({ name: profile.name, keys: after[profile.name] }).toEqual({
        name: profile.name,
        keys: keysBefore[profile.name],
      });
    }
    // HR no recibe nada; «Administrador general», las 7 nuevas.
    expect(after['Plantilla HR']).toEqual([OTHER]);
    expect(after['Plantilla ADMIN']).toEqual(
      sorted([OTHER, ...ACCESS_OLA8_236_CATALOG.map(([key]) => key), SR]),
    );
  });

  it('up da de alta 7 claves con finalidad y declara datos personales en `schedule.manage` y `execute` (SR8-07)', async () => {
    const active = requireRunner(runner);
    const rows = (await active.query(
      `SELECT permission_key, module_key, action, description, availability, personal_data, purpose
         FROM access_permission_catalog WHERE permission_key = ANY($1::text[])`,
      [ACCESS_OLA8_236_CATALOG.map(([key]) => key)],
    )) as Array<Record<string, unknown>>;
    expect(ACCESS_OLA8_236_CATALOG).toHaveLength(9);
    expect(rows).toHaveLength(9);
    for (const [key, moduleKey, action, description, purpose] of ACCESS_OLA8_236_CATALOG) {
      expect(description.length).toBeLessThanOrEqual(240);
      expect(rows.find((row) => row['permission_key'] === key)).toEqual({
        permission_key: key,
        module_key: moduleKey,
        action,
        description,
        availability: 'ASSIGNABLE',
        personal_data: true,
        purpose,
      });
    }
  });

  it('up suspende por usuario lo que su categoría no admitía, también por plantilla (D7.4, SR8-04, SEC5-01)', async () => {
    const active = requireRunner(runner);
    // Perfil propio con `wfm.schedule.read` en manos de un ACCOUNTANT: suspendida hasta confirmar.
    expect(await suspensions(active, 'Propio contable con agenda')).toEqual([`ACCOUNTANT|${SR}`]);
    expect(await suspensions(active, 'Propio RR. HH. con ejecución')).toEqual([`HR|${EX}`]);
    // «Administrador general» en manos de un NOC: solo `eventualities.manage` (techo ADMIN).
    expect(await suspensions(active, 'Plantilla ADMIN')).toEqual([`NOC|${EVENTUALITIES}`]);
    // Plantilla Técnico en manos de un SALES: la agenda y la ejecución quedan fuera de su techo.
    expect(await suspensions(active, 'Plantilla TECHNICIAN')).toEqual(
      sorted([`SALES|${SR}`, `SALES|${EX}`]),
    );
    for (const name of ['Plantilla NOC', 'Plantilla ACCOUNTANT', 'Propio soporte con agenda']) {
      expect({ name, suspended: await suspensions(active, name) }).toEqual({ name, suspended: [] });
    }
    const keysSuspended = (await active.query(
      `SELECT DISTINCT permission_key FROM access_permission_suspensions`,
    )) as Array<{ permission_key: string }>;
    for (const row of keysSuspended) expect(OLA8_236_CEILINGS[row.permission_key]).toBeDefined();
    // El NOC con «Administrador general» conserva el despacho: está en su techo.
    expect(await suspensions(active, 'Plantilla ADMIN')).not.toContain(`NOC|${DISPATCH_READ}`);
  });

  it('up deja el respaldo fila a fila de lo que añade', async () => {
    const active = requireRunner(runner);
    const backup = async (name: string): Promise<string[]> =>
      (
        (await active.query(
          `SELECT b.permission_key
             FROM access_wfm_search_keys_backup_236 b JOIN access_profiles p ON p.id = b.profile_id
            WHERE b.change = 'ADDED' AND p.name = $1 ORDER BY b.permission_key`,
          [name],
        )) as Array<{ permission_key: string }>
      ).map((row) => row.permission_key);
    expect(await backup('Plantilla NOC')).toEqual(sorted(ACCESS_OLA8_236_TEMPLATE_ADDED['NOC']!));
    expect(await backup('Plantilla ACCOUNTANT')).toEqual([SEARCH]);
    expect(await backup('Plantilla HR')).toEqual([]);
    expect(await backup('Propio soporte con agenda')).toEqual([]);
  });

  it('down se niega si un administrador escribió una clave nueva en un rol de empresa (SR8-12)', async () => {
    const active = requireRunner(runner);
    await active.query('SAVEPOINT admin_written');
    await active.query(
      `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
       SELECT tenant_id, id, $1 FROM access_profiles WHERE name = 'Propio soporte con agenda'`,
      [DISPATCH_READ],
    );
    await expect(migration.down(active)).rejects.toThrow(/IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN/u);
    await active.query('ROLLBACK TO SAVEPOINT admin_written');
  });

  it('down restaura fila a fila los perfiles y el catálogo, y se puede reaplicar', async () => {
    const active = requireRunner(runner);
    await migration.down(active);

    expect(await permissionRows(active)).toEqual(rowsBefore);
    expect(await catalogState(active)).toEqual(catalogBefore);
    expect(await keysByProfile(active)).toEqual(keysBefore);
    expect(
      await active.query(`SELECT count(*)::int AS n FROM access_permission_suspensions`),
    ).toEqual([{ n: 0 }]);
    expect(
      await active.query(`SELECT to_regclass('access_wfm_search_keys_backup_236') AS backup`),
    ).toEqual([{ backup: null }]);

    await migration.up(active);
    const after = await keysByProfile(active);
    for (const profile of PROFILES.filter((candidate) => candidate.template)) {
      expect({ name: profile.name, keys: after[profile.name] }).toEqual({
        name: profile.name,
        keys: expectedTemplate(profile.template!, keysBefore[profile.name]!),
      });
    }
  });
});
