import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import {
  ACCESS_OLA4_232_CATALOG,
  ACCESS_OLA4_232_REDEFINED_PREVIOUS,
  ACCESS_OLA4_232_TEMPLATE_ADDED,
  ACCESS_OLA4_232_TEMPLATE_REMOVED,
  AccessTasksAssuranceKeys2320000000232,
} from './232_access_tasks_assurance_keys';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_ola4_keys_232_');
const TENANT_ID = randomUUID();
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 232: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

const TASKS_READ = 'operations.tasks.read';
const TASKS_MANAGE = 'operations.tasks.manage';
const ORDERS_READ = 'operations.execution_orders.read';
const ORDERS_SUPERVISE = 'operations.execution_orders.supervise';
const TICKETS_READ = 'assurance.tickets.read';
const TICKETS_MANAGE = 'assurance.tickets.manage';
const OTHER = 'settings.read';
const OLD_KEYS = [
  TASKS_READ,
  TASKS_MANAGE,
  ORDERS_READ,
  ORDERS_SUPERVISE,
  TICKETS_READ,
  TICKETS_MANAGE,
];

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

const PROFILES: ProfileSeed[] = [
  template('ADMIN', [...OLD_KEYS, OTHER]),
  template('NOC', [...OLD_KEYS, OTHER]),
  template('SUPPORT', [...OLD_KEYS, OTHER]),
  template('SALES', [TASKS_READ, TASKS_MANAGE, OTHER]),
  template('TECHNICIAN', [TASKS_READ, TASKS_MANAGE, ORDERS_READ, TICKETS_READ, OTHER]),
  template('ACCOUNTANT', [OTHER]),
  template('HR', [OTHER]),
  template('CONTRACTOR', [TASKS_READ, ORDERS_READ, TICKETS_READ, OTHER]),
  template('AUDITOR', [TICKETS_READ, OTHER]),
  // Perfil de sistema que no es plantilla: sin asignados se usa su categoría.
  {
    name: 'Sistema NOC',
    base: 'NOC',
    template: null,
    isSystem: true,
    keys: [ORDERS_READ, ORDERS_SUPERVISE],
    assignees: [],
  },
  {
    name: 'Propio técnico',
    base: null,
    template: null,
    isSystem: false,
    keys: [TASKS_READ, TASKS_MANAGE, ORDERS_READ, TICKETS_READ, TICKETS_MANAGE],
    assignees: ['TECHNICIAN'],
  },
  // Unión (no intersección): NOC aporta las claves «todos» y TECHNICIAN las «asignadas». ADMIN no cuenta.
  {
    name: 'Propio mixto',
    base: null,
    template: null,
    isSystem: false,
    keys: [TASKS_READ, TICKETS_READ],
    assignees: ['NOC', 'TECHNICIAN', 'ADMIN'],
  },
  {
    name: 'Propio comercial',
    base: 'SALES',
    template: null,
    isSystem: false,
    keys: [TASKS_READ, TASKS_MANAGE],
    assignees: ['SALES'],
  },
  {
    name: 'Propio auditor',
    base: null,
    template: null,
    isSystem: false,
    keys: [TICKETS_READ, TICKETS_MANAGE],
    assignees: ['AUDITOR'],
  },
  {
    name: 'Propio soporte',
    base: 'SUPPORT',
    template: null,
    isSystem: false,
    keys: [ORDERS_SUPERVISE, ORDERS_READ],
    assignees: ['SUPPORT'],
  },
  // Sin categoría (sin asignados y base nula o ADMIN): no se concede nada y se quita la clave antigua.
  {
    name: 'Propio sin categoría',
    base: null,
    template: null,
    isSystem: false,
    keys: [TASKS_READ, TICKETS_MANAGE],
    assignees: [],
  },
  {
    name: 'Propio solo ADMIN',
    base: 'ADMIN',
    template: null,
    isSystem: false,
    keys: [TASKS_READ],
    assignees: ['ADMIN'],
  },
];

const sorted = (keys: Iterable<string>): string[] => [...keys].sort();

/** Lo esperado tras la 232 para cada plantilla: lo que tenía, menos lo que sale, más lo que entra. */
function expectedTemplate(role: string, before: string[]): string[] {
  const removed = new Set(ACCESS_OLA4_232_TEMPLATE_REMOVED[role] ?? []);
  return sorted([
    ...before.filter((key) => !removed.has(key)),
    ...(ACCESS_OLA4_232_TEMPLATE_ADDED[role] ?? []),
  ]);
}

/** Lo esperado tras la 232 para cada perfil que no es plantilla. */
const EXPECTED_PROFILES: Record<string, string[]> = {
  'Sistema NOC': sorted([
    ORDERS_READ,
    ORDERS_SUPERVISE,
    'operations.execution_orders.relay_health.read',
    'operations.execution_orders.reconcile',
  ]),
  'Propio técnico': sorted([
    'operations.tasks.read_assigned',
    'operations.tasks.transition_assigned',
    'operations.execution_orders.read_assigned',
    'assurance.tickets.read_assigned',
    'assurance.tickets.manage_assigned',
  ]),
  'Propio mixto': sorted([
    TASKS_READ,
    'operations.tasks.read_assigned',
    TICKETS_READ,
    'assurance.tickets.read_assigned',
    'assurance.tickets.internal_comments.read',
    'assurance.dashboard.read',
    'assurance.dashboard.series.read',
    'assurance.sla_policies.read',
  ]),
  'Propio comercial': sorted([
    'operations.tasks.read_own',
    'operations.tasks.create_crm_installation',
  ]),
  'Propio auditor': sorted([
    TICKETS_READ,
    'assurance.tickets.internal_comments.read',
    'assurance.dashboard.read',
    'assurance.sla_policies.read',
  ]),
  'Propio soporte': sorted([ORDERS_SUPERVISE, ORDERS_READ]),
  'Propio sin categoría': [],
  'Propio solo ADMIN': [],
};

function requireRunner(runner: QueryRunner | undefined): QueryRunner {
  if (!runner) throw new Error('QueryRunner de integración no inicializado.');
  return runner;
}

describeWithDb('Migración 232 — claves de tareas, órdenes de ejecución y soporte', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new AccessTasksAssuranceKeys2320000000232();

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
    // Columnas de las migraciones 037, 225 y 227 que la 232 toca.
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
    // Tabla de la 230: la 232 suspende las claves con techo (D7.4).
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
    // Las cinco claves que cambian de significado ya existen con su texto de antes.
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
        ACCESS_OLA4_232_REDEFINED_PREVIOUS.map(([key]) => key),
        ACCESS_OLA4_232_REDEFINED_PREVIOUS.map(([, description]) => description),
        ACCESS_OLA4_232_REDEFINED_PREVIOUS.map(([, , purpose]) => purpose),
        ACCESS_OLA4_232_REDEFINED_PREVIOUS.map(([, , , moduleKey]) => moduleKey),
        ACCESS_OLA4_232_REDEFINED_PREVIOUS.map(([, , , , action]) => action),
      ],
    );
    await runner.query(
      `INSERT INTO access_permission_catalog
         (tenant_id, permission_key, module_key, action, description, catalog_version, availability)
       VALUES ($1, $2, 'operations', 'supervise', 'Supervisar', 'MOD00_ACCESS_V2', 'ASSIGNABLE'),
              ($1, $3, 'settings', 'read', 'Clave de prueba', 'MOD00_ACCESS_V2', 'ASSIGNABLE')`,
      [TENANT_ID, ORDERS_SUPERVISE, OTHER],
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

  it('up deja a TECHNICIAN con la lectura asignada y sin las claves «todas», y a SALES con la propia', async () => {
    const active = requireRunner(runner);
    const keys = await keysByProfile(active);
    expect(keys['Plantilla TECHNICIAN']).toEqual(
      sorted([
        OTHER,
        'operations.execution_orders.read_assigned',
        'operations.tasks.read_assigned',
        'operations.tasks.transition_assigned',
        'assurance.tickets.read_assigned',
      ]),
    );
    expect(keys['Plantilla SALES']).toEqual(
      sorted([OTHER, 'operations.tasks.read_own', 'operations.tasks.create_crm_installation']),
    );
  });

  it('up da de alta el catálogo con la finalidad y actualiza las cinco claves redefinidas', async () => {
    const active = requireRunner(runner);
    const rows = (await active.query(
      `SELECT permission_key, module_key, action, description, availability, personal_data, purpose
         FROM access_permission_catalog WHERE permission_key = ANY($1::text[])`,
      [ACCESS_OLA4_232_CATALOG.map(([key]) => key)],
    )) as Array<{
      permission_key: string;
      module_key: string;
      action: string;
      description: string;
      availability: string;
      personal_data: boolean;
      purpose: string | null;
    }>;
    expect(rows).toHaveLength(ACCESS_OLA4_232_CATALOG.length);
    for (const [key, moduleKey, action, description, purpose] of ACCESS_OLA4_232_CATALOG) {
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

  it('up suspende por usuario las claves que su categoría no admitía y respeta ADMIN (SR4-01)', async () => {
    const active = requireRunner(runner);
    expect(await suspensions(active, 'Propio mixto')).toEqual(
      [
        // NOC no estaba en las lecturas de tickets asignados.
        'NOC|assurance.tickets.read_assigned',
        'NOC|operations.tasks.read_assigned',
        // TECHNICIAN no estaba en las lecturas «todas» ni en las de panel y comentarios internos.
        'TECHNICIAN|assurance.dashboard.read',
        'TECHNICIAN|assurance.dashboard.series.read',
        'TECHNICIAN|assurance.sla_policies.read',
        'TECHNICIAN|assurance.tickets.internal_comments.read',
        'TECHNICIAN|assurance.tickets.read',
        'TECHNICIAN|operations.tasks.read',
      ].sort(),
    );
    // SUPPORT admite `supervise` y la lectura de órdenes: su perfil no suspende nada.
    expect(await suspensions(active, 'Propio soporte')).toEqual([]);
    // `tickets.manage` ya no está en su perfil (la regla es de NOC y SUPPORT): nada que suspender.
    expect(await suspensions(active, 'Propio auditor')).toEqual([]);
  });

  it('up deja el respaldo fila a fila de lo que quita y de lo que añade', async () => {
    const active = requireRunner(runner);
    const removed = (await active.query(
      `SELECT p.name, b.permission_key
         FROM access_tasks_assurance_keys_backup_232 b JOIN access_profiles p ON p.id = b.profile_id
        WHERE b.change = 'REMOVED' AND p.name = 'Propio técnico' ORDER BY b.permission_key`,
    )) as Array<{ name: string; permission_key: string }>;
    expect(removed.map((row) => row.permission_key)).toEqual(
      sorted([TASKS_READ, TASKS_MANAGE, ORDERS_READ, TICKETS_READ, TICKETS_MANAGE]),
    );
  });

  it('down se niega si un administrador escribió una clave nueva en un rol de empresa', async () => {
    const active = requireRunner(runner);
    await active.query('SAVEPOINT admin_written');
    await active.query(
      `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
       SELECT tenant_id, id, 'assurance.sla_policies.manage' FROM access_profiles WHERE name = 'Propio soporte'`,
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
      await active.query(`SELECT to_regclass('access_tasks_assurance_keys_backup_232') AS backup`),
    ).toEqual([{ backup: null }]);

    await migration.up(active);
    const after = await keysByProfile(active);
    for (const [name, keys] of Object.entries(EXPECTED_PROFILES)) {
      expect({ name, keys: after[name] }).toEqual({ name, keys });
    }
  });
});
