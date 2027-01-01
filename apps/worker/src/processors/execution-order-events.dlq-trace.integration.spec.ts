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
  const connection = () => ({
    host: process.env.DB_HOST ?? 'localhost',
    port: Number.parseInt(process.env.DB_PORT ?? '5433', 10),
    user: process.env.DB_USER ?? 'iwana',
    password: process.env.DB_PASSWORD ?? '',
    database: INTEGRATION_DB_NAME,
  });
  const schemaName = ephemeralSchemaName('tenant_eo_dlq_trace_');
  const markedSchemaName = ephemeralSchemaName('tenant_eo_dlq_mark_');
  const executionOrderId = '00000000-0000-4000-8000-0000000000c1';
  const eventId = '00000000-0000-4000-8000-0000000000c2';
  const correlationId = '00000000-0000-4000-8000-0000000000c3';
  const added: Array<{ name: string; data: unknown }> = [];
  const inventoryRequests = { add: jest.fn(async (..._args: unknown[]) => undefined) };

  // Esquema mínimo que lee la proyección de cierre; outbox e inbox salen de 090 y 093.
  async function provisionTenantSchema(name: string): Promise<void> {
    if (!database) throw new Error('[BLOCKED] El setup PostgreSQL no terminó.');
    const conn = connection();
    await database.query(`CREATE SCHEMA IF NOT EXISTS "${name}"`);
    await database.query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto"`);
    await database.query(`
      CREATE TABLE "${name}".execution_orders (
        id UUID NOT NULL, tenant_id UUID NOT NULL, schedule_event_id UUID,
        work_type VARCHAR(40) NOT NULL, task_id VARCHAR(80),
        is_annulled BOOLEAN NOT NULL DEFAULT FALSE
      )
    `);
    await database.query(
      `CREATE TYPE "${name}".visit_request_status
         AS ENUM ('CREATED', 'CANCELLED', 'REJECTED', 'EXPIRED')`,
    );
    await database.query(`
      CREATE TABLE "${name}".visit_requests (
        id UUID NOT NULL, tenant_id UUID NOT NULL, execution_order_id UUID NOT NULL,
        status "${name}".visit_request_status NOT NULL, updated_at TIMESTAMPTZ
      )
    `);
    const migrationDataSource = new DataSource({
      type: 'postgres',
      host: conn.host,
      port: conn.port,
      username: conn.user,
      password: conn.password,
      database: INTEGRATION_DB_NAME,
      synchronize: false,
      extra: { max: 1, options: `-c search_path="${name}"` },
    });
    await migrationDataSource.initialize();
    try {
      const runner = migrationDataSource.createQueryRunner();
      await runner.connect();
      await runner.query(`SET search_path TO "${name}"`);
      await new ExecutionOrderContractReliability0900000000000().up(runner);
      await new ExtendVisitRequestStatusAndOutboxOccurredAt0930000000000().up(runner);
      await runner.release();
    } finally {
      await migrationDataSource.destroy();
    }
  }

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

    const conn = connection();
    database = new Pool({ ...conn, max: 2 });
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

    await provisionTenantSchema(schemaName);

    const values: Record<string, unknown> = {
      DB_HOST: conn.host,
      DB_PORT: conn.port,
      DB_USER: conn.user,
      DB_PASSWORD: conn.password,
      DB_NAME: INTEGRATION_DB_NAME,
      INTERNAL_QUEUE_SIGNING_KEY: randomBytes(32).toString('base64'),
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
      inventoryRequests as unknown as Queue,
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
    for (const name of [schemaName, markedSchemaName]) {
      for (const table of [
        'execution_order_outbox_events',
        'execution_order_inbox_events',
        'execution_order_idempotency_records',
        'execution_order_audit_intents',
        'visit_requests',
        'execution_orders',
      ]) {
        await database.query(`DROP TABLE IF EXISTS "${name}"."${table}"`).catch(() => undefined);
      }
      await database
        .query(`DROP TYPE IF EXISTS "${name}".visit_request_status`)
        .catch(() => undefined);
      await database.query(`DROP SCHEMA IF EXISTS "${name}"`).catch(() => undefined);
      await database
        .query(`DELETE FROM public.tenants WHERE schema_name = $1`, [name])
        .catch(() => undefined);
    }
    await database.end().catch(() => undefined);
  });

  async function failEvent(options: {
    id: string;
    eventType: 'InventoryConsumptionRequestedV2' | 'InventoryConsumptionReversalRequestedV1';
    payload: Record<string, unknown>;
    seedOutbox?: boolean;
    outboxVersion?: number;
    jobVersion?: number | undefined;
    target?: { tenantId: string; schemaName: string };
  }): Promise<{ remove: jest.Mock }> {
    if (!events || !dlq || !database) throw new Error('[BLOCKED] El setup PostgreSQL no terminó.');
    const tid = options.target?.tenantId ?? tenantId;
    const sch = options.target?.schemaName ?? schemaName;
    const occurredAt = new Date().toISOString();
    if (options.seedOutbox !== false) {
      await database.query(
        `INSERT INTO "${sch}".execution_order_outbox_events
           (event_id, tenant_id, aggregate_id, aggregate_version, event_type, payload,
            correlation_id, occurred_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
        [
          options.id,
          tid,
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
          tenantId: tid,
          envelope: {
            eventId: options.id,
            eventType: options.eventType,
            tenantId: tid,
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

  async function readTrace(id: string, target?: { tenantId: string; schemaName: string }) {
    const tid = target?.tenantId ?? tenantId;
    const sch = target?.schemaName ?? schemaName;
    if (!database) throw new Error('[BLOCKED] El setup PostgreSQL no terminó.');
    const outbox = await database.query<{ last_error: string | null }>(
      `SELECT last_error FROM "${sch}".execution_order_outbox_events WHERE event_id = $1`,
      [id],
    );
    const inbox = await database.query<{
      last_error: string | null;
      processed_at: Date | null;
      aggregate_id: string;
      aggregate_version: number;
    }>(
      `SELECT last_error, processed_at, aggregate_id, aggregate_version
         FROM "${sch}".execution_order_inbox_events
        WHERE tenant_id = $1 AND consumer = 'mod11-dlq-terminal' AND event_id = $2`,
      [tid, id],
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

  it('empresa MARCADA sin reloj de eliminación: la DLQ de origen inventario no escribe en su esquema', async () => {
    if (!events || !database) throw new Error('[BLOCKED] El setup PostgreSQL no terminó.');
    const id = '00000000-0000-4000-8000-0000000000c8';
    const payload = { executionOrderId };
    // El trigger trg_tenants_deletion_clock fija deleted_at al marcar por UPDATE, y entonces
    // `deleted_at IS NULL` ya la excluye. Un alta con status marcado y deleted_at NULL no pasa
    // por el reloj: es el único caso donde actúa el filtro por estado (defensa en profundidad).
    await provisionTenantSchema(markedSchemaName);
    const markedTenantId =
      (
        await database.query<{ id: string }>(
          `INSERT INTO public.tenants (name, slug, schema_name, status, contact_email)
           VALUES ('Rastro DLQ marcada', $1, $2, 'MARKED_FOR_DELETION', 'eo-dlq-mark@invalid.test')
           RETURNING id::text AS id`,
          [`eo-dlq-mark-${process.pid}`, markedSchemaName],
        )
      ).rows[0]?.id ?? '';
    expect(markedTenantId).not.toBe('');
    const target = { tenantId: markedTenantId, schemaName: markedSchemaName };

    // Control 1: process() resuelve la empresa y la trata como inexistente (no reintenta).
    await expect(
      events.process({
        data: {
          tenantId: markedTenantId,
          envelope: {
            eventId: id,
            eventType: 'InventoryConsumptionRequestedV2',
            tenantId: markedTenantId,
            aggregateId: executionOrderId,
            aggregateVersion: 1,
            occurredAt: new Date().toISOString(),
            correlationId,
            payload,
          },
        },
        attemptsMade: 0,
        opts: {},
      } as unknown as ExecutionEventJob),
    ).rejects.toBeInstanceOf(UnrecoverableError);

    // Control 2: la DLQ tampoco la resuelve, así que no toca su esquema.
    await failEvent({
      id,
      eventType: 'InventoryConsumptionRequestedV2',
      payload,
      jobVersion: 1,
      target,
    });
    const trace = await readTrace(id, target);
    expect(trace.outbox).toBeNull();
    expect(trace.inbox).toHaveLength(0);

    // Ruta genérica (no inventario): misma resolución de empresa, mismo resultado.
    const genericId = '00000000-0000-4000-8000-0000000000ca';
    await database.query(
      `INSERT INTO "${markedSchemaName}".execution_order_outbox_events
         (event_id, tenant_id, aggregate_id, aggregate_version, event_type, payload,
          correlation_id, occurred_at)
       VALUES ($1, $2, $3, 1, 'ExecutionOrderCancelledV1', $4::jsonb, $5, now())`,
      [
        genericId,
        markedTenantId,
        executionOrderId,
        JSON.stringify({ executionOrderId }),
        correlationId,
      ],
    );
    await dlq?.process({
      data: {
        kind: 'execution-event',
        tenantId: markedTenantId,
        eventId: genericId,
        aggregateId: executionOrderId,
        aggregateVersion: 1,
        failedAt: new Date().toISOString(),
        attemptsMade: 8,
        errorType: 'Error',
      },
    } as never);
    const generic = await readTrace(genericId, target);
    expect(generic.outbox).toBeNull();
    expect(generic.inbox).toHaveLength(0);
  });

  it('fallo transitorio en el primer intento: reintenta, procesa y no deja rastro de DLQ', async () => {
    if (!events || !dlq || !database) throw new Error('[BLOCKED] El setup PostgreSQL no terminó.');
    const id = '00000000-0000-4000-8000-0000000000c9';
    const payload = {
      executionOrderId,
      reversalRequestId: '00000000-0000-4000-8000-0000000000d1',
      inventoryRequestId: '00000000-0000-4000-8000-0000000000d2',
      originalStockMovementId: '00000000-0000-4000-8000-0000000000d3',
      technicianCustodyId: 'custodia-tecnico-001',
      actorUserId: '00000000-0000-4000-8000-0000000000d4',
    };
    const occurredAt = new Date().toISOString();
    await database.query(
      `INSERT INTO "${schemaName}".execution_order_outbox_events
         (event_id, tenant_id, aggregate_id, aggregate_version, event_type, payload,
          correlation_id, occurred_at)
       VALUES ($1, $2, $3, 1, 'InventoryConsumptionReversalRequestedV1', $4::jsonb, $5, $6)`,
      [id, tenantId, executionOrderId, JSON.stringify(payload), correlationId, occurredAt],
    );
    const envelope = {
      eventId: id,
      eventType: 'InventoryConsumptionReversalRequestedV1',
      tenantId,
      aggregateId: executionOrderId,
      aggregateVersion: 1,
      occurredAt,
      correlationId,
      payload,
    } as OperationalEventEnvelopeV1;
    const remove = jest.fn(async () => undefined);
    const attempt = (attemptsMade: number) =>
      ({
        data: { tenantId, envelope },
        attemptsMade,
        opts: { attempts: 8 },
        remove,
      }) as unknown as ExecutionEventJob;
    const inboxRows = async () =>
      (
        await database?.query<{ consumer: string; processed_at: Date | null }>(
          `SELECT consumer, processed_at FROM "${schemaName}".execution_order_inbox_events
            WHERE tenant_id = $1 AND event_id = $2`,
          [tenantId, id],
        )
      )?.rows ?? [];

    added.length = 0;
    inventoryRequests.add.mockClear();
    // Dependencia caída solo en el primer intento (Redis al encolar la solicitud firmada).
    inventoryRequests.add.mockRejectedValueOnce(new Error('ECONNRESET'));

    // Intento 1: falla y revierte la transacción; BullMQ emite `failed` con intentos restantes.
    const firstError = await events.process(attempt(0)).catch((error: unknown) => error);
    expect(firstError).toBeInstanceOf(Error);
    expect(firstError).not.toBeInstanceOf(UnrecoverableError);
    await events.onFailed(attempt(1), firstError as Error);
    expect(added).toHaveLength(0);
    expect(remove).not.toHaveBeenCalled();
    expect(await inboxRows()).toHaveLength(0);

    // Intento 2: el mismo evento se procesa.
    await events.process(attempt(1));
    expect(inventoryRequests.add).toHaveBeenCalledTimes(2);
    const rows = await inboxRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.processed_at).not.toBeNull();
    expect(added).toHaveLength(0);
    const trace = await readTrace(id);
    expect(trace.outbox).toBeNull();
    expect(trace.inbox).toHaveLength(0);
  });
});
