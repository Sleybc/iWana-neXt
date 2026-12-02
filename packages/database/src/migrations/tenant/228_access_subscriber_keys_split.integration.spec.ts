import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import {
  AccessSubscriberKeysSplit2280000000228,
  CRM_SUBSCRIBERS_228_CATALOG,
  CRM_SUBSCRIBERS_228_TEMPLATE_KEYS,
} from './228_access_subscriber_keys_split';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_subscriber_keys_228_');
const TENANT_ID = randomUUID();
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 228: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

const READ = 'crm.subscribers.read';
const MANAGE = 'crm.subscribers.manage';
const DOCUMENT = 'crm.subscribers.document.read';
const OTHER = 'settings.read';
const NEW_KEYS = CRM_SUBSCRIBERS_228_CATALOG.map(([key]) => key);

interface ProfileSeed {
  name: string;
  base: string | null;
  template: string | null;
  isSystem: boolean;
  keys: string[];
  /** Categorías de los usuarios asignados. */
  assignees: string[];
}

const PROFILES: ProfileSeed[] = [
  ...[
    ['ADMIN', [READ, MANAGE, DOCUMENT, OTHER]],
    ['NOC', [READ, OTHER]],
    ['SUPPORT', [READ, MANAGE, DOCUMENT]],
    ['SALES', [READ, MANAGE, DOCUMENT]],
    ['TECHNICIAN', [READ]],
    ['ACCOUNTANT', [READ, MANAGE, DOCUMENT]],
    ['HR', [OTHER]],
    ['CONTRACTOR', [OTHER]],
    ['AUDITOR', [READ]],
  ].map(([role, keys]) => ({
    name: `Plantilla ${role as string}`,
    base: role as string,
    template: role as string,
    isSystem: true,
    keys: keys as string[],
    assignees: [],
  })),
  // Perfil de sistema que no es plantilla (como los de las migraciones 147, 151 y 162).
  {
    name: 'Sistema auditoría',
    base: 'AUDITOR',
    template: null,
    isSystem: true,
    keys: [READ],
    assignees: [],
  },
  {
    name: 'Propio soporte',
    base: 'SUPPORT',
    template: null,
    isSystem: false,
    keys: [READ, MANAGE, OTHER],
    assignees: ['SUPPORT'],
  },
  {
    name: 'Propio contable',
    base: 'ACCOUNTANT',
    template: null,
    isSystem: false,
    keys: [READ, MANAGE],
    assignees: [],
  },
  {
    name: 'Propio RRHH',
    base: null,
    template: null,
    isSystem: false,
    keys: [READ],
    assignees: ['HR'],
  },
  {
    name: 'Propio contratista',
    base: 'CONTRACTOR',
    template: null,
    isSystem: false,
    keys: [READ],
    assignees: ['CONTRACTOR'],
  },
  {
    name: 'Propio técnico',
    base: 'TECHNICIAN',
    template: null,
    isSystem: false,
    keys: [READ],
    assignees: [],
  },
  {
    name: 'Propio mixto',
    base: null,
    template: null,
    isSystem: false,
    keys: [READ, MANAGE],
    assignees: ['SUPPORT', 'TECHNICIAN', 'ADMIN'],
  },
  {
    name: 'Propio solo ADMIN',
    base: 'ADMIN',
    template: null,
    isSystem: false,
    keys: [READ, MANAGE],
    assignees: ['ADMIN'],
  },
  {
    name: 'Propio sin categoría',
    base: null,
    template: null,
    isSystem: false,
    keys: [READ],
    assignees: [],
  },
];

const sorted = (keys: Iterable<string>): string[] => [...keys].sort();

/** Lo esperado tras la 228 para cada perfil. */
const EXPECTED: Record<string, string[]> = {
  'Plantilla ADMIN': sorted([...NEW_KEYS, DOCUMENT, OTHER]),
  'Plantilla NOC': sorted([...CRM_SUBSCRIBERS_228_TEMPLATE_KEYS['NOC']!, OTHER]),
  'Plantilla SUPPORT': sorted([...CRM_SUBSCRIBERS_228_TEMPLATE_KEYS['SUPPORT']!, DOCUMENT]),
  'Plantilla SALES': sorted([...CRM_SUBSCRIBERS_228_TEMPLATE_KEYS['SALES']!, DOCUMENT]),
  'Plantilla TECHNICIAN': sorted(CRM_SUBSCRIBERS_228_TEMPLATE_KEYS['TECHNICIAN']!),
  'Plantilla ACCOUNTANT': sorted([...CRM_SUBSCRIBERS_228_TEMPLATE_KEYS['ACCOUNTANT']!, DOCUMENT]),
  'Plantilla HR': [OTHER],
  'Plantilla CONTRACTOR': [OTHER],
  'Plantilla AUDITOR': sorted(CRM_SUBSCRIBERS_228_TEMPLATE_KEYS['AUDITOR']!),
  'Sistema auditoría': sorted([
    'crm.billing_cycles.read',
    'crm.subscribers.address.read',
    'crm.subscribers.contact.read',
    'crm.subscribers.documents.read',
    'crm.subscribers.lifecycle.read',
    'crm.subscribers.notes.read',
    'crm.subscribers.personal.read',
    READ,
    'crm.subscribers.tags.read',
  ]),
  // SUPPORT: lo mismo que su plantilla.
  'Propio soporte': sorted([...CRM_SUBSCRIBERS_228_TEMPLATE_KEYS['SUPPORT']!, OTHER]),
  // Sin asignados: por su categoría; da lo mismo que su plantilla.
  'Propio contable': sorted(CRM_SUBSCRIBERS_228_TEMPLATE_KEYS['ACCOUNTANT']!),
  // HR y CONTRACTOR: solo lo que su techo admite; `read_assigned` queda pendiente (D7.4).
  'Propio RRHH': ['crm.subscribers.notes.read', 'crm.subscribers.tags.read'],
  'Propio contratista': ['crm.subscribers.notes.read', 'crm.subscribers.tags.read'],
  // El técnico con rol de empresa conserva «todos».
  'Propio técnico': sorted([
    'crm.subscribers.address.read',
    'crm.subscribers.contact.read',
    'crm.subscribers.notes.read',
    'crm.subscribers.personal.read',
    READ,
    'crm.subscribers.tags.read',
  ]),
  // Intersección SUPPORT ∩ TECHNICIAN; ADMIN no cuenta.
  'Propio mixto': sorted([
    'crm.subscribers.address.read',
    'crm.subscribers.contact.read',
    'crm.subscribers.notes.read',
    'crm.subscribers.personal.read',
    READ,
    'crm.subscribers.tags.read',
  ]),
  'Propio solo ADMIN': [],
  'Propio sin categoría': [],
};

function requireRunner(runner: QueryRunner | undefined): QueryRunner {
  if (!runner) throw new Error('QueryRunner de integración no inicializado.');
  return runner;
}

describeWithDb('Migración 228 — división de las claves de suscriptores en PostgreSQL real', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new AccessSubscriberKeysSplit2280000000228();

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
    // Columnas de las migraciones 037, 225 y 227 que la 228 toca.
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
      CREATE TABLE user_access_profiles (
        id uuid NOT NULL DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        user_id uuid NOT NULL, profile_id uuid NOT NULL,
        is_active boolean NOT NULL DEFAULT true, PRIMARY KEY (id)
      )
    `);
    await runner.query(
      `INSERT INTO access_permission_catalog
         (tenant_id, permission_key, module_key, action, description, catalog_version,
          availability, personal_data, purpose)
       SELECT $1, key, split_part(key, '.', 1), 'read', 'Ver Suscriptores', 'MOD00_ACCESS_V2',
              'ASSIGNABLE', key LIKE 'crm.%', CASE WHEN key LIKE 'crm.%' THEN 'Finalidad de prueba' END
         FROM unnest($2::text[]) AS key`,
      [TENANT_ID, [READ, MANAGE, DOCUMENT, OTHER]],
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
    return Object.fromEntries(rows.map((row) => [row.name, row.keys]));
  }

  async function permissionRows(active: QueryRunner): Promise<string[]> {
    const rows = (await active.query(
      `SELECT id, profile_id, permission_key FROM access_profile_permissions ORDER BY id`,
    )) as Array<{ id: string; profile_id: string; permission_key: string }>;
    return rows.map((row) => `${row.id}|${row.profile_id}|${row.permission_key}`);
  }

  async function catalogState(active: QueryRunner): Promise<string[]> {
    const rows = (await active.query(
      `SELECT permission_key, description, is_active, personal_data
         FROM access_permission_catalog ORDER BY permission_key`,
    )) as Array<{
      permission_key: string;
      description: string;
      is_active: boolean;
      personal_data: boolean;
    }>;
    return rows.map(
      (row) => `${row.permission_key}|${row.description}|${row.is_active}|${row.personal_data}`,
    );
  }

  let rowsBefore: string[] = [];
  let catalogBefore: string[] = [];

  it('up traduce plantillas, perfiles de sistema y un perfil propio por categoría (SR-01)', async () => {
    const active = requireRunner(runner);
    rowsBefore = await permissionRows(active);
    catalogBefore = await catalogState(active);

    await migration.up(active);

    expect(await keysByProfile(active)).toEqual(EXPECTED);
    const remaining = (await active.query(
      `SELECT count(*)::int AS total FROM access_profile_permissions WHERE permission_key = $1`,
      [MANAGE],
    )) as Array<{ total: number }>;
    expect(remaining[0]?.total).toBe(0);
  });

  it('up da de alta el catálogo v1.1 con su finalidad y deja inactiva la clave antigua de escritura', async () => {
    const active = requireRunner(runner);
    const rows = (await active.query(
      `SELECT permission_key, description, is_active, personal_data, purpose
         FROM access_permission_catalog WHERE permission_key = ANY($1::text[])`,
      [[...NEW_KEYS, MANAGE]],
    )) as Array<{
      permission_key: string;
      description: string;
      is_active: boolean;
      personal_data: boolean;
      purpose: string | null;
    }>;
    const byKey = new Map(rows.map((row) => [row.permission_key, row]));
    expect(byKey.size).toBe(NEW_KEYS.length + 1);
    expect(byKey.get(MANAGE)?.is_active).toBe(false);
    expect(byKey.get(READ)?.description).toMatch(/^Ver la ficha de cualquier suscriptor\./u);
    for (const [key, , description, purpose] of CRM_SUBSCRIBERS_228_CATALOG) {
      expect(byKey.get(key)?.description).toBe(description);
      expect(byKey.get(key)?.personal_data).toBe(purpose !== null);
      expect(byKey.get(key)?.purpose).toBe(purpose);
    }
  });

  it('down se niega si un administrador escribió una clave nueva en un rol de empresa', async () => {
    const active = requireRunner(runner);
    await active.query('SAVEPOINT admin_written');
    await active.query(
      `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
       SELECT tenant_id, id, 'crm.subscribers.contact.list' FROM access_profiles
        WHERE name = 'Propio contable'`,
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
      await active.query(`SELECT to_regclass('access_subscriber_keys_backup_228') AS backup`),
    ).toEqual([{ backup: null }]);

    await migration.up(active);
    expect(await keysByProfile(active)).toEqual(EXPECTED);
  });
});
