/**
 * Proyección de una OT cuya referencia de tarea no es un UUID (PostgreSQL real).
 *
 * Regresión cubierta: `execution_orders.task_id` es texto y `operational_tasks.id` es UUID. Consultar
 * con un valor libre da 22P02 y deja la transacción abortada: capturar el error no basta y la agenda
 * y la visita no se actualizaban.
 *
 * Ejecutar con: R0_3_REAL_DB=1 DB_NAME=test pnpm --filter @iwana/worker
 * test:integration -- execution-order-events.task-reference
 */
import { existsSync, readFileSync } from 'fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'path';
import { Pool } from 'pg';
import { DataSource } from 'typeorm';
import type { Job, Queue } from 'bullmq';
import { Logger } from '@nestjs/common';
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

type ExecutionEventJob = Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>;

describe('Proyección MOD11 con una referencia de tarea que no es válida (PostgreSQL real)', () => {
  let database: Pool | undefined;
  let processor: ExecutionOrderEventsProcessor | undefined;
  let tenantId = '';
  const schemaName = ephemeralSchemaName('tenant_eo_task_reference_');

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
           VALUES ('Referencia de tarea OT', $1, $2, 'ACTIVE', 'eo-task-ref@invalid.test')
           ON CONFLICT (schema_name) DO UPDATE SET status = 'ACTIVE'
           RETURNING id::text AS id`,
          [`eo-task-reference-${process.pid}`, schemaName],
        )
      ).rows[0]?.id ?? '';
    if (!tenantId) throw new Error('[BLOCKED] No fue posible crear el tenant de integración.');

    // Esquema mínimo que tocan las proyecciones de estado; outbox e inbox salen de 090 y 093.
    await database.query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto"`);
    await database.query(`
      CREATE TABLE "${schemaName}".execution_orders (
        id UUID NOT NULL, tenant_id UUID NOT NULL, schedule_event_id UUID,
        work_type VARCHAR(40) NOT NULL, task_id VARCHAR(160),
        is_annulled BOOLEAN NOT NULL DEFAULT FALSE
      )
    `);
    await database.query(`
      CREATE TABLE "${schemaName}".schedule_events (
        tenant_id UUID NOT NULL, execution_order_id UUID NOT NULL, status VARCHAR(40) NOT NULL,
        updated_at TIMESTAMPTZ, deleted_at TIMESTAMPTZ
      )
    `);
    await database.query(
      `CREATE TYPE "${schemaName}".visit_request_status
         AS ENUM ('CREATED', 'CLOSED', 'CANCELLED', 'REJECTED', 'EXPIRED')`,
    );
    await database.query(`
      CREATE TABLE "${schemaName}".visit_requests (
        id UUID NOT NULL, tenant_id UUID NOT NULL, execution_order_id UUID NOT NULL,
        status "${schemaName}".visit_request_status NOT NULL, updated_at TIMESTAMPTZ
      )
    `);
    await database.query(`
      CREATE TABLE "${schemaName}".operational_tasks (
        id UUID NOT NULL, tenant_id UUID NOT NULL, status VARCHAR(40) NOT NULL,
        updated_at TIMESTAMPTZ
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
    const queue = { add: jest.fn(async () => undefined) } as unknown as Queue;
    processor = new ExecutionOrderEventsProcessor(config, queue, queue, queue, queue);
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
      'operational_tasks',
      'visit_requests',
      'schedule_events',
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

  /** OT agendada con su visita; devuelve lo que queda tras proyectar el inicio. */
  async function projectStart(taskReference: string): Promise<{
    schedule: string | undefined;
    visit: string | undefined;
  }> {
    if (!processor || !database) throw new Error('[BLOCKED] El setup PostgreSQL no terminó.');
    const executionOrderId = randomUUID();
    await database.query(
      `INSERT INTO "${schemaName}".execution_orders
         (id, tenant_id, schedule_event_id, work_type, task_id)
       VALUES ($1, $2, $3, 'SUPPORT', $4)`,
      [executionOrderId, tenantId, randomUUID(), taskReference],
    );
    await database.query(
      `INSERT INTO "${schemaName}".schedule_events (tenant_id, execution_order_id, status)
       VALUES ($1, $2, 'SCHEDULED')`,
      [tenantId, executionOrderId],
    );
    await database.query(
      `INSERT INTO "${schemaName}".visit_requests (id, tenant_id, execution_order_id, status)
       VALUES ($1, $2, $3, 'CREATED')`,
      [randomUUID(), tenantId, executionOrderId],
    );

    const envelope = {
      eventId: randomUUID(),
      eventType: 'ExecutionOrderStartedV1',
      tenantId,
      aggregateId: executionOrderId,
      aggregateVersion: 2,
      occurredAt: new Date().toISOString(),
      correlationId: randomUUID(),
      payload: { executionOrderId },
    } as OperationalEventEnvelopeV1;
    await processor.process({
      data: { tenantId, envelope },
      attemptsMade: 0,
      opts: {},
    } as unknown as ExecutionEventJob);

    const read = async (table: string): Promise<string | undefined> =>
      (
        await database!.query<{ status: string }>(
          `SELECT status::text AS status FROM "${schemaName}"."${table}"
            WHERE execution_order_id = $1`,
          [executionOrderId],
        )
      ).rows[0]?.status;
    return { schedule: await read('schedule_events'), visit: await read('visit_requests') };
  }

  it.each(['TSK-123', 'referencia libre sintética'])(
    'proyecta agenda y visita con la referencia «%s» y no la escribe en el log',
    async (reference) => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        await expect(projectStart(reference)).resolves.toEqual({
          schedule: 'IN_PROGRESS',
          visit: 'IN_EXECUTION',
        });
        expect(warn.mock.calls.flat().join(' ')).not.toContain(reference);
      } finally {
        warn.mockRestore();
      }
    },
  );

  it('con una tarea válida la mueve junto con la agenda y la visita', async () => {
    const taskId = randomUUID();
    await database!.query(
      `INSERT INTO "${schemaName}".operational_tasks (id, tenant_id, status)
       VALUES ($1, $2, 'SCHEDULED')`,
      [taskId, tenantId],
    );

    await expect(projectStart(taskId)).resolves.toEqual({
      schedule: 'IN_PROGRESS',
      visit: 'IN_EXECUTION',
    });

    const task = await database!.query<{ status: string }>(
      `SELECT status FROM "${schemaName}".operational_tasks WHERE id = $1`,
      [taskId],
    );
    expect(task.rows[0]?.status).toBe('IN_PROGRESS');
  });
});
