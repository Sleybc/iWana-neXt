import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import { ExecutionOrderEventsProcessor } from './execution-order-events.processor';
import type { Job, Queue } from 'bullmq';
import {
  BILLING_INSTALLATION_CLOSED_JOB_NAME,
  BILLING_INSTALLATION_EVENTS_QUEUE,
  canonicalizeBillingInstallationClosedEvent,
  canonicalizeNetworkExecutionEvent,
  NETWORK_EXECUTION_EVENTS_QUEUE,
  type BillingInstallationClosedEvent,
  type NetworkExecutionEvent,
  type OperationalEventEnvelopeV1,
} from '@iwana/shared';

// Helpers para construir envelopes de test
function makeEnvelope(
  overrides: Partial<OperationalEventEnvelopeV1> = {},
): OperationalEventEnvelopeV1 {
  return {
    eventId: 'e0000000-0000-4000-8000-000000000001',
    eventType: 'ExecutionOrderStartedV1',
    tenantId: 't0000000-0000-4000-8000-000000000001',
    aggregateId: 'a0000000-0000-4000-8000-000000000001',
    aggregateVersion: 1,
    occurredAt: new Date().toISOString(),
    correlationId: 'c0000000-0000-4000-8000-000000000001',
    payload: {
      executionOrderId: 'a0000000-0000-4000-8000-000000000001',
    } as never,
    ...overrides,
  } as OperationalEventEnvelopeV1;
}

function makeConfig(config: Record<string, string> = {}): ConfigService {
  return {
    get: jest.fn((key: string, defaultVal: string) => config[key] ?? defaultVal),
    getOrThrow: jest.fn(),
  } as unknown as ConfigService;
}

/**
 * Construye el mock de query para el flujo feliz de process().
 * Retorna las respuestas en orden:
 *  0: SELECT schema_name → { rows: [{ schema_name }] }
 *  1: BEGIN → undefined
 *  2: SET LOCAL → undefined
 *  3: inbox version check → { rows: [] } (no processed events)
 *  4: INSERT inbox → { rows: [{ id }], rowCount: 1 }
 *  5: consulta nullable schedule_event_id
 *  6+: definidas por cada test
 */
function setupHappyPath(
  poolClient: { query: jest.Mock },
  scheduleEventId: string | null = 's0000000-0000-4000-8000-000000000001',
): jest.Mock {
  const schemaName = 'tenant_test001';
  poolClient.query
    .mockResolvedValueOnce({ rows: [{ schema_name: schemaName }] } as never)
    .mockResolvedValueOnce(undefined) // BEGIN
    .mockResolvedValueOnce(undefined) // SET LOCAL
    .mockResolvedValueOnce({ rows: [] }) // inbox check (no prev events)
    .mockResolvedValueOnce({ rows: [{ id: 'inv-001' }], rowCount: 1 }) // INSERT inbox
    .mockResolvedValueOnce({
      rows: [{ schedule_event_id: scheduleEventId, work_type: 'MAINTENANCE' }],
    }); // Read OT link and classify the work order
  return poolClient.query;
}

/** `operational_tasks.id` es UUID: con otro valor el procesador no consulta la tarea. */
const LINKED_TASK_ID = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';

describe('ExecutionOrderEventsProcessor', () => {
  let processor: ExecutionOrderEventsProcessor;
  let poolClient: {
    query: jest.Mock;
    release: jest.Mock;
  };
  let dlqQueue: { add: jest.Mock };
  let inventoryRequestsQueue: { add: jest.Mock };
  let lockVisit: jest.Mock;

  beforeEach(() => {
    poolClient = {
      query: jest.fn(),
      release: jest.fn(),
    };
    dlqQueue = { add: jest.fn() };
    inventoryRequestsQueue = { add: jest.fn() };

    processor = new ExecutionOrderEventsProcessor(
      makeConfig(),
      dlqQueue as unknown as Queue,
      inventoryRequestsQueue as unknown as Queue,
    );

    // Reemplazar el pool interno para testing. El bloqueo de la visita se responde aparte para no
    // correr las respuestas encadenadas de cada prueba.
    lockVisit = jest.fn().mockResolvedValue({ rows: [] });
    (processor as unknown as { pool: { connect: jest.Mock } }).pool = {
      connect: jest.fn().mockResolvedValue({
        query: (sql: string, params?: unknown[]) =>
          /FROM schedule_events[\s\S]*FOR UPDATE/u.test(sql)
            ? lockVisit(sql, params)
            : params
              ? poolClient.query(sql, params)
              : poolClient.query(sql),
        release: poolClient.release,
      }),
    } as never;
  });

  it('con una referencia de tarea que no es UUID no la consulta, confirma y no la escribe en el log', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    setupHappyPath(poolClient)
      .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE schedule_events
      .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE visit_requests
      .mockResolvedValueOnce({ rows: [{ task_id: 'TSK-123' }] } as never) // SELECT task_id
      .mockResolvedValue({ rows: [], rowCount: 1 } as never);

    await processor.process({
      data: {
        tenantId: 't0000000-0000-4000-8000-000000000001',
        envelope: makeEnvelope({ aggregateVersion: 1, eventType: 'ExecutionOrderStartedV1' }),
      },
    } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>);

    const queries = poolClient.query.mock.calls.map((call: unknown[]) => call[0] as string);
    expect(queries.some((sql) => sql?.includes('UPDATE operational_tasks'))).toBe(false);
    expect(queries).toContain('COMMIT');
    expect(warn).toHaveBeenCalled();
    expect(warn.mock.calls.flat().join(' ')).not.toContain('TSK-123');
    warn.mockRestore();
  });

  it.each(['ExecutionOrderStartedV1', 'ExecutionOrderBlockedV1'] as const)(
    '%s tardío de una orden ya anulada no toca la agenda ni la tarea y queda procesado',
    async (eventType) => {
      poolClient.query
        .mockResolvedValueOnce({ rows: [{ schema_name: 'tenant_test001' }] } as never)
        .mockResolvedValueOnce(undefined) // BEGIN
        .mockResolvedValueOnce(undefined) // SET LOCAL
        .mockResolvedValueOnce({ rows: [] }) // inbox
        .mockResolvedValueOnce({ rows: [{ id: 'inv-001' }], rowCount: 1 }) // INSERT inbox
        .mockResolvedValueOnce({
          rows: [
            { schedule_event_id: LINKED_TASK_ID, work_type: 'MAINTENANCE', is_annulled: true },
          ],
        })
        .mockResolvedValue({ rows: [], rowCount: 1 } as never);

      await processor.process({
        data: {
          tenantId: 't0000000-0000-4000-8000-000000000001',
          envelope: makeEnvelope({ aggregateVersion: 1, eventType }),
        },
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>);

      const queries = poolClient.query.mock.calls.map((call: unknown[]) => String(call[0]));
      // Visita bloqueada antes de leer la orden: el mismo orden que usa la anulación.
      const orderRead = queries.findIndex((sql) => sql.includes('is_annulled'));
      expect(lockVisit).toHaveBeenCalledTimes(1);
      expect(lockVisit.mock.invocationCallOrder[0]).toBeLessThan(
        poolClient.query.mock.invocationCallOrder[orderRead]!,
      );
      for (const table of ['schedule_events', 'visit_requests', 'operational_tasks']) {
        expect(queries.some((sql) => sql.includes(`UPDATE ${table}`))).toBe(false);
      }
      expect(queries.some((sql) => sql.includes('SET processed_at = NOW()'))).toBe(true);
      expect(queries).toContain('COMMIT');
    },
  );

  describe('deduplicación por inbox', () => {
    it('no procesa eventos fuera de orden (versión antigua después de nueva)', async () => {
      poolClient.query
        .mockResolvedValueOnce({ rows: [{ schema_name: 'tenant_test001' }] } as never)
        .mockResolvedValueOnce(undefined) // BEGIN
        .mockResolvedValueOnce(undefined) // SET LOCAL
        .mockResolvedValueOnce({ rows: [{ aggregate_version: 5 }] }); // latest = 5

      const job = {
        data: {
          tenantId: 't0000000-0000-4000-8000-000000000001',
          envelope: makeEnvelope({
            aggregateVersion: 3,
            eventType: 'ExecutionOrderStartedV1',
          }),
        },
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>;

      await processor.process(job);

      const queries = poolClient.query.mock.calls.map((call: [string, ...unknown[]]) => call[0]);
      expect(queries).toContain('COMMIT');
      const insertCount = queries.filter((q: string) =>
        q.includes('INSERT INTO execution_order_inbox_events'),
      ).length;
      expect(insertCount).toBe(0);
    });

    it('no procesa duplicados (mismo eventId ya en inbox)', async () => {
      poolClient.query
        .mockResolvedValueOnce({ rows: [{ schema_name: 'tenant_test001' }] } as never)
        .mockResolvedValueOnce(undefined) // BEGIN
        .mockResolvedValueOnce(undefined) // SET LOCAL
        .mockResolvedValueOnce({ rows: [] }) // inbox check: no prev events
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // INSERT DO NOTHING returns 0

      const job = {
        data: {
          tenantId: 't0000000-0000-4000-8000-000000000001',
          envelope: makeEnvelope({
            aggregateVersion: 1,
            eventType: 'ExecutionOrderStartedV1',
          }),
        },
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>;

      await processor.process(job);

      const queries = poolClient.query.mock.calls.map((call: [string, ...unknown[]]) => call[0]);
      expect(queries).toContain('COMMIT');
    });
  });

  /**
   * Fase 0 — red de seguridad (PROMPT-MOD09-CICLO-VIDA-VISITA-CAMPO §3).
   *
   * F0.5 — cubierto por los tests heredados de esta suite:
   *   "ExecutionOrderClosedV1 EXECUTED: ... VisitRequest→CLOSED" (§ejecutada)
   *   "ExecutionOrderClosedV1 CANCELLED: VisitRequest→CANCELLED" (§cancelada)
   *   "ExecutionOrderFollowUpRequiredV1 REQUIRES_FOLLOW_UP: ... VisitRequest→REQUIRES_RESCHEDULE" (§requiere seguimiento)
   *
   * F0.6 — cubierto por "ExecutionOrderClosedV1 EXECUTED: ... VisitRequest→CLOSED":
   *   una visita ejecutada normalmente cierra en CLOSED, no en REQUIRES_RESCHEDULE
   *   ni en ningún estado de los flujos nuevos (F2–F4).
   */
  describe('matriz de convergencia ADR-068', () => {
    it.each([
      ['ExecutionOrderStartedV1', { executionOrderId: 'a0000000-0000-4000-8000-000000000001' }],
      ['ExecutionOrderBlockedV1', { executionOrderId: 'a0000000-0000-4000-8000-000000000001' }],
      [
        'ExecutionOrderClosedV1',
        { executionOrderId: 'a0000000-0000-4000-8000-000000000001', result: 'EXECUTED' },
      ],
      [
        'ExecutionOrderFollowUpRequiredV1',
        { executionOrderId: 'a0000000-0000-4000-8000-000000000001' },
      ],
    ] as const)(
      '%s omite ScheduleEvent explícitamente ante schedule_event_id NULL y conserva VisitRequest/Task',
      async (eventType, payload) => {
        setupHappyPath(poolClient, null)
          .mockResolvedValueOnce({ rowCount: 1 }) // Update VisitRequest
          .mockResolvedValueOnce({ rows: [{ task_id: LINKED_TASK_ID }] }) // Read linked Task
          .mockResolvedValueOnce({ rowCount: 1 }) // Update Task
          .mockResolvedValueOnce({ rowCount: 1 }) // Mark inbox processed
          .mockResolvedValueOnce(undefined); // COMMIT

        const job = {
          data: {
            tenantId: 't0000000-0000-4000-8000-000000000001',
            envelope: makeEnvelope({ eventType, payload: payload as never }),
          },
        } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>;

        const debugSpy = jest.spyOn(
          (processor as unknown as { logger: { debug: (message: string) => void } }).logger,
          'debug',
        );

        await processor.process(job);

        const queries = poolClient.query.mock.calls.map(([sql]: [string]) => String(sql));
        expect(queries.some((sql) => sql.includes('UPDATE schedule_events'))).toBe(false);
        expect(queries.some((sql) => sql.includes('UPDATE visit_requests'))).toBe(true);
        expect(queries.some((sql) => sql.includes('UPDATE operational_tasks'))).toBe(true);
        // CA-13: la omisión queda registrada con clave estable y correlación.
        expect(debugSpy).toHaveBeenCalledWith(
          expect.stringContaining(
            'schedule_projection_skipped reason=schedule_event_id_null ' +
              'event=e0000000-0000-4000-8000-000000000001 ' +
              `type=${eventType} ot=a0000000-0000-4000-8000-000000000001 ` +
              'tenant=t0000000-0000-4000-8000-000000000001',
          ),
        );
      },
    );

    it('con schedule_event_id presente proyecta ScheduleEvent y no registra la omisión', async () => {
      setupHappyPath(poolClient)
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE schedule_events
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE visit_requests
        .mockResolvedValueOnce({ rows: [{ task_id: LINKED_TASK_ID }] }) // Read linked Task
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE Task
        .mockResolvedValueOnce({ rowCount: 1 }) // Mark inbox processed
        .mockResolvedValueOnce(undefined); // COMMIT
      const debugSpy = jest.spyOn(
        (processor as unknown as { logger: { debug: (message: string) => void } }).logger,
        'debug',
      );

      await processor.process({
        data: {
          tenantId: 't0000000-0000-4000-8000-000000000001',
          envelope: makeEnvelope({ eventType: 'ExecutionOrderStartedV1' }),
        },
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>);

      const queries = poolClient.query.mock.calls.map(([sql]: [string]) => String(sql));
      expect(queries.some((sql) => sql.includes('UPDATE schedule_events'))).toBe(true);
      expect(debugSpy).not.toHaveBeenCalledWith(
        expect.stringContaining('schedule_projection_skipped'),
      );
    });

    it('OT inexistente al proyectar: falla como no recuperable, revierte y no toca ninguna proyección', async () => {
      poolClient.query
        .mockResolvedValueOnce({ rows: [{ schema_name: 'tenant_test001' }] } as never)
        .mockResolvedValueOnce(undefined) // BEGIN
        .mockResolvedValueOnce(undefined) // SET LOCAL
        .mockResolvedValueOnce({ rows: [] }) // inbox check
        .mockResolvedValueOnce({ rows: [{ id: 'inv-001' }], rowCount: 1 }) // INSERT inbox
        .mockResolvedValueOnce({ rows: [] }) // la OT ya no existe
        .mockResolvedValueOnce(undefined); // ROLLBACK

      await expect(
        processor.process({
          data: {
            tenantId: 't0000000-0000-4000-8000-000000000001',
            envelope: makeEnvelope({
              eventType: 'ExecutionOrderClosedV1',
              payload: {
                executionOrderId: 'a0000000-0000-4000-8000-000000000001',
                result: 'EXECUTED',
              } as never,
            }),
          },
        } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>),
      ).rejects.toMatchObject({
        name: 'UnrecoverableError',
        message: 'class=UnrecoverableError sqlstate=none',
      });

      const queries = poolClient.query.mock.calls.map(([sql]: [string]) => String(sql));
      expect(queries).toContain('ROLLBACK');
      expect(queries).not.toContain('COMMIT');
      expect(queries.some((sql) => sql.includes('UPDATE '))).toBe(false);
    });

    it.each(['ExecutionOrderCancelledV1', 'ExecutionOrderAnnulledV1'] as const)(
      '%s no consulta schedule_event_id: no proyecta agenda y no lo necesita',
      async (eventType) => {
        poolClient.query
          .mockResolvedValueOnce({ rows: [{ schema_name: 'tenant_test001' }] } as never)
          .mockResolvedValueOnce(undefined) // BEGIN
          .mockResolvedValueOnce(undefined) // SET LOCAL
          .mockResolvedValueOnce({ rows: [] }) // inbox check
          .mockResolvedValueOnce({ rows: [{ id: 'inv-001' }], rowCount: 1 }) // INSERT inbox
          .mockResolvedValueOnce({ rows: [{ work_type: 'MAINTENANCE' }] }) // Read OT type
          .mockResolvedValueOnce({ rowCount: 1 }) // Mark inbox processed
          .mockResolvedValueOnce(undefined); // COMMIT

        await processor.process({
          data: {
            tenantId: 't0000000-0000-4000-8000-000000000001',
            envelope: makeEnvelope({ eventType }),
          },
        } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>);

        const queries = poolClient.query.mock.calls.map(([sql]: [string]) => String(sql));
        expect(queries.some((sql) => sql.includes('schedule_event_id'))).toBe(false);
        expect(queries.some((sql) => sql.includes('UPDATE schedule_events'))).toBe(false);
        expect(queries).toContain('COMMIT');
      },
    );

    it('reenvía firmado el evento de una OT INSTALLATION después de proyectarlo', async () => {
      const signingKey = Buffer.alloc(32, 7).toString('base64');
      const networkExecutionEventsQueue = { add: jest.fn().mockResolvedValue(undefined) };
      (processor as unknown as { networkExecutionEventsQueue: Queue }).networkExecutionEventsQueue =
        networkExecutionEventsQueue as unknown as Queue;
      poolClient.query
        .mockResolvedValueOnce({ rows: [{ schema_name: 'tenant_test001' }] } as never)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ id: 'inbox-1' }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ work_type: 'INSTALLATION' }] })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce(undefined);
      const signedProcessor = new ExecutionOrderEventsProcessor(
        makeConfig({ INTERNAL_QUEUE_SIGNING_KEY: signingKey }),
        dlqQueue as unknown as Queue,
        inventoryRequestsQueue as unknown as Queue,
      );
      (
        signedProcessor as unknown as { networkExecutionEventsQueue: Queue }
      ).networkExecutionEventsQueue = networkExecutionEventsQueue as unknown as Queue;
      (signedProcessor as unknown as { pool: { connect: jest.Mock } }).pool = {
        connect: jest.fn().mockResolvedValue(poolClient),
      } as never;
      const envelope = makeEnvelope({
        tenantId: '10000000-0000-4000-8000-000000000001',
        eventType: 'ExecutionOrderCancelledV1',
        payload: { executionOrderId: 'a0000000-0000-4000-8000-000000000001' } as never,
      });
      const networkEvent: NetworkExecutionEvent = {
        eventId: envelope.eventId,
        eventType: 'ExecutionOrderCancelledV1',
        executionOrderId: 'a0000000-0000-4000-8000-000000000001',
        aggregateVersion: envelope.aggregateVersion,
        result: null,
        occurredAt: envelope.occurredAt,
      };

      await signedProcessor.process({
        data: { tenantId: envelope.tenantId, envelope },
        attemptsMade: 0,
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>);

      const signature = createHmac('sha256', Buffer.from(signingKey, 'base64'))
        .update(canonicalizeNetworkExecutionEvent(envelope.tenantId, networkEvent))
        .digest('hex');
      expect(networkExecutionEventsQueue.add).toHaveBeenCalledWith(
        'process-network-execution-event',
        { tenantId: envelope.tenantId, envelope: networkEvent, signature },
        {
          jobId: envelope.eventId,
          attempts: 8,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: true,
          removeOnFail: { age: 24 * 60 * 60 },
        },
      );
      expect(networkExecutionEventsQueue.add.mock.calls[0]?.[0]).toBe(
        'process-network-execution-event',
      );
      expect(NETWORK_EXECUTION_EVENTS_QUEUE).toBe('network-execution-events');
    });

    describe('cierre de OT de instalación hacia facturación (MOD14 2026-11-13 A)', () => {
      const tenantId = '10000000-0000-4000-8000-000000000001';
      const orderId = 'a0000000-0000-4000-8000-000000000001';

      function buildProcessor(workType: string, signingKey: string, withBillingQueue = true) {
        const networkQueue = { add: jest.fn().mockResolvedValue(undefined) };
        const billingQueue = { add: jest.fn().mockResolvedValue(undefined) };
        const client = {
          release: jest.fn(),
          query: jest.fn((sql: string) => {
            const text = String(sql);
            if (text.includes('schema_name')) {
              return Promise.resolve({ rows: [{ schema_name: 'tenant_test001' }] });
            }
            if (text.includes('SELECT schedule_event_id, work_type')) {
              return Promise.resolve({ rows: [{ schedule_event_id: null, work_type: workType }] });
            }
            if (text.includes('INSERT INTO execution_order_inbox_events')) {
              return Promise.resolve({ rows: [{ id: 'inbox-1' }], rowCount: 1 });
            }
            if (text.includes('task_id')) {
              return Promise.resolve({ rows: [{ task_id: LINKED_TASK_ID }], rowCount: 1 });
            }
            return Promise.resolve({ rows: [], rowCount: 1 });
          }),
        };
        const instance = new ExecutionOrderEventsProcessor(
          makeConfig({ INTERNAL_QUEUE_SIGNING_KEY: signingKey }),
          dlqQueue as unknown as Queue,
          inventoryRequestsQueue as unknown as Queue,
          networkQueue as unknown as Queue,
          withBillingQueue ? (billingQueue as unknown as Queue) : undefined,
        );
        (instance as unknown as { pool: { connect: jest.Mock } }).pool = {
          connect: jest.fn().mockResolvedValue(client),
        } as never;
        return { instance, networkQueue, billingQueue, client };
      }

      const closedEnvelope = () =>
        makeEnvelope({
          tenantId,
          eventType: 'ExecutionOrderClosedV1',
          payload: { executionOrderId: orderId, result: 'EXECUTED' } as never,
        });

      it('reenvía firmado el cierre a la cola de facturación con jobId = eventId', async () => {
        const signingKey = Buffer.alloc(32, 9).toString('base64');
        const { instance, networkQueue, billingQueue } = buildProcessor('INSTALLATION', signingKey);
        const envelope = closedEnvelope();

        await instance.process({
          data: { tenantId, envelope },
          attemptsMade: 0,
        } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>);

        const billingEvent: BillingInstallationClosedEvent = {
          eventId: envelope.eventId,
          executionOrderId: orderId,
          aggregateVersion: envelope.aggregateVersion,
          occurredAt: envelope.occurredAt,
        };
        const signature = createHmac('sha256', Buffer.from(signingKey, 'base64'))
          .update(canonicalizeBillingInstallationClosedEvent(tenantId, billingEvent))
          .digest('hex');
        expect(networkQueue.add).toHaveBeenCalledTimes(1);
        expect(billingQueue.add).toHaveBeenCalledWith(
          BILLING_INSTALLATION_CLOSED_JOB_NAME,
          { tenantId, envelope: billingEvent, signature },
          {
            jobId: envelope.eventId,
            attempts: 8,
            backoff: { type: 'exponential', delay: 1000 },
            removeOnComplete: true,
            removeOnFail: { age: 24 * 60 * 60 },
          },
        );
        expect(BILLING_INSTALLATION_EVENTS_QUEUE).toBe('billing-installation-events');
      });

      it('no reenvía a facturación el cierre de una OT que no es de instalación', async () => {
        const { instance, billingQueue } = buildProcessor(
          'MAINTENANCE',
          Buffer.alloc(32, 9).toString('base64'),
        );

        await instance.process({
          data: { tenantId, envelope: closedEnvelope() },
          attemptsMade: 0,
        } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>);

        expect(billingQueue.add).not.toHaveBeenCalled();
      });

      it('si la cola de facturación falla, revierte y no marca el inbox (el reintento la reenvía)', async () => {
        const { instance, billingQueue, client } = buildProcessor(
          'INSTALLATION',
          Buffer.alloc(32, 9).toString('base64'),
        );
        billingQueue.add.mockRejectedValueOnce(new Error('redis caído'));

        await expect(
          instance.process({
            data: { tenantId, envelope: closedEnvelope() },
            attemptsMade: 0,
          } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>),
        ).rejects.toThrow();

        const queries = client.query.mock.calls.map(([sql]: [string]) => String(sql));
        expect(queries).toContain('ROLLBACK');
        expect(queries).not.toContain('COMMIT');
        expect(queries.some((sql) => sql.includes('SET processed_at = NOW()'))).toBe(false);
      });

      it('M5: sin la cola de facturación configurada, el cierre se proyecta igual y deja log', async () => {
        const { instance, networkQueue, client } = buildProcessor(
          'INSTALLATION',
          Buffer.alloc(32, 9).toString('base64'),
          false,
        );
        const logError = jest
          .spyOn((instance as unknown as { logger: { error: () => void } }).logger, 'error')
          .mockImplementation(() => undefined);

        await instance.process({
          data: { tenantId, envelope: closedEnvelope() },
          attemptsMade: 0,
        } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>);

        const queries = client.query.mock.calls.map(([sql]: [string]) => String(sql));
        expect(networkQueue.add).toHaveBeenCalledTimes(1);
        expect(queries).toContain('COMMIT');
        expect(queries.some((sql) => sql.includes('SET processed_at = NOW()'))).toBe(true);
        expect(logError).toHaveBeenCalledWith(
          expect.stringContaining('billing-installation-events'),
        );
      });
    });

    it('no reenvía a red eventos de OT que no sean INSTALLATION', async () => {
      const networkExecutionEventsQueue = { add: jest.fn() };
      const noNetworkProcessor = new ExecutionOrderEventsProcessor(
        makeConfig(),
        dlqQueue as unknown as Queue,
        inventoryRequestsQueue as unknown as Queue,
      );
      (
        noNetworkProcessor as unknown as { networkExecutionEventsQueue: Queue }
      ).networkExecutionEventsQueue = networkExecutionEventsQueue as unknown as Queue;
      (noNetworkProcessor as unknown as { pool: { connect: jest.Mock } }).pool = {
        connect: jest.fn().mockResolvedValue(poolClient),
      } as never;
      poolClient.query
        .mockResolvedValueOnce({ rows: [{ schema_name: 'tenant_test001' }] } as never)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ id: 'inbox-1' }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ work_type: 'MAINTENANCE' }] })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce(undefined);

      await noNetworkProcessor.process({
        data: {
          tenantId: 't0000000-0000-4000-8000-000000000001',
          envelope: makeEnvelope({
            eventType: 'ExecutionOrderCancelledV1',
            payload: { executionOrderId: 'a0000000-0000-4000-8000-000000000001' } as never,
          }),
        },
        attemptsMade: 0,
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>);

      expect(networkExecutionEventsQueue.add).not.toHaveBeenCalled();
    });

    it('ExecutionOrderStartedV1: ScheduleEvent→IN_PROGRESS, VisitRequest→IN_EXECUTION, Task→IN_PROGRESS', async () => {
      setupHappyPath(poolClient)
        // 5: UPDATE schedule_events
        .mockResolvedValueOnce({ rowCount: 1 })
        // 6: UPDATE visit_requests
        .mockResolvedValueOnce({ rowCount: 1 })
        // 7: SELECT task_id from execution_orders
        .mockResolvedValueOnce({ rows: [{ task_id: LINKED_TASK_ID }] } as never)
        // 8: UPDATE operational_tasks
        .mockResolvedValueOnce({ rowCount: 1 })
        // 9: UPDATE inbox processed_at
        .mockResolvedValueOnce({ rowCount: 1 })
        // 10: COMMIT
        .mockResolvedValueOnce(undefined);

      const job = {
        data: {
          tenantId: 't0000000-0000-4000-8000-000000000001',
          envelope: makeEnvelope({
            aggregateVersion: 1,
            eventType: 'ExecutionOrderStartedV1',
          }),
        },
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>;

      await processor.process(job);

      const queries = poolClient.query.mock.calls.map((call: [string, ...unknown[]]) => call[0]);

      const scheduleUpdate = queries.find(
        (q: string) => q.includes('UPDATE schedule_events') && q.includes('IN_PROGRESS'),
      );
      expect(scheduleUpdate).toBeDefined();
      // N4: la heredada Reagendada sí pasa a En curso; las visitas cerradas siguen excluidas.
      expect(scheduleUpdate).not.toContain('RESCHEDULED');
      expect(scheduleUpdate).toContain("NOT IN ('COMPLETED', 'CANCELLED', 'NO_SHOW')");
      // ADR-076 D7: si la visita estaba en pendientes, vuelve a la agenda en el mismo UPDATE.
      expect(scheduleUpdate).toContain(
        "deleted_at = CASE WHEN status = 'SCHEDULED' THEN NULL ELSE deleted_at END",
      );

      const visitUpdate = queries.find(
        (q: string) => q.includes('UPDATE visit_requests') && q.includes('IN_EXECUTION'),
      );
      expect(visitUpdate).toBeDefined();

      // Task status is in params ($3), not SQL text
      const taskCallStart = poolClient.query.mock.calls.find((call: [string, ...unknown[]]) =>
        (call[0] as string).includes('UPDATE operational_tasks'),
      );
      expect(taskCallStart).toBeDefined();
      expect((taskCallStart![1] as unknown[])[2]).toBe('IN_PROGRESS');
    });

    it('ExecutionOrderClosedV1 EXECUTED: ScheduleEvent→COMPLETED, VisitRequest→CLOSED, Task→RESOLVED', async () => {
      setupHappyPath(poolClient)
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE schedule_events COMPLETED
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE visit_requests CLOSED
        .mockResolvedValueOnce({ rows: [{ task_id: LINKED_TASK_ID }] } as never) // SELECT task_id
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE operational_tasks RESOLVED
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE inbox processed_at
        .mockResolvedValueOnce(undefined); // COMMIT

      const job = {
        data: {
          tenantId: 't0000000-0000-4000-8000-000000000001',
          envelope: makeEnvelope({
            aggregateVersion: 2,
            eventType: 'ExecutionOrderClosedV1',
            payload: {
              executionOrderId: 'a0000000-0000-4000-8000-000000000001',
              result: 'EXECUTED',
              closedAt: new Date().toISOString(),
            } as never,
          }),
        },
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>;

      await processor.process(job);

      const queries = poolClient.query.mock.calls.map((call: [string, ...unknown[]]) => call[0]);

      const scheduleUpdate = queries.find(
        (q: string) => q.includes('UPDATE schedule_events') && q.includes('COMPLETED'),
      );
      expect(scheduleUpdate).toBeDefined();

      const visitUpdate = queries.find(
        (q: string) => q.includes('UPDATE visit_requests') && q.includes('CLOSED'),
      );
      expect(visitUpdate).toBeDefined();

      // Task status is in params
      const taskCallExecuted = poolClient.query.mock.calls.find((call: [string, ...unknown[]]) =>
        (call[0] as string).includes('UPDATE operational_tasks'),
      );
      expect(taskCallExecuted).toBeDefined();
      expect((taskCallExecuted![1] as unknown[])[2]).toBe('RESOLVED');
    });

    it('ExecutionOrderClosedV1 NOT_EXECUTED: ScheduleEvent→CANCELLED, VisitRequest→REQUIRES_RESCHEDULE, Task→READY', async () => {
      setupHappyPath(poolClient)
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE schedule_events CANCELLED
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE visit_requests REQUIRES_RESCHEDULE
        .mockResolvedValueOnce({ rows: [{ task_id: LINKED_TASK_ID }] } as never)
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE operational_tasks READY
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE inbox processed_at
        .mockResolvedValueOnce(undefined); // COMMIT

      const job = {
        data: {
          tenantId: 't0000000-0000-4000-8000-000000000001',
          envelope: makeEnvelope({
            aggregateVersion: 2,
            eventType: 'ExecutionOrderClosedV1',
            payload: {
              executionOrderId: 'a0000000-0000-4000-8000-000000000001',
              result: 'NOT_EXECUTED',
              closedAt: new Date().toISOString(),
            } as never,
          }),
        },
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>;

      await processor.process(job);

      const queries = poolClient.query.mock.calls.map((call: [string, ...unknown[]]) => call[0]);

      const scheduleUpdate = queries.find(
        (q: string) => q.includes('UPDATE schedule_events') && q.includes('CANCELLED'),
      );
      expect(scheduleUpdate).toBeDefined();

      const visitUpdate = poolClient.query.mock.calls.find(
        (call: [string, ...unknown[]]) =>
          (call[0] as string).includes('UPDATE visit_requests') &&
          (call[1] as unknown[])[2] === 'REQUIRES_RESCHEDULE',
      );
      expect(visitUpdate).toBeDefined();

      // Task status is in params
      const taskCallNotExecuted = poolClient.query.mock.calls.find((call: [string, ...unknown[]]) =>
        (call[0] as string).includes('UPDATE operational_tasks'),
      );
      expect(taskCallNotExecuted).toBeDefined();
      expect((taskCallNotExecuted![1] as unknown[])[2]).toBe('READY');
    });

    it('ExecutionOrderClosedV1 CANCELLED: VisitRequest→CANCELLED, Task→CANCELLED', async () => {
      setupHappyPath(poolClient)
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE schedule_events CANCELLED
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE visit_requests CANCELLED
        .mockResolvedValueOnce({ rows: [{ task_id: LINKED_TASK_ID }] } as never)
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE operational_tasks CANCELLED
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE inbox processed_at
        .mockResolvedValueOnce(undefined); // COMMIT

      const job = {
        data: {
          tenantId: 't0000000-0000-4000-8000-000000000001',
          envelope: makeEnvelope({
            aggregateVersion: 2,
            eventType: 'ExecutionOrderClosedV1',
            payload: {
              executionOrderId: 'a0000000-0000-4000-8000-000000000001',
              result: 'CANCELLED',
              closedAt: new Date().toISOString(),
            } as never,
          }),
        },
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>;

      await processor.process(job);

      const queries = poolClient.query.mock.calls.map((call: [string, ...unknown[]]) => call[0]);

      const visitUpdate = queries.find(
        (q: string) => q.includes('UPDATE visit_requests') && q.includes('CANCELLED'),
      );
      expect(visitUpdate).toBeDefined();

      // Task status is in params, not SQL
      const taskCall = poolClient.query.mock.calls.find((call: [string, ...unknown[]]) =>
        (call[0] as string).includes('UPDATE operational_tasks'),
      );
      expect(taskCall).toBeDefined();
      expect((taskCall![1] as unknown[])[2]).toBe('CANCELLED');
    });

    it('ExecutionOrderBlockedV1: VisitRequest→IN_EXECUTION, Task→BLOCKED', async () => {
      setupHappyPath(poolClient)
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE schedule_events (touch)
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE visit_requests IN_EXECUTION
        .mockResolvedValueOnce({ rows: [{ task_id: LINKED_TASK_ID }] } as never)
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE operational_tasks BLOCKED
        .mockResolvedValueOnce({ rowCount: 1 }) // UPDATE inbox processed_at
        .mockResolvedValueOnce(undefined); // COMMIT

      const job = {
        data: {
          tenantId: 't0000000-0000-4000-8000-000000000001',
          envelope: makeEnvelope({
            aggregateVersion: 2,
            eventType: 'ExecutionOrderBlockedV1',
            payload: {
              executionOrderId: 'a0000000-0000-4000-8000-000000000001',
            } as never,
          }),
        },
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>;

      await processor.process(job);

      const queries = poolClient.query.mock.calls.map((call: [string, ...unknown[]]) => call[0]);

      const visitUpdate = queries.find(
        (q: string) => q.includes('UPDATE visit_requests') && q.includes('IN_EXECUTION'),
      );
      expect(visitUpdate).toBeDefined();

      // Buscar el UPDATE operational_tasks y verificar params
      const taskCall = poolClient.query.mock.calls.find((call: [string, ...unknown[]]) =>
        (call[0] as string).includes('UPDATE operational_tasks'),
      );
      expect(taskCall).toBeDefined();
      // params: [taskId, tenantId, 'BLOCKED']
      expect((taskCall![1] as unknown[])[2]).toBe('BLOCKED');
    });
  });

  it('ExecutionOrderClosedV1 EXECUTED_WITH_OBSERVATIONS: mismo mapeo que EXECUTED', async () => {
    setupHappyPath(poolClient)
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ task_id: LINKED_TASK_ID }] } as never)
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce(undefined);

    const job = {
      data: {
        tenantId: 't0000000-0000-4000-8000-000000000001',
        envelope: makeEnvelope({
          aggregateVersion: 2,
          eventType: 'ExecutionOrderClosedV1',
          payload: {
            executionOrderId: 'a0000000-0000-4000-8000-000000000001',
            result: 'EXECUTED_WITH_OBSERVATIONS',
            closedAt: new Date().toISOString(),
          } as never,
        }),
      },
    } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>;

    await processor.process(job);

    const queries = poolClient.query.mock.calls.map((call: [string, ...unknown[]]) => call[0]);
    const taskCall = poolClient.query.mock.calls.find((call: [string, ...unknown[]]) =>
      (call[0] as string).includes('UPDATE operational_tasks'),
    );
    expect(taskCall).toBeDefined();
    expect((taskCall![1] as unknown[])[2]).toBe('RESOLVED');

    const scheduleUpdate = queries.find(
      (q: string) => q.includes('UPDATE schedule_events') && q.includes('COMPLETED'),
    );
    expect(scheduleUpdate).toBeDefined();
  });

  it('ExecutionOrderFollowUpRequiredV1 REQUIRES_FOLLOW_UP: ScheduleEvent→COMPLETED, VisitRequest→REQUIRES_RESCHEDULE, Task→PENDING_INTERNAL', async () => {
    setupHappyPath(poolClient)
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ task_id: LINKED_TASK_ID }] } as never)
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce(undefined);

    const job = {
      data: {
        tenantId: 't0000000-0000-4000-8000-000000000001',
        envelope: makeEnvelope({
          aggregateVersion: 2,
          eventType: 'ExecutionOrderFollowUpRequiredV1',
          payload: {
            executionOrderId: 'a0000000-0000-4000-8000-000000000001',
          } as never,
        }),
      },
    } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>;

    await processor.process(job);

    const queries = poolClient.query.mock.calls.map((call: [string, ...unknown[]]) => call[0]);

    const scheduleCompleted = queries.find(
      (q: string) => q.includes('UPDATE schedule_events') && q.includes('COMPLETED'),
    );
    expect(scheduleCompleted).toBeDefined();

    const visitReschedule = queries.find(
      (q: string) => q.includes('UPDATE visit_requests') && q.includes('REQUIRES_RESCHEDULE'),
    );
    expect(visitReschedule).toBeDefined();

    const taskCall = poolClient.query.mock.calls.find((call: [string, ...unknown[]]) =>
      (call[0] as string).includes('UPDATE operational_tasks'),
    );
    expect(taskCall).toBeDefined();
    expect((taskCall![1] as unknown[])[2]).toBe('PENDING_INTERNAL');
  });

  describe('fiabilidad de entrega con reintentos y DLQ', () => {
    it('reintenta tras fallo transitorio sin llegar a DLQ en el primer intento', async () => {
      const schemaName = 'tenant_test001';
      const failOnceClient = {
        query: jest
          .fn()
          .mockResolvedValueOnce({ rows: [{ schema_name: schemaName }] } as never)
          .mockResolvedValueOnce(undefined)
          .mockResolvedValueOnce(undefined)
          .mockResolvedValueOnce({ rows: [] })
          .mockResolvedValueOnce({ rows: [{ id: 'inv-001' }], rowCount: 1 })
          .mockResolvedValueOnce({ rows: [] }) // bloqueo de la visita
          .mockResolvedValueOnce({
            rows: [{ schedule_event_id: 's0000000-0000-4000-8000-000000000001' }],
          })
          .mockResolvedValueOnce({ rowCount: 1 })
          .mockResolvedValueOnce({ rowCount: 1 })
          .mockResolvedValueOnce({ rows: [{ task_id: LINKED_TASK_ID }] } as never)
          .mockResolvedValueOnce({ rowCount: 1 })
          .mockRejectedValueOnce(new Error('Connection terminated unexpectedly'))
          .mockResolvedValueOnce(undefined),
        release: jest.fn(),
      };

      const testProcessor = new ExecutionOrderEventsProcessor(
        makeConfig(),
        dlqQueue as unknown as Queue,
        inventoryRequestsQueue as unknown as Queue,
      );
      (testProcessor as unknown as { pool: { connect: jest.Mock } }).pool = {
        connect: jest.fn().mockResolvedValue(failOnceClient),
      } as never;

      const job = {
        data: {
          tenantId: 't0000000-0000-4000-8000-000000000001',
          envelope: makeEnvelope({
            aggregateVersion: 1,
            eventType: 'ExecutionOrderStartedV1',
          }),
        },
        attemptsMade: 1,
        opts: { attempts: 8 },
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>;

      await expect(testProcessor.process(job)).rejects.toMatchObject({
        name: 'Error',
        message: 'class=Error sqlstate=none',
      });

      const rollbackCalls = failOnceClient.query.mock.calls.filter(([query]) =>
        String(query).includes('ROLLBACK'),
      );
      expect(rollbackCalls.length).toBeGreaterThanOrEqual(1);
      expect(failOnceClient.release).toHaveBeenCalled();
    });
  });

  describe('validación de envelope', () => {
    it('rechaza aggregateId distinto de payload.executionOrderId antes de consultar proyecciones', async () => {
      poolClient.query.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
      setupHappyPath(poolClient, null);

      const job = {
        data: {
          tenantId: 't0000000-0000-4000-8000-000000000001',
          envelope: makeEnvelope({
            eventType: 'ExecutionOrderStartedV1',
            payload: {
              executionOrderId: 'b0000000-0000-4000-8000-000000000002',
            } as never,
          }),
        },
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>;

      await expect(processor.process(job)).rejects.toMatchObject({
        name: 'UnrecoverableError',
        message: 'class=UnrecoverableError sqlstate=none',
      });

      const queries = poolClient.query.mock.calls.map(([sql]: [string]) => String(sql));
      expect(queries.some((sql) => sql.includes('SELECT schedule_event_id'))).toBe(false);
      expect(queries.some((sql) => sql.includes('UPDATE schedule_events'))).toBe(false);
      expect(queries.some((sql) => sql.includes('UPDATE visit_requests'))).toBe(false);
      expect(queries.some((sql) => sql.includes('UPDATE operational_tasks'))).toBe(false);
      expect(queries).toContain('ROLLBACK');
    });

    it('rechaza eventos con tenantId vacío', async () => {
      poolClient.query.mockReset();

      const job = {
        data: {
          tenantId: '',
          envelope: makeEnvelope({ tenantId: '' }),
        },
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>;

      await expect(processor.process(job)).rejects.toThrow();
    });

    it('rechaza eventos con aggregateVersion < 1', async () => {
      poolClient.query.mockReset();

      const job = {
        data: {
          tenantId: 't0000000-0000-4000-8000-000000000001',
          envelope: makeEnvelope({ aggregateVersion: 0 }),
        },
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>;

      await expect(processor.process(job)).rejects.toThrow();
    });
  });

  describe('solicitudes V2 y respuestas tardías D10', () => {
    it('reencola la solicitud V2 firmada aunque su versión sea antigua para la OT', async () => {
      const signingKey = Buffer.alloc(32, 7).toString('base64');
      const tenantId = '10000000-0000-4000-8000-000000000001';
      const eventId = 'e0000000-0000-4000-8000-000000000001';
      const envelope = makeEnvelope({
        eventId,
        tenantId,
        aggregateVersion: 2,
        eventType: 'InventoryConsumptionRequestedV2',
        payload: {
          executionOrderId: 'a0000000-0000-4000-8000-000000000001',
          eventId,
          intentId: '30000000-0000-4000-8000-000000000001',
          inventoryRequestId: '30000000-0000-4000-8000-000000000001',
          itemId: 'b0000000-0000-4000-8000-000000000001',
          quantity: 1,
          serial: 'SERIAL-1',
          technicianCustodyId: 'c0000000-0000-4000-8000-000000000001',
          action: 'INSTALL',
          finalDisposition: 'INSTALLED_AT_CUSTOMER',
          subscriberId: 'd0000000-0000-4000-8000-000000000001',
          actorUserId: 'f0000000-0000-4000-8000-000000000001',
        } as never,
      });
      poolClient.query
        .mockResolvedValueOnce({ rows: [{ schema_name: 'tenant_test001' }] } as never)
        .mockResolvedValueOnce(undefined) // BEGIN
        .mockResolvedValueOnce(undefined) // SET LOCAL
        .mockResolvedValueOnce({
          rows: [
            {
              event_id: eventId,
              tenant_id: tenantId,
              aggregate_id: envelope.aggregateId,
              aggregate_version: envelope.aggregateVersion,
              event_type: envelope.eventType,
              correlation_id: envelope.correlationId,
              occurred_at: envelope.occurredAt,
              payload: envelope.payload,
            },
          ],
        }) // matching durable outbox row
        .mockResolvedValueOnce({ rows: [{ aggregate_version: 12 }] })
        .mockResolvedValueOnce({ rows: [{ id: 'inbox-1' }], rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce(undefined);
      const testProcessor = new ExecutionOrderEventsProcessor(
        makeConfig({ INTERNAL_QUEUE_SIGNING_KEY: signingKey }),
        dlqQueue as unknown as Queue,
        inventoryRequestsQueue as unknown as Queue,
      );
      (testProcessor as unknown as { pool: { connect: jest.Mock } }).pool = {
        connect: jest.fn().mockResolvedValue(poolClient),
      } as never;

      await testProcessor.process({
        data: { tenantId, envelope },
        attemptsMade: 0,
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>);

      expect(inventoryRequestsQueue.add).toHaveBeenCalledWith(
        'process-inventory-execution-request',
        expect.objectContaining({
          tenantId,
          envelope,
          signature: expect.stringMatching(/^[a-f0-9]{64}$/),
        }),
        expect.objectContaining({
          jobId: eventId,
          attempts: 8,
          removeOnComplete: true,
          removeOnFail: { age: 24 * 60 * 60 },
        }),
      );
      expect(
        poolClient.query.mock.calls.some(([sql]) =>
          String(sql).includes('UPDATE execution_order_inbox_events'),
        ),
      ).toBe(true);
      expect(poolClient.query).toHaveBeenCalledWith(
        expect.stringContaining('FROM execution_order_outbox_events'),
        [tenantId, eventId],
      );
    });

    it('no firma un V2 inyectado sin fila correspondiente en el outbox', async () => {
      const tenantId = '10000000-0000-4000-8000-000000000001';
      const envelope = makeEnvelope({
        eventId: 'e0000000-0000-4000-8000-000000000002',
        tenantId,
        eventType: 'InventoryConsumptionRequestedV2',
        payload: {
          executionOrderId: 'a0000000-0000-4000-8000-000000000001',
          eventId: 'e0000000-0000-4000-8000-000000000002',
          intentId: '30000000-0000-4000-8000-000000000001',
          inventoryRequestId: '30000000-0000-4000-8000-000000000002',
          itemId: 'b0000000-0000-4000-8000-000000000001',
          quantity: 1,
          serial: 'SERIAL-INJECTED',
          technicianCustodyId: 'c0000000-0000-4000-8000-000000000001',
          action: 'INSTALL',
          finalDisposition: 'INSTALLED_AT_CUSTOMER',
          subscriberId: 'd0000000-0000-4000-8000-000000000001',
          actorUserId: 'f0000000-0000-4000-8000-000000000001',
        } as never,
      });
      poolClient.query
        .mockResolvedValueOnce({ rows: [{ schema_name: 'tenant_test001' }] } as never)
        .mockResolvedValueOnce(undefined) // BEGIN
        .mockResolvedValueOnce(undefined) // SET LOCAL tenant schema
        .mockResolvedValueOnce({ rows: [] }) // No existe en outbox
        .mockResolvedValueOnce(undefined); // ROLLBACK

      await expect(
        processor.process({ data: { tenantId, envelope }, attemptsMade: 0 } as Job<{
          tenantId: string;
          envelope: OperationalEventEnvelopeV1;
        }>),
      ).rejects.toMatchObject({
        name: 'UnrecoverableError',
        message: 'class=UnrecoverableError sqlstate=none',
      });

      expect(inventoryRequestsQueue.add).not.toHaveBeenCalled();
      expect(
        poolClient.query.mock.calls.some(([sql]) =>
          String(sql).includes('INSERT INTO execution_order_inbox_events'),
        ),
      ).toBe(false);
      expect(poolClient.query).toHaveBeenLastCalledWith('ROLLBACK');
    });

    it('no firma un V2 cuyo payload canónico difiere del outbox', async () => {
      const tenantId = '10000000-0000-4000-8000-000000000001';
      const envelope = makeEnvelope({
        eventId: 'e0000000-0000-4000-8000-000000000003',
        tenantId,
        eventType: 'InventoryConsumptionRequestedV2',
        payload: {
          executionOrderId: 'a0000000-0000-4000-8000-000000000001',
          eventId: 'e0000000-0000-4000-8000-000000000003',
          intentId: '30000000-0000-4000-8000-000000000001',
          inventoryRequestId: '30000000-0000-4000-8000-000000000003',
          itemId: 'b0000000-0000-4000-8000-000000000001',
          quantity: 1,
          serial: 'SERIAL-ALTERED',
          technicianCustodyId: 'c0000000-0000-4000-8000-000000000001',
          action: 'INSTALL',
          finalDisposition: 'INSTALLED_AT_CUSTOMER',
          subscriberId: 'd0000000-0000-4000-8000-000000000001',
          actorUserId: 'f0000000-0000-4000-8000-000000000001',
        } as never,
      });
      const originalPayload = { ...envelope.payload, serial: 'SERIAL-ORIGINAL' };
      poolClient.query
        .mockResolvedValueOnce({ rows: [{ schema_name: 'tenant_test001' }] } as never)
        .mockResolvedValueOnce(undefined) // BEGIN
        .mockResolvedValueOnce(undefined) // SET LOCAL tenant schema
        .mockResolvedValueOnce({
          rows: [
            {
              event_id: envelope.eventId,
              tenant_id: tenantId,
              aggregate_id: envelope.aggregateId,
              aggregate_version: envelope.aggregateVersion,
              event_type: envelope.eventType,
              correlation_id: envelope.correlationId,
              occurred_at: envelope.occurredAt,
              payload: originalPayload,
            },
          ],
        })
        .mockResolvedValueOnce(undefined); // ROLLBACK

      await expect(
        processor.process({ data: { tenantId, envelope }, attemptsMade: 0 } as Job<{
          tenantId: string;
          envelope: OperationalEventEnvelopeV1;
        }>),
      ).rejects.toMatchObject({
        name: 'UnrecoverableError',
        message: 'class=UnrecoverableError sqlstate=none',
      });

      expect(inventoryRequestsQueue.add).not.toHaveBeenCalled();
      expect(poolClient.query).toHaveBeenLastCalledWith('ROLLBACK');
    });

    it('rechaza un V2 cuyo contexto agregado difiere del outbox', async () => {
      const tenantId = '10000000-0000-4000-8000-000000000001';
      const envelope = makeEnvelope({
        eventId: 'e0000000-0000-4000-8000-000000000004',
        tenantId,
        eventType: 'InventoryConsumptionRequestedV2',
        payload: {
          executionOrderId: 'a0000000-0000-4000-8000-000000000001',
          eventId: 'e0000000-0000-4000-8000-000000000004',
          intentId: '30000000-0000-4000-8000-000000000001',
          inventoryRequestId: '30000000-0000-4000-8000-000000000004',
          itemId: 'b0000000-0000-4000-8000-000000000001',
          quantity: 1,
          serial: 'SERIAL-CONTEXT',
          technicianCustodyId: 'c0000000-0000-4000-8000-000000000001',
          action: 'INSTALL',
          finalDisposition: 'INSTALLED_AT_CUSTOMER',
          subscriberId: 'd0000000-0000-4000-8000-000000000001',
          actorUserId: 'f0000000-0000-4000-8000-000000000001',
        } as never,
      });
      poolClient.query
        .mockResolvedValueOnce({ rows: [{ schema_name: 'tenant_test001' }] } as never)
        .mockResolvedValueOnce(undefined) // BEGIN
        .mockResolvedValueOnce(undefined) // SET LOCAL tenant schema
        .mockResolvedValueOnce({
          rows: [
            {
              event_id: envelope.eventId,
              tenant_id: tenantId,
              aggregate_id: envelope.aggregateId,
              aggregate_version: envelope.aggregateVersion + 1,
              event_type: envelope.eventType,
              correlation_id: envelope.correlationId,
              occurred_at: envelope.occurredAt,
              payload: envelope.payload,
            },
          ],
        })
        .mockResolvedValueOnce(undefined); // ROLLBACK

      await expect(
        processor.process({ data: { tenantId, envelope }, attemptsMade: 0 } as Job<{
          tenantId: string;
          envelope: OperationalEventEnvelopeV1;
        }>),
      ).rejects.toMatchObject({
        name: 'UnrecoverableError',
        message: 'class=UnrecoverableError sqlstate=none',
      });

      expect(inventoryRequestsQueue.add).not.toHaveBeenCalled();
      expect(poolClient.query).toHaveBeenLastCalledWith('ROLLBACK');
    });

    it('aplica una confirmación tardía mediante una sola transición condicional desde PENDING', async () => {
      poolClient.query
        .mockResolvedValueOnce({ rows: [{ schema_name: 'tenant_test001' }] } as never)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ rows: [{ aggregate_version: 9 }] })
        .mockResolvedValueOnce({ rows: [{ id: 'inbox-1' }], rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce(undefined);

      await processor.process({
        data: {
          tenantId: 't0000000-0000-4000-8000-000000000001',
          envelope: makeEnvelope({
            aggregateVersion: 2,
            eventType: 'InventoryMovementConfirmedV1',
            payload: {
              executionOrderId: 'a0000000-0000-4000-8000-000000000001',
              inventoryRequestId: 'i0000000-0000-4000-8000-000000000001',
              stockMovementId: 'm0000000-0000-4000-8000-000000000001',
            } as never,
          }),
        },
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>);

      const update = poolClient.query.mock.calls.find(([sql]) =>
        String(sql).includes('UPDATE execution_order_item_usage'),
      );
      expect(update?.[0]).toContain("movement_status = 'PENDING'");
      expect(update?.[0]).toContain("SET movement_status = 'CONFIRMED'");
    });

    it('registra el evento de inventario en su propio consumidor para no subir la marca de agua de estado', async () => {
      poolClient.query
        .mockResolvedValueOnce({ rows: [{ schema_name: 'tenant_test001' }] } as never)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ id: 'inbox-1' }], rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce(undefined);

      await processor.process({
        data: {
          tenantId: 't0000000-0000-4000-8000-000000000001',
          envelope: makeEnvelope({
            aggregateVersion: 4,
            eventType: 'InventoryMovementConfirmedV1',
            payload: {
              executionOrderId: 'a0000000-0000-4000-8000-000000000001',
              inventoryRequestId: 'i0000000-0000-4000-8000-000000000001',
              stockMovementId: 'm0000000-0000-4000-8000-000000000001',
            } as never,
          }),
        },
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>);

      const calls = poolClient.query.mock.calls as [string, unknown[]?][];
      const consumerOf = (fragment: string) =>
        calls.find(([sql]) => String(sql).includes(fragment))?.[1]?.[1];
      expect(consumerOf('SELECT aggregate_version FROM execution_order_inbox_events')).toBe(
        'mod11-operation-projection',
      );
      expect(consumerOf('INSERT INTO execution_order_inbox_events')).toBe(
        'mod11-inventory-projection',
      );
      expect(consumerOf('SET processed_at = NOW()')).toBe('mod11-inventory-projection');
    });

    it('no sobrescribe un rechazo con una confirmación contradictoria', async () => {
      poolClient.query
        .mockResolvedValueOnce({ rows: [{ schema_name: 'tenant_test001' }] } as never)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ id: 'inbox-1' }], rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 0 })
        .mockResolvedValueOnce({ rows: [{ movement_status: 'REJECTED', stock_movement_id: null }] })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce(undefined);
      const warnSpy = jest.spyOn(
        (processor as unknown as { logger: { warn: (message: string) => void } }).logger,
        'warn',
      );

      await processor.process({
        data: {
          tenantId: 't0000000-0000-4000-8000-000000000001',
          envelope: makeEnvelope({
            eventType: 'InventoryMovementConfirmedV1',
            payload: {
              executionOrderId: 'a0000000-0000-4000-8000-000000000001',
              inventoryRequestId: 'i0000000-0000-4000-8000-000000000001',
              stockMovementId: 'm0000000-0000-4000-8000-000000000001',
            } as never,
          }),
        },
      } as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>);

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('CONTRADICTORY_INVENTORY_RESULT'),
      );
      expect(
        poolClient.query.mock.calls.some(([sql]) =>
          String(sql).includes("SET movement_status = 'CONFIRMED'"),
        ),
      ).toBe(true);
    });

    it('envía al DLQ de inventario solo IDs y diagnóstico sanitizado', async () => {
      const error = new Error('payload should never be copied to the DLQ');
      await processor.onFailed(
        {
          data: {
            tenantId: '10000000-0000-4000-8000-000000000001',
            envelope: makeEnvelope({
              tenantId: '10000000-0000-4000-8000-000000000001',
              eventType: 'InventoryConsumptionRequestedV2',
              payload: {
                executionOrderId: 'a0000000-0000-4000-8000-000000000001',
                inventoryRequestId: '30000000-0000-4000-8000-000000000001',
                actorUserId: 'f0000000-0000-4000-8000-000000000001',
              } as never,
            }),
          },
          attemptsMade: 8,
          opts: { attempts: 8 },
          id: 'job-1',
          remove: jest.fn().mockResolvedValue(undefined),
        } as unknown as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>,
        error,
      );

      const [name, data, opts] = dlqQueue.add.mock.calls[0] as [
        string,
        Record<string, unknown>,
        Record<string, unknown>,
      ];
      expect(name).toBe('failed-inventory-execution-event');
      expect(data).not.toHaveProperty('envelope');
      expect(JSON.stringify(data)).not.toContain('payload should never be copied');
      expect(data).toMatchObject({
        eventId: 'e0000000-0000-4000-8000-000000000001',
        tenantId: '10000000-0000-4000-8000-000000000001',
        executionOrderId: 'a0000000-0000-4000-8000-000000000001',
        inventoryRequestId: '30000000-0000-4000-8000-000000000001',
        attemptsMade: 8,
      });
      expect(opts).toMatchObject({
        removeOnComplete: true,
        removeOnFail: { age: 30 * 24 * 60 * 60 },
      });
    });

    it('omite solo los IDs inválidos, conserva los válidos y elimina el job tras escribir el diagnóstico', async () => {
      const remove = jest.fn().mockResolvedValue(undefined);
      const rawValue = 'UNSAFE_RAW_EVENT_VALUE';
      const error = new Error('UNSAFE_RAW_EXCEPTION_MESSAGE');
      const loggerError = jest.spyOn(
        (processor as unknown as { logger: { error: (message: string) => void } }).logger,
        'error',
      );

      await processor.onFailed(
        {
          data: {
            tenantId: '10000000-0000-4000-8000-000000000001',
            envelope: {
              ...makeEnvelope({
                eventId: 'e0000000-0000-4000-8000-000000000001',
                aggregateId: 'a0000000-0000-4000-8000-000000000001',
                eventType: 'InventoryConsumptionRequestedV2',
              }),
              payload: {
                executionOrderId: 'a0000000-0000-4000-8000-000000000001',
                inventoryRequestId: rawValue,
                actorUserId: rawValue,
              },
            },
          },
          attemptsMade: 8,
          opts: { attempts: 8 },
          id: 'job-unsafe',
          remove,
        } as unknown as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>,
        error,
      );

      // Cae al diagnóstico genérico: así el outbox y el inbox terminal dejan rastro del evento.
      const [name, diagnostic] = dlqQueue.add.mock.calls[0] as [string, Record<string, unknown>];
      expect(name).toBe('failed-execution-event');
      expect(diagnostic).toMatchObject({
        kind: 'execution-event',
        tenantId: '10000000-0000-4000-8000-000000000001',
        eventId: 'e0000000-0000-4000-8000-000000000001',
        aggregateId: 'a0000000-0000-4000-8000-000000000001',
        attemptsMade: 8,
        errorType: 'Error',
      });
      expect(diagnostic).not.toHaveProperty('executionOrderId');
      expect(diagnostic).not.toHaveProperty('inventoryRequestId');
      expect(Object.keys(diagnostic).sort()).toEqual([
        'aggregateId',
        'aggregateVersion',
        'attemptsMade',
        'errorType',
        'eventId',
        'failedAt',
        'kind',
        'origin',
        'tenantId',
      ]);
      expect(JSON.stringify(diagnostic)).not.toContain(rawValue);
      expect(JSON.stringify(diagnostic)).not.toContain(error.message);
      expect(loggerError.mock.calls.flat().join(' ')).not.toContain(rawValue);
      expect(loggerError.mock.calls.flat().join(' ')).not.toContain(error.message);
      expect(remove).toHaveBeenCalledTimes(1);
      expect(dlqQueue.add.mock.invocationCallOrder[0]).toBeLessThan(
        remove.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
      );
    });

    it('registra errorType catalogado y deja al TTL limpiar si falla el diagnóstico', async () => {
      const remove = jest.fn().mockResolvedValue(undefined);
      const loggerError = jest.spyOn(
        (processor as unknown as { logger: { error: (message: string) => void } }).logger,
        'error',
      );
      dlqQueue.add.mockRejectedValueOnce(new Error('diagnostic queue unavailable'));

      await processor.onFailed(
        {
          data: {
            tenantId: '10000000-0000-4000-8000-000000000001',
            envelope: makeEnvelope({
              tenantId: '10000000-0000-4000-8000-000000000001',
              eventType: 'InventoryConsumptionRequestedV2',
              payload: {
                executionOrderId: 'a0000000-0000-4000-8000-000000000001',
                inventoryRequestId: '30000000-0000-4000-8000-000000000001',
              } as never,
            }),
          },
          attemptsMade: 8,
          opts: { attempts: 8 },
          id: 'job-dlq-unavailable',
          remove,
        } as unknown as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>,
        new Error('processor failure'),
      );

      const logs = loggerError.mock.calls.flat().join(' ');
      expect(logs).toContain('inventory_dlq_enqueue_failed');
      expect(logs).toContain('error_type=Error');
      expect(logs).not.toContain('diagnostic queue unavailable');
      expect(remove).not.toHaveBeenCalled();
    });

    it('con ids de inventario inválidos y la DLQ caída, registra sin mensaje crudo y conserva el job', async () => {
      const remove = jest.fn().mockResolvedValue(undefined);
      const loggerError = jest.spyOn(
        (processor as unknown as { logger: { error: (message: string) => void } }).logger,
        'error',
      );
      dlqQueue.add.mockRejectedValueOnce(new Error('UNSAFE_DLQ_DOWN_MESSAGE'));

      await expect(
        processor.onFailed(
          {
            data: {
              tenantId: '10000000-0000-4000-8000-000000000001',
              envelope: {
                ...makeEnvelope({ eventType: 'InventoryConsumptionRequestedV2' }),
                payload: { inventoryRequestId: 'NO-ES-UUID' },
              },
            },
            attemptsMade: 8,
            opts: { attempts: 8 },
            id: 'job-generic-dlq-down',
            remove,
          } as unknown as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>,
          new Error('processor failure'),
        ),
      ).resolves.toBeUndefined();

      const logs = loggerError.mock.calls.flat().join(' ');
      expect(logs).toContain('execution_dlq_enqueue_failed');
      expect(logs).not.toContain('UNSAFE_DLQ_DOWN_MESSAGE');
      expect(remove).not.toHaveBeenCalled();
    });

    it('sanitiza también el DLQ genérico y no registra mensajes crudos', async () => {
      const rawValue = 'UNSAFE_GENERIC_VALUE';
      const remove = jest.fn().mockResolvedValue(undefined);
      const error = new Error('UNSAFE_GENERIC_EXCEPTION');
      const loggerError = jest.spyOn(
        (processor as unknown as { logger: { error: (message: string) => void } }).logger,
        'error',
      );
      await processor.onFailed(
        {
          data: {
            tenantId: rawValue,
            envelope: {
              ...makeEnvelope(),
              eventId: rawValue,
              aggregateId: rawValue,
              payload: { sensitive: rawValue },
            },
          },
          attemptsMade: 8,
          opts: { attempts: 8 },
          id: 'job-generic',
          remove,
        } as unknown as Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>,
        error,
      );

      const [, diagnostic] = dlqQueue.add.mock.calls[0] as [string, Record<string, unknown>];
      expect(diagnostic).toMatchObject({ kind: 'execution-event', errorType: 'Error' });
      expect(diagnostic).not.toHaveProperty('tenantId');
      expect(diagnostic).not.toHaveProperty('eventId');
      expect(diagnostic).not.toHaveProperty('aggregateId');
      expect(diagnostic).not.toHaveProperty('envelope');
      expect(diagnostic).not.toHaveProperty('origin');
      expect(remove).not.toHaveBeenCalled();
      expect(JSON.stringify(diagnostic)).not.toContain(rawValue);
      expect(JSON.stringify(diagnostic)).not.toContain(error.message);
      expect(dlqQueue.add.mock.calls[0]?.[2]).toMatchObject({
        removeOnComplete: true,
        removeOnFail: { age: 30 * 24 * 60 * 60 },
      });
      expect(loggerError.mock.calls.flat().join(' ')).not.toContain(rawValue);
      expect(loggerError.mock.calls.flat().join(' ')).not.toContain(error.message);
    });
  });
});
