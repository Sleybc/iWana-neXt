import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import {
  ACCESS_OLA7_235_CATALOG,
  ACCESS_OLA7_235_REDEFINED_PREVIOUS,
  ACCESS_OLA7_235_TEMPLATE_ADDED,
  ACCESS_OLA7_235_TEMPLATE_REMOVED,
  AccessGovernanceKeys2350000000235,
  OLA7_235_CEILINGS,
} from './235_access_governance_keys';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_ola7_keys_235_');
const TENANT_ID = randomUUID();
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 235: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

const USERS_READ = 'users.read';
const ACCESS_READ = 'access.profiles.read';
const OTHER = 'settings.read';
const LOOKUP = 'crm.subscribers.lookup';
const TENANT_READ = 'tenant.read';
const AUDIT_READ = 'audit.logs.read';
const SETTINGS_MANAGE = 'tenant.settings.manage';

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

/** Plantillas con lo que tenían antes de la 235 (matriz V2 de la ola 6). */
const PROFILES: ProfileSeed[] = [
  // SR6-01: un SUPPORT con «Administrador general» y un SALES con la plantilla Auditor.
  template('ADMIN', [USERS_READ, ACCESS_READ, OTHER], ['ADMIN', 'SUPPORT']),
  template('NOC', [OTHER]),
  template('SUPPORT', [USERS_READ, OTHER]),
  template('SALES', [OTHER, LOOKUP]),
  template('TECHNICIAN', [OTHER]),
  template('ACCOUNTANT', [OTHER]),
  template('HR', [USERS_READ, OTHER]),
  template('CONTRACTOR', [OTHER]),
  template(
    'AUDITOR',
    [USERS_READ, 'access.permissions.read', ACCESS_READ, OTHER],
    ['AUDITOR', 'SALES'],
  ),
  // Perfil de sistema que no es plantilla y perfiles propios: la 235 no los traduce (SR7-11).
  {
    name: 'Sistema NOC',
    base: 'NOC',
    template: null,
    isSystem: true,
    keys: [USERS_READ],
    assignees: [],
  },
  own('Propio soporte con users.read', [USERS_READ, OTHER], ['SUPPORT'], 'SUPPORT'),
  own('Propio técnico con access', [ACCESS_READ], ['TECHNICIAN']),
  own('Propio ADMIN con users.read', [USERS_READ], ['ADMIN'], 'ADMIN'),
  own('Propio sin asignados', [USERS_READ, OTHER], []),
];

const sorted = (keys: Iterable<string>): string[] => [...keys].sort();

/** Lo esperado tras la 235 para cada plantilla: lo que tenía, menos lo que sale, más lo que entra. */
function expectedTemplate(role: string, before: string[]): string[] {
  const removed = new Set(ACCESS_OLA7_235_TEMPLATE_REMOVED[role] ?? []);
  return sorted([
    ...before.filter((key) => !removed.has(key)),
    ...(ACCESS_OLA7_235_TEMPLATE_ADDED[role] ?? []),
  ]);
}

function requireRunner(runner: QueryRunner | undefined): QueryRunner {
  if (!runner) throw new Error('QueryRunner de integración no inicializado.');
  return runner;
}

describeWithDb('Migración 235 — claves de gobierno y transversales', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new AccessGovernanceKeys2350000000235();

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
    // Columnas de las migraciones 037, 225, 227 y 230 que la 235 toca.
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
    // `users.read`, con su texto de la 225.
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
        ACCESS_OLA7_235_REDEFINED_PREVIOUS.map(([key]) => key),
        ACCESS_OLA7_235_REDEFINED_PREVIOUS.map(([, description]) => description),
        ACCESS_OLA7_235_REDEFINED_PREVIOUS.map(([, , purpose]) => purpose),
        ACCESS_OLA7_235_REDEFINED_PREVIOUS.map(([, , , moduleKey]) => moduleKey),
        ACCESS_OLA7_235_REDEFINED_PREVIOUS.map(([, , , , action]) => action),
      ],
    );
    await runner.query(
      `INSERT INTO access_permission_catalog
         (tenant_id, permission_key, module_key, action, description, catalog_version, availability)
       SELECT $1, key, 'settings', 'read', 'Clave de prueba', 'MOD00_ACCESS_V2', 'ASSIGNABLE'
         FROM unnest($2::text[]) AS key`,
      [TENANT_ID, [OTHER, ACCESS_READ]],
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

  it('up ajusta las 9 plantillas y no traduce ni quita nada en los demás perfiles (SR7-11)', async () => {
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
    // Los perfiles que no son plantilla quedan exactamente como estaban.
    for (const profile of PROFILES.filter((candidate) => !candidate.template)) {
      expect({ name: profile.name, keys: after[profile.name] }).toEqual({
        name: profile.name,
        keys: keysBefore[profile.name],
      });
    }
  });

  it('SUPPORT, HR y AUDITOR pierden `users.read`, y AUDITOR las dos lecturas de access-control (D7.2)', async () => {
    const keys = await keysByProfile(requireRunner(runner));
    for (const name of ['Plantilla SUPPORT', 'Plantilla HR', 'Plantilla AUDITOR']) {
      expect({ name, has: keys[name]!.includes(USERS_READ) }).toEqual({ name, has: false });
    }
    expect(keys['Plantilla AUDITOR']).toEqual(sorted([AUDIT_READ, LOOKUP, OTHER]));
    // D-8bis: solo AUDITOR gana `lookup`; la de SALES no cambia.
    expect(keys['Plantilla SALES']).toEqual(sorted([OTHER, LOOKUP]));
    expect(keys['Plantilla NOC']).toEqual(sorted([TENANT_READ, 'media.generic.read', OTHER]));
    expect(keys['Plantilla SUPPORT']).toEqual(sorted([TENANT_READ, 'media.generic.read', OTHER]));
    expect(keys['Plantilla ACCOUNTANT']).toEqual(
      sorted([TENANT_READ, 'media.generic.read', OTHER]),
    );
    // «Administrador general» recibe las asignables nuevas y nunca la `ADMIN_ONLY` (SR-2).
    expect(keys['Plantilla ADMIN']).toEqual(
      sorted([
        USERS_READ,
        ACCESS_READ,
        OTHER,
        ...ACCESS_OLA7_235_CATALOG.filter(
          ([key, , , , , availability]) => availability === 'ASSIGNABLE' && key !== USERS_READ,
        ).map(([key]) => key),
      ]),
    );
    for (const [name, profileKeys] of Object.entries(keys)) {
      expect({ name, adminOnly: profileKeys.includes(SETTINGS_MANAGE) }).toEqual({
        name,
        adminOnly: false,
      });
    }
  });

  it('up da de alta el catálogo con finalidad solo donde hay datos personales y deja `tenant.settings.manage` como ADMIN_ONLY', async () => {
    const active = requireRunner(runner);
    const rows = (await active.query(
      `SELECT permission_key, module_key, action, description, availability, personal_data, purpose
         FROM access_permission_catalog WHERE permission_key = ANY($1::text[])`,
      [ACCESS_OLA7_235_CATALOG.map(([key]) => key)],
    )) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(ACCESS_OLA7_235_CATALOG.length);
    expect(ACCESS_OLA7_235_CATALOG).toHaveLength(17);
    for (const [
      key,
      moduleKey,
      action,
      description,
      purpose,
      availability,
    ] of ACCESS_OLA7_235_CATALOG) {
      expect(description.length).toBeLessThanOrEqual(240);
      expect(rows.find((row) => row['permission_key'] === key)).toEqual({
        permission_key: key,
        module_key: moduleKey,
        action,
        description,
        availability,
        personal_data: purpose !== null,
        purpose,
      });
    }
    expect(
      ACCESS_OLA7_235_CATALOG.filter(
        ([, , , , , availability]) => availability === 'ADMIN_ONLY',
      ).map(([key]) => key),
    ).toEqual([SETTINGS_MANAGE]);
  });

  it('up suspende por usuario lo que su categoría no admitía, también por plantilla (D7.4, SR6-01, SR7-11)', async () => {
    const active = requireRunner(runner);
    // Un perfil propio con `users.read` en manos de un SUPPORT: queda suspendido hasta que se confirme.
    expect(await suspensions(active, 'Propio soporte con users.read')).toEqual([
      `SUPPORT|${USERS_READ}`,
    ]);
    expect(await suspensions(active, 'Propio técnico con access')).toEqual([
      `TECHNICIAN|${ACCESS_READ}`,
    ]);
    // «Administrador general» en manos de un SUPPORT: todas las claves de la ola con techo ADMIN.
    const adminTemplate = await suspensions(active, 'Plantilla ADMIN');
    expect(adminTemplate).toContain(`SUPPORT|${USERS_READ}`);
    expect(adminTemplate).toContain(`SUPPORT|${AUDIT_READ}`);
    expect(adminTemplate).not.toContain(`SUPPORT|${TENANT_READ}`);
    expect(adminTemplate).not.toContain(`SUPPORT|${SETTINGS_MANAGE}`);
    expect(adminTemplate).not.toContain(`SUPPORT|${OTHER}`);
    // Plantilla Auditor en manos de un SALES: `audit.logs.read` queda fuera de su techo.
    expect(await suspensions(active, 'Plantilla AUDITOR')).toEqual([`SALES|${AUDIT_READ}`]);
    // ADMIN y quien está dentro del techo no se suspenden.
    for (const name of ['Propio ADMIN con users.read', 'Plantilla NOC', 'Plantilla ACCOUNTANT']) {
      expect({ name, suspended: await suspensions(active, name) }).toEqual({ name, suspended: [] });
    }
    // Solo las claves con techo de la ola se suspenden.
    const keysSuspended = (await active.query(
      `SELECT DISTINCT permission_key FROM access_permission_suspensions`,
    )) as Array<{ permission_key: string }>;
    for (const row of keysSuspended) expect(OLA7_235_CEILINGS[row.permission_key]).toBeDefined();
  });

  it('up deja el respaldo fila a fila de lo que quita y de lo que añade', async () => {
    const active = requireRunner(runner);
    const backup = async (name: string, change: string): Promise<string[]> =>
      (
        (await active.query(
          `SELECT b.permission_key
             FROM access_governance_keys_backup_235 b JOIN access_profiles p ON p.id = b.profile_id
            WHERE b.change = $2 AND p.name = $1 ORDER BY b.permission_key`,
          [name, change],
        )) as Array<{ permission_key: string }>
      ).map((row) => row.permission_key);
    expect(await backup('Plantilla AUDITOR', 'REMOVED')).toEqual(
      sorted([USERS_READ, 'access.permissions.read', ACCESS_READ]),
    );
    expect(await backup('Plantilla AUDITOR', 'ADDED')).toEqual(sorted([AUDIT_READ, LOOKUP]));
    expect(await backup('Plantilla SALES', 'ADDED')).toEqual([]);
    expect(await backup('Plantilla HR', 'REMOVED')).toEqual([USERS_READ]);
    expect(await backup('Plantilla NOC', 'ADDED')).toEqual(
      sorted([TENANT_READ, 'media.generic.read']),
    );
    expect(await backup('Propio soporte con users.read', 'REMOVED')).toEqual([]);
    expect(await backup('Propio soporte con users.read', 'ADDED')).toEqual([]);
  });

  it('down se niega si un administrador escribió una clave nueva en un rol de empresa', async () => {
    const active = requireRunner(runner);
    await active.query('SAVEPOINT admin_written');
    await active.query(
      `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
       SELECT tenant_id, id, 'users.export' FROM access_profiles WHERE name = 'Propio soporte con users.read'`,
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
      await active.query(`SELECT to_regclass('access_governance_keys_backup_235') AS backup`),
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
