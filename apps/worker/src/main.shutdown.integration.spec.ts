/**
 * Apagado con un job en curso, con el proceso real del worker (`src/main.ts`) y SIGTERM, como lo
 * para Docker (ADR-105 §2, condición 6). El caso 2 usa el proceso que recupera el job del caso 1.
 *
 * Ejecutar con: R0_3_REAL_DB=1 DB_NAME=test REDIS_TEST_URL=redis://… pnpm --filter @iwana/worker
 * test:integration main.shutdown
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Queue, Worker, type Job } from 'bullmq';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { resolveMigrationDbCredentials } from '../../../packages/database/src/db-credentials';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../packages/database/src/migrations/tenant/runner';
import { grantTenantSchemaAppPrivileges } from '../../../packages/database/src/tenant-schema-app-grants';
import {
  CRM_INSTALLATION_VISIT_EVENTS_QUEUE,
  OPERATIONS_EXECUTION_EVENTS_QUEUE,
} from '../../../packages/shared/src/constants/queue-names';
import {
  appEnv,
  appRedisConnection,
  killApps,
  requeueStalled,
  sleep,
  startApp,
  waitFor,
  waitUntilBlocking,
  type AppProcess,
} from '../../../packages/database/test/app-process';
import { ephemeralSchemaName } from '../../../packages/database/test/ephemeral-schema';

const { isDisposableIntegrationDatabase } =
  require('../../../packages/database/test/integration-tenant-guard') as {
    isDisposableIntegrationDatabase: (name: string) => boolean;
  };

const databaseName = process.env['DB_NAME'] ?? 'test';
const schemaName = ephemeralSchemaName('tenant_worker_stop_');
const tenantId = randomUUID();
const userId = randomUUID();

describe('Worker: apagado con un job en curso (proceso real)', () => {
  let env: Record<string, string>;
  let admin: DataSource;
  let locker: Client;
  let monitor: Client;
  let queue: Queue;
  let crmQueue: Queue;
  let app: AppProcess;
  let startedAt: Date;

  /** Orden de instalación de CRM con su visita; la fila de agenda queda retenida por `locker`. */
  async function enqueueHeldClose(): Promise<{ job: Job; orderId: string; eventId: string }> {
    const [orderId, visitId, eventId] = [randomUUID(), randomUUID(), randomUUID()];
    await monitor.query(
      `INSERT INTO "${schemaName}".schedule_events
        (id, tenant_id, type, status, title, scheduled_start_at, scheduled_end_at,
         assigned_user_id, execution_order_id, created_by)
       VALUES ($1, $2, 'INSTALLATION', 'SCHEDULED', 'Visita sintética',
               NOW() + INTERVAL '2 hours', NOW() + INTERVAL '3 hours', $3, $4, $3)`,
      [visitId, tenantId, userId, orderId],
    );
    await monitor.query(
      `INSERT INTO "${schemaName}".execution_orders
        (id, tenant_id, execution_order_number, origin_context, origin_ref_id,
         customer_display_label, work_type, work_summary, schedule_event_id)
       VALUES ($1, $2, $3, 'CRM', $4, 'Cliente sintético', 'INSTALLATION', 'Instalación', $5)`,
      [orderId, tenantId, `OT-${eventId.slice(0, 8)}`, randomUUID(), visitId],
    );
    await locker.query('BEGIN');
    await locker.query(`SELECT 1 FROM "${schemaName}".schedule_events WHERE id = $1 FOR UPDATE`, [
      visitId,
    ]);
    // Cierre y no inicio: es el evento que avisa a CRM, y lo hace tras el COMMIT.
    const envelope = {
      eventId,
      tenantId,
      eventType: 'ExecutionOrderClosedV1',
      aggregateId: orderId,
      aggregateVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: randomUUID(),
      payload: { executionOrderId: orderId, result: 'EXECUTED' },
    };
    // Sin `removeOnComplete`: el resultado se lee después.
    const job = await queue.add(
      'deliver-execution-event',
      { tenantId, envelope },
      { jobId: eventId, attempts: 8, backoff: 1000 },
    );
    await waitUntilBlocking(monitor, locker);
    return { job, orderId, eventId };
  }

  /** Inbox procesado, estado de la visita y avisos a CRM que dejó el evento. */
  async function projected(orderId: string, eventId: string) {
    const inbox = await monitor.query<{ processed: boolean }>(
      `SELECT processed_at IS NOT NULL AS processed
         FROM "${schemaName}".execution_order_inbox_events WHERE event_id = $1`,
      [eventId],
    );
    const visit = await monitor.query<{ status: string }>(
      `SELECT status::text AS status FROM "${schemaName}".schedule_events
        WHERE execution_order_id = $1`,
      [orderId],
    );
    const notices = await crmQueue.getJobs(['waiting', 'delayed', 'active', 'completed', 'failed']);
    return {
      inbox: inbox.rows.map((row) => row.processed),
      visit: visit.rows[0]?.status,
      crmNotices: notices.filter((notice) => notice.data.envelope.eventId === eventId).length,
    };
  }

  const delivered = { inbox: [true], visit: 'COMPLETED', crmNotices: 1 };

  beforeAll(async () => {
    const redisTestUrl = process.env['REDIS_TEST_URL'];
    if (!isDisposableIntegrationDatabase(databaseName)) {
      throw new Error(`[BLOCKED] Solo corre con DB_NAME=test (recibido "${databaseName}").`);
    }
    if (process.env['R0_3_REAL_DB'] !== '1' || !redisTestUrl) {
      throw new Error('[BLOCKED] Requiere R0_3_REAL_DB=1 y REDIS_TEST_URL.');
    }
    const connection = appRedisConnection(redisTestUrl, 12);
    env = { ...appEnv(connection), DB_NAME: databaseName };
    queue = new Queue(OPERATIONS_EXECUTION_EVENTS_QUEUE, { connection });
    crmQueue = new Queue(CRM_INSTALLATION_VISIT_EVENTS_QUEUE, { connection });
    await (await queue.client).flushdb();
    startedAt = new Date();

    const { username, password } = resolveMigrationDbCredentials();
    const database = {
      host: env['DB_HOST'] ?? '127.0.0.1',
      port: Number(env['DB_PORT'] ?? 5433),
      database: databaseName,
      password,
    };
    admin = new DataSource({ type: 'postgres', ...database, username, synchronize: false });
    await admin.initialize();
    await admin.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Apagado sintético', $2, $3, 'ACTIVE', 'apagado@example.invalid')`,
      [tenantId, `apagado-${tenantId.slice(0, 8)}`, schemaName],
    );
    await admin.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(admin, schemaName, `it-${schemaName}`);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    await grantTenantSchemaAppPrivileges(admin, schemaName);

    locker = new Client({ ...database, user: username });
    monitor = new Client({ ...database, user: username });
    await Promise.all([locker.connect(), monitor.connect()]);
  }, 180_000);

  afterAll(async () => {
    await killApps();
    await locker?.end();
    await monitor?.end();
    await (await queue?.client)?.flushdb();
    await Promise.all([queue?.close(), crmQueue?.close()]);
    if (!admin?.isInitialized) return;
    try {
      // Las muestras que el proceso guarda al arrancar.
      await admin.query('DELETE FROM public.platform_health_samples WHERE sampled_at >= $1', [
        startedAt,
      ]);
      await admin.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await admin.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await admin.destroy();
    }
  }, 60_000);

  it('corte en seco: el job más largo que el margen se repite y proyecta una sola vez', async () => {
    const first = await startApp('worker', env);
    const { job, orderId, eventId } = await enqueueHeldClose();

    first.kill('SIGTERM');
    await sleep(1500);
    expect(first.alive()).toBe(true);
    first.kill('SIGKILL');
    await first.exited;
    await locker.query('ROLLBACK');
    expect(await job.getState()).toBe('active');

    await requeueStalled(Worker, queue, job.id!);
    app = await startApp('worker', env);
    await waitFor(async () => (await job.getState()) === 'completed', 'el job completado');

    expect((await queue.getJob(job.id!))!.attemptsStarted).toBe(2);
    expect(await projected(orderId, eventId)).toEqual(delivered);
  }, 90_000);

  it('apagado ordenado: termina el job, avisa a CRM y sale solo', async () => {
    const { job, orderId, eventId } = await enqueueHeldClose();

    app.kill('SIGTERM');
    // No hay HTTP que observar: el margen deja que la señal llegue con el job retenido.
    await sleep(1500);
    expect(app.alive()).toBe(true);
    await locker.query('ROLLBACK');

    expect(await app.exited).toEqual({ code: null, signal: 'SIGTERM' });
    const done = (await queue.getJob(job.id!))!;
    expect([await done.getState(), done.attemptsStarted]).toEqual(['completed', 1]);
    expect(await projected(orderId, eventId)).toEqual(delivered);
  }, 60_000);
});
