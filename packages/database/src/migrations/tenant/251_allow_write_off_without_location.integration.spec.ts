import { randomUUID } from 'node:crypto';

import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import { AllowWriteOffWithoutLocation2510000000251 } from './251_allow_write_off_without_location';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_write_off_251_');
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 251: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

/** Migración 251 (MOD12): la pérdida de un equipo en tránsito no lleva ubicación. */
describeWithDb('Migración 251 — baja sin ubicación', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new AllowWriteOffWithoutLocation2510000000251();

  function qr(): QueryRunner {
    if (!runner) throw new Error('QueryRunner de integración no inicializado.');
    return runner;
  }

  const nullable = async () =>
    (
      (await qr().query(
        `SELECT is_nullable FROM information_schema.columns
          WHERE table_schema = $1 AND table_name = 'inventory_write_offs'
            AND column_name = 'location_id'`,
        [SCHEMA],
      )) as Array<{ is_nullable: string }>
    )[0]?.is_nullable;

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
      CREATE TABLE inventory_write_offs (
        id serial PRIMARY KEY, tenant_id uuid NOT NULL, serialized_asset_id uuid,
        location_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now())
    `);
    await runner.query(`
      CREATE TABLE asset_lifecycle_events (
        tenant_id uuid NOT NULL, serialized_asset_id uuid NOT NULL, location_id uuid,
        created_at timestamptz NOT NULL)
    `);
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

  it('up admite solo equipos sin ubicación, y down repone la última registrada', async () => {
    const [tenantId, assetId, first, last, later] = Array.from({ length: 5 }, () => randomUUID());
    const locations = async () =>
      (
        (await qr().query('SELECT location_id FROM inventory_write_offs ORDER BY id')) as Array<{
          location_id: string | null;
        }>
      ).map((row) => row.location_id);
    const add = (asset: string | null, location: string | null) =>
      qr().query(
        `INSERT INTO inventory_write_offs (tenant_id, serialized_asset_id, location_id)
         VALUES ($1, $2, $3)`,
        [tenantId, asset, location],
      );
    await add(null, first!);
    await qr().query(
      `INSERT INTO asset_lifecycle_events VALUES
         ($1, $2, $3, now() - interval '3 days'), ($1, $2, $4, now() - interval '2 days'),
         ($1, $2, NULL, now() - interval '1 day'), ($1, $2, $5, now() + interval '1 day')`,
      [tenantId, assetId, first, last, later],
    );

    await migration.up(qr());
    expect(await nullable()).toBe('YES');
    await add(assetId!, null);
    await expect(add(null, null)).rejects.toThrow('chk_inventory_write_offs_location');

    await migration.down(qr());
    expect(await nullable()).toBe('NO');
    expect(await locations()).toEqual([first, last]);

    await migration.up(qr());
    expect(await nullable()).toBe('YES');
  });

  it('down no cambia nada si un equipo no tiene ubicación registrada', async () => {
    await qr().query(
      'INSERT INTO inventory_write_offs (tenant_id, serialized_asset_id) VALUES ($1, $2)',
      [randomUUID(), randomUUID()],
    );

    await expect(migration.down(qr())).rejects.toThrow('null');
    expect(await nullable()).toBe('YES');
  });
});
