import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import {
  ACCESS_OLA3_231_CATALOG,
  AccessInventoryBillingOrgKeys2310000000231,
} from './231_access_inventory_billing_org_keys';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_ola3_keys_231_');
const TENANT_ID = randomUUID();
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 231: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

const SITES = 'organization.sites.read';
const INVOICES = 'billing.invoices.read';
const PAYMENTS = 'billing.payments.read';
const MANAGE = 'inventory.stock.manage';
const ADJUST = 'inventory.stock.adjust';
const DASHBOARD = 'billing.dashboard.read';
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

const template = (role: string, keys: string[]): ProfileSeed => ({
  name: `Plantilla ${role}`,
  base: role,
  template: role,
  isSystem: true,
  keys,
  assignees: [],
});

const PROFILES: ProfileSeed[] = [
  template('ADMIN', [SITES, MANAGE, INVOICES, PAYMENTS, OTHER]),
  template('NOC', [SITES, MANAGE, OTHER]),
  template('SUPPORT', [SITES, INVOICES, PAYMENTS, OTHER]),
  template('SALES', [SITES, INVOICES, PAYMENTS, OTHER]),
  template('TECHNICIAN', [SITES, OTHER]),
  template('ACCOUNTANT', [SITES, INVOICES, PAYMENTS, OTHER]),
  template('HR', [SITES, OTHER]),
  template('CONTRACTOR', [SITES, OTHER]),
  template('AUDITOR', [SITES, INVOICES, PAYMENTS, OTHER]),
  // Perfil de sistema que no es plantilla: sin asignados se usa su categoría.
  {
    name: 'Sistema auditoría',
    base: 'AUDITOR',
    template: null,
    isSystem: true,
    keys: [SITES, INVOICES, PAYMENTS],
    assignees: [],
  },
  {
    name: 'Propio contable',
    base: 'ACCOUNTANT',
    template: null,
    isSystem: false,
    keys: [SITES, INVOICES, PAYMENTS],
    assignees: ['ACCOUNTANT'],
  },
  {
    name: 'Propio comercial solo facturas',
    base: 'SALES',
    template: null,
    isSystem: false,
    keys: [INVOICES],
    assignees: ['SALES'],
  },
  {
    name: 'Propio soporte',
    base: 'SUPPORT',
    template: null,
    isSystem: false,
    keys: [SITES, INVOICES, PAYMENTS],
    assignees: ['SUPPORT'],
  },
  {
    name: 'Propio técnico',
    base: null,
    template: null,
    isSystem: false,
    keys: [SITES, INVOICES, PAYMENTS],
    assignees: ['TECHNICIAN'],
  },
  {
    name: 'Propio RRHH',
    base: null,
    template: null,
    isSystem: false,
    keys: [SITES],
    assignees: ['HR'],
  },
  // Intersección: una categoría fuera de {NOC, SUPPORT, ACCOUNTANT, HR} quita `sites.read`; ADMIN no cuenta.
  {
    name: 'Propio mixto sedes',
    base: null,
    template: null,
    isSystem: false,
    keys: [SITES],
    assignees: ['NOC', 'SALES', 'ADMIN'],
  },
  // Intersección {SALES, ACCOUNTANT}: ambas lo admitían.
  {
    name: 'Propio comercial y contable',
    base: null,
    template: null,
    isSystem: false,
    keys: [INVOICES, PAYMENTS],
    assignees: ['SALES', 'ACCOUNTANT', 'ADMIN'],
  },
  {
    name: 'Propio contratista',
    base: 'CONTRACTOR',
    template: null,
    isSystem: false,
    keys: [SITES],
    assignees: [],
  },
  // Sin categoría (sin asignados y base nula o ADMIN): D-4 quita `sites.read` con respaldo; D-3 no concede.
  {
    name: 'Propio sin categoría',
    base: null,
    template: null,
    isSystem: false,
    keys: [SITES, INVOICES, PAYMENTS],
    assignees: [],
  },
  {
    name: 'Propio solo ADMIN',
    base: 'ADMIN',
    template: null,
    isSystem: false,
    keys: [SITES, INVOICES, PAYMENTS],
    assignees: ['ADMIN'],
  },
];

const sorted = (keys: Iterable<string>): string[] => [...keys].sort();

/** Lo esperado tras la 231 para cada perfil. */
const EXPECTED: Record<string, string[]> = {
  'Plantilla ADMIN': sorted([SITES, MANAGE, INVOICES, PAYMENTS, OTHER, ADJUST, DASHBOARD]),
  'Plantilla NOC': sorted([SITES, MANAGE, OTHER]),
  'Plantilla SUPPORT': sorted([SITES, INVOICES, PAYMENTS, OTHER]),
  'Plantilla SALES': sorted([INVOICES, PAYMENTS, OTHER, DASHBOARD]),
  'Plantilla TECHNICIAN': [OTHER],
  'Plantilla ACCOUNTANT': sorted([SITES, INVOICES, PAYMENTS, OTHER, DASHBOARD]),
  'Plantilla HR': sorted([SITES, OTHER]),
  'Plantilla CONTRACTOR': [OTHER],
  'Plantilla AUDITOR': sorted([INVOICES, PAYMENTS, OTHER]),
  'Sistema auditoría': sorted([INVOICES, PAYMENTS]),
  'Propio contable': sorted([SITES, INVOICES, PAYMENTS, DASHBOARD]),
  'Propio comercial solo facturas': [INVOICES],
  'Propio soporte': sorted([SITES, INVOICES, PAYMENTS]),
  'Propio técnico': sorted([INVOICES, PAYMENTS]),
  'Propio RRHH': [SITES],
  'Propio mixto sedes': [],
  'Propio comercial y contable': sorted([INVOICES, PAYMENTS, DASHBOARD]),
  'Propio contratista': [],
  'Propio sin categoría': sorted([INVOICES, PAYMENTS]),
  'Propio solo ADMIN': sorted([INVOICES, PAYMENTS]),
};

function requireRunner(runner: QueryRunner | undefined): QueryRunner {
  if (!runner) throw new Error('QueryRunner de integración no inicializado.');
  return runner;
}

describeWithDb('Migración 231 — claves de inventario, facturación y organización', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new AccessInventoryBillingOrgKeys2310000000231();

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
    // Columnas de las migraciones 037, 225 y 227 que la 231 toca.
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
    // Tabla de la 230: la 231 suspende las claves con techo (D7.4).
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
    await runner.query(
      `INSERT INTO access_permission_catalog
         (tenant_id, permission_key, module_key, action, description, catalog_version, availability)
       SELECT $1, key, split_part(key, '.', 1), 'read', 'Clave de prueba', 'MOD00_ACCESS_V2',
              'ASSIGNABLE'
         FROM unnest($2::text[]) AS key`,
      [TENANT_ID, [SITES, INVOICES, PAYMENTS, MANAGE, OTHER]],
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

  it('up traduce plantillas, perfiles de sistema y propios con la intersección de categorías (SR-01)', async () => {
    const active = requireRunner(runner);
    rowsBefore = await permissionRows(active);
    catalogBefore = await catalogState(active);

    await migration.up(active);

    expect(await keysByProfile(active)).toEqual(EXPECTED);
  });

  it('up concede dashboard.read a un perfil propio de ACCOUNTANT y se lo niega a uno de SUPPORT', async () => {
    const active = requireRunner(runner);
    const keys = await keysByProfile(active);
    expect(keys['Propio contable']).toContain(DASHBOARD);
    expect(keys['Propio soporte']).not.toContain(DASHBOARD);
    expect(keys['Propio comercial solo facturas']).not.toContain(DASHBOARD);
  });

  it('up quita sites.read de un perfil propio de TECHNICIAN y deja el respaldo fila a fila', async () => {
    const active = requireRunner(runner);
    const removed = (await active.query(
      `SELECT p.name, b.permission_key
         FROM access_ola3_keys_backup_231 b JOIN access_profiles p ON p.id = b.profile_id
        WHERE b.change = 'REMOVED' ORDER BY p.name`,
    )) as Array<{ name: string; permission_key: string }>;
    expect(removed.map((row) => row.name).sort()).toEqual(
      [
        'Plantilla AUDITOR',
        'Plantilla CONTRACTOR',
        'Plantilla SALES',
        'Plantilla TECHNICIAN',
        'Propio contratista',
        'Propio mixto sedes',
        'Propio sin categoría',
        'Propio solo ADMIN',
        'Propio técnico',
        'Sistema auditoría',
      ].sort(),
    );
    expect(removed.every((row) => row.permission_key === SITES)).toBe(true);
  });

  it('up da de alta el catálogo de las dos claves sin dato personal', async () => {
    const active = requireRunner(runner);
    const rows = (await active.query(
      `SELECT permission_key, module_key, action, description, availability, personal_data, purpose
         FROM access_permission_catalog WHERE permission_key = ANY($1::text[])`,
      [[ADJUST, DASHBOARD]],
    )) as Array<{
      permission_key: string;
      module_key: string;
      action: string;
      description: string;
      availability: string;
      personal_data: boolean;
      purpose: string | null;
    }>;
    expect(rows).toHaveLength(ACCESS_OLA3_231_CATALOG.length);
    for (const [key, moduleKey, action, description] of ACCESS_OLA3_231_CATALOG) {
      expect(rows.find((row) => row.permission_key === key)).toEqual({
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

  it('down se niega si un administrador escribió una clave nueva en un rol de empresa', async () => {
    const active = requireRunner(runner);
    await active.query('SAVEPOINT admin_written');
    await active.query(
      `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
       SELECT tenant_id, id, '${ADJUST}' FROM access_profiles WHERE name = 'Propio soporte'`,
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
      await active.query(`SELECT to_regclass('access_ola3_keys_backup_231') AS backup`),
    ).toEqual([{ backup: null }]);

    await migration.up(active);
    expect(await keysByProfile(active)).toEqual(EXPECTED);
  });
});
