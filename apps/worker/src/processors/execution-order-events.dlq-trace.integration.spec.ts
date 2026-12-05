/**
 * Rastro durable de un evento de inventario que termina sin procesarse (PostgreSQL real).
 *
 * Regresión cubierta: si el payload del evento no trae los ids de inventario válidos, el
 * diagnóstico de inventario quedaba sin identificadores y el procesador de la DLQ lo descartaba:
 * outbox.last_error seguía en NULL y no había fila inbox terminal. Ahora cae al diagnóstico
 * genérico, que conserva solo los ids que pasan UUID.
 *
 * Ejecutar con: R0_3_REAL_DB=1 DB_NAME=test pnpm --filter @iwana/worker
 * test:integration -- execution-order-events.dlq-trace
 */
import { existsSync, readFileSync } from 'fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'path';
import { Pool } from 'pg';
import { DataSource } from 'typeorm';
import type { Job, Queue } from 'bullmq';
import { ConfigService } from '@nestjs/config';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import type { OperationalEventEnvelopeV1 } from '@iwana/shared';
import { UnrecoverableError } from 'bullmq';
import { ExecutionOrderContractReliability0900000000000 } from '../../../../packages/database/src/migrations/tenant/090_execution_order_contract_reliability';
import { ExtendVisitRequestStatusAndOutboxOccurredAt0930000000000 } from '../../../../packages/database/src/migrations/tenant/093_extend_visit_request_status_and_outbox_occurred_at';
import { ephemeralSchemaName } from '../../../../packages/database/test/ephemeral-schema';
import { ExecutionOrderEventsProcessor } from './execution-order-events.processor';
import { ExecutionOrderDlqProcessor } from './execution-order-dlq.processor';

const { isDisposableIntegrationDatabase } =
  require('../../../../packages/database/test/integration-tenant-guard') as {
    isDisposableIntegrationDatabase: (name: string) => boolean;
  };

function loadWorkspaceEnv(): void {
  if (process.env.DB_HOST && process.env.DB_PASSWORD) return;
  for (const envPath of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')]) {
    if (!existsSync(envPath)) continue;
    for (const rawLine of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      const separator = line.indexOf('=');
      if (!line || line.startsWith('#') || separator <= 0) continue;
      const key = line.slice(0, separator).trim();
      const value = line
        .slice(separator + 1)
        .trim()
        .replace(/^['"]|['"]$/g, '');
      if (process.env[key] === undefined) process.env[key] = value;
    }
    break;
  }
}

loadWorkspaceEnv();

const INTEGRATION_DB_NAME = process.env.DB_NAME ?? 'test';
const CLOSED_VERSION = 4;

type ExecutionEventJob = Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>;

describe('DLQ de inventario con payload inválido deja rastro durable (PostgreSQL real)', () => {
  let database: Pool | undefined;
  let events: ExecutionOrderEventsProcessor | undefined;
  let dlq: ExecutionOrderDlqProcessor | undefined;
  let tenantId = '';
  const schemaName = ephemeralSchemaName('tenant_eo_dlq_trace_');
  const executionOrderId = '00000000-0000-4000-8000-0000000000c1';
  const eventId = '00000000-0000-4000-8000-0000000000c2';
  const correlationId = '00000000-0000-4000-8000-0000000000c3';
  const added: Array<{ name: string; data: unknown }> = [];

  beforeAll(async () => {
    if (!isDisposableIntegrationDatabase(INTEGRATION_DB_NAME)) {
      throw new Error(
        `[BLOCKED] La prueba registra una empresa sintética: solo corre con DB_NAME=test (recibido "${INTEGRATION_DB_NAME}").`,
      );
    }
    if (process.env.R0_3_REAL_DB !== '1') {
      throw new Error(
        '[BLOCKED] La prueba requiere PostgreSQL real. Configure R0_3_REAL_DB=1 y DB_* antes de ejecutar.',
      );
    }

    const connection = {
      host: process.env.DB_HOST ?? 'localhost',
      port: Number.parseInt(process.env.DB_PORT ?? '5433', 10),
      user: process.env.DB_USER ?? 'iwana',
      password: process.env.DB_PASSWORD ?? '',
      database: INTEGRATION_DB_NAME,
    };
    database = new Pool({ ...connection, max: 2 });
    await database.query(`CREATE SCHEMA "${schemaName}"`);
    tenantId =
      (
        await database.query<{ id: string }>(
          `INSERT INTO public.tenants (name, slug, schema_name, status, contact_email)
           VALUES ('Rastro DLQ OT', $1, $2, 'ACTIVE', 'eo-dlq-trace@invalid.test')
           ON CONFLICT (schema_name) DO UPDATE SET status = 'ACTIVE'
           RETURNING id::text AS id`,
          [`eo-dlq-trace-${process.pid}`, schemaName],
        )
      ).rows[0]?.id ?? '';
    if (!tenantId) throw new Error('[BLOCKED] No fue posible crear el tenant de integración.');

    // Esquema mínimo que lee la proyección de cierre; outbox e inbox salen de 090 y 093.
    await database.query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto"`);
    await database.query(`
      CREATE TABLE "${schemaName}".execution_orders (
        id UUID NOT NULL, tenant_id UUID NOT NULL, schedule_event_id UUID,
        work_type VARCHAR(40) NOT NULL, task_id VARCHAR(80)
      )
    `);
    await database.query(
      `CREATE TYPE "${schemaName}".visit_request_status
         AS ENUM ('CREATED', 'CANCELLED', 'REJECTED', 'EXPIRED')`,
    );
    await database.query(`
      CREATE TABLE "${schemaName}".visit_requests (
        id UUID NOT NULL, tenant_id UUID NOT NULL, execution_order_id UUID NOT NULL,
        status "${schemaName}".visit_request_status NOT NULL, updated_at TIMESTAMPTZ
      )
    `);
    const migrationDataSource = new DataSource({
      type: 'postgres',
      host: connection.host,
      port: connection.port,
      username: connection.user,
      password: connection.password,
      database: INTEGRATION_DB_NAME,
      synchronize: false,
      extra: { max: 1, options: `-c search_path="${schemaName}"` },
    });
    await migrationDataSource.initialize();
    try {
      const runner = migrationDataSource.createQueryRunner();
      await runner.connect();
      await runner.query(`SET search_path TO "${schemaName}"`);
      await new ExecutionOrderContractReliability0900000000000().up(runner);
      await new ExtendVisitRequestStatusAndOutboxOccurredAt0930000000000().up(runner);
      await runner.release();
    } finally {
      await migrationDataSource.destroy();
    }

    const values: Record<string, unknown> = {
      DB_HOST: connection.host,
      DB_PORT: connection.port,
      DB_USER: connection.user,
      DB_PASSWORD: connection.password,
      DB_NAME: INTEGRATION_DB_NAME,
    };
    const config = {
      get: <T>(key: string, fallback?: T): T => (values[key] as T | undefined) ?? (fallback as T),
    } as unknown as ConfigService;
    const dlqQueue = {
      add: jest.fn(async (name: string, data: unknown) => {
        added.push({ name, data });
      }),
    };
    const unused = { add: jest.fn(async () => undefined) };
    events = new ExecutionOrderEventsProcessor(
      config,
      dlqQueue as unknown as Queue,
      unused as unknown as Queue,
    );
    dlq = new ExecutionOrderDlqProcessor(
      config,
      unused as unknown as Queue,
      { register: jest.fn() } as never,
    );
  });

  afterAll(async () => {
    for (const processor of [events, dlq]) {
      if (processor) {
        await (processor as unknown as { pool: Pool }).pool.end().catch(() => undefined);
      }
    }
    if (!database) return;
    for (const table of [
      'execution_order_outbox_events',
      'execution_order_inbox_events',
      'execution_order_idempotency_records',
      'execution_order_audit_intents',
      'visit_requests',
      'execution_orders',
    ]) {
      await database
        .query(`DROP TABLE IF EXISTS "${schemaName}"."${table}"`)
        .catch(() => undefined);
    }
    await database
      .query(`DROP TYPE IF EXISTS "${schemaName}".visit_request_status`)
      .catch(() => undefined);
    await database.query(`DROP SCHEMA IF EXISTS "${schemaName}"`).catch(() => undefined);
    await database
      .query(`DELETE FROM public.tenants WHERE schema_name = $1`, [schemaName])
      .catch(() => undefined);
    await database.end().catch(() => undefined);
  });

  async function failEvent(options: {
    id: string;
    eventType: 'InventoryConsumptionRequestedV2' | 'InventoryConsumptionReversalRequestedV1';
    payload: Record<string, unknown>;
    seedOutbox?: boolean;
    outboxVersion?: number;
    jobVersion?: number | undefined;
  }): Promise<{ remove: jest.Mock }> {
    if (!events || !dlq || !database) throw new Error('[BLOCKED] El setup PostgreSQL no terminó.');
    const occurredAt = new Date().toISOString();
    if (options.seedOutbox !== false) {
      await database.query(
        `INSERT INTO "${schemaName}".execution_order_outbox_events
           (event_id, tenant_id, aggregate_id, aggregate_version, event_type, payload,
            correlation_id, occurred_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
        [
          options.id,
          tenantId,
          executionOrderId,
          options.outboxVersion ?? 1,
          options.eventType,
          JSON.stringify(options.payload),
          correlationId,
          occurredAt,
        ],
      );
    }
    const remove = jest.fn(async () => undefined);
    added.length = 0;
    await events.onFailed(
      {
        data: {
          tenantId,
          envelope: {
            eventId: options.id,
            eventType: options.eventType,
            tenantId,
            aggregateId: executionOrderId,
            ...(options.jobVersion === undefined ? {} : { aggregateVersion: options.jobVersion }),
            occurredAt,
            correlationId,
            payload: options.payload,
          },
        },
        attemptsMade: 1,
        opts: { attempts: 8 },
        remove,
      } as unknown as ExecutionEventJob,
      new UnrecoverableError('INVENTORY_OUTBOX_EVENT_MISMATCH'),
    );
    expect(added).toHaveLength(1);
    expect(remove).toHaveBeenCalledTimes(1);
    await dlq.process({ data: added[0]?.data } as never);
    return { remove };
  }

  async function readTrace(id: string) {
    if (!database) throw new Error('[BLOCKED] El setup PostgreSQL no terminó.');
    const outbox = await database.query<{ last_error: string | null }>(
      `SELECT last_error FROM "${schemaName}".execution_order_outbox_events WHERE event_id = $1`,
      [id],
    );
    const inbox = await database.query<{
      last_error: string | null;
      processed_at: Date | null;
      aggregate_id: string;
      aggregate_version: number;
    }>(
      `SELECT last_error, processed_at, aggregate_id, aggregate_version
         FROM "${schemaName}".execution_order_inbox_events
        WHERE tenant_id = $1 AND consumer = 'mod11-dlq-terminal' AND event_id = $2`,
      [tenantId, id],
    );
    return { outbox: outbox.rows[0]?.last_error ?? null, inbox: inbox.rows };
  }

  function expectTrace(trace: Awaited<ReturnType<typeof readTrace>>, version = 1): void {
    expect(JSON.parse(trace.outbox ?? 'null')).toMatchObject({
      attemptsMade: 1,
      errorType: 'UnrecoverableError',
    });
    expect(trace.inbox).toHaveLength(1);
    expect(trace.inbox[0]).toMatchObject({
      last_error: 'DLQ: UnrecoverableError',
      processed_at: null,
      aggregate_id: executionOrderId,
      aggregate_version: version,
    });
  }

  it('inventoryRequestId inválido: deja last_error en el outbox y la fila inbox terminal', async () => {
    const id = '00000000-0000-4000-8000-0000000000c2';
    await failEvent({
      id,
      eventType: 'InventoryConsumptionRequestedV2',
      payload: { executionOrderId, inventoryRequestId: 'NO-ES-UUID' },
      jobVersion: 1,
    });
    expectTrace(await readTrace(id));
  });

  it('reversalRequestId inválido: deja rastro durable', async () => {
    const id = '00000000-0000-4000-8000-0000000000c4';
    await failEvent({
      id,
      eventType: 'InventoryConsumptionReversalRequestedV1',
      payload: { executionOrderId, reversalRequestId: 'NO-ES-UUID' },
      jobVersion: 1,
    });
    expectTrace(await readTrace(id));
  });

  it('ambos ids ausentes: deja rastro durable', async () => {
    const id = '00000000-0000-4000-8000-0000000000c5';
    await failEvent({
      id,
      eventType: 'InventoryConsumptionRequestedV2',
      payload: { executionOrderId },
      jobVersion: 1,
    });
    expectTrace(await readTrace(id));
  });

  it('aggregateVersion ausente en el job: el rastro toma la versión del outbox', async () => {
    const id = '00000000-0000-4000-8000-0000000000c6';
    await failEvent({
      id,
      eventType: 'InventoryConsumptionRequestedV2',
      payload: { executionOrderId },
      outboxVersion: 7,
      jobVersion: undefined,
    });
    expectTrace(await readTrace(id), 7);
  });

  it('outbox ausente: no escribe la fila inbox terminal y no falla', async () => {
    const id = '00000000-0000-4000-8000-0000000000c7';
    await failEvent({
      id,
      eventType: 'InventoryConsumptionRequestedV2',
      payload: { executionOrderId },
      seedOutbox: false,
      jobVersion: 1,
    });
    const trace = await readTrace(id);
    expect(trace.outbox).toBeNull();
    expect(trace.inbox).toHaveLength(0);
  });
});
