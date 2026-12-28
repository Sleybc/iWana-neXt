/**
 * Apagado con un job en curso, con el proceso real de la API (`src/main.ts`) y SIGTERM, como la
 * para Docker (ADR-105 §2, condición 6). El caso 2 usa el proceso que recupera el job del caso 1.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { Agent, get } from 'node:http';
import { createServer } from 'node:net';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker, type Job } from 'bullmq';
import { Client } from 'pg';
import { resolveMigrationDbCredentials } from '@iwana/db';
import {
  SEARCH_INDEX_JOB_USER_UPSERT,
  SEARCH_INDEX_QUEUE,
  USERS_BULK_CREATE_JOB,
  USERS_BULK_CREATE_QUEUE,
  UserRole,
} from '@iwana/shared';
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
import { signUsersBulkCreateJob } from './modules/users/users-bulk-create-signature';

const tenantSlug = process.env['E2E_TENANT_SLUG'];
const redisTestUrl = process.env['REDIS_TEST_URL'];
const describeWithInfra =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' &&
  /^(test|iwana_it_[a-z0-9_]+)$/u.test(process.env['DB_NAME'] ?? '') &&
  tenantSlug &&
  redisTestUrl
    ? describe
    : describe.skip;

const freePort = () =>
  new Promise<number>((done) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => done(port));
    });
  });

describeWithInfra('API: apagado con un job en curso (proceso real)', () => {
  const runTag = `shutdown-${randomBytes(4).toString('hex')}`;
  let env: Record<string, string>;
  let port: number;
  let schema: string;
  let tenantId: string;
  let locker: Client;
  let monitor: Client;
  let queue: Queue;
  let searchQueue: Queue;
  let app: AppProcess;

  const healthStatus = (agent: Agent | false) =>
    new Promise<number | string>((done) => {
      get({ host: '127.0.0.1', port, path: '/api/v1/health', agent }, (response) => {
        response.resume().on('end', () => done(response.statusCode!));
      }).on('error', (error: NodeJS.ErrnoException) => done(error.code!));
    });

  const emailsOf = (batch: string) =>
    [0, 1, 2].map((i) => `${runTag}-${batch}-${i}@example.invalid`);

  /** Encola un alta de tres filas cuya segunda espera a la transacción sin confirmar de `locker`. */
  async function enqueueHeldBatch(batch: string): Promise<Job> {
    const emails = emailsOf(batch);
    await locker.query('BEGIN');
    await locker.query(
      `INSERT INTO "${schema}".users (email, password_hash, role, tenant_id, email_hmac)
       VALUES ($1, 'x', 'SUPPORT', $2, $3)`,
      [emails[1], tenantId, randomUUID()],
    );
    const payload = {
      tenantId,
      schemaName: schema,
      tenantSlug: tenantSlug!,
      actorUserId: randomUUID(),
      actorType: 'tenant' as const,
      ipAddress: '127.0.0.1',
      idempotencyKey: `${runTag}-${batch}`,
      users: emails.map((email) => ({ email, role: UserRole.SUPPORT })),
    };
    const job = await queue.add(
      USERS_BULK_CREATE_JOB,
      signUsersBulkCreateJob(payload, { get: (key: string) => env[key] } as ConfigService),
      { jobId: `users-bulk-${tenantId}-${batch}`, attempts: 3, backoff: 1000 },
    );
    await waitUntilBlocking(monitor, locker);
    return job;
  }

  const waitCompleted = (jobId: string) =>
    waitFor(async () => (await queue.getJobState(jobId)) === 'completed', 'el job completado');

  /** Filas de usuario y auditorías CREATE por usuario del lote. */
  async function written(batch: string) {
    const users = await monitor.query<{ id: string; email: string }>(
      `SELECT id, email FROM "${schema}".users WHERE email = ANY($1) ORDER BY email`,
      [emailsOf(batch)],
    );
    const ids = users.rows.map((row) => row.id);
    const audits = await monitor.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM "${schema}".audit_logs
        WHERE entity_type = 'User' AND action = 'CREATE' AND entity_id::text = ANY($1)
        GROUP BY entity_id`,
      [ids],
    );
    return {
      ids,
      emails: users.rows.map((row) => row.email),
      audits: audits.rows.map((row) => row.total),
    };
  }

  beforeAll(async () => {
    const connection = appRedisConnection(redisTestUrl!, 11);
    port = await freePort();
    env = { ...appEnv(connection), PORT: String(port) };
    queue = new Queue(USERS_BULK_CREATE_QUEUE, { connection });
    searchQueue = new Queue(SEARCH_INDEX_QUEUE, { connection });
    await (await queue.client).flushdb();

    const { username, password } = resolveMigrationDbCredentials();
    const database = {
      host: env['DB_HOST'],
      port: Number(env['DB_PORT']),
      database: env['DB_NAME'],
      user: username,
      password,
    };
    locker = new Client(database);
    monitor = new Client(database);
    await Promise.all([locker.connect(), monitor.connect()]);
    const { rows } = await monitor.query<{ id: string; schema_name: string }>(
      'SELECT id, schema_name FROM public.tenants WHERE slug = $1',
      [tenantSlug],
    );
    tenantId = rows[0]!.id;
    schema = rows[0]!.schema_name;
  });

  afterAll(async () => {
    await killApps();
    await locker?.query('ROLLBACK');
    if (schema) {
      const own = `SELECT id FROM "${schema}".users WHERE email LIKE '${runTag}-%'`;
      // `audit_logs` es de solo inserción: sus filas quedan en la base desechable.
      await monitor.query(`DELETE FROM "${schema}".user_access_profiles WHERE user_id IN (${own})`);
      await monitor.query(`DELETE FROM "${schema}".users WHERE email LIKE '${runTag}-%'`);
    }
    await (await queue?.client)?.flushdb();
    await Promise.all([queue?.close(), searchQueue?.close(), locker?.end(), monitor?.end()]);
  });

  it('corte en seco: el job más largo que el margen se repite sin duplicar nada', async () => {
    const first = await startApp('api', env);
    const job = await enqueueHeldBatch('a');

    first.kill('SIGTERM');
    await sleep(1500);
    expect(first.alive()).toBe(true);
    first.kill('SIGKILL');
    await first.exited;
    await locker.query('ROLLBACK');
    expect(await job.getState()).toBe('active');

    await requeueStalled(Worker, queue, job.id!);
    app = await startApp('api', env);
    await waitCompleted(job.id!);

    expect((await queue.getJob(job.id!))!.attemptsStarted).toBe(2);
    expect(await written('a')).toMatchObject({ emails: emailsOf('a'), audits: [1, 1, 1] });
  });

  it('apagado ordenado: cierra el HTTP, termina el job y sale sin dejar avisos sin encolar', async () => {
    const keepAlive = new Agent({ keepAlive: true });
    expect(await healthStatus(keepAlive)).toBe(200);
    const job = await enqueueHeldBatch('b');

    app.kill('SIGTERM');
    await waitFor(async () => (await healthStatus(false)) === 'ECONNREFUSED', 'el HTTP cerrado');
    expect(app.alive()).toBe(true);
    await locker.query('ROLLBACK');

    expect(await app.exited).toEqual({ code: null, signal: 'SIGTERM' });
    keepAlive.destroy();
    const done = (await queue.getJob(job.id!))!;
    expect([await done.getState(), done.attemptsStarted]).toEqual(['completed', 1]);
    const { ids, emails } = await written('b');
    expect(emails).toEqual(emailsOf('b'));
    const notices = await Promise.all(
      ids.map((id) => searchQueue.getJob(`${SEARCH_INDEX_JOB_USER_UPSERT}-${tenantId}-${id}`)),
    );
    expect(notices.filter(Boolean)).toHaveLength(3);
  });
});
