import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import { SeedInventoryCostsPermission2490000000249 } from './249_seed_inventory_costs_permission';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_costs_249_');
const TENANT_ID = randomUUID();
const KEY = 'inventory.costs.read';
const SUSPENDED_USER_ID = randomUUID();
const GRANTED = ['Administrador general', 'Propio con compras', 'Soporte'];
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 249: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

/** Migración 249 (PRD MOD12, adenda 2026-12-25): la clave va a ADMIN y a quien ya ve compras. */
describeWithDb('Migración 249 — permiso para ver costos de inventario', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new SeedInventoryCostsPermission2490000000249();

  function qr(): QueryRunner {
    if (!runner) throw new Error('QueryRunner de integración no inicializado.');
    return runner;
  }

  async function grantedTemplates(): Promise<string[]> {
    const rows = (await qr().query(
      `SELECT p.name FROM access_profile_permissions pp
         JOIN access_profiles p ON p.id = pp.profile_id
        WHERE pp.permission_key = $1 ORDER BY p.name`,
      [KEY],
    )) as Array<{ name: string }>;
    return rows.map((row) => row.name);
  }

  async function suspendedUsers(): Promise<string[]> {
    const rows = (await qr().query(
      `SELECT user_id FROM access_permission_suspensions WHERE permission_key = $1`,
      [KEY],
    )) as Array<{ user_id: string }>;
    return rows.map((row) => row.user_id);
  }

  async function catalogRows(): Promise<Array<Record<string, unknown>>> {
    return (await qr().query(
      `SELECT module_key, action, description, availability, personal_data, purpose
         FROM access_permission_catalog WHERE permission_key = $1`,
      [KEY],
    )) as Array<Record<string, unknown>>;
  }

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
    await runner.startTransaction();
    await runner.query(`SET LOCAL search_path TO "${SCHEMA}"`);
    // Columnas de las migraciones 037, 225, 227 y 230 que la 249 toca.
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
        name varchar(120) NOT NULL, standard_template_role varchar(30),
        is_system boolean NOT NULL DEFAULT false, PRIMARY KEY (id)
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
      CREATE TABLE access_permission_suspensions (
        tenant_id uuid NOT NULL, user_id uuid NOT NULL, permission_key varchar(120) NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (tenant_id, user_id, permission_key)
      )
    `);
    await runner.query(
      `INSERT INTO access_permission_catalog
         (tenant_id, permission_key, module_key, action, description, catalog_version, availability)
       VALUES ($1, 'inventory.purchasing.read', 'inventory', 'read', 'Clave de prueba',
               'MOD00_ACCESS_V2', 'ASSIGNABLE')`,
      [TENANT_ID],
    );
    await runner.query(
      `INSERT INTO access_profiles (tenant_id, name, standard_template_role, is_system)
       VALUES ($1, 'Administrador general', 'ADMIN', true),
              ($1, 'Soporte', 'SUPPORT', true),
              ($1, 'Técnico', 'TECHNICIAN', true),
              ($1, 'Propio con compras', NULL, false),
              ($1, 'Propio de bodega', NULL, false)`,
      [TENANT_ID],
    );
    await runner.query(
      `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
       SELECT tenant_id, id,
              CASE WHEN name IN ('Soporte', 'Propio con compras')
                   THEN 'inventory.purchasing.read' ELSE 'inventory.stock.read' END
         FROM access_profiles`,
    );
    await runner.query(
      `INSERT INTO access_permission_suspensions (tenant_id, user_id, permission_key)
       VALUES ($1, $2, 'inventory.purchasing.read')`,
      [TENANT_ID, SUSPENDED_USER_ID],
    );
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
        await dataSource.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
        await dataSource.destroy();
      }
    }
  });

  it('siembra la clave y la da a ADMIN y a los roles que ya ven compras, no a técnico ni a bodega', async () => {
    await migration.up(qr());

    expect(await catalogRows()).toEqual([
      {
        module_key: 'inventory',
        action: 'costs.read',
        // El editor de roles muestra esta descripción.
        description: 'Ver costos de inventario',
        availability: 'ASSIGNABLE',
        personal_data: false,
        purpose: null,
      },
    ]);
    expect(await grantedTemplates()).toEqual(GRANTED);
  });

  it('quien tenía suspendidas las compras recibe suspendidos los costos', async () => {
    await migration.up(qr());
    expect(await suspendedUsers()).toEqual([SUSPENDED_USER_ID]);
  });

  it('up, down, up: down retira catálogo, asignaciones, suspensiones y respaldo; up las repone', async () => {
    await migration.up(qr());
    expect(await grantedTemplates()).toEqual(GRANTED);

    await migration.down(qr());
    expect(await catalogRows()).toEqual([]);
    expect(await grantedTemplates()).toEqual([]);
    expect(await suspendedUsers()).toEqual([]);

    await migration.up(qr());
    expect(await catalogRows()).toHaveLength(1);
    expect(await grantedTemplates()).toEqual(GRANTED);
    expect(await suspendedUsers()).toEqual([SUSPENDED_USER_ID]);
  });

  it('down no se bloquea porque un rol con la clave de la 249 se haya vuelto a guardar', async () => {
    await migration.up(qr());
    // El editor de roles borra y reinserta las filas: cambia el id.
    await qr().query(
      `UPDATE access_profile_permissions SET id = gen_random_uuid() WHERE permission_key = $1`,
      [KEY],
    );
    await migration.down(qr());
    expect(await grantedTemplates()).toEqual([]);
  });

  it('down se niega a quitar la clave dada después a un rol de empresa salvo el freno explícito', async () => {
    await migration.up(qr());
    await qr().query(
      `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
       SELECT tenant_id, id, $1 FROM access_profiles WHERE name = 'Propio de bodega'`,
      [KEY],
    );
    const previous = process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'];
    try {
      delete process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'];
      await qr().query('SAVEPOINT down_249');
      await expect(migration.down(qr())).rejects.toThrow(
        /IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true/u,
      );
      await qr().query('ROLLBACK TO SAVEPOINT down_249');
      expect(await grantedTemplates()).toEqual([
        'Administrador general',
        'Propio con compras',
        'Propio de bodega',
        'Soporte',
      ]);

      process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'] = 'true';
      await migration.down(qr());
    } finally {
      if (previous === undefined) delete process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'];
      else process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'] = previous;
    }
    expect(await grantedTemplates()).toEqual([]);
    expect(await catalogRows()).toEqual([]);
    const [backup] = (await qr().query(
      `SELECT to_regclass('inventory_costs_permission_backup_249') IS NOT NULL AS present`,
    )) as Array<{ present: boolean }>;
    expect(backup?.present).toBe(false);
  });
});
