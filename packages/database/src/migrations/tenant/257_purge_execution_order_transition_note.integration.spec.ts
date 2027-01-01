import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';
import { resolveMigrationDbCredentials } from '../../db-credentials';
import { applyTenantMigrationsInOrder, createTenantDataSource } from './runner';
import { TRANSITION_RETENTION_ANONYMIZED_SENTINEL } from './134_anonymize_execution_order_transition_retention';
import { PurgeExecutionOrderTransitionNote2570000000257 } from './257_purge_execution_order_transition_note';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const enabled = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describePg = enabled ? describe : describe.skip;
if (enabled && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(process.env['DB_NAME'] ?? '')) {
  throw new Error('La integración 257 requiere una base de pruebas aprobada.');
}
jest.setTimeout(900_000);

describePg('257 — la purga vacía la nota contra PostgreSQL real', () => {
  const schema = ephemeralSchemaName('tenant_it257_');
  const tenantId = randomUUID();
  const migration = new PurgeExecutionOrderTransitionNote2570000000257();
  let ds: DataSource;
  let qr: QueryRunner;

  const NOTE = 'Nota sintética';
  const REASON = 'OTHER';

  /** Orden con un bloqueo anotado hace `blockedMonths` y, si aplica, cerrada hace `closedMonths`. */
  const seedBlock = async (blockedMonths: number, closedMonths: number | null) => {
    const orderId = randomUUID();
    const blockId = randomUUID();
    await qr.query(
      `INSERT INTO execution_orders
        (id, tenant_id, execution_order_number, origin_context, origin_ref_id, customer_display_label,
         work_summary, work_type, status, closed_at)
       VALUES ($1, $2, $3, 'MANUAL', $3, 'Cliente sintético', 'Trabajo sintético', 'SUPPORT',
               $4::execution_order_status, NOW() - make_interval(months => $5::int))`,
      [
        orderId,
        tenantId,
        `OT-${orderId.slice(0, 8)}`,
        closedMonths === null ? 'BLOCKED' : 'COMPLETED',
        closedMonths,
      ],
    );
    const insertTransition = (
      id: string,
      from: string,
      to: string,
      months: number,
      reason: string | null,
      note: string | null,
    ) =>
      qr.query(
        `INSERT INTO execution_order_status_transitions
          (id, tenant_id, execution_order_id, from_status, to_status, changed_at, changed_by, reason, note)
         VALUES ($1, $2, $3, $4::execution_order_status, $5::execution_order_status,
                 NOW() - make_interval(months => $6::int), $7, $8, $9)`,
        [id, tenantId, orderId, from, to, months, randomUUID(), reason, note],
      );
    await insertTransition(blockId, 'IN_PROGRESS', 'BLOCKED', blockedMonths, REASON, NOTE);
    if (closedMonths !== null) {
      await insertTransition(randomUUID(), 'IN_PROGRESS', 'COMPLETED', closedMonths, null, null);
    }
    return blockId;
  };

  const readTransition = async (id: string) => {
    const [row] = (await qr.query(
      `SELECT from_status, to_status, changed_at, changed_by, reason, note
         FROM execution_order_status_transitions WHERE id = $1`,
      [id],
    )) as Array<Record<string, unknown>>;
    return row;
  };

  /** Ejecuta la función real y devuelve cuántos registros anonimizó. */
  const purge = async () => {
    const [counts] = (await qr.query(
      `SELECT * FROM purge_execution_order_retention_batch(500)`,
    )) as Array<Record<string, unknown>>;
    return Number(counts?.['status_transitions_anonymized']);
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
       VALUES ($1,'Fixture 257',$2,$2,'c257@invalid.example','INACTIVE')`,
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

  it('a los 24 meses del cierre vacía autor, motivo y nota, y conserva estados e instante', async () => {
    const expired = await seedBlock(26, 25);
    // El bloqueo ya pasó de 24 meses, pero el plazo cuenta desde el cierre.
    const recent = await seedBlock(25, 23);
    const open = await seedBlock(36, null);
    const before = {
      expired: await readTransition(expired),
      recent: await readTransition(recent),
      open: await readTransition(open),
    };
    expect(before.expired).toMatchObject({ reason: REASON, note: NOTE });

    // El bloqueo y el cierre de la orden vencida.
    expect(await purge()).toBe(2);

    expect(await readTransition(expired)).toEqual({
      ...before.expired,
      changed_by: TRANSITION_RETENTION_ANONYMIZED_SENTINEL,
      reason: null,
      note: null,
    });
    expect(await readTransition(recent)).toEqual(before.recent);
    expect(await readTransition(open)).toEqual(before.open);
    expect(await purge()).toBe(0);
  });

  it('up → down → up: tras el down la purga no toca la nota y el up la vuelve a vaciar', async () => {
    await migration.down(qr);
    const withoutNote = await seedBlock(26, 25);
    expect(await purge()).toBe(2);
    expect(await readTransition(withoutNote)).toMatchObject({
      changed_by: TRANSITION_RETENTION_ANONYMIZED_SENTINEL,
      reason: null,
      note: NOTE,
    });

    await migration.up(qr);
    const withNote = await seedBlock(26, 25);
    expect(await purge()).toBe(2);
    expect(await readTransition(withNote)).toMatchObject({ reason: null, note: null });
  });
});
