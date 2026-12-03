import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import {
  ACCESS_OLA5_233_CATALOG,
  ACCESS_OLA5_233_REDEFINED_PREVIOUS,
  ACCESS_OLA5_233_TEMPLATE_ADDED,
  ACCESS_OLA5_233_TEMPLATE_REMOVED,
  AccessCrmKeys2330000000233,
  OLA5_233_CEILINGS,
} from './233_access_crm_keys';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_ola5_keys_233_');
const TENANT_ID = randomUUID();
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 233: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

const READ = 'crm.expedientes.read';
const MANAGE = 'crm.expedientes.manage';
const EXECUTE = 'operations.execution_orders.execute';
const OTHER = 'settings.read';
const OLD_KEYS = [READ, MANAGE, EXECUTE];

const LIST = 'crm.expedientes.list';
const READ_SET = ['crm.expedientes.supports.read', 'crm.contracts.read', 'crm.quotes.read'];
const WRITE_SET = ['crm.contracts.manage', 'crm.quotes.manage'];
const SALES_WRITE_SET = [
  'crm.expedientes.transition',
  'crm.expedientes.consents.manage',
  'crm.quotes.accept',
];
const SIGN = 'crm.contracts.sign';
const STATUS_MANAGE = 'crm.subscribers.status.manage';
const BILLING_CYCLES = 'crm.billing_cycles.read';
const RETRY_CONVERSION = 'crm.expedientes.retry_conversion';

interface ProfileSeed {
  name: string;
  base: string | null;
  template: string | null;
  isSystem: boolean;
  keys: string[];
  /** Categorías de los usuarios asignados. */
  assignees: string[];
}

const template = (role: string, keys: string[]): ProfileSeed => ({
  name: `Plantilla ${role}`,
  base: role,
  template: role,
  isSystem: true,
  keys,
  assignees: [],
});

const own = (name: string, keys: string[], assignees: string[], base: string | null = null) => ({
  name,
  base,
  template: null,
  isSystem: false,
  keys,
  assignees,
});

const PROFILES: ProfileSeed[] = [
  template('ADMIN', [...OLD_KEYS, OTHER]),
  template('NOC', [READ, OTHER]),
  template('SUPPORT', [READ, MANAGE, OTHER]),
  template('SALES', [READ, MANAGE, OTHER]),
  template('TECHNICIAN', [EXECUTE, OTHER]),
  template('ACCOUNTANT', [OTHER]),
  template('HR', [OTHER]),
  template('CONTRACTOR', [EXECUTE, OTHER]),
  template('AUDITOR', [READ, OTHER]),
  // Perfil de sistema que no es plantilla: sin asignados se usa su categoría.
  { name: 'Sistema NOC', base: 'NOC', template: null, isSystem: true, keys: [READ], assignees: [] },
  // SR5-03: un perfil propio por categoría con las claves antiguas.
  own('Propio NOC', [READ, MANAGE], ['NOC']),
  own('Propio técnico', [READ, MANAGE, EXECUTE], ['TECHNICIAN']),
  own('Propio contable', [READ, MANAGE], ['ACCOUNTANT']),
  own('Propio RRHH', [READ, MANAGE], ['HR']),
  own('Propio contratista', [READ, MANAGE, EXECUTE], ['CONTRACTOR']),
  own('Propio auditor con manage', [MANAGE], ['AUDITOR']),
  own('Propio auditor lector', [READ], ['AUDITOR']),
  own('Propio comercial', [READ, MANAGE], ['SALES'], 'SALES'),
  own('Propio soporte', [READ, MANAGE, EXECUTE], ['SUPPORT'], 'SUPPORT'),
  // Unión: NOC aporta `list` y SALES el resto; ADMIN no cuenta. La suspensión recorta a NOC.
  own('Propio mixto', [READ, MANAGE], ['NOC', 'SALES', 'ADMIN']),
  // Sin categoría (sin asignados y base nula o ADMIN): no se concede nada y se quita la clave antigua.
  own('Propio sin categoría', [READ, MANAGE], []),
  own('Propio solo ADMIN', [READ], ['ADMIN'], 'ADMIN'),
  // SEC5-01 y H1: claves que ya existían y que la ola 5 hace efectivas; el techo suspende a quien no cuadra.
  own(
    'Propio comercial con estado y reintento',
    [STATUS_MANAGE, RETRY_CONVERSION, BILLING_CYCLES],
    ['SALES'],
  ),
  own('Propio contable con estado', [STATUS_MANAGE, BILLING_CYCLES], ['ACCOUNTANT']),
  own('Propio soporte con estado', [STATUS_MANAGE, BILLING_CYCLES], ['SUPPORT']),
];

const sorted = (keys: Iterable<string>): string[] => [...keys].sort();

/** Lo esperado tras la 233 para cada plantilla: lo que tenía, menos lo que sale, más lo que entra. */
function expectedTemplate(role: string, before: string[]): string[] {
  const removed = new Set(ACCESS_OLA5_233_TEMPLATE_REMOVED[role] ?? []);
  return sorted([
    ...before.filter((key) => !removed.has(key)),
    ...(ACCESS_OLA5_233_TEMPLATE_ADDED[role] ?? []),
  ]);
}

/** Lo esperado tras la 233 para cada perfil que no es plantilla. */
const EXPECTED_PROFILES: Record<string, string[]> = {
  'Sistema NOC': [LIST],
  'Propio NOC': [LIST],
  'Propio técnico': sorted([EXECUTE, SIGN]),
  'Propio contable': [],
  'Propio RRHH': [],
  'Propio contratista': [EXECUTE],
  'Propio auditor con manage': [],
  'Propio auditor lector': sorted([LIST, READ, ...READ_SET]),
  'Propio comercial': sorted([
    LIST,
    READ,
    MANAGE,
    'crm.expedientes.coverage.read',
    ...READ_SET,
    ...WRITE_SET,
    ...SALES_WRITE_SET,
  ]),
  'Propio soporte': sorted([LIST, READ, MANAGE, EXECUTE, SIGN, ...READ_SET, ...WRITE_SET]),
  'Propio mixto': sorted([
    LIST,
    READ,
    MANAGE,
    'crm.expedientes.coverage.read',
    ...READ_SET,
    ...WRITE_SET,
    ...SALES_WRITE_SET,
  ]),
  'Propio sin categoría': [],
  'Propio solo ADMIN': [],
};

function requireRunner(runner: QueryRunner | undefined): QueryRunner {
  if (!runner) throw new Error('QueryRunner de integración no inicializado.');
  return runner;
}

describeWithDb('Migración 233 — claves de oportunidades, contratos y cotizaciones', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new AccessCrmKeys2330000000233();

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
    // Columnas de las migraciones 037, 225 y 227 que la 233 toca.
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
    // Tabla de la 230: la 233 suspende las claves con techo (D7.4).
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
    // Las dos claves que cambian de significado ya existen con su texto de antes.
    await runner.query(
      `INSERT INTO access_permission_catalog
         (tenant_id, permission_key, module_key, action, description, purpose, personal_data,
          catalog_version, availability)
       SELECT $1, seed.key, seed.module_key, seed.action, seed.description, seed.purpose,
              true, 'MOD00_ACCESS_V2', 'ASSIGNABLE'
         FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[])
              AS seed(key, description, purpose, module_key, action)`,
      [
        TENANT_ID,
        ACCESS_OLA5_233_REDEFINED_PREVIOUS.map(([key]) => key),
        ACCESS_OLA5_233_REDEFINED_PREVIOUS.map(([, description]) => description),
        ACCESS_OLA5_233_REDEFINED_PREVIOUS.map(([, , purpose]) => purpose),
        ACCESS_OLA5_233_REDEFINED_PREVIOUS.map(([, , , moduleKey]) => moduleKey),
        ACCESS_OLA5_233_REDEFINED_PREVIOUS.map(([, , , , action]) => action),
      ],
    );
    await runner.query(
      `INSERT INTO access_permission_catalog
         (tenant_id, permission_key, module_key, action, description, catalog_version, availability)
       VALUES ($1, $2, 'settings', 'read', 'Clave de prueba', 'MOD00_ACCESS_V2', 'ASSIGNABLE'),
              ($1, $3, 'operations', 'execute', 'Ejecutar', 'MOD00_ACCESS_V2', 'ASSIGNABLE')`,
      [TENANT_ID, OTHER, EXECUTE],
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
    // Todas las columnas que `up()` sobrescribe en las claves redefinidas (B6).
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

  it('up traduce las plantillas y los perfiles propios por la unión de categorías', async () => {
    const active = requireRunner(runner);
    rowsBefore = await permissionRows(active);
    catalogBefore = await catalogState(active);
    keysBefore = await keysByProfile(active);

    await migration.up(active);

    const after = await keysByProfile(active);
    for (const profile of PROFILES.filter((candidate) => candidate.template)) {
      expect(after[profile.name]).toEqual(
        expectedTemplate(profile.template!, keysBefore[profile.name]!),
      );
    }
    for (const [name, keys] of Object.entries(EXPECTED_PROFILES)) {
      expect({ name, keys: after[name] }).toEqual({ name, keys });
    }
  });

  it('SR5-03: ninguna categoría fuera del techo conserva la clave antigua, y NOC queda solo con list', async () => {
    const active = requireRunner(runner);
    const keys = await keysByProfile(active);
    expect(keys['Plantilla NOC']).toEqual(sorted([OTHER, LIST]));
    for (const name of [
      'Propio NOC',
      'Propio técnico',
      'Propio contable',
      'Propio RRHH',
      'Propio contratista',
      'Propio auditor con manage',
    ]) {
      expect({ name, old: keys[name]!.filter((key) => key === READ || key === MANAGE) }).toEqual({
        name,
        old: [],
      });
    }
    // `execute` se conserva en todos: la clave nueva se suma sin quitarla.
    expect(keys['Propio técnico']).toContain(EXECUTE);
    expect(keys['Propio contratista']).not.toContain(SIGN);
  });

  it('up deja a TECHNICIAN con la firma y la cobertura, y a SALES y SUPPORT con sus claves de plantilla', async () => {
    const active = requireRunner(runner);
    const keys = await keysByProfile(active);
    expect(keys['Plantilla TECHNICIAN']).toEqual(
      sorted([
        OTHER,
        EXECUTE,
        SIGN,
        'crm.expedientes.coverage.check',
        'crm.expedientes.responsibility.read',
        'crm.expedientes.responsibility.manage',
      ]),
    );
    expect(keys['Plantilla SUPPORT']).toContain('crm.expedientes.attribution.read');
    expect(keys['Plantilla SUPPORT']).not.toContain('crm.expedientes.coverage.read');
    expect(keys['Plantilla SALES']).toEqual(
      expect.arrayContaining(['crm.expedientes.coverage.read', 'crm.quotes.accept']),
    );
    expect(keys['Plantilla AUDITOR']).toEqual(expectedTemplate('AUDITOR', [READ, OTHER]));
  });

  it('up da de alta el catálogo con la finalidad y actualiza las dos claves redefinidas', async () => {
    const active = requireRunner(runner);
    const rows = (await active.query(
      `SELECT permission_key, module_key, action, description, availability, personal_data, purpose
         FROM access_permission_catalog WHERE permission_key = ANY($1::text[])`,
      [ACCESS_OLA5_233_CATALOG.map(([key]) => key)],
    )) as Array<{
      permission_key: string;
      module_key: string;
      action: string;
      description: string;
      availability: string;
      personal_data: boolean;
      purpose: string | null;
    }>;
    expect(rows).toHaveLength(ACCESS_OLA5_233_CATALOG.length);
    for (const [key, moduleKey, action, description, purpose] of ACCESS_OLA5_233_CATALOG) {
      expect(rows.find((row) => row.permission_key === key)).toEqual({
        permission_key: key,
        module_key: moduleKey,
        action,
        description,
        availability: 'ASSIGNABLE',
        personal_data: purpose !== null,
        purpose,
      });
    }
  });

  it('up suspende por usuario las claves que su categoría no admitía y respeta ADMIN (D7.4)', async () => {
    const active = requireRunner(runner);
    const afterKeys = Object.fromEntries(
      Object.entries(await keysByProfile(active)).map(([name, keys]) => [name, new Set(keys)]),
    );
    const expected = (name: string, role: string): string[] =>
      sorted(
        [...afterKeys[name]!].filter((key) => {
          const ceiling = OLA5_233_CEILINGS[key];
          return ceiling !== undefined && !ceiling.includes(role);
        }),
      ).map((key) => `${role}|${key}`);
    // NOC solo admite `list`; el resto de la unión es de SALES.
    expect(await suspensions(active, 'Propio mixto')).toEqual(
      [
        'NOC|crm.expedientes.read',
        'NOC|crm.expedientes.manage',
        'NOC|crm.expedientes.coverage.read',
        'NOC|crm.expedientes.supports.read',
        'NOC|crm.expedientes.transition',
        'NOC|crm.expedientes.consents.manage',
        'NOC|crm.contracts.read',
        'NOC|crm.contracts.manage',
        'NOC|crm.quotes.read',
        'NOC|crm.quotes.manage',
        'NOC|crm.quotes.accept',
      ].sort(),
    );
    expect(expected('Propio mixto', 'NOC')).toEqual(await suspensions(active, 'Propio mixto'));
    // CONTRACTOR conserva `execute` y no recibe nada nuevo; SUPPORT admite la firma.
    expect(await suspensions(active, 'Propio contratista')).toEqual([]);
    expect(await suspensions(active, 'Propio soporte')).toEqual([]);
    // Una plantilla cuya categoría no admite la clave que recibe por plantilla: ninguna.
    expect(await suspensions(active, 'Plantilla NOC')).toEqual([]);
  });

  it('SEC5-01 y H1: suspende status.manage y retry_conversion a quien su categoría no admite', async () => {
    const active = requireRunner(runner);
    // SALES no tiene techo de status.manage (SUPPORT) ni de retry_conversion (ninguno); sí de ciclos.
    expect(await suspensions(active, 'Propio comercial con estado y reintento')).toEqual(
      [`SALES|${STATUS_MANAGE}`, `SALES|${RETRY_CONVERSION}`].sort(),
    );
    // ACCOUNTANT tiene techo de ciclos pero no de status.manage.
    expect(await suspensions(active, 'Propio contable con estado')).toEqual([
      `ACCOUNTANT|${STATUS_MANAGE}`,
    ]);
    // SUPPORT está dentro de ambos techos.
    expect(await suspensions(active, 'Propio soporte con estado')).toEqual([]);
  });

  it('up deja el respaldo fila a fila de lo que quita y de lo que añade', async () => {
    const active = requireRunner(runner);
    const removed = (await active.query(
      `SELECT p.name, b.permission_key
         FROM access_crm_keys_backup_233 b JOIN access_profiles p ON p.id = b.profile_id
        WHERE b.change = 'REMOVED' AND p.name = 'Propio técnico' ORDER BY b.permission_key`,
    )) as Array<{ name: string; permission_key: string }>;
    expect(removed.map((row) => row.permission_key)).toEqual(sorted([READ, MANAGE]));
    const added = (await active.query(
      `SELECT b.permission_key
         FROM access_crm_keys_backup_233 b JOIN access_profiles p ON p.id = b.profile_id
        WHERE b.change = 'ADDED' AND p.name = 'Propio técnico'`,
    )) as Array<{ permission_key: string }>;
    expect(added.map((row) => row.permission_key)).toEqual([SIGN]);
  });

  it('down se niega si un administrador escribió una clave nueva en un rol de empresa', async () => {
    const active = requireRunner(runner);
    await active.query('SAVEPOINT admin_written');
    await active.query(
      `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
       SELECT tenant_id, id, 'crm.quotes.accept' FROM access_profiles WHERE name = 'Propio soporte'`,
    );
    await expect(migration.down(active)).rejects.toThrow(/IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN/u);
    await active.query('ROLLBACK TO SAVEPOINT admin_written');
  });

  it('down restaura fila a fila los perfiles y el catálogo, y se puede reaplicar', async () => {
    const active = requireRunner(runner);
    await migration.down(active);

    expect(await permissionRows(active)).toEqual(rowsBefore);
    expect(await catalogState(active)).toEqual(catalogBefore);
    expect(
      await active.query(`SELECT count(*)::int AS n FROM access_permission_suspensions`),
    ).toEqual([{ n: 0 }]);
    expect(
      await active.query(`SELECT to_regclass('access_crm_keys_backup_233') AS backup`),
    ).toEqual([{ backup: null }]);

    await migration.up(active);
    const after = await keysByProfile(active);
    for (const [name, keys] of Object.entries(EXPECTED_PROFILES)) {
      expect({ name, keys: after[name] }).toEqual({ name, keys });
    }
  });
});
