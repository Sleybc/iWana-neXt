import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import { AddPurchaseApprovalAndReceiptIssues2480000000248 } from './248_add_purchase_approval_and_receipt_issues';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_purchase_rules_248_');
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 248: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

/**
 * Migración 248 (MOD12): creador y cierre de la orden, último editor de la solicitud, faltantes y
 * dañados de la recepción y huella de la compra de mostrador.
 */
describeWithDb('Migración 248 — aprobación de compras y novedades de recepción', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new AddPurchaseApprovalAndReceiptIssues2480000000248();

  function qr(): QueryRunner {
    if (!runner) throw new Error('QueryRunner de integración no inicializado.');
    return runner;
  }

  const shape = async () =>
    (
      (await qr().query(
        `SELECT column_name, udt_name, is_nullable, column_default
           FROM information_schema.columns
          WHERE table_schema = $1
            AND column_name IN
                ('created_by_user_id', 'close_reason', 'quantity_shortage', 'quantity_damaged',
                 'last_edited_by_user_id', 'creation_request_hash')
          ORDER BY table_name, column_name`,
        [SCHEMA],
      )) as Array<Record<string, string | null>>
    ).map((row) => Object.values(row));

  const orders = () =>
    qr().query(`SELECT status, approved_by_user_id AS approver FROM purchase_orders ORDER BY id`);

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
      `CREATE TABLE purchase_orders (id serial PRIMARY KEY, status text NOT NULL, approved_by_user_id uuid)`,
    );
    await runner.query(
      `CREATE TABLE goods_receipt_lines (id serial PRIMARY KEY, quantity_received numeric(12,2) NOT NULL)`,
    );
    await runner.query(`CREATE TABLE purchase_requests (id serial PRIMARY KEY)`);
    await runner.query(`CREATE TABLE stock_movements (id serial PRIMARY KEY)`);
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

  it('up, down y up: columnas nullable, y el creador de las pendientes va y vuelve', async () => {
    const [creator, approver, later] = [randomUUID(), randomUUID(), randomUUID()];
    const columns = [
      ['quantity_damaged', 'numeric', 'YES', null],
      ['quantity_shortage', 'numeric', 'YES', null],
      ['close_reason', 'text', 'YES', null],
      ['created_by_user_id', 'uuid', 'YES', null],
      ['last_edited_by_user_id', 'uuid', 'YES', null],
      ['creation_request_hash', 'varchar', 'YES', null],
    ];
    await qr().query(
      `INSERT INTO purchase_orders (status, approved_by_user_id)
       VALUES ('PENDING_APPROVAL', $1), ('APPROVED', $2), ('PENDING_APPROVAL', NULL)`,
      [creator, approver],
    );
    await qr().query(`INSERT INTO goods_receipt_lines (quantity_received) VALUES (3)`);
    const before = await orders();

    await migration.up(qr());
    expect(await shape()).toEqual(columns);
    const migrated = [
      { status: 'PENDING_APPROVAL', approver: null, creator },
      { status: 'APPROVED', approver, creator: null },
      { status: 'PENDING_APPROVAL', approver: null, creator: null },
    ];
    const withCreator = () =>
      qr().query(
        `SELECT status, approved_by_user_id AS approver, created_by_user_id AS creator
           FROM purchase_orders ORDER BY id`,
      );
    expect(await withCreator()).toEqual(migrated);

    await migration.down(qr());
    expect(await shape()).toEqual([]);
    expect(await orders()).toEqual(before);

    await migration.up(qr());
    expect(await shape()).toEqual(columns);
    expect(await withCreator()).toEqual(migrated);

    // Una aprobada después de migrar conserva a su aprobador al revertir.
    await qr().query(
      `UPDATE purchase_orders SET status = 'APPROVED', approved_by_user_id = $1
        WHERE created_by_user_id = $2`,
      [later, creator],
    );
    await migration.down(qr());
    expect(await orders()).toContainEqual({ status: 'APPROVED', approver: later });
    expect(await qr().query(`SELECT quantity_received FROM goods_receipt_lines`)).toEqual([
      { quantity_received: '3.00' },
    ]);
  });
});
