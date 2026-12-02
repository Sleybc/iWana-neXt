import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import { AccessPersonalDataPurpose2250000000225 } from './225_access_personal_data_purpose';
import { AccessAdminOnlyPermissions2260000000226 } from './226_access_admin_only_permissions';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_admin_only_226_');
const TENANT_ID = randomUUID();
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 225/226: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

const ADMIN_ONLY_KEYS = [
  'access.assignments.manage',
  'access.profiles.manage',
  'migration.import.manage',
  'organization.assignments.manage',
  'users.manage',
];
const CATALOG_KEYS = [...ADMIN_ONLY_KEYS, 'crm.subscribers.read', 'settings.read'];

/** Perfil → claves antes de la migración. «Rol propio» es un rol de empresa con claves de gobierno. */
const PROFILES: Array<{ name: string; role: string; isSystem: boolean; keys: string[] }> = [
  {
    name: 'Administrador general',
    role: 'ADMIN',
    isSystem: true,
    keys: ['access.profiles.manage', 'users.manage', 'settings.read'],
  },
  { name: 'Acceso estándar Técnico', role: 'TECHNICIAN', isSystem: true, keys: ['settings.read'] },
  {
    name: 'Rol propio',
    role: 'SUPPORT',
    isSystem: false,
    keys: ['access.assignments.manage', 'crm.subscribers.read'],
  },
];

function requireRunner(runner: QueryRunner | undefined): QueryRunner {
  if (!runner) throw new Error('QueryRunner de integración no inicializado.');
  return runner;
}

describeWithDb('Migraciones 225 y 226 — finalidad y claves ADMIN_ONLY en PostgreSQL real', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const purposes = new AccessPersonalDataPurpose2250000000225();
  const adminOnly = new AccessAdminOnlyPermissions2260000000226();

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
    // Mismas columnas y CHECK que la migración 037.
    await runner.query(`
      CREATE TABLE access_permission_catalog (
        id uuid NOT NULL DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        permission_key varchar(120) NOT NULL, module_key varchar(60) NOT NULL,
        action varchar(60) NOT NULL, description varchar(240) NOT NULL,
        catalog_version varchar(40) NOT NULL, availability varchar(20) NOT NULL,
        is_system boolean NOT NULL DEFAULT true, is_active boolean NOT NULL DEFAULT true,
        CONSTRAINT pk_access_permission_catalog PRIMARY KEY (id),
        CONSTRAINT ck_access_permission_catalog_availability
          CHECK (availability IN ('ASSIGNABLE', 'RESERVED')),
        UNIQUE (tenant_id, permission_key)
      )
    `);
    await runner.query(`
      CREATE TABLE access_profiles (
        id uuid NOT NULL DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        name varchar(120) NOT NULL, description text, base_role_constraint varchar(30),
        scope_site_id uuid, is_system boolean NOT NULL DEFAULT false,
        is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz,
        PRIMARY KEY (id)
      )
    `);
    await runner.query(`
      CREATE TABLE access_profile_permissions (
        id uuid NOT NULL DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        profile_id uuid NOT NULL, permission_key varchar(120) NOT NULL,
        PRIMARY KEY (id), UNIQUE (tenant_id, profile_id, permission_key)
      )
    `);
    await runner.query(
      `INSERT INTO access_permission_catalog
         (tenant_id, permission_key, module_key, action, description, catalog_version, availability)
       SELECT $1, key, split_part(key, '.', 1), 'manage', 'Permiso de prueba', 'MOD00_ACCESS_V2', 'ASSIGNABLE'
         FROM unnest($2::text[]) AS key`,
      [TENANT_ID, CATALOG_KEYS],
    );
    for (const profile of PROFILES) {
      await runner.query(
        `WITH created AS (
           INSERT INTO access_profiles (tenant_id, name, base_role_constraint, is_system)
           VALUES ($1, $2, $3, $4) RETURNING id
         )
         INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
         SELECT $1, created.id, key FROM created, unnest($5::text[]) AS key`,
        [TENANT_ID, profile.name, profile.role, profile.isSystem, profile.keys],
      );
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

  async function profileRows(active: QueryRunner): Promise<string[]> {
    const rows = (await active.query(
      `SELECT app.id, p.name, app.permission_key
         FROM access_profile_permissions app JOIN access_profiles p ON p.id = app.profile_id
        ORDER BY p.name, app.permission_key`,
    )) as Array<{ id: string; name: string; permission_key: string }>;
    return rows.map((row) => `${row.id}|${row.name}|${row.permission_key}`);
  }

  async function availabilityByKey(active: QueryRunner): Promise<Record<string, string>> {
    const rows = (await active.query(
      `SELECT permission_key, availability FROM access_permission_catalog`,
    )) as Array<{ permission_key: string; availability: string }>;
    return Object.fromEntries(rows.map((row) => [row.permission_key, row.availability]));
  }

  /** Ejecuta una sentencia que debe fallar sin abortar la transacción de la prueba. */
  async function expectRejected(active: QueryRunner, sql: string, params: unknown[] = []) {
    await active.query('SAVEPOINT expect_rejected');
    await expect(active.query(sql, params)).rejects.toThrow();
    await active.query('ROLLBACK TO SAVEPOINT expect_rejected');
  }

  it('up marca datos personales, siembra finalidades y quita las claves de gobierno de todos los perfiles', async () => {
    const active = requireRunner(runner);
    const before = await profileRows(active);

    await purposes.up(active);
    await adminOnly.up(active);

    const availability = await availabilityByKey(active);
    for (const key of ADMIN_ONLY_KEYS) expect(availability[key]).toBe('ADMIN_ONLY');
    expect(availability['crm.subscribers.read']).toBe('ASSIGNABLE');

    const marked = (await active.query(
      `SELECT permission_key FROM access_permission_catalog
        WHERE personal_data AND purpose IS NOT NULL ORDER BY permission_key`,
    )) as Array<{ permission_key: string }>;
    expect(marked.map((row) => row.permission_key)).toEqual([
      'crm.subscribers.read',
      'migration.import.manage',
      'users.manage',
    ]);

    const templates = (await active.query(
      `SELECT name, purpose IS NOT NULL AS has_purpose FROM access_profiles ORDER BY name`,
    )) as Array<{ name: string; has_purpose: boolean }>;
    expect(templates).toEqual([
      { name: 'Acceso estándar Técnico', has_purpose: true },
      { name: 'Administrador general', has_purpose: true },
      { name: 'Rol propio', has_purpose: false },
    ]);

    const after = await profileRows(active);
    expect(after.some((row) => ADMIN_ONLY_KEYS.includes(row.split('|')[2] ?? ''))).toBe(false);
    expect(after.map((row) => row.split('|').slice(1).join('|'))).toEqual([
      'Acceso estándar Técnico|settings.read',
      'Administrador general|settings.read',
      'Rol propio|crm.subscribers.read',
    ]);
    const backup = (await active.query(
      `SELECT count(*)::int AS total FROM access_admin_only_backup_226`,
    )) as Array<{ total: number }>;
    expect(backup[0]?.total).toBe(before.length - after.length);
    expect(backup[0]?.total).toBe(3);
  });

  it('los CHECK admiten ADMIN_ONLY y exigen finalidad de 20 a 500 caracteres', async () => {
    const active = requireRunner(runner);
    await expectRejected(
      active,
      `UPDATE access_profiles SET purpose = 'muy corta' WHERE name = 'Rol propio'`,
    );
    await expectRejected(
      active,
      `UPDATE access_permission_catalog SET purpose = NULL WHERE permission_key = 'users.manage'`,
    );
    await expectRejected(
      active,
      `UPDATE access_permission_catalog SET availability = 'OTRA' WHERE permission_key = 'settings.read'`,
    );
    await active.query(`UPDATE access_profiles SET purpose = $1 WHERE name = 'Rol propio'`, [
      'Atender a los clientes asignados en soporte',
    ]);
  });

  it('down de la 225 se niega a borrar una finalidad escrita por un administrador', async () => {
    const active = requireRunner(runner);
    await adminOnly.down(active);
    await active.query('SAVEPOINT guarded_down');
    await expect(purposes.down(active)).rejects.toThrow(/IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN/u);
    await active.query('ROLLBACK TO SAVEPOINT guarded_down');
    await adminOnly.up(active);
  });

  it('down restaura fila a fila los perfiles y el catálogo, y se puede reaplicar', async () => {
    const active = requireRunner(runner);
    await active.query(`UPDATE access_profiles SET purpose = NULL WHERE is_system = false`);
    const removed = (await active.query(
      `SELECT id, profile_id, permission_key FROM access_admin_only_backup_226 ORDER BY id`,
    )) as unknown[];

    await adminOnly.down(active);
    await purposes.down(active);

    const restored = (await active.query(
      `SELECT id, profile_id, permission_key FROM access_profile_permissions
        WHERE permission_key = ANY($1::text[]) ORDER BY id`,
      [ADMIN_ONLY_KEYS],
    )) as unknown[];
    expect(restored).toEqual(removed);
    const availability = await availabilityByKey(active);
    for (const key of CATALOG_KEYS) expect(availability[key]).toBe('ASSIGNABLE');
    const columns = (await active.query(
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = current_schema() AND column_name IN ('purpose', 'personal_data')`,
    )) as unknown[];
    expect(columns).toEqual([]);
    expect(
      await active.query(`SELECT to_regclass('access_admin_only_backup_226') AS backup`),
    ).toEqual([{ backup: null }]);
    await expectRejected(
      active,
      `UPDATE access_permission_catalog SET availability = 'ADMIN_ONLY' WHERE permission_key = 'users.manage'`,
    );

    await purposes.up(active);
    await adminOnly.up(active);
    expect((await availabilityByKey(active))['users.manage']).toBe('ADMIN_ONLY');
  });
});
