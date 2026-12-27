import { randomUUID } from 'node:crypto';

import { DataSource, QueryRunner } from 'typeorm';

import { resolveMigrationDbCredentials } from '../../db-credentials';
import { UniqueActiveSlaPolicyScope2520000000252 } from './252_unique_active_sla_policy_scope';
import { ephemeralSchemaName } from '../../../test/ephemeral-schema';

const SCHEMA = ephemeralSchemaName('tenant_sla_scope_252_');
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const INTEGRATION_DATABASE_NAME = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;

if (dbAvailable && !INTEGRATION_DATABASE_NAME.test(process.env['DB_NAME'] ?? '')) {
  throw new Error(
    'Integración 252: DB_NAME debe ser dbiw, test o iwana_it_*; solo crea y limpia un schema efímero.',
  );
}

/** Migración 252 (MOD00): una regla de tiempos de atención activa por combinación. */
describeWithDb('Migración 252 — regla activa única', () => {
  let dataSource: DataSource | undefined;
  let runner: QueryRunner | undefined;
  const migration = new UniqueActiveSlaPolicyScope2520000000252();
  const tenantId = randomUUID();

  function qr(): QueryRunner {
    if (!runner) throw new Error('QueryRunner de integración no inicializado.');
    return runner;
  }

  const add = (name: string, type: string | null, priority: string | null, daysAgo: number) =>
    qr().query(
      `INSERT INTO ticket_sla_policies
         (tenant_id, name, applies_to_type, applies_to_priority, created_at)
       VALUES ($1, $2, $3, $4, now() - make_interval(days => $5))`,
      [tenantId, name, type, priority, daysAgo],
    );
  const active = async () =>
    (
      (await qr().query(
        'SELECT name FROM ticket_sla_policies WHERE is_active ORDER BY name',
      )) as Array<{ name: string }>
    ).map((row) => row.name);

  /** Como el runner: cada migración va dentro de una transacción. */
  const inTransaction = async (operation: () => Promise<void>) => {
    await qr().startTransaction();
    try {
      await operation();
      await qr().commitTransaction();
    } catch (error) {
      await qr().rollbackTransaction();
      throw error;
    }
  };
  const auditRows = async () =>
    (await qr().query(
      `SELECT p.name, a.tenant_id, a.user_id, a.action, a.entity_type, a.old_value, a.new_value
         FROM audit_logs a JOIN ticket_sla_policies p ON p.id::text = a.entity_id
        ORDER BY p.name`,
    )) as Array<Record<string, unknown>>;
  const deactivation = (name: string) => ({
    name,
    tenant_id: tenantId,
    user_id: null,
    action: 'UPDATE',
    entity_type: 'TicketSlaPolicy',
    old_value: { isActive: true },
    new_value: { isActive: false, reason: 'MIGRACION_252', _auditChangedFields: ['isActive'] },
  });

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
      CREATE TABLE ticket_sla_policies (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
        name varchar(100) NOT NULL, applies_to_type varchar(50), applies_to_priority varchar(50),
        is_active boolean NOT NULL DEFAULT TRUE,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now())
    `);
    // Columnas de `audit_logs` tal como las crea la migración tenant 000.
    await runner.query(`
      CREATE TABLE audit_logs (
        id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY, tenant_id uuid NOT NULL,
        user_id uuid, action varchar(50) NOT NULL, entity_type varchar(100) NOT NULL,
        entity_id varchar(100) NOT NULL, old_value jsonb, new_value jsonb,
        ip_address varchar(45), user_agent varchar(512), request_id varchar(100),
        created_at timestamptz NOT NULL DEFAULT now())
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

  it('up deja activa la más reciente de cada combinación sin borrar, y down quita el índice', async () => {
    await add('general vieja', null, null, 3);
    await add('general nueva', null, null, 1);
    await add('tipo y prioridad vieja', 'QUESTION', 'HIGH', 2);
    await add('tipo y prioridad nueva', 'QUESTION', 'HIGH', 1);
    await add('pqr', 'PQR', null, 1);
    await add('valor libre', 'OTRO', 'x', 1);
    await add('cadena vacía', '', null, 1);

    await inTransaction(() => migration.up(qr()));

    const survivors = [
      'cadena vacía',
      'general nueva',
      'pqr',
      'tipo y prioridad nueva',
      'valor libre',
    ];
    expect(await active()).toEqual(survivors);
    const total = async () =>
      (
        (await qr().query('SELECT count(*)::int AS n FROM ticket_sla_policies')) as Array<{
          n: number;
        }>
      )[0]?.n;
    expect(await total()).toBe(7);
    const firstPass = [deactivation('general vieja'), deactivation('tipo y prioridad vieja')];
    expect(await auditRows()).toEqual(firstPass);
    await expect(add('otra general', null, null, 0)).rejects.toThrow(
      'uq_ticket_sla_policies_active_scope',
    );

    await inTransaction(() => migration.down(qr()));
    expect(await auditRows()).toEqual(firstPass);
    expect(await active()).toEqual(survivors);
    await expect(add('otra general', null, null, 0)).resolves.toBeDefined();

    await inTransaction(() => migration.up(qr()));
    expect(await active()).toContain('otra general');
    expect(await active()).not.toContain('general nueva');
    expect(await auditRows()).toEqual([deactivation('general nueva'), ...firstPass]);
  });

  it('nadie crea una regla entre la limpieza y el índice', async () => {
    await inTransaction(() => migration.down(qr()));
    const other = dataSource!.createQueryRunner();
    await other.connect();
    let concurrentInsert = 'sin intentar';
    const spied = {
      query: async (sql: string, params?: unknown[]) => {
        const result = (await qr().query(sql, params)) as unknown;
        if (sql.includes('UPDATE ticket_sla_policies')) {
          try {
            await other.startTransaction();
            await other.query(`SET LOCAL lock_timeout = '300ms'`);
            await other.query(
              `INSERT INTO "${SCHEMA}".ticket_sla_policies (tenant_id, name, applies_to_priority)
               VALUES ($1, 'en carrera', 'CARRERA')`,
              [tenantId],
            );
            await other.commitTransaction();
            concurrentInsert = 'insertada';
          } catch (error) {
            await other.rollbackTransaction();
            concurrentInsert = (error as Error).message;
          }
        }
        return result;
      },
    } as unknown as QueryRunner;

    try {
      await inTransaction(() => migration.up(spied));
    } finally {
      await other.release();
    }
    expect(concurrentInsert).toContain('lock timeout');
  });
});
