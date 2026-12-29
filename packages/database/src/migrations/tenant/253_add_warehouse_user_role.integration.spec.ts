import { randomUUID } from 'node:crypto';

import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import { NarrowUsersRoleToTenantDomain0850000000000 } from './085_narrow_users_role_to_tenant_domain';
import { AddWarehouseUserRole2530000000253 } from './253_add_warehouse_user_role';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_warehouse_253_');
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 253: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

const TEMPLATE_KEYS = [
  'commercial.catalog.read',
  'inventory.costs.read',
  'inventory.purchasing.manage',
  'inventory.purchasing.read',
  'inventory.stock.manage',
  'inventory.stock.read',
  'users.read',
];

/** Migración 253: categoría «Compras y almacén» y su plantilla estándar. */
describeWithDb('Migración 253 — categoría WAREHOUSE', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new AddWarehouseUserRole2530000000253();
  const tenantId = randomUUID();
  const ownProfileId = randomUUID();

  function qr(): QueryRunner {
    if (!runner) throw new Error('QueryRunner de integración no inicializado.');
    return runner;
  }

  const inTransaction = async (operation: () => Promise<void>) => {
    await qr().startTransaction();
    try {
      await operation();
      await qr().commitTransaction();
    } catch (error) {
      await qr().rollbackTransaction();
      throw error;
    }
  };
  const addUser = (role: string, deleted = false) =>
    qr().query(
      `INSERT INTO users (tenant_id, role, deleted_at) VALUES ($1, $2, CASE WHEN $3::boolean THEN now() END)`,
      [tenantId, role, deleted],
    );
  const templates = async () =>
    (await qr().query(
      `SELECT p.id, p.name, p.description, p.base_role_constraint AS role, p.purpose,
              p.is_system, p.is_active,
              array_agg(a.permission_key ORDER BY a.permission_key) AS keys
         FROM access_profiles p LEFT JOIN access_profile_permissions a ON a.profile_id = p.id
        WHERE p.standard_template_role = 'WAREHOUSE'
        GROUP BY p.id`,
    )) as Array<Record<string, unknown>>;
  const ownProfile = async () =>
    (await qr().query(
      `SELECT name, is_system, standard_template_role,
              (SELECT count(*)::int FROM access_profile_permissions WHERE profile_id = p.id) AS keys
         FROM access_profiles p WHERE id = $1`,
      [ownProfileId],
    )) as Array<Record<string, unknown>>;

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
    await dataSource.query(`CREATE SCHEMA "${SCHEMA}"`);
    runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.query(`SET search_path TO "${SCHEMA}"`);
    await runner.query(`
      CREATE TABLE users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        role varchar(50) NOT NULL, deleted_at timestamptz)
    `);
    await runner.query(`
      CREATE TABLE access_permission_catalog (
        tenant_id uuid NOT NULL, permission_key varchar(120) NOT NULL)
    `);
    await runner.query(`
      CREATE TABLE access_profiles (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        name varchar(120) NOT NULL, description text, base_role_constraint varchar(30),
        standard_template_role varchar(30), purpose varchar(500), scope_site_id uuid,
        is_system boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true,
        deleted_at timestamptz)
    `);
    await runner.query(
      `CREATE UNIQUE INDEX uq_access_profiles_tenant_name ON access_profiles (tenant_id, name)
        WHERE deleted_at IS NULL`,
    );
    await runner.query(
      `CREATE UNIQUE INDEX uq_access_profiles_tenant_standard_template
         ON access_profiles (tenant_id, standard_template_role)
        WHERE standard_template_role IS NOT NULL AND deleted_at IS NULL`,
    );
    await runner.query(`
      CREATE TABLE access_profile_permissions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        profile_id uuid NOT NULL, permission_key varchar(120) NOT NULL,
        UNIQUE (tenant_id, profile_id, permission_key))
    `);
    await runner.query(`
      CREATE TABLE user_access_profiles (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        user_id uuid NOT NULL, profile_id uuid NOT NULL, is_active boolean NOT NULL DEFAULT true)
    `);
    await runner.query(
      `INSERT INTO access_permission_catalog (tenant_id, permission_key) VALUES ($1, 'users.read')`,
      [tenantId],
    );
    // Rol propio con el nombre visible de la categoría: no se toca ni se adopta.
    await runner.query(
      `INSERT INTO access_profiles (id, tenant_id, name, is_system) VALUES ($1, $2, 'Compras y almacén', false)`,
      [ownProfileId, tenantId],
    );
    await runner.query(
      `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
       VALUES ($1, $2, 'inventory.stock.adjust')`,
      [tenantId, ownProfileId],
    );
    await new NarrowUsersRoleToTenantDomain0850000000000().up(runner);
  });

  afterAll(async () => {
    try {
      if (runner && !runner.isReleased) {
        await runner.query('RESET search_path');
        await runner.release();
      }
    } finally {
      if (dataSource?.isInitialized) {
        await dataSource.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
        await dataSource.destroy();
      }
    }
  });

  it('up falla con un mensaje claro si un rol propio ya usa el nombre de la plantilla', async () => {
    const name = 'Acceso estándar Compras y almacén';
    await qr().query(
      `INSERT INTO access_profiles (tenant_id, name, is_system) VALUES ($1, $2, false)`,
      [tenantId, name],
    );

    await expect(inTransaction(() => migration.up(qr()))).rejects.toThrow(
      `ya existe un rol llamado «${name}»`,
    );
    expect(await templates()).toEqual([]);
    await expect(addUser('WAREHOUSE')).rejects.toThrow('chk_users_role_tenant_domain');
    expect(
      await qr().query(
        'SELECT is_system, standard_template_role FROM access_profiles WHERE name = $1',
        [name],
      ),
    ).toEqual([{ is_system: false, standard_template_role: null }]);
    await qr().query('DELETE FROM access_profiles WHERE name = $1', [name]);
  });

  it('up amplía el dominio y siembra la plantilla por clave, también reaplicado', async () => {
    await expect(addUser('WAREHOUSE')).rejects.toThrow('chk_users_role_tenant_domain');

    await inTransaction(() => migration.up(qr()));
    await inTransaction(() => migration.up(qr()));

    await expect(addUser('ADMIN')).resolves.toBeDefined();
    await expect(addUser('WAREHOUSE', true)).resolves.toBeDefined();
    await expect(addUser('OTRO')).rejects.toThrow('chk_users_role_tenant_domain');
    expect(await templates()).toEqual([
      expect.objectContaining({
        name: 'Acceso estándar Compras y almacén',
        description: 'Para registrar productos, bodegas, existencias, proveedores y compras.',
        role: 'WAREHOUSE',
        is_system: true,
        is_active: true,
        keys: TEMPLATE_KEYS,
      }),
    ]);
    expect(await ownProfile()).toEqual([
      { name: 'Compras y almacén', is_system: false, standard_template_role: null, keys: 1 },
    ]);
  });

  it('down aborta con un usuario WAREHOUSE borrado lógicamente y no cambia nada', async () => {
    await expect(inTransaction(() => migration.down(qr()))).rejects.toThrow(/253: 1 usuario/u);
    expect(await templates()).toHaveLength(1);
    await expect(addUser('WAREHOUSE')).resolves.toBeDefined();
  });

  it('down se niega si la plantilla está asignada a alguien de otra categoría', async () => {
    await qr().query(`DELETE FROM users WHERE role = 'WAREHOUSE'`);
    const [template] = await templates();
    await qr().query(
      `INSERT INTO user_access_profiles (tenant_id, user_id, profile_id) VALUES ($1, $2, $3)`,
      [tenantId, randomUUID(), template!['id']],
    );
    await expect(inTransaction(() => migration.down(qr()))).rejects.toThrow(
      'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN',
    );
    await qr().query('UPDATE user_access_profiles SET is_active = false');
  });

  it('down limpio retira la plantilla y restaura el dominio; up es reaplicable', async () => {
    await inTransaction(() => migration.down(qr()));

    expect(await templates()).toEqual([]);
    expect(await ownProfile()).toEqual([
      expect.objectContaining({ name: 'Compras y almacén', keys: 1 }),
    ]);
    await expect(addUser('WAREHOUSE')).rejects.toThrow('chk_users_role_tenant_domain');

    await inTransaction(() => migration.up(qr()));
    expect(await templates()).toHaveLength(1);
  });
});
