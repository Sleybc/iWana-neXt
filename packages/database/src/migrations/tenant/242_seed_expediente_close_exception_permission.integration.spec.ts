import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import { SeedExpedienteCloseExceptionPermission2420000000242 } from './242_seed_expediente_close_exception_permission';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_close_exception_242_');
const TENANT_ID = randomUUID();
const KEY = 'crm.expedientes.close_exception';
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 242: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

/** Migración 242 (ADR-027, enmienda 2026-12-21): la clave solo va a «Administrador general». */
describeWithDb('Migración 242 — permiso de cierre excepcional de oportunidades', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new SeedExpedienteCloseExceptionPermission2420000000242();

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
    // Columnas de las migraciones 037, 225 y 227 que la 242 toca.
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
    await runner.query(
      `INSERT INTO access_permission_catalog
         (tenant_id, permission_key, module_key, action, description, catalog_version, availability)
       VALUES ($1, 'crm.expedientes.transition', 'crm', 'transition', 'Clave de prueba',
               'MOD00_ACCESS_V2', 'ASSIGNABLE')`,
      [TENANT_ID],
    );
    await runner.query(
      `INSERT INTO access_profiles (tenant_id, name, standard_template_role, is_system)
       VALUES ($1, 'Administrador general', 'ADMIN', true),
              ($1, 'Ventas', 'SALES', true),
              ($1, 'Propio con base de administrador', NULL, false)`,
      [TENANT_ID],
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

  it('siembra la clave asignable sin datos personales y la da solo a la plantilla ADMIN', async () => {
    await migration.up(qr());

    expect(await catalogRows()).toEqual([
      {
        module_key: 'crm',
        action: 'close_exception',
        // Rótulo visible de la spec §5-bis: el editor de perfiles muestra esta descripción.
        description: 'Cerrar oportunidades como cliente activo',
        availability: 'ASSIGNABLE',
        personal_data: false,
        purpose: null,
      },
    ]);
    expect(await grantedTemplates()).toEqual(['Administrador general']);
  });

  it('es idempotente y reversible: down retira catálogo, asignaciones y respaldo; up las repone', async () => {
    await migration.up(qr());
    expect(await grantedTemplates()).toEqual(['Administrador general']);

    await migration.down(qr());
    expect(await catalogRows()).toEqual([]);
    expect(await grantedTemplates()).toEqual([]);

    await migration.up(qr());
    expect(await catalogRows()).toHaveLength(1);
    expect(await grantedTemplates()).toEqual(['Administrador general']);
  });

  it('down se niega a quitar la clave dada después a un rol de empresa salvo el freno explícito', async () => {
    await migration.up(qr());
    await qr().query(
      `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
       SELECT tenant_id, id, $1 FROM access_profiles WHERE name = 'Propio con base de administrador'`,
      [KEY],
    );
    const previous = process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'];
    try {
      delete process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'];
      await qr().query('SAVEPOINT down_242');
      await expect(migration.down(qr())).rejects.toThrow(
        /IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true/u,
      );
      await qr().query('ROLLBACK TO SAVEPOINT down_242');
      expect(await grantedTemplates()).toEqual([
        'Administrador general',
        'Propio con base de administrador',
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
      `SELECT to_regclass('expediente_close_exception_backup_242') IS NOT NULL AS present`,
    )) as Array<{ present: boolean }>;
    expect(backup?.present).toBe(false);
  });
});
