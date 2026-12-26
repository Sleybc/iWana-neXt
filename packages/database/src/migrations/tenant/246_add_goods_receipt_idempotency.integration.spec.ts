import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import { AddGoodsReceiptIdempotency2460000000246 } from './246_add_goods_receipt_idempotency';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_receipt_idem_246_');
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 246: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

/** Migración 246 (MOD12): clave y huella de la recepción de una orden de compra. */
describeWithDb('Migración 246 — reintento seguro de la recepción de compras', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new AddGoodsReceiptIdempotency2460000000246();

  function qr(): QueryRunner {
    if (!runner) throw new Error('QueryRunner de integración no inicializado.');
    return runner;
  }

  const shape = async () => ({
    columns: (
      (await qr().query(
        `SELECT column_name, character_maximum_length AS length, is_nullable
           FROM information_schema.columns
          WHERE table_schema = $1 AND table_name = 'goods_receipts'
            AND column_name IN ('idempotency_key', 'creation_request_hash')
          ORDER BY column_name`,
        [SCHEMA],
      )) as Array<{ column_name: string; length: number; is_nullable: string }>
    ).map((row) => [row.column_name, row.length, row.is_nullable]),
    indexes: (
      (await qr().query(
        `SELECT indexdef FROM pg_indexes
          WHERE schemaname = $1 AND indexname = 'uq_goods_receipts_tenant_idempotency_key'`,
        [SCHEMA],
      )) as Array<{ indexdef: string }>
    ).map((row) => row.indexdef),
  });

  const insert = (tenantId: string, key: string | null) =>
    qr().query(`INSERT INTO goods_receipts (tenant_id, idempotency_key) VALUES ($1, $2)`, [
      tenantId,
      key,
    ]);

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
      `CREATE TABLE goods_receipts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL)`,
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

  it('up, down y up dejan las columnas nullable y el índice único parcial, sin perder filas', async () => {
    const tenantId = randomUUID();
    await qr().query(`INSERT INTO goods_receipts (tenant_id) VALUES ($1)`, [tenantId]);

    await migration.up(qr());
    const applied = await shape();
    expect(applied.columns).toEqual([
      ['creation_request_hash', 64, 'YES'],
      ['idempotency_key', 160, 'YES'],
    ]);
    expect(applied.indexes).toEqual([
      expect.stringMatching(/UNIQUE INDEX .*\(tenant_id, idempotency_key\) WHERE/u),
    ]);

    await migration.down(qr());
    expect(await shape()).toEqual({ columns: [], indexes: [] });

    await migration.up(qr());
    expect(await shape()).toEqual(applied);

    await insert(tenantId, null);
    await insert(tenantId, 'clave');
    await insert(randomUUID(), 'clave');
    await expect(insert(tenantId, 'clave')).rejects.toThrow(
      'uq_goods_receipts_tenant_idempotency_key',
    );
    const [{ total }] = (await qr().query(`SELECT COUNT(*)::int AS total FROM goods_receipts`)) as [
      { total: number },
    ];
    expect(total).toBe(4);
  });
});
