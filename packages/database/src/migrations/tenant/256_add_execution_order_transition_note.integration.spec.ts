import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';
import { resolveMigrationDbCredentials } from '../../db-credentials';
import { applyTenantMigrationsInOrder, createTenantDataSource } from './runner';
import { AddExecutionOrderTransitionNote2560000000256 } from './256_add_execution_order_transition_note';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const enabled = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describePg = enabled ? describe : describe.skip;
if (enabled && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(process.env['DB_NAME'] ?? '')) {
  throw new Error('La integración 256 requiere una base de pruebas aprobada.');
}
jest.setTimeout(900_000);

describePg('256 — nota del bloqueo contra PostgreSQL real', () => {
  const schema = ephemeralSchemaName('tenant_it256_');
  const tenantId = randomUUID();
  const migration = new AddExecutionOrderTransitionNote2560000000256();
  let ds: DataSource;
  let qr: QueryRunner;

  const columns = async () =>
    (await qr.query(
      `SELECT data_type, character_maximum_length, is_nullable
         FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = 'execution_order_status_transitions'
          AND column_name = 'note'`,
      [schema],
    )) as Array<Record<string, unknown>>;
  const expected = [
    { data_type: 'character varying', character_maximum_length: 500, is_nullable: 'YES' },
  ];

  const insertTransition = async (note?: string) => {
    const id = randomUUID();
    await qr.query(
      `INSERT INTO execution_order_status_transitions
        (id, tenant_id, execution_order_id, from_status, to_status, changed_at, changed_by, reason${note === undefined ? '' : ', note'})
       VALUES ($1, $2, $3, 'IN_PROGRESS', 'BLOCKED', NOW(), $4, 'OTHER'${note === undefined ? '' : ', $5'})`,
      [id, tenantId, randomUUID(), randomUUID(), ...(note === undefined ? [] : [note])],
    );
    return id;
  };

  beforeAll(async () => {
    ds = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? 'localhost',
      port: Number(process.env['DB_PORT'] ?? 5432),
      ...resolveMigrationDbCredentials(),
      database: process.env['DB_NAME'] ?? 'test',
      synchronize: false,
      logging: false,
    });
    await ds.initialize();
    qr = ds.createQueryRunner();
    await qr.query(`CREATE SCHEMA "${schema}"`);
    await qr.query(
      `INSERT INTO public.tenants (id,name,slug,schema_name,contact_email,status)
       VALUES ($1,'Fixture 256',$2,$2,'c256@invalid.example','INACTIVE')`,
      [tenantId, schema],
    );
    const tenantDs = createTenantDataSource(ds, schema, `it-${schema}`);
    await tenantDs.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDs);
    } finally {
      await tenantDs.destroy();
    }
    await qr.query(`SET search_path TO "${schema}", public`);
  });

  afterAll(async () => {
    if (qr && !qr.isReleased) await qr.release();
    if (ds?.isInitialized) {
      await ds.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await ds.query('DELETE FROM public.tenants WHERE id=$1', [tenantId]);
      await ds.destroy();
    }
  });

  it('up → down → up: agrega la columna, conserva los registros anteriores y es idempotente', async () => {
    // El ejecutor real ya la aplicó con las demás.
    expect(await columns()).toEqual(expected);
    await migration.down(qr);
    expect(await columns()).toEqual([]);
    const legacyId = await insertTransition();

    await migration.up(qr);
    await migration.up(qr);
    expect(await columns()).toEqual(expected);
    const [legacy] = (await qr.query(
      `SELECT note, reason FROM execution_order_status_transitions WHERE id = $1`,
      [legacyId],
    )) as Array<Record<string, unknown>>;
    expect(legacy).toEqual({ note: null, reason: 'OTHER' });

    const savedId = await insertTransition('Nota sintética');
    await expect(insertTransition('x'.repeat(501))).rejects.toThrow();

    await migration.down(qr);
    expect(await columns()).toEqual([]);
    const remaining = (await qr.query(
      `SELECT id FROM execution_order_status_transitions WHERE id = ANY($1::uuid[])`,
      [[legacyId, savedId]],
    )) as Array<{ id: string }>;
    // El down solo pierde la nota: ningún registro se borra.
    expect(remaining.map((row) => row.id).sort()).toEqual([legacyId, savedId].sort());

    await migration.up(qr);
    expect(await columns()).toEqual(expected);
  });
});
