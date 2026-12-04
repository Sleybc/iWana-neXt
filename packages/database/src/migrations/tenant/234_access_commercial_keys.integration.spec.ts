import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import {
  ACCESS_OLA6_234_CATALOG,
  ACCESS_OLA6_234_REDEFINED_PREVIOUS,
  ACCESS_OLA6_234_TEMPLATE_ADDED,
  ACCESS_OLA6_234_TEMPLATE_REMOVED,
  AccessCommercialKeys2340000000234,
  OLA6_234_CEILINGS,
} from './234_access_commercial_keys';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_ola6_keys_234_');
const TENANT_ID = randomUUID();
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 234: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

const READ = 'commercial.catalog.read';
const MANAGE = 'commercial.catalog.manage';
const OFFERS = 'commercial.offers.read';
const PRICES = 'commercial.prices.read';
const COMPAT = 'commercial.compatibility.read';
const PRICING = 'commercial.pricing.manage';
const TAX_READ = 'taxation.read';
const TAX_MANAGE = 'taxation.manage';
const OTHER = 'settings.read';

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

const PROFILES: ProfileSeed[] = [
  // SR6-01: un SUPPORT con «Administrador general», un SALES con la plantilla Contable y un NOC
  // con la Comercial; la 234 no toca plantillas por usuario y la suspensión los recorta.
  template('ADMIN', [READ, MANAGE, OTHER], ['ADMIN', 'SUPPORT']),
  template('NOC', [READ, OTHER]),
  template('SUPPORT', [READ, OTHER]),
  template('SALES', [READ, OTHER], ['SALES', 'NOC']),
  template('TECHNICIAN', [OTHER]),
  template('ACCOUNTANT', [READ, MANAGE, OTHER], ['ACCOUNTANT', 'SALES']),
  template('HR', [OTHER]),
  template('CONTRACTOR', [OTHER]),
  template('AUDITOR', [READ, OTHER], ['AUDITOR']),
  // Perfil de sistema que no es plantilla: sin asignados se usa su categoría.
  { name: 'Sistema NOC', base: 'NOC', template: null, isSystem: true, keys: [READ], assignees: [] },
  // Unión: SALES aporta las cuatro lecturas; la suspensión recorta al NOC.
  own('Propio NOC y comercial', [READ], ['NOC', 'SALES']),
  // TECHNICIAN no está en el techo: conserva la clave, suspendida y pendiente.
  own('Propio técnico', [READ], ['TECHNICIAN']),
  own('Propio contable con manage', [MANAGE], ['ACCOUNTANT']),
  own('Propio contable lector', [READ], ['ACCOUNTANT']),
  own('Propio auditor', [READ, MANAGE], ['AUDITOR']),
  own('Propio soporte', [READ], ['SUPPORT'], 'SUPPORT'),
  // Sin categoría (sin asignados y base nula o ADMIN): no recibe nada y pierde `manage`.
  own('Propio sin categoría', [READ, MANAGE], []),
  own('Propio solo ADMIN', [MANAGE], ['ADMIN'], 'ADMIN'),
];

const sorted = (keys: Iterable<string>): string[] => [...keys].sort();

/** Lo esperado tras la 234 para cada plantilla: lo que tenía, menos lo que sale, más lo que entra. */
function expectedTemplate(role: string, before: string[]): string[] {
  const removed = new Set(ACCESS_OLA6_234_TEMPLATE_REMOVED[role] ?? []);
  return sorted([
    ...before.filter((key) => !removed.has(key)),
    ...(ACCESS_OLA6_234_TEMPLATE_ADDED[role] ?? []),
  ]);
}

/** Lo esperado tras la 234 para cada perfil que no es plantilla. */
const EXPECTED_PROFILES: Record<string, string[]> = {
  'Sistema NOC': [READ],
  'Propio NOC y comercial': sorted([READ, OFFERS, PRICES, COMPAT]),
  'Propio técnico': [READ],
  'Propio contable con manage': [PRICING],
  'Propio contable lector': sorted([READ, OFFERS, PRICES]),
  'Propio auditor': sorted([READ, OFFERS, PRICES, COMPAT]),
  'Propio soporte': sorted([READ, OFFERS, COMPAT]),
  'Propio sin categoría': [READ],
  'Propio solo ADMIN': [],
};

function requireRunner(runner: QueryRunner | undefined): QueryRunner {
  if (!runner) throw new Error('QueryRunner de integración no inicializado.');
  return runner;
}

describeWithDb('Migración 234 — claves de comercial e impuestos', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new AccessCommercialKeys2340000000234();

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
    // Columnas de las migraciones 037, 225, 227 y 230 que la 234 toca.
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
    // Las dos claves que ya existían, con su texto de la 119.
    await runner.query(
      `INSERT INTO access_permission_catalog
         (tenant_id, permission_key, module_key, action, description, purpose, personal_data,
          catalog_version, availability)
       SELECT $1, seed.key, seed.module_key, seed.action, seed.description, seed.purpose,
              false, 'MOD00_ACCESS_V2', 'ASSIGNABLE'
         FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[])
              AS seed(key, description, purpose, module_key, action)`,
      [
        TENANT_ID,
        ACCESS_OLA6_234_REDEFINED_PREVIOUS.map(([key]) => key),
        ACCESS_OLA6_234_REDEFINED_PREVIOUS.map(([, description]) => description),
        ACCESS_OLA6_234_REDEFINED_PREVIOUS.map(([, , purpose]) => purpose),
        ACCESS_OLA6_234_REDEFINED_PREVIOUS.map(([, , , moduleKey]) => moduleKey),
        ACCESS_OLA6_234_REDEFINED_PREVIOUS.map(([, , , , action]) => action),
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

  it('up ajusta las 9 plantillas y traduce los perfiles propios por la unión de categorías', async () => {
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
    for (const [name, keys] of Object.entries(EXPECTED_PROFILES)) {
      expect({ name, keys: after[name] }).toEqual({ name, keys });
    }
  });

  it('ACCOUNTANT cambia la estructura por precios e impuestos; la estructura queda solo en ADMIN', async () => {
    const keys = await keysByProfile(requireRunner(runner));
    expect(keys['Plantilla ACCOUNTANT']).toEqual(
      sorted([READ, OFFERS, PRICES, PRICING, TAX_READ, TAX_MANAGE, 'taxation.simulate', OTHER]),
    );
    expect(keys['Plantilla ADMIN']).toEqual(
      sorted([
        READ,
        MANAGE,
        OTHER,
        ...ACCESS_OLA6_234_CATALOG.map(([key]) => key).filter((k) => k !== READ && k !== MANAGE),
      ]),
    );
    expect(keys['Plantilla NOC']).toEqual(sorted([READ, OTHER]));
    for (const [name, profileKeys] of Object.entries(keys)) {
      if (name !== 'Plantilla ADMIN')
        expect({ name, manage: profileKeys.includes(MANAGE) }).toEqual({ name, manage: false });
    }
  });

  it('up da de alta el catálogo sin datos personales y actualiza las dos claves que ya existían', async () => {
    const active = requireRunner(runner);
    const rows = (await active.query(
      `SELECT permission_key, module_key, action, description, availability, personal_data, purpose
         FROM access_permission_catalog WHERE permission_key = ANY($1::text[])`,
      [ACCESS_OLA6_234_CATALOG.map(([key]) => key)],
    )) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(ACCESS_OLA6_234_CATALOG.length);
    for (const [key, moduleKey, action, description] of ACCESS_OLA6_234_CATALOG) {
      expect(rows.find((row) => row['permission_key'] === key)).toEqual({
        permission_key: key,
        module_key: moduleKey,
        action,
        description,
        availability: 'ASSIGNABLE',
        personal_data: false,
        purpose: null,
      });
    }
  });

  it('up suspende por usuario lo que su categoría no admitía, también por plantilla (D7.4, SR6-01)', async () => {
    const active = requireRunner(runner);
    const afterKeys = await keysByProfile(active);
    const expected = (name: string, role: string): string[] =>
      afterKeys[name]!.filter((key) => {
        const ceiling = OLA6_234_CEILINGS[key];
        return ceiling !== undefined && !ceiling.includes(role);
      }).map((key) => `${role}|${key}`);

    // Caso obligatorio: NOC y SALES con `catalog.read`; el NOC queda suspendido en las tres lecturas nuevas.
    expect(await suspensions(active, 'Propio NOC y comercial')).toEqual(
      [`NOC|${COMPAT}`, `NOC|${OFFERS}`, `NOC|${PRICES}`].sort(),
    );
    expect(await suspensions(active, 'Propio técnico')).toEqual([`TECHNICIAN|${READ}`]);
    // SR6-01: plantillas asignadas a otra categoría.
    expect(await suspensions(active, 'Plantilla ACCOUNTANT')).toEqual(
      [`SALES|${PRICING}`, `SALES|${TAX_MANAGE}`, `SALES|${TAX_READ}`].sort(),
    );
    expect(await suspensions(active, 'Plantilla SALES')).toEqual(
      sorted(expected('Plantilla SALES', 'NOC')),
    );
    expect(await suspensions(active, 'Plantilla SALES')).toContain(`NOC|${PRICES}`);
    expect(await suspensions(active, 'Plantilla ADMIN')).toEqual(
      sorted(expected('Plantilla ADMIN', 'SUPPORT')),
    );
    expect(await suspensions(active, 'Plantilla ADMIN')).toContain(`SUPPORT|${MANAGE}`);
    // Dentro del techo, ninguna: ACCOUNTANT, AUDITOR, soporte propio y ADMIN.
    for (const name of [
      'Propio contable con manage',
      'Propio contable lector',
      'Propio auditor',
      'Propio soporte',
      'Plantilla AUDITOR',
      'Propio solo ADMIN',
    ]) {
      expect({ name, suspended: await suspensions(active, name) }).toEqual({ name, suspended: [] });
    }
  });

  it('up deja el respaldo fila a fila de lo que quita y de lo que añade', async () => {
    const active = requireRunner(runner);
    const backup = async (name: string, change: string): Promise<string[]> =>
      (
        (await active.query(
          `SELECT b.permission_key
             FROM access_commercial_keys_backup_234 b JOIN access_profiles p ON p.id = b.profile_id
            WHERE b.change = $2 AND p.name = $1 ORDER BY b.permission_key`,
          [name, change],
        )) as Array<{ permission_key: string }>
      ).map((row) => row.permission_key);
    expect(await backup('Propio contable con manage', 'REMOVED')).toEqual([MANAGE]);
    expect(await backup('Propio contable con manage', 'ADDED')).toEqual([PRICING]);
    expect(await backup('Propio sin categoría', 'REMOVED')).toEqual([MANAGE]);
    expect(await backup('Propio sin categoría', 'ADDED')).toEqual([]);
    expect(await backup('Plantilla ACCOUNTANT', 'REMOVED')).toEqual([MANAGE]);
  });

  it('down se niega si un administrador escribió una clave nueva en un rol de empresa', async () => {
    const active = requireRunner(runner);
    await active.query('SAVEPOINT admin_written');
    await active.query(
      `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
       SELECT tenant_id, id, 'taxation.simulate' FROM access_profiles WHERE name = 'Propio soporte'`,
    );
    await expect(migration.down(active)).rejects.toThrow(/IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN/u);
    await active.query('ROLLBACK TO SAVEPOINT admin_written');
  });

  it('down restaura fila a fila los perfiles y el catálogo, y se puede reaplicar', async () => {
    const active = requireRunner(runner);
    await migration.down(active);

    expect(await permissionRows(active)).toEqual(rowsBefore);
    expect(await catalogState(active)).toEqual(catalogBefore);
    const restored = await keysByProfile(active);
    expect(restored['Propio contable con manage']).toEqual([MANAGE]);
    expect(
      await active.query(`SELECT count(*)::int AS n FROM access_permission_suspensions`),
    ).toEqual([{ n: 0 }]);
    expect(
      await active.query(`SELECT to_regclass('access_commercial_keys_backup_234') AS backup`),
    ).toEqual([{ backup: null }]);

    await migration.up(active);
    const after = await keysByProfile(active);
    for (const [name, keys] of Object.entries(EXPECTED_PROFILES)) {
      expect({ name, keys: after[name] }).toEqual({ name, keys });
    }
  });
});
