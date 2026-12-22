import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import type { Job, Queue } from 'bullmq';
import {
  CRM_INSTALLATION_VISIT_JOB_NAME,
  CrmInstallationVisitEventSchema,
  canonicalizeCrmInstallationVisitEvent,
  type CrmInstallationVisitEvent,
  type OperationalEventEnvelopeV1,
  type OperationalEventTypeV1,
} from '@iwana/shared';
import { ExecutionOrderEventsProcessor } from './execution-order-events.processor';

const TENANT_ID = '10000000-0000-4000-8000-000000000001';
const ORDER_ID = 'a0000000-0000-4000-8000-000000000001';
const EXPEDIENTE_ID = 'b0000000-0000-4000-8000-00000000000b';
const SIGNING_KEY = Buffer.alloc(32, 9).toString('base64');

type ExecutionEventJob = Job<{ tenantId: string; envelope: OperationalEventEnvelopeV1 }>;

/** Reenvío a CRM de la visita de instalación (spec MOD05 2026-12-21, R6). */
describe('ExecutionOrderEventsProcessor: visita de instalación hacia CRM', () => {
  function build(
    options: {
      workType?: string;
      originContext?: string;
      originRefId?: string | null;
      latestVersion?: number;
      withCrmQueue?: boolean;
      signingKey?: string | null;
    } = {},
  ) {
    const {
      workType = 'INSTALLATION',
      originContext = 'CRM',
      originRefId = EXPEDIENTE_ID,
      latestVersion = 0,
      withCrmQueue = true,
      signingKey = SIGNING_KEY,
    } = options;
    const steps: string[] = [];
    const queue = (name: string) => ({
      add: jest.fn(async (..._args: unknown[]): Promise<unknown> => {
        steps.push(name);
        return undefined;
      }),
    });
    const [inventory, network, billing, crm] = ['inventory', 'network', 'billing', 'crm'].map(
      queue,
    ) as [
      ReturnType<typeof queue>,
      ReturnType<typeof queue>,
      ReturnType<typeof queue>,
      ReturnType<typeof queue>,
    ];
    const query = jest.fn((sql: string) => {
      if (sql === 'COMMIT' || sql === 'ROLLBACK') steps.push(sql);
      if (sql.includes('schema_name')) {
        return Promise.resolve({ rows: [{ schema_name: 'tenant_test001' }] });
      }
      if (sql.includes('SELECT aggregate_version FROM execution_order_inbox_events')) {
        return Promise.resolve({
          rows: latestVersion ? [{ aggregate_version: latestVersion }] : [],
        });
      }
      if (sql.includes('SELECT origin_ref_id')) {
        // Reproduce el filtro del SQL: solo instalación de origen CRM.
        const matches =
          sql.includes("work_type = 'INSTALLATION'") &&
          sql.includes("origin_context = 'CRM'") &&
          workType === 'INSTALLATION' &&
          originContext === 'CRM';
        return Promise.resolve({ rows: matches ? [{ origin_ref_id: originRefId }] : [] });
      }
      if (sql.includes('work_type')) {
        return Promise.resolve({ rows: [{ schedule_event_id: null, work_type: workType }] });
      }
      if (sql.includes('INSERT INTO execution_order_inbox_events')) {
        return Promise.resolve({ rows: [{ id: 'inbox-1' }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 1 });
    });
    const config = {
      get: (key: string, fallback: unknown) =>
        key === 'INTERNAL_QUEUE_SIGNING_KEY' ? (signingKey ?? undefined) : fallback,
    } as unknown as ConfigService;
    const processor = new ExecutionOrderEventsProcessor(
      config,
      { add: jest.fn() } as unknown as Queue,
      inventory as unknown as Queue,
      network as unknown as Queue,
      billing as unknown as Queue,
      withCrmQueue ? (crm as unknown as Queue) : undefined,
    );
    (processor as unknown as { pool: unknown }).pool = {
      connect: jest.fn().mockResolvedValue({ query, release: jest.fn() }),
    };
    return { processor, inventory, network, billing, crm, query, steps };
  }

  const payloads: Partial<Record<OperationalEventTypeV1, Record<string, unknown>>> = {
    VisitScheduledV1: {
      eventId: 'c0000000-0000-4000-8000-000000000001',
      windowStartAt: '2030-01-01T10:00:00.000Z',
      windowEndAt: '2030-01-01T11:00:00.000Z',
    },
    VisitWindowChangedV1: {
      executionOrderId: ORDER_ID,
      eventId: 'c0000000-0000-4000-8000-000000000001',
      windowStartAt: '2030-01-01T10:00:00.000Z',
      windowEndAt: '2030-01-01T11:00:00.000Z',
    },
    ExecutionOrderClosedV1: { executionOrderId: ORDER_ID, result: 'NOT_EXECUTED' },
    ExecutionOrderCancelledV1: { executionOrderId: ORDER_ID, reason: 'texto libre' },
    ExecutionOrderAnnulledV1: { executionOrderId: ORDER_ID, reason: 'texto libre' },
    ExecutionOrderStartedV1: { executionOrderId: ORDER_ID },
  };

  const jobFor = (eventType: OperationalEventTypeV1): ExecutionEventJob =>
    ({
      attemptsMade: 0,
      data: {
        tenantId: TENANT_ID,
        envelope: {
          eventId: 'e0000000-0000-4000-8000-000000000001',
          eventType,
          tenantId: TENANT_ID,
          aggregateId: ORDER_ID,
          aggregateVersion: 3,
          occurredAt: '2026-12-21T15:00:00.000Z',
          correlationId: 'c0000000-0000-4000-8000-000000000009',
          payload: payloads[eventType],
        },
      },
    }) as unknown as ExecutionEventJob;

  it.each([
    ['VisitScheduledV1', 0, 0],
    ['VisitWindowChangedV1', 0, 0],
    ['ExecutionOrderClosedV1', 1, 1],
    ['ExecutionOrderCancelledV1', 1, 0],
    ['ExecutionOrderAnnulledV1', 1, 0],
  ] as const)(
    '%s avisa a CRM firmado, sin motivo, tras el COMMIT, y no cambia los otros destinos',
    async (eventType, networkCalls, billingCalls) => {
      const { processor, network, billing, inventory, crm, steps } = build({
        // La referencia es texto libre: se normaliza a la forma canónica del uuid.
        originRefId: ` ${EXPEDIENTE_ID.toUpperCase()} `,
      });

      await processor.process(jobFor(eventType));

      const envelope: CrmInstallationVisitEvent = {
        eventId: 'e0000000-0000-4000-8000-000000000001',
        eventType,
        executionOrderId: ORDER_ID,
        expedienteId: EXPEDIENTE_ID,
        aggregateVersion: 3,
        occurredAt: '2026-12-21T15:00:00.000Z',
      };
      expect(crm.add).toHaveBeenCalledTimes(1);
      expect(crm.add).toHaveBeenCalledWith(
        CRM_INSTALLATION_VISIT_JOB_NAME,
        {
          tenantId: TENANT_ID,
          envelope,
          signature: createHmac('sha256', Buffer.from(SIGNING_KEY, 'base64'))
            .update(canonicalizeCrmInstallationVisitEvent(TENANT_ID, envelope))
            .digest('hex'),
        },
        {
          jobId: envelope.eventId,
          attempts: 8,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: true,
          removeOnFail: { age: 24 * 60 * 60 },
        },
      );
      expect(steps.slice(-2)).toEqual(['COMMIT', 'crm']);
      expect(network.add).toHaveBeenCalledTimes(networkCalls);
      expect(billing.add).toHaveBeenCalledTimes(billingCalls);
      expect(inventory.add).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['una OT que no es de instalación', { workType: 'SUPPORT' }],
    ['una instalación que no nació en CRM', { originContext: 'MANUAL' }],
  ])('no avisa a CRM por %s', async (_label, options) => {
    const { processor, crm, steps } = build(options);
    await processor.process(jobFor('VisitScheduledV1'));
    expect(crm.add).not.toHaveBeenCalled();
    expect(steps).toContain('COMMIT');
  });

  it('no consulta el origen ni avisa por un evento que no cambia la visita', async () => {
    const { processor, crm, query } = build();
    await processor.process(jobFor('ExecutionOrderStartedV1'));
    expect(crm.add).not.toHaveBeenCalled();
    expect(query.mock.calls.some(([sql]) => sql.includes('origin_ref_id'))).toBe(false);
  });

  it('con una referencia que no es uuid proyecta igual, no avisa y registra sin la referencia', async () => {
    const { processor, crm, steps } = build({ originRefId: 'OPP-0001' });
    const warn = jest
      .spyOn((processor as unknown as { logger: { warn: () => void } }).logger, 'warn')
      .mockImplementation(() => undefined);
    await processor.process(jobFor('VisitScheduledV1'));
    expect(crm.add).not.toHaveBeenCalled();
    expect(steps).toContain('COMMIT');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('origin_ref_not_uuid'));
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('OPP-0001'));
  });

  it('si el encolado a CRM falla, el evento ya proyectado se vuelve a avisar en el reintento', async () => {
    const first = build();
    first.crm.add.mockRejectedValueOnce(new Error('redis caído'));
    await expect(first.processor.process(jobFor('ExecutionOrderCancelledV1'))).rejects.toThrow();
    expect(first.steps).toContain('COMMIT');

    // El reintento encuentra la versión ya procesada: no reproyecta, pero sí avisa.
    const retry = build({ latestVersion: 3 });
    await retry.processor.process(jobFor('ExecutionOrderCancelledV1'));
    expect(retry.steps).toEqual(['COMMIT', 'crm']);
    expect(retry.network.add).not.toHaveBeenCalled();
  });

  it.each([
    ['sin clave de firma', { signingKey: null }],
    ['con una clave de firma corta', { signingKey: Buffer.alloc(8).toString('base64') }],
    ['con un aviso que no cumple el contrato', { invalidEvent: true }],
  ])(
    '%s la proyección de MOD11 se confirma una sola vez y queda un error',
    async (_label, cause) => {
      const { invalidEvent, ...options } = cause as { invalidEvent?: true; signingKey?: string };
      // Tanto en la proyección normal como al reavisar una versión ya procesada.
      for (const latestVersion of [0, 3]) {
        const { processor, crm, steps } = build({ ...options, latestVersion });
        const error = jest
          .spyOn((processor as unknown as { logger: { error: () => void } }).logger, 'error')
          .mockImplementation(() => undefined);
        const parse = jest.spyOn(CrmInstallationVisitEventSchema, 'parse');
        if (invalidEvent) {
          parse.mockImplementation(() => {
            throw new Error(`valor rechazado ${EXPEDIENTE_ID}`);
          });
        }

        await expect(processor.process(jobFor('VisitScheduledV1'))).resolves.toBeUndefined();
        parse.mockRestore();

        expect(steps).toEqual(['COMMIT']);
        expect(crm.add).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledTimes(1);
        expect(error).toHaveBeenCalledWith(expect.stringContaining('crm_visit_event_not_built'));
        expect(error).not.toHaveBeenCalledWith(expect.stringContaining(EXPEDIENTE_ID));
      }
    },
  );

  it('sin la cola configurada proyecta igual y deja log de error', async () => {
    const { processor, crm, steps } = build({ withCrmQueue: false });
    const error = jest
      .spyOn((processor as unknown as { logger: { error: () => void } }).logger, 'error')
      .mockImplementation(() => undefined);
    await processor.process(jobFor('VisitScheduledV1'));
    expect(crm.add).not.toHaveBeenCalled();
    expect(steps).toContain('COMMIT');
    expect(error).toHaveBeenCalledWith(expect.stringContaining('crm-installation-visit-events'));
  });
});
