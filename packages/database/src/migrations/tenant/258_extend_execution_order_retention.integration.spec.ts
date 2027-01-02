import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';
import { resolveMigrationDbCredentials } from '../../db-credentials';
import { grantTenantSchemaAppPrivileges } from '../../tenant-schema-app-grants';
import { applyTenantMigrationsInOrder, createTenantDataSource } from './runner';
import { TRANSITION_RETENTION_ANONYMIZED_SENTINEL } from './134_anonymize_execution_order_transition_retention';
import { ExtendExecutionOrderRetention2580000000258 } from './258_extend_execution_order_retention';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const enabled = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describePg = enabled ? describe : describe.skip;
if (enabled && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(process.env['DB_NAME'] ?? '')) {
  throw new Error('La integración 258 requiere una base de pruebas aprobada.');
}
jest.setTimeout(900_000);

describePg('258 — ampliar el plazo del historial contra PostgreSQL real', () => {
  const schema = ephemeralSchemaName('tenant_it258_');
  const tenantId = randomUUID();
  const migration = new ExtendExecutionOrderRetention2580000000258();
  const connection = (credentials: { username: string; password: string }) =>
    new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'] ?? 'localhost',
      port: Number(process.env['DB_PORT'] ?? 5432),
      ...credentials,
      database: process.env['DB_NAME'] ?? 'test',
      synchronize: false,
      logging: false,
    });
  let ds: DataSource;
  let qr: QueryRunner;

  /**
   * Orden con un bloqueo anotado y su cierre. `closedAt` es una expresión SQL; `seat: false` deja
   * el cierre solo en `closed_at`.
   */
  const seed = async (
    closedAt: string,
    options: { months?: number; status?: string; annulled?: boolean; seat?: boolean } = {},
  ) => {
    const id = randomUUID();
    const status = options.status ?? 'COMPLETED';
    const open = status === 'BLOCKED';
    await qr.query(
      `INSERT INTO execution_orders
        (id, tenant_id, execution_order_number, origin_context, origin_ref_id, customer_display_label,
         work_summary, work_type, status, is_annulled, closed_at, retention_extension_months)
       VALUES ($1, $2, $3, 'MANUAL', $3, 'Cliente sintético', 'Trabajo sintético', 'SUPPORT',
               $4::execution_order_status, $5, ${open ? 'NULL' : closedAt}, $6)`,
      [
        id,
        tenantId,
        `OT-${id.slice(0, 8)}`,
        status,
        options.annulled ?? false,
        options.months ?? 0,
      ],
    );
    const seat = (from: string, to: string, at: string, reason: string | null) =>
      qr.query(
        `INSERT INTO execution_order_status_transitions
          (id, tenant_id, execution_order_id, from_status, to_status, changed_at, changed_by, reason, note)
         VALUES ($1, $2, $3, $4::execution_order_status, $5::execution_order_status, ${at}, $6, $7, $8)`,
        [randomUUID(), tenantId, id, from, to, randomUUID(), reason, reason && 'Nota sintética'],
      );
    await seat('IN_PROGRESS', 'BLOCKED', `${closedAt} - INTERVAL '1 day'`, 'OTHER');
    if (!open && options.seat !== false) await seat('IN_PROGRESS', status, closedAt, null);
    return id;
  };
  const ago = (months: number) => `NOW() - make_interval(months => ${months})`;

  /** Órdenes con algún asiento ya purgado. */
  const purgedOrders = async () =>
    (
      (await qr.query(
        `SELECT DISTINCT execution_order_id AS id FROM execution_order_status_transitions
          WHERE changed_by = $1 ORDER BY 1`,
        [TRANSITION_RETENTION_ANONYMIZED_SENTINEL],
      )) as Array<{ id: string }>
    ).map((row) => row.id);
  const purge = (runner = qr) =>
    runner.query(
      'SELECT status_transitions_anonymized::int AS total FROM purge_execution_order_retention_batch(500)',
    ) as Promise<Array<{ total: number }>>;
  const expiry = async (closedAt: string, months: number) => {
    const [row] = (await qr.query(
      `SELECT execution_order_history_expires_at($1, $2, $3::timestamptz, $4) AS at`,
      [tenantId, randomUUID(), closedAt, months],
    )) as Array<{ at: Date | null }>;
    return row?.at?.toISOString() ?? null;
  };

  beforeAll(async () => {
    ds = connection(resolveMigrationDbCredentials());
    await ds.initialize();
    qr = ds.createQueryRunner();
    await qr.query(`CREATE SCHEMA "${schema}"`);
    await qr.query(
      `INSERT INTO public.tenants (id,name,slug,schema_name,contact_email,status)
       VALUES ($1,'Fixture 258',$2,$2,'c258@invalid.example','INACTIVE')`,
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

  afterEach(async () => {
    if (qr.isTransactionActive) await qr.rollbackTransaction();
    await qr.query('TRUNCATE execution_order_status_transitions, execution_orders CASCADE');
  });

  afterAll(async () => {
    if (qr && !qr.isReleased) await qr.release();
    if (ds?.isInitialized) {
      await ds.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await ds.query('DELETE FROM public.tenants WHERE id=$1', [tenantId]);
      await ds.destroy();
    }
  });

  it('con 6 meses ampliados conserva los datos a los 25 meses y los pierde a los 30', async () => {
    await seed(ago(25), { months: 6 });
    await seed(`${ago(30)} + INTERVAL '2 days'`, { months: 6 });
    await seed(ago(47), { months: 24 });
    const at30 = await seed(ago(30), { months: 6 });
    const notExtended = await seed(ago(25));
    await purge();
    expect(await purgedOrders()).toEqual([at30, notExtended].sort());
  });

  it('sin ampliar purga exactamente lo mismo que la función de la 257', async () => {
    const cases = [
      ago(23),
      `${ago(24)} + INTERVAL '1 hour'`,
      `${ago(24)} - INTERVAL '1 hour'`,
      ago(25),
      ago(60),
    ];
    for (const closedAt of cases) {
      await seed(closedAt);
      await seed(closedAt, { seat: false });
      await seed(closedAt, { status: 'CANCELLED', annulled: true });
      await seed(closedAt, { status: 'NOT_EXECUTED' });
      await seed(closedAt, { status: 'BLOCKED' });
    }
    // Una corrección posterior no reinicia el plazo.
    const corrected = await seed(ago(25));
    await qr.query(
      `INSERT INTO execution_order_status_transitions
        (tenant_id, execution_order_id, from_status, to_status, changed_at, changed_by, correction_of_id)
       SELECT tenant_id, execution_order_id, to_status, to_status, NOW(), changed_by, id
         FROM execution_order_status_transitions
        WHERE execution_order_id = $1 AND to_status = 'COMPLETED'`,
      [corrected],
    );

    await qr.startTransaction();
    await migration.down(qr);
    await purge();
    const with257 = await purgedOrders();
    await qr.rollbackTransaction();
    expect(await purgedOrders()).toEqual([]);

    await purge();
    expect(with257).toContain(corrected);
    expect(with257).toHaveLength(13);
    expect(await purgedOrders()).toEqual(with257);
  });

  it('el vencimiento no depende de la zona de la conexión y suma en un solo intervalo', async () => {
    const zones = ['UTC', 'America/Bogota', 'Pacific/Auckland', 'America/New_York'];
    for (const zone of zones) {
      await qr.query(`SELECT set_config('TimeZone', $1, false)`, [zone]);
      expect(await expiry('2026-03-31T02:30:00Z', 0)).toBe('2028-03-31T02:30:00.000Z');
      // 24 + 6 de una vez: el 31 de agosto cae en febrero, sin pasar antes por otra fecha.
      expect(await expiry('2026-08-31T02:30:00Z', 6)).toBe('2029-02-28T02:30:00.000Z');
      // Única diferencia con la 257, que vencía el 1 de marzo.
      expect(await expiry('2028-02-29T12:00:00Z', 0)).toBe('2030-02-28T12:00:00.000Z');
    }
    await qr.query('RESET TimeZone');
    const [row] = (await qr.query(
      'SELECT execution_order_history_expires_at($1, $2, NULL, 0) AS at',
      [tenantId, randomUUID()],
    )) as Array<{ at: Date | null }>;
    expect(row?.at).toBeNull();
  });

  it('salta las órdenes que otra conexión tiene bloqueadas y las trata en la corrida siguiente', async () => {
    const busy = await seed(ago(26));
    const busyExtended = await seed(ago(26));
    const free = await seed(ago(25));
    const other = ds.createQueryRunner();
    try {
      await other.startTransaction();
      await other.query(
        `SELECT 1 FROM "${schema}".execution_orders WHERE id = ANY($1) FOR UPDATE`,
        [[busy, busyExtended]],
      );
      await qr.query(`SET lock_timeout = '1s'`);
      await purge();
      expect(await purgedOrders()).toEqual([free]);
      await other.query(
        `UPDATE "${schema}".execution_orders SET retention_extension_months = 6 WHERE id = $1`,
        [busyExtended],
      );
      await other.commitTransaction();
    } finally {
      if (other.isTransactionActive) await other.rollbackTransaction();
      await other.release();
      await qr.query('RESET lock_timeout');
    }
    await purge();
    expect(await purgedOrders()).toEqual([busy, free].sort());
  });

  it('relee los meses al bloquear: respeta una ampliación confirmada con la purga ya en marcha', async () => {
    const extended = await seed(ago(25));
    const other = ds.createQueryRunner();
    try {
      // La orden ya se leyó sin ampliar cuando el cálculo se detiene aquí.
      await qr.query(`
        ALTER FUNCTION execution_order_history_expires_at(UUID, UUID, TIMESTAMPTZ, INTEGER)
          RENAME TO real_expiry;
        CREATE FUNCTION execution_order_history_expires_at(UUID, UUID, TIMESTAMPTZ, INTEGER)
          RETURNS TIMESTAMPTZ LANGUAGE plpgsql AS $$
        BEGIN PERFORM pg_sleep(0.5); RETURN real_expiry($1, $2, $3, $4); END $$`);
      const running = purge();
      await new Promise((resolve) => setTimeout(resolve, 200));
      await other.query(
        `UPDATE "${schema}".execution_orders SET retention_extension_months = 6 WHERE id = $1`,
        [extended],
      );
      await running;
      expect(await purgedOrders()).toEqual([]);
    } finally {
      await other.release();
      await qr.query(`
        DROP FUNCTION execution_order_history_expires_at(UUID, UUID, TIMESTAMPTZ, INTEGER);
        ALTER FUNCTION real_expiry(UUID, UUID, TIMESTAMPTZ, INTEGER)
          RENAME TO execution_order_history_expires_at`);
    }
  });

  it('el rol con el que corre el worker puede purgar y respeta la ampliación', async () => {
    await seed(ago(25), { months: 6 });
    const expired = await seed(ago(25));
    const username = process.env['DB_APP_USER'] ?? process.env['DB_USER'] ?? 'iwana_app';
    await grantTenantSchemaAppPrivileges(ds, schema, { appRole: username });
    const app = connection({
      username,
      password: process.env['DB_APP_PASSWORD'] ?? process.env['DB_PASSWORD'] ?? '',
    });
    await app.initialize();
    const session = app.createQueryRunner();
    try {
      await session.startTransaction();
      await session.query(`SET LOCAL search_path TO "${schema}"`);
      expect(await session.query('SELECT current_user AS role')).toEqual([{ role: username }]);
      await session.query(`SELECT * FROM "${schema}".purge_execution_order_retention_batch(500)`);
      await session.commitTransaction();
    } finally {
      await session.release();
      await app.destroy();
    }
    expect(await purgedOrders()).toEqual([expired]);
  });

  it.each([-1, 25])('la base rechaza %i meses', async (months) => {
    await expect(seed(ago(1), { months })).rejects.toThrow(
      /chk_execution_orders_retention_extension/,
    );
  });

  it('up → down → up: con ampliaciones se niega; al forzarlo, la purga borra lo ampliado', async () => {
    const extended = await seed(ago(25), { months: 12 });
    await expect(migration.down(qr)).rejects.toThrow(/plazo ampliado/);
    await purge();
    expect(await purgedOrders()).toEqual([]);

    const variable = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';
    const previous = process.env[variable];
    process.env[variable] = 'true';
    try {
      await migration.down(qr);
    } finally {
      if (previous === undefined) delete process.env[variable];
      else process.env[variable] = previous;
    }
    const leftovers = await qr.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = $1 AND column_name = 'retention_extension_months'
       UNION ALL
       SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = $1 AND p.proname = 'execution_order_history_expires_at'`,
      [schema],
    );
    expect(leftovers).toEqual([]);
    await purge();
    expect(await purgedOrders()).toEqual([extended]);

    await migration.up(qr);
    await seed(ago(25), { months: 6 });
    await purge();
    expect(await purgedOrders()).toEqual([extended]);
  });
});
