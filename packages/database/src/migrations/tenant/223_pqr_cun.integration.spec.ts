import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import { PqrCun2230000000223 } from './223_pqr_cun';
import { applyTenantMigrationsInOrder, createTenantDataSource } from './runner';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 223: DB_NAME debe ser test o iwana_it_*; crea y elimina un schema tenant efímero.',
  );
}

const schema = ephemeralSchemaName('tenant_pqr_cun_223_');
const q = `"${schema}"`;
const tenantA = randomUUID();
// Segunda empresa en el mismo schema: el consecutivo es por empresa, no por schema.
const tenantB = randomUUID();

describeWithDb('Migración 223 — CUN de la PQR sobre PostgreSQL real', () => {
  let dataSource: DataSource | undefined;
  const migration = new PqrCun2230000000223();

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

  async function insertTicket(tenantId: string, type: string, createdAt: string): Promise<string> {
    const rows = (await ds().query(
      `INSERT INTO ${q}.support_tickets
         (tenant_id, ticket_number, type, subject, requester_type, created_by_user_id, created_at)
       VALUES ($1, $2, $3::${q}.ticket_type, 'Ticket ficticio', 'INTERNAL_USER', $4, $5::timestamptz)
       RETURNING id::text AS id`,
      [tenantId, `TK-223-${randomUUID().slice(0, 8)}`, type, randomUUID(), createdAt],
    )) as Array<{ id: string }>;
    return rows[0]!.id;
  }

  async function reservation(id: string) {
    const rows = (await ds().query(
      `SELECT pqr_cun_year AS year, pqr_cun_seq::int AS seq, pqr_cun AS cun
         FROM ${q}.support_tickets WHERE id = $1`,
      [id],
    )) as Array<{ year: number | null; seq: number | null; cun: string | null }>;
    return rows[0];
  }

  async function counters() {
    return (await ds().query(
      `SELECT tenant_id::text AS tenant, year, last_seq::int AS last
         FROM ${q}.pqr_cun_counters ORDER BY tenant_id, year`,
    )) as Array<{ tenant: string; year: number; last: number }>;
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
       VALUES ($1, 'Migración 223 sintético', $2, $3, 'ACTIVE', 'm223@example.invalid')`,
      [tenantA, schema.replaceAll('_', '-'), schema],
    );
    const tenantDs = createTenantDataSource(dataSource, schema, `m223-${schema}`);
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
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantA]);
    } finally {
      await dataSource.destroy();
    }
  });

  it('backfill (G0-4): numera las PQR existentes por empresa, año de Bogotá y orden de creación', async () => {
    await inSchema((qr) => migration.down(qr));
    // 2026-01-01T03:00Z es todavía 31 de diciembre de 2025 en Bogotá.
    const a2025 = await insertTicket(tenantA, 'PQR', '2026-01-01T03:00:00Z');
    const a2026second = await insertTicket(tenantA, 'PQR', '2026-03-02T15:00:00Z');
    const a2026first = await insertTicket(tenantA, 'PQR', '2026-02-10T15:00:00Z');
    const incident = await insertTicket(tenantA, 'CUSTOMER_INCIDENT', '2026-02-11T15:00:00Z');
    const b2026 = await insertTicket(tenantB, 'PQR', '2026-02-12T15:00:00Z');

    await inSchema((qr) => migration.up(qr));

    expect(await reservation(a2025)).toEqual({ year: 2025, seq: 1, cun: null });
    expect(await reservation(a2026first)).toEqual({ year: 2026, seq: 1, cun: null });
    expect(await reservation(a2026second)).toEqual({ year: 2026, seq: 2, cun: null });
    expect(await reservation(incident)).toEqual({ year: null, seq: null, cun: null });
    expect(await reservation(b2026)).toEqual({ year: 2026, seq: 1, cun: null });
    expect(await counters()).toEqual(
      expect.arrayContaining([
        { tenant: tenantA, year: 2025, last: 1 },
        { tenant: tenantA, year: 2026, last: 2 },
        { tenant: tenantB, year: 2026, last: 1 },
      ]),
    );
  });

  it('up es idempotente: no renumera ni duplica contadores', async () => {
    const before = await counters();
    await inSchema((qr) => migration.up(qr));
    expect(await counters()).toEqual(before);
  });

  it('el índice único impide repetir año y consecutivo dentro de la empresa', async () => {
    const id = await insertTicket(tenantA, 'PQR', '2026-04-01T15:00:00Z');
    await expect(
      ds().query(
        `UPDATE ${q}.support_tickets SET pqr_cun_year = 2026, pqr_cun_seq = 1 WHERE id = $1`,
        [id],
      ),
    ).rejects.toMatchObject({ driverError: { code: '23505' } });
  });

  it('down con CUN emitidos aborta sin cambiar nada; sin ellos baja y vuelve a subir', async () => {
    const [someId] = (await ds().query(
      `SELECT id::text AS id FROM ${q}.support_tickets WHERE pqr_cun_seq IS NOT NULL LIMIT 1`,
    )) as Array<{ id: string }>;
    await ds().query(`UPDATE ${q}.support_tickets SET pqr_cun = '0042260000000001' WHERE id = $1`, [
      someId!.id,
    ]);
    const previous = process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'];
    delete process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'];
    try {
      await expect(inSchema((qr) => migration.down(qr))).rejects.toThrow(/CUN emitido/u);
      expect((await reservation(someId!.id))?.cun).toBe('0042260000000001');
    } finally {
      if (previous !== undefined) process.env['IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN'] = previous;
    }

    await ds().query(`UPDATE ${q}.support_tickets SET pqr_cun = NULL WHERE id = $1`, [someId!.id]);
    await inSchema((qr) => migration.down(qr));
    const table = (await ds().query(`SELECT to_regclass($1) AS t`, [
      `${q}.pqr_cun_counters`,
    ])) as Array<{ t: string | null }>;
    expect(table[0]?.t).toBeNull();
    await inSchema((qr) => migration.down(qr));
    await inSchema((qr) => migration.up(qr));
    expect((await counters()).length).toBeGreaterThan(0);
  });
});
