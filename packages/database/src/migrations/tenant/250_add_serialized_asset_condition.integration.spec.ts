import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import { AddSerializedAssetCondition2500000000250 } from './250_add_serialized_asset_condition';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_asset_condition_250_');
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 250: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

/** Migración 250 (MOD12): condición del saldo que lleva a cada equipo con serial. */
describeWithDb('Migración 250 — condición de los equipos con serial', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new AddSerializedAssetCondition2500000000250();

  function qr(): QueryRunner {
    if (!runner) throw new Error('QueryRunner de integración no inicializado.');
    return runner;
  }

  const shape = async () =>
    (
      (await qr().query(
        `SELECT udt_name, is_nullable, column_default
           FROM information_schema.columns
          WHERE table_schema = $1 AND table_name = 'serialized_assets'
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
    await runner.query(`
      CREATE TABLE stock_balances (
        tenant_id uuid NOT NULL, item_id uuid NOT NULL, location_id uuid NOT NULL, lot_id uuid,
        condition stock_balance_condition NOT NULL, quantity_on_hand numeric(12,2) NOT NULL
      )`);
    await runner.query(`
      CREATE TABLE serialized_assets (
        name text PRIMARY KEY, tenant_id uuid NOT NULL, inventory_item_id uuid NOT NULL,
        current_location_id uuid, lot_id uuid, current_status text NOT NULL
      )`);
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

  const tenantId = randomUUID();
  const warehouse = randomUUID();

  /** Un producto por caso: `balances` es [condición, existencia, lote, ubicación, empresa]. */
  async function seed(
    name: string,
    balances: Array<[string, number, (string | null)?, string?, string?]>,
    asset: { location?: string | null; lot?: string | null; status?: string } = {},
  ) {
    const itemId = randomUUID();
    for (const [condition, onHand, lot, location, owner] of balances) {
      await qr().query(`INSERT INTO stock_balances VALUES ($1, $2, $3, $4, $5, $6)`, [
        owner ?? tenantId,
        itemId,
        location ?? warehouse,
        lot ?? null,
        condition,
        onHand,
      ]);
    }
    await qr().query(`INSERT INTO serialized_assets VALUES ($1, $2, $3, $4, $5, $6)`, [
      name,
      tenantId,
      itemId,
      asset.location === undefined ? warehouse : asset.location,
      asset.lot ?? null,
      asset.status ?? 'AVAILABLE',
    ]);
  }

  const conditions = async () =>
    Object.fromEntries(
      (
        (await qr().query(`SELECT name, condition FROM serialized_assets`)) as Array<{
          name: string;
          condition: string | null;
        }>
      ).map((row) => [row.name, row.condition]),
    );

  it('up, down y up rellenan solo lo que el saldo dice sin ambigüedad', async () => {
    const lot = randomUUID();
    await seed('dañado', [
      ['DAMAGED', 2],
      ['NEW', 0],
    ]);
    await seed('nuevo', [['NEW', 1]]);
    await seed('reacondicionado', [['REFURBISHED', 1]]);
    await seed('mezclado', [
      ['NEW', 1],
      ['DAMAGED', 1],
    ]);
    // El equipo está en su lote o en el saldo sin lote, nunca en el de otro lote.
    await seed(
      'su lote',
      [
        ['DAMAGED', 1, lot],
        ['NEW', 5, randomUUID()],
      ],
      { lot },
    );
    await seed(
      'su lote y sin lote',
      [
        ['DAMAGED', 1, lot],
        ['NEW', 5],
      ],
      { lot },
    );
    await seed('sin existencias', [['DAMAGED', 0]]);
    await seed('sin ubicación', [['DAMAGED', 1]], { location: null });
    await seed('vendido', [['DAMAGED', 1]], { status: 'SOLD' });
    await seed('otra ubicación y otra empresa', [
      ['NEW', 1],
      ['DAMAGED', 1, null, randomUUID()],
      ['DAMAGED', 1, null, warehouse, randomUUID()],
    ]);
    const filled = {
      dañado: 'DAMAGED',
      nuevo: 'NEW',
      reacondicionado: 'REFURBISHED',
      mezclado: null,
      'su lote': 'DAMAGED',
      'su lote y sin lote': null,
      'sin existencias': null,
      'sin ubicación': null,
      vendido: null,
      'otra ubicación y otra empresa': 'NEW',
    };

    await migration.up(qr());
    expect(await shape()).toEqual([['stock_balance_condition', 'YES', null]]);
    expect(await conditions()).toEqual(filled);

    await migration.down(qr());
    expect(await shape()).toEqual([]);

    await migration.up(qr());
    expect(await shape()).toEqual([['stock_balance_condition', 'YES', null]]);
    expect(await conditions()).toEqual(filled);
  });
});
