/**
 * Visita reagendada (heredada `RESCHEDULED`) frente al worker, con PostgreSQL real y todas las
 * migraciones de tenant: el barrido la vence una vez pasada su hora, y el inicio de la orden la
 * pasa a En curso sin reactivar una visita cerrada. Corre sobre el esquema temporal de la suite.
 *
 * Ejecutar con: DB_NAME=test pnpm --filter @iwana/worker test:integration -- schedule-events.rescheduled-visit
 */
import { randomUUID } from 'node:crypto';
import type { Queue } from 'bullmq';
import { ConfigService } from '@nestjs/config';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Pool, type PoolClient } from 'pg';
import { DataSource } from 'typeorm';
import { resolveMigrationDbCredentials } from '../../../../packages/database/src/db-credentials';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../packages/database/test/ephemeral-schema';
import { ExecutionOrderEventsProcessor } from './execution-order-events.processor';
import { ExpiredScheduleEventsProcessor } from './expired-schedule-events.processor';

const { isDisposableIntegrationDatabase } =
  require('../../../../packages/database/test/integration-tenant-guard') as {
    isDisposableIntegrationDatabase: (name: string) => boolean;
  };

const databaseName = process.env['DB_NAME'] ?? 'test';
const schemaName = ephemeralSchemaName('tenant_wfm_resched_');
const tenantId = randomUUID();
const userId = randomUUID();

describe('Visita reagendada y worker (PostgreSQL real)', () => {
  let admin: DataSource;
  let pool: Pool;
  let client: PoolClient;
  let sweep: ExpiredScheduleEventsProcessor;
  let orders: ExecutionOrderEventsProcessor;

  const insertEvent = async (
    status: string,
    executionOrderId: string | null,
    endOffset: string,
  ) => {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO "${schemaName}".schedule_events
        (id, tenant_id, type, status, title, scheduled_start_at, scheduled_end_at,
         assigned_user_id, execution_order_id, created_by)
       VALUES ($1, $2, 'SUPPORT', $3, 'Visita sintética',
               NOW() + ($4::interval - INTERVAL '1 hour'), NOW() + $4::interval, $5, $6, $5)`,
      [id, tenantId, status, endOffset, userId, executionOrderId],
    );
    return id;
  };
  const statusOf = async (id: string) =>
    (
      await pool.query<{ status: string }>(
        `SELECT status::text AS status FROM "${schemaName}".schedule_events WHERE id = $1`,
        [id],
      )
    ).rows[0]!.status;

  beforeAll(async () => {
    if (!isDisposableIntegrationDatabase(databaseName)) {
      throw new Error(`[BLOCKED] Solo corre con DB_NAME=test (recibido "${databaseName}").`);
    }
    const credentials = resolveMigrationDbCredentials();
    const connection = {
      host: process.env['DB_HOST'] ?? '127.0.0.1',
      port: Number.parseInt(process.env['DB_PORT'] ?? '5433', 10),
    };
    admin = new DataSource({
      type: 'postgres',
      ...connection,
      username: credentials.username,
      password: credentials.password,
      database: databaseName,
      synchronize: false,
    });
    await admin.initialize();
    await admin.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Reagendada sintética', $2, $3, 'ACTIVE', 'resched@example.invalid')`,
      [tenantId, `resched-${tenantId.slice(0, 8)}`, schemaName],
    );
    await admin.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(admin, schemaName, `it-${schemaName}`);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    pool = new Pool({
      ...connection,
      user: credentials.username,
      password: credentials.password,
      database: databaseName,
      max: 4,
    });
    client = await pool.connect();
    const values: Record<string, unknown> = { ...process.env, ...{ DB_NAME: databaseName } };
    const config = { get: (key: string, fallback?: unknown) => values[key] ?? fallback };
    sweep = new ExpiredScheduleEventsProcessor(
      config as unknown as ConfigService,
      { add: async () => undefined } as unknown as Queue,
    );
    orders = new ExecutionOrderEventsProcessor(
      config as unknown as ConfigService,
      {} as Queue,
      {} as Queue,
      {} as Queue,
      {} as Queue,
    );
  }, 180_000);

  afterAll(async () => {
    client?.release();
    await pool?.end().catch(() => undefined);
    await (sweep as unknown as { pool?: Pool }).pool?.end().catch(() => undefined);
    await (orders as unknown as { pool?: Pool }).pool?.end().catch(() => undefined);
    if (!admin?.isInitialized) return;
    try {
      await admin.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await admin.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    } finally {
      await admin.destroy();
    }
  });

  it('el barrido vence la heredada RESCHEDULED pasada su hora y no toca las cerradas ni las vigentes', async () => {
    const past = await insertEvent('RESCHEDULED', null, '-2 hours');
    const future = await insertEvent('RESCHEDULED', null, '2 hours');
    const closed = await insertEvent('CANCELLED', null, '-2 hours');

    const marked = await (
      sweep as unknown as {
        processTenant: (c: PoolClient, t: { id: string; schemaName: string }) => Promise<number>;
      }
    ).processTenant(client, { id: tenantId, schemaName });

    expect(marked).toBe(1);
    expect(await statusOf(past)).toBe('EXPIRED');
    expect(await statusOf(future)).toBe('RESCHEDULED');
    expect(await statusOf(closed)).toBe('CANCELLED');
  });

  it('el barrido no vence una visita que se reagendó mientras corría (el filtro se repite en el UPDATE)', async () => {
    const moved = await insertEvent('SCHEDULED', null, '-2 hours');
    const mover = await pool.connect();
    try {
      // Otra transacción reagenda la visita y todavía no confirma: el SELECT del barrido aún ve la hora vieja.
      await mover.query('BEGIN');
      await mover.query(`SET LOCAL search_path TO "${schemaName}"`);
      await mover.query(
        `UPDATE schedule_events
            SET scheduled_start_at = NOW() + INTERVAL '3 hours',
                scheduled_end_at = NOW() + INTERVAL '4 hours'
          WHERE id = $1`,
        [moved],
      );
      const marking = (
        sweep as unknown as {
          processTenant: (c: PoolClient, t: { id: string; schemaName: string }) => Promise<number>;
        }
      ).processTenant(client, { id: tenantId, schemaName });
      // El UPDATE del barrido queda esperando la fila bloqueada.
      await new Promise((resolve) => setTimeout(resolve, 400));
      await mover.query('COMMIT');

      expect(await marking).toBe(0);
      expect(await statusOf(moved)).toBe('SCHEDULED');
    } finally {
      mover.release();
    }
  });

  it('el inicio de la orden pasa la heredada RESCHEDULED a En curso y no reactiva una visita cerrada', async () => {
    const orderId = randomUUID();
    const rescheduled = await insertEvent('RESCHEDULED', orderId, '2 hours');
    const otherOrderId = randomUUID();
    const closed = await insertEvent('COMPLETED', otherOrderId, '-2 hours');

    const start = async (executionOrderId: string) => {
      await client.query('BEGIN');
      try {
        await client.query(`SET LOCAL search_path TO "${schemaName}"`);
        await (
          orders as unknown as {
            applyExecutionOrderStarted: (
              c: PoolClient,
              tenant: string,
              event: { payload: { executionOrderId: string } },
              scheduleEventId: string | null,
            ) => Promise<void>;
          }
        ).applyExecutionOrderStarted(
          client,
          tenantId,
          { payload: { executionOrderId } },
          randomUUID(),
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    };
    await start(orderId);
    await start(otherOrderId);

    expect(await statusOf(rescheduled)).toBe('IN_PROGRESS');
    expect(await statusOf(closed)).toBe('COMPLETED');
  });

  describe('visita en pendientes (ADR-076 D7) cuya orden avanza en campo', () => {
    const project = async (
      method:
        | 'applyExecutionOrderStarted'
        | 'applyExecutionOrderBlocked'
        | 'applyExecutionOrderClosed'
        | 'applyExecutionOrderFollowUp',
      executionOrderId: string,
      result?: string,
    ) => {
      type Projection = (
        c: PoolClient,
        tenant: string,
        event: { payload: { executionOrderId: string; result?: string } },
        scheduleEventId: string | null,
      ) => Promise<void>;
      await client.query('BEGIN');
      try {
        await client.query(`SET LOCAL search_path TO "${schemaName}"`);
        await (orders as unknown as Record<typeof method, Projection>)[method](
          client,
          tenantId,
          { payload: { executionOrderId, ...(result ? { result } : {}) } },
          randomUUID(),
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    };
    const insertRemoved = async (status: string, orderId: string) => {
      const id = await insertEvent(status, orderId, '2 hours');
      await pool.query(
        `UPDATE "${schemaName}".schedule_events SET deleted_at = NOW() WHERE id = $1`,
        [id],
      );
      await pool.query(
        `INSERT INTO "${schemaName}".visit_requests
          (id, tenant_id, status, origin_context, work_type, priority, title, requested_by_user_id,
           schedule_event_id, execution_order_id)
         VALUES (gen_random_uuid(), $1, 'READY_TO_SCHEDULE', 'CRM', 'SUPPORT', 'NORMAL',
                 'Visita sintética', $2, $3, $4)`,
        [tenantId, userId, id, orderId],
      );
      return id;
    };
    const stateOf = async (id: string) =>
      (
        await pool.query(
          `SELECT se.status::text AS event, se.deleted_at IS NOT NULL AS removed,
                  vr.status::text AS request, se.scheduled_start_at AS start
             FROM "${schemaName}".schedule_events se
             JOIN "${schemaName}".visit_requests vr ON vr.schedule_event_id = se.id
            WHERE se.id = $1`,
          [id],
        )
      ).rows[0] as { event: string; removed: boolean; request: string; start: Date };

    it('el inicio la devuelve a la agenda con su horario, y el cierre sigue su curso', async () => {
      const orderId = randomUUID();
      const id = await insertRemoved('SCHEDULED', orderId);
      const { start } = await stateOf(id);

      await project('applyExecutionOrderStarted', orderId);
      expect(await stateOf(id)).toEqual({
        event: 'IN_PROGRESS',
        removed: false,
        request: 'IN_EXECUTION',
        start,
      });

      await project('applyExecutionOrderClosed', orderId, 'EXECUTED');
      expect(await stateOf(id)).toMatchObject({
        event: 'COMPLETED',
        removed: false,
        request: 'CLOSED',
      });
    });

    it.each<[string, Parameters<typeof project>[0], string | undefined, string, string]>([
      [
        'no ejecutada',
        'applyExecutionOrderClosed',
        'NOT_EXECUTED',
        'CANCELLED',
        'REQUIRES_RESCHEDULE',
      ],
      [
        'con seguimiento',
        'applyExecutionOrderFollowUp',
        undefined,
        'COMPLETED',
        'REQUIRES_RESCHEDULE',
      ],
      ['bloqueada', 'applyExecutionOrderBlocked', undefined, 'SCHEDULED', 'IN_EXECUTION'],
    ])(
      'si solo llega la proyección de una orden %s, también vuelve a la agenda',
      async (_name, method, result, event, request) => {
        const orderId = randomUUID();
        const id = await insertRemoved('SCHEDULED', orderId);

        await project(method, orderId, result);

        expect(await stateOf(id)).toMatchObject({ event, removed: false, request });
      },
    );

    it('una visita cancelada o fallida, ya retirada, no reaparece', async () => {
      for (const status of ['CANCELLED', 'NO_SHOW']) {
        const orderId = randomUUID();
        const id = await insertRemoved(status, orderId);

        await project('applyExecutionOrderClosed', orderId, 'NOT_EXECUTED');

        expect((await stateOf(id)).removed).toBe(true);
      }
    });
  });
});
