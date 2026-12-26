import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import { AddStockMovementLineCondition2470000000247 } from './247_add_stock_movement_line_condition';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_line_condition_247_');
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 247: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

/** Migración 247 (MOD12): condición del saldo en las líneas del kardex. */
describeWithDb('Migración 247 — condición en las líneas del kardex', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new AddStockMovementLineCondition2470000000247();

  function qr(): QueryRunner {
    if (!runner) throw new Error('QueryRunner de integración no inicializado.');
    return runner;
  }

  const shape = async () =>
    (
      (await qr().query(
        `SELECT udt_name, is_nullable, column_default
           FROM information_schema.columns
          WHERE table_schema = $1 AND table_name = 'stock_movement_lines'
            AND column_name = 'condition'`,
        [SCHEMA],
      )) as Array<{ udt_name: string; is_nullable: string; column_default: string | null }>
    ).map((row) => [row.udt_name, row.is_nullable, row.column_default]);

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
    await runner.query(
      `CREATE TYPE stock_balance_condition AS ENUM ('NEW', 'REFURBISHED', 'DAMAGED')`,
    );
    await runner.query(
      `CREATE TABLE stock_movement_lines (id serial PRIMARY KEY, quantity numeric(12,2) NOT NULL)`,
    );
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

  it('up, down y up dejan la columna nullable y sin relleno, sin perder filas', async () => {
    await qr().query(`INSERT INTO stock_movement_lines (quantity) VALUES (-3)`);

    await migration.up(qr());
    expect(await shape()).toEqual([['stock_balance_condition', 'YES', null]]);
    await qr().query(
      `INSERT INTO stock_movement_lines (quantity, condition) VALUES (-2, 'REFURBISHED')`,
    );

    await migration.down(qr());
    expect(await shape()).toEqual([]);

    await migration.up(qr());
    expect(await shape()).toEqual([['stock_balance_condition', 'YES', null]]);
    expect(
      await qr().query(`SELECT quantity, condition FROM stock_movement_lines ORDER BY id`),
    ).toEqual([
      { quantity: '-3.00', condition: null },
      { quantity: '-2.00', condition: null },
    ]);
  });
});
