/**
 * Cierre de OT descartado por colisión de versión con un evento de inventario
 * (PostgreSQL real).
 *
 * Regresión cubierta: un evento de inventario procesado con la misma versión N
 * que un `ExecutionOrderClosedV1` retrasado (backoff, lease del relay o DLQ) no
 * debe hacer que ese cierre se descarte como fuera de orden. Los eventos de
 * inventario llevan la versión de su solicitud, no la del estado de la OT; por
 * ejemplo, el rescan reemite con la versión original de la solicitud, las
 * respuestas de MOD12 llevan la de esa solicitud y, antes de su corrección,
 * `reverseItemUsage` emitía sin subir la versión. Si compartieran consumidor de
 * inbox con los eventos de estado, el cierre llegaría con N <= N; por eso se
 * deduplican en un consumidor propio.
 *
 * Ejecutar con: R0_3_REAL_DB=1 DB_NAME=test pnpm --filter @iwana/worker
 * test:integration -- execution-order-events.version-collision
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
import { ExecutionOrderContractReliability0900000000000 } from '../../../../packages/database/src/migrations/tenant/090_execution_order_contract_reliability';
import { ExtendVisitRequestStatusAndOutboxOccurredAt0930000000000 } from '../../../../packages/database/src/migrations/tenant/093_extend_visit_request_status_and_outbox_occurred_at';
import { ephemeralSchemaName } from '../../../../packages/database/test/ephemeral-schema';
import { ExecutionOrderEventsProcessor } from './execution-order-events.processor';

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

describe('Proyección MOD11: cierre frente a evento de inventario con la misma versión (PostgreSQL real)', () => {
  let database: Pool | undefined;
  let processor: ExecutionOrderEventsProcessor | undefined;
  let tenantId = '';
  const schemaName = ephemeralSchemaName('tenant_eo_version_collision_');
  const executionOrderId = '00000000-0000-4000-8000-0000000000a1';
  const visitRequestId = '00000000-0000-4000-8000-0000000000a2';
  const reversalEventId = '00000000-0000-4000-8000-0000000000a3';
  const closedEventId = '00000000-0000-4000-8000-0000000000a4';
  const correlationId = '00000000-0000-4000-8000-0000000000a5';
  const inventoryRequestsQueue = { add: jest.fn(async () => undefined) };
  const networkQueue = { add: jest.fn(async () => undefined) };
  const billingQueue = { add: jest.fn(async () => undefined) };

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
           VALUES ('Colisión de versión OT', $1, $2, 'ACTIVE', 'eo-version-collision@invalid.test')
           ON CONFLICT (schema_name) DO UPDATE SET status = 'ACTIVE'
           RETURNING id::text AS id`,
          [`eo-version-collision-${process.pid}`, schemaName],
        )
      ).rows[0]?.id ?? '';
    if (!tenantId) throw new Error('[BLOCKED] No fue posible crear el tenant de integración.');

    // Esquema mínimo que lee la proyección de cierre; outbox e inbox salen de 090 y 093.
    await database.query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto"`);
    await database.query(`
      CREATE TABLE "${schemaName}".execution_orders (
        id UUID NOT NULL, tenant_id UUID NOT NULL, schedule_event_id UUID,
        work_type VARCHAR(40) NOT NULL, task_id VARCHAR(80),
        is_annulled BOOLEAN NOT NULL DEFAULT FALSE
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

    // OT de instalación ya cerrada en la transacción de dominio (versión N); la
    // visita sigue en ejecución hasta que la proyección aplique el cierre.
    await database.query(
      `INSERT INTO "${schemaName}".execution_orders
         (id, tenant_id, schedule_event_id, work_type, task_id, version)
       VALUES ($1, $2, NULL, 'INSTALLATION', NULL, $3)`,
      [executionOrderId, tenantId, CLOSED_VERSION],
    );
    await database.query(
      `INSERT INTO "${schemaName}".visit_requests (id, tenant_id, execution_order_id, status)
       VALUES ($1, $2, $3, 'IN_EXECUTION')`,
      [visitRequestId, tenantId, executionOrderId],
    );

    const values: Record<string, unknown> = {
      DB_HOST: connection.host,
      DB_PORT: connection.port,
      DB_USER: connection.user,
      DB_PASSWORD: connection.password,
      DB_NAME: INTEGRATION_DB_NAME,
      INTERNAL_QUEUE_SIGNING_KEY: randomBytes(32).toString('base64'),
    };
    const config = {
      get: <T>(key: string, fallback?: T): T => (values[key] as T | undefined) ?? (fallback as T),
    } as unknown as ConfigService;
    const dlqQueue = { add: jest.fn(async () => undefined) };
    processor = new ExecutionOrderEventsProcessor(
      config,
      dlqQueue as unknown as Queue,
      inventoryRequestsQueue as unknown as Queue,
      networkQueue as unknown as Queue,
      billingQueue as unknown as Queue,
    );
  });

  afterAll(async () => {
    if (processor) {
      await (processor as unknown as { pool: Pool }).pool.end().catch(() => undefined);
    }
    if (!database) return;
    // Limpieza explícita, sin DROP CASCADE, para no poder borrar recursos ajenos.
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

  function job(envelope: OperationalEventEnvelopeV1): ExecutionEventJob {
    return {
      data: { tenantId, envelope },
      attemptsMade: 0,
      opts: {},
    } as unknown as ExecutionEventJob;
  }

  it('aplica el cierre aunque una reversa con la misma versión se haya proyectado antes', async () => {
    if (!processor || !database) throw new Error('[BLOCKED] El setup PostgreSQL no terminó.');
    const occurredAt = new Date().toISOString();

    // 1. La reversa pedida sobre la OT cerrada lleva la versión del cierre.
    const reversalPayload = {
      executionOrderId,
      reversalRequestId: '00000000-0000-4000-8000-0000000000b1',
      inventoryRequestId: '00000000-0000-4000-8000-0000000000b2',
      originalStockMovementId: '00000000-0000-4000-8000-0000000000b3',
      technicianCustodyId: 'custodia-tecnico-001',
      actorUserId: '00000000-0000-4000-8000-0000000000b4',
    };
    await database.query(
      `INSERT INTO "${schemaName}".execution_order_outbox_events
         (event_id, tenant_id, aggregate_id, aggregate_version, event_type, payload,
          correlation_id, occurred_at)
       VALUES ($1, $2, $3, $4, 'InventoryConsumptionReversalRequestedV1', $5::jsonb, $6, $7)`,
      [
        reversalEventId,
        tenantId,
        executionOrderId,
        CLOSED_VERSION,
        JSON.stringify(reversalPayload),
        correlationId,
        occurredAt,
      ],
    );
    await processor.process(
      job({
        eventId: reversalEventId,
        eventType: 'InventoryConsumptionReversalRequestedV1',
        tenantId,
        aggregateId: executionOrderId,
        aggregateVersion: CLOSED_VERSION,
        occurredAt,
        correlationId,
        payload: reversalPayload,
      } as OperationalEventEnvelopeV1),
    );
    expect(inventoryRequestsQueue.add).toHaveBeenCalledTimes(1);

    // 2. Llega el cierre retrasado, con la misma versión.
    await processor.process(
      job({
        eventId: closedEventId,
        eventType: 'ExecutionOrderClosedV1',
        tenantId,
        aggregateId: executionOrderId,
        aggregateVersion: CLOSED_VERSION,
        occurredAt,
        correlationId,
        payload: { executionOrderId, result: 'EXECUTED' },
      } as OperationalEventEnvelopeV1),
    );

    const visit = await database.query<{ status: string }>(
      `SELECT status::text AS status FROM "${schemaName}".visit_requests WHERE id = $1`,
      [visitRequestId],
    );
    const closedInbox = await database.query<{ processed_at: Date | null }>(
      `SELECT processed_at FROM "${schemaName}".execution_order_inbox_events
        WHERE tenant_id = $1 AND event_id = $2`,
      [tenantId, closedEventId],
    );
    expect(visit.rows[0]?.status).toBe('CLOSED');
    expect(closedInbox.rows[0]?.processed_at).not.toBeNull();
    expect(networkQueue.add).toHaveBeenCalledTimes(1);
    expect(billingQueue.add).toHaveBeenCalledTimes(1);
  });
});
