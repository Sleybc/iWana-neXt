import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import { PqrReceivedAt2240000000224 } from './224_pqr_received_at';
import { applyTenantMigrationsInOrder, createTenantDataSource } from './runner';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 224: DB_NAME debe ser test o iwana_it_*; crea y elimina un schema tenant efímero.',
  );
}

const schema = ephemeralSchemaName('tenant_pqr_received_224_');
const q = `"${schema}"`;
const tenantId = randomUUID();

describeWithDb('Migración 224 — fecha de presentación de la PQR sobre PostgreSQL real', () => {
  let dataSource: DataSource | undefined;
  const migration = new PqrReceivedAt2240000000224();

  function ds(): DataSource {
    if (!dataSource) throw new Error('DataSource de integración no inicializado.');
    return dataSource;
  }

  async function inSchema<T>(work: (qr: QueryRunner) => Promise<T>): Promise<T> {
    const qr = ds().createQueryRunner();
    await qr.connect();
    try {
      await qr.startTransaction();
      await qr.query(`SET LOCAL search_path TO ${q}`);
      const result = await work(qr);
      await qr.commitTransaction();
      return result;
    } catch (error) {
      if (qr.isTransactionActive) await qr.rollbackTransaction();
      throw error;
    } finally {
      await qr.release();
    }
  }

  async function insertTicket(type: string, createdAt: string): Promise<string> {
    const rows = (await ds().query(
      `INSERT INTO ${q}.support_tickets
         (tenant_id, ticket_number, type, subject, requester_type, created_by_user_id, created_at)
       VALUES ($1, $2, $3::${q}.ticket_type, 'Ticket ficticio', 'INTERNAL_USER', $4, $5::timestamptz)
       RETURNING id::text AS id`,
      [tenantId, `TK-224-${randomUUID().slice(0, 8)}`, type, randomUUID(), createdAt],
    )) as Array<{ id: string }>;
    return rows[0]!.id;
  }

  async function insertInitialRecord(ticketId: string, deadlineAt: string): Promise<void> {
    await ds().query(
      `INSERT INTO ${q}.ticket_pqr_records (ticket_id, tenant_id, deadline_type, deadline_at)
       VALUES ($1, $2, 'INITIAL_RESPONSE', $3::timestamptz)`,
      [ticketId, tenantId, deadlineAt],
    );
  }

  async function row(id: string) {
    const rows = (await ds().query(
      `SELECT pqr_received_at AS "receivedAt", sla_resolve_by_at AS "resolveBy", created_at AS "createdAt"
         FROM ${q}.support_tickets WHERE id = $1`,
      [id],
    )) as Array<{ receivedAt: Date | null; resolveBy: Date | null; createdAt: Date }>;
    return rows[0]!;
  }

  async function hasColumn(): Promise<boolean> {
    const rows = (await ds().query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = 'support_tickets' AND column_name = 'pqr_received_at'`,
      [schema],
    )) as unknown[];
    return rows.length > 0;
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
    await dataSource.query(`CREATE SCHEMA ${q}`);
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Migración 224 sintético', $2, $3, 'ACTIVE', 'm224@example.invalid')`,
      [tenantId, schema.replaceAll('_', '-'), schema],
    );
    const tenantDs = createTenantDataSource(dataSource, schema, `m224-${schema}`);
    await tenantDs.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDs);
    } finally {
      await tenantDs.destroy();
    }
  }, 300_000);

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    try {
      await dataSource.query(`DROP SCHEMA IF EXISTS ${q} CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await dataSource.destroy();
    }
  });

  it('backfill: la PQR existente toma su created_at y el plazo de su registro INITIAL_RESPONSE', async () => {
    await inSchema((qr) => migration.down(qr));
    const pqr = await insertTicket('PQR', '2026-03-02T15:00:00Z');
    await insertInitialRecord(pqr, '2026-03-23T15:00:00Z');
    const incident = await insertTicket('CUSTOMER_INCIDENT', '2026-03-02T15:00:00Z');

    await inSchema((qr) => migration.up(qr));

    const p = await row(pqr);
    expect(p.receivedAt).toEqual(p.createdAt);
    expect(p.resolveBy).toEqual(new Date('2026-03-23T15:00:00Z'));
    const i = await row(incident);
    expect(i.receivedAt).toBeNull();
    expect(i.resolveBy).toBeNull();
  });

  it('down con una fecha de presentación propia aborta sin cambiar nada; sin ella baja y vuelve a subir', async () => {
    const pqr = await insertTicket('PQR', '2026-04-01T15:00:00Z');
    await insertInitialRecord(pqr, '2026-04-22T15:00:00Z');
    await inSchema((qr) => migration.up(qr));
    await ds().query(
      `UPDATE ${q}.support_tickets SET pqr_received_at = '2026-03-30T15:00:00Z' WHERE id = $1`,
      [pqr],
    );
    const previous = process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'];
    delete process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'];
    try {
      await expect(inSchema((qr) => migration.down(qr))).rejects.toThrow(/fecha de presentación/u);
      expect((await row(pqr)).receivedAt).toEqual(new Date('2026-03-30T15:00:00Z'));
    } finally {
      if (previous !== undefined) process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'] = previous;
    }

    await ds().query(`UPDATE ${q}.support_tickets SET pqr_received_at = created_at WHERE id = $1`, [
      pqr,
    ]);
    await inSchema((qr) => migration.down(qr));
    expect(await hasColumn()).toBe(false);
    await inSchema((qr) => migration.down(qr));
    await inSchema((qr) => migration.up(qr));
    expect(await hasColumn()).toBe(true);
    expect((await row(pqr)).resolveBy).toEqual(new Date('2026-04-22T15:00:00Z'));
  });
});
