import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import { AccessStandardTemplateRole2270000000227 } from './227_access_standard_template_role';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_standard_template_227_');
const TENANT_ID = randomUUID();
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 227: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

function requireRunner(runner: QueryRunner | undefined): QueryRunner {
  if (!runner) throw new Error('QueryRunner de integración no inicializado.');
  return runner;
}

describeWithDb('Migración 227 — clave estable de la plantilla estándar en PostgreSQL real', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new AccessStandardTemplateRole2270000000227();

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
    await runner.query(
      `INSERT INTO access_profiles (tenant_id, name, base_role_constraint, is_system)
       VALUES ($1, 'Acceso estándar Técnico', 'TECHNICIAN', true),
              ($1, 'Administrador general', 'ADMIN', true),
              ($1, 'Acceso estándar Aprovisionamiento', 'NOC', true),
              -- Rol propio con nombre canónico: no es plantilla y no recibe la clave.
              ($1, 'Acceso estándar NOC', 'NOC', false)`,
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

  const keys = async (active: QueryRunner) =>
    (await active.query(
      `SELECT name, is_system, standard_template_role FROM access_profiles ORDER BY name, is_system`,
    )) as Array<{ name: string; is_system: boolean; standard_template_role: string | null }>;

  it('marca solo las plantillas canónicas de sistema y una por categoría', async () => {
    const active = requireRunner(runner);
    await migration.up(active);

    expect(await keys(active)).toEqual([
      {
        name: 'Acceso estándar Aprovisionamiento',
        is_system: true,
        standard_template_role: null,
      },
      { name: 'Acceso estándar NOC', is_system: false, standard_template_role: null },
      { name: 'Acceso estándar Técnico', is_system: true, standard_template_role: 'TECHNICIAN' },
      { name: 'Administrador general', is_system: true, standard_template_role: 'ADMIN' },
    ]);

    await active.query('SAVEPOINT duplicada');
    await expect(
      active.query(
        `UPDATE access_profiles SET standard_template_role = 'TECHNICIAN'
          WHERE name = 'Administrador general'`,
      ),
    ).rejects.toThrow();
    await active.query('ROLLBACK TO SAVEPOINT duplicada');

    await active.query('SAVEPOINT no_sistema');
    await expect(
      active.query(
        `UPDATE access_profiles SET standard_template_role = 'HR' WHERE is_system = false`,
      ),
    ).rejects.toThrow();
    await active.query('ROLLBACK TO SAVEPOINT no_sistema');
  });

  it('down borra la columna, su índice y su CHECK, y up es reaplicable', async () => {
    const active = requireRunner(runner);
    await migration.down(active);
    expect(
      await active.query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = current_schema() AND column_name = 'standard_template_role'`,
      ),
    ).toEqual([]);
    expect(
      await active.query(`SELECT to_regclass('uq_access_profiles_tenant_standard_template') AS ix`),
    ).toEqual([{ ix: null }]);

    await migration.up(active);
    await migration.up(active);
    expect((await keys(active)).filter((row) => row.standard_template_role !== null)).toHaveLength(
      2,
    );
  });
});
