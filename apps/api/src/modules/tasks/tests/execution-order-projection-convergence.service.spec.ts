import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { ExecutionOrderProjectionConvergenceService } from '../services/execution-order-projection-convergence.service';
import { REDIS_CLIENT } from '../../redis/redis.module';

// Mock @iwana/db module-level para runInTenantSchema y TenantContext
const mockRunInTenantSchema = jest.fn();
const mockTenantContextGetOrThrow = jest.fn();

jest.mock('@iwana/db', () => ({
  isValidSchemaName: (schemaName: string) => schemaName.startsWith('tenant_'),
  runInTenantSchema: (...args: unknown[]) => mockRunInTenantSchema(...args),
  TenantContext: {
    getOrThrow: () => mockTenantContextGetOrThrow(),
  },
}));

/** `operational_tasks.id` es UUID: con otro valor no se consulta la tarea. */
const LINKED_TASK_ID = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';

/** Orden completada con observaciones: devuelta a Programación (sin discrepancia) o mal proyectada. */
const RETURNED_CASES = (
  [
    [
      'cerrada sin devolver',
      'EXECUTED_WITH_OBSERVATIONS',
      'COMPLETED',
      'CLOSED',
      'RESOLVED',
      false,
    ],
    [
      'devuelta',
      'EXECUTED_WITH_OBSERVATIONS',
      'COMPLETED',
      'REQUIRES_RESCHEDULE',
      'PENDING_INTERNAL',
      false,
    ],
    [
      'devuelta y agendada otra vez',
      'EXECUTED_WITH_OBSERVATIONS',
      'COMPLETED',
      null,
      'SCHEDULED',
      false,
    ],
    [
      'con seguimiento y agendada otra vez',
      'REQUIRES_FOLLOW_UP',
      'COMPLETED',
      null,
      'SCHEDULED',
      false,
    ],
    [
      'con seguimiento y la tarea sin proyectar',
      'REQUIRES_FOLLOW_UP',
      'COMPLETED',
      'REQUIRES_RESCHEDULE',
      'RESOLVED',
      true,
    ],
    [
      'devuelta con la visita sin proyectar',
      'EXECUTED_WITH_OBSERVATIONS',
      'IN_PROGRESS',
      'REQUIRES_RESCHEDULE',
      'PENDING_INTERNAL',
      true,
    ],
    [
      'con la solicitud aún en curso',
      'EXECUTED_WITH_OBSERVATIONS',
      'COMPLETED',
      'IN_EXECUTION',
      'RESOLVED',
      true,
    ],
    [
      'cerrada con la tarea sin proyectar',
      'EXECUTED_WITH_OBSERVATIONS',
      'COMPLETED',
      'CLOSED',
      'IN_PROGRESS',
      true,
    ],
  ] as const
).map(
  ([name, result, schedule, visit, task, discrepancy]) =>
    [name, { result, schedule, visit, task }, discrepancy] as const,
);

describe('ExecutionOrderProjectionConvergenceService', () => {
  let service: ExecutionOrderProjectionConvergenceService;
  let queryRunner: { query: jest.Mock; manager: Record<string, unknown> };
  let config: { get: jest.Mock };
  let dataSource: { query: jest.Mock };
  let redis: { get: jest.Mock };

  beforeEach(async () => {
    queryRunner = { query: jest.fn(), manager: {} };
    config = { get: jest.fn().mockReturnValue(undefined) };
    dataSource = { query: jest.fn() };
    redis = { get: jest.fn().mockResolvedValue(null) };

    mockTenantContextGetOrThrow.mockReturnValue({
      tenantId: 't0000000-0000-4000-8000-000000000001',
      schemaName: 'tenant_test001',
    });

    mockRunInTenantSchema.mockImplementation(
      (_ds: unknown, _schema: string, fn: (qr: { query: jest.Mock }) => Promise<unknown>) =>
        fn(queryRunner),
    );

    const queryRunnerDataSource = {
      createQueryRunner: () => queryRunner,
      query: dataSource.query,
    } as unknown as DataSource;

    const module = await Test.createTestingModule({
      providers: [
        ExecutionOrderProjectionConvergenceService,
        { provide: DataSource, useValue: queryRunnerDataSource },
        { provide: ConfigService, useValue: config },
        { provide: REDIS_CLIENT, useValue: redis },
      ],
    }).compile();

    service = module.get(ExecutionOrderProjectionConvergenceService);
  });

  describe('getPlatformRelayTelemetry', () => {
    it('agrega profundidad, DLQ, reconciliación y distribución sin umbral', async () => {
      dataSource.query.mockResolvedValueOnce([
        { id: 't0000000-0000-4000-8000-000000000001', schema_name: 'tenant_test001' },
      ]);
      queryRunner.query
        .mockResolvedValueOnce([
          {
            pending_count: '2',
            oldest_age_seconds: '45',
            dlq_size: '1',
          },
        ])
        .mockResolvedValueOnce([{ lag_seconds: '5' }, { lag_seconds: '45' }])
        .mockResolvedValueOnce([
          {
            execution_order_status: 'IN_PROGRESS',
            execution_order_result: null,
            schedule_event_id: 'event-001',
            schedule_status: 'SCHEDULED',
            visit_status: 'IN_EXECUTION',
            task_status: 'IN_PROGRESS',
          },
        ]);
      redis.get.mockResolvedValueOnce('2026-07-30T12:00:00.000Z');

      const telemetry = await service.getPlatformRelayTelemetry();

      expect(telemetry.outboxDepth).toBe(2);
      expect(telemetry.oldestPendingAgeSeconds).toBe(45);
      expect(telemetry.dlqSize).toBe(1);
      expect(telemetry.reconciliationDiscrepancies).toBe(1);
      expect(telemetry.lastScanAt).toBe('2026-07-30T12:00:00.000Z');
      expect(telemetry.lagDistributionSeconds).toMatchObject({
        count: 2,
        minSeconds: 5,
        p95Seconds: 45,
        maxSeconds: 45,
      });
      expect(telemetry.lagThresholdStatus).toBe('sin umbral aprobado');
    });
  });

  describe('countTenantDiscrepancies — compatibilidad de tipos del join', () => {
    it('castea explícitamente el UUID de operational_tasks al VARCHAR de execution_orders.task_id', async () => {
      // `operational_tasks.id` es UUID y `execution_orders.task_id` es
      // VARCHAR(160) (migraciones tenant 045 y 056). Sin cast, PostgreSQL
      // aborta con "operator does not exist: uuid = character varying" y la
      // telemetría del relay queda degradada a WARN y nunca se recolecta.
      dataSource.query.mockResolvedValueOnce([
        { id: 't0000000-0000-4000-8000-000000000001', schema_name: 'tenant_test001' },
      ]);
      queryRunner.query
        .mockResolvedValueOnce([{ pending_count: '0', oldest_age_seconds: null, dlq_size: '0' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      await service.getPlatformRelayTelemetry();

      const reconciliationSql = queryRunner.query.mock.calls
        .map(([sql]: [string]) => sql)
        .find((sql: string) => sql.includes('LEFT JOIN operational_tasks task'));

      expect(reconciliationSql).toBeDefined();
      expect(reconciliationSql).toMatch(/ON\s+task\.id::text\s*=\s*eo\.task_id/);
      expect(reconciliationSql).not.toMatch(/ON\s+task\.id\s*=\s*eo\.task_id/);
    });

    it('no aborta la telemetría del tenant cuando la reconciliación devuelve filas', async () => {
      dataSource.query.mockResolvedValueOnce([
        { id: 't0000000-0000-4000-8000-000000000001', schema_name: 'tenant_test001' },
      ]);
      queryRunner.query
        .mockResolvedValueOnce([{ pending_count: '0', oldest_age_seconds: null, dlq_size: '0' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            execution_order_status: 'COMPLETED',
            execution_order_result: 'EXECUTED',
            schedule_event_id: 'event-001',
            schedule_status: 'COMPLETED',
            visit_status: 'CLOSED',
            task_status: 'RESOLVED',
          },
        ]);

      const telemetry = await service.getPlatformRelayTelemetry();

      expect(telemetry.reconciliationDiscrepancies).toBe(0);
    });

    it.each([
      ['en pendientes', true, 'READY_TO_SCHEDULE', 0],
      ['en la agenda con la solicitud suelta', false, 'READY_TO_SCHEDULE', 1],
      ['en pendientes con la solicitud ya en curso', true, 'IN_EXECUTION', 1],
    ])(
      'con la orden asignada y la visita %s cuenta %s/%s → %i discrepancias (ADR-076 D7)',
      async (_name, scheduleRemoved, visitStatus, expected) => {
        dataSource.query.mockResolvedValueOnce([
          { id: 't0000000-0000-4000-8000-000000000001', schema_name: 'tenant_test001' },
        ]);
        queryRunner.query
          .mockResolvedValueOnce([{ pending_count: '0', oldest_age_seconds: null, dlq_size: '0' }])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            {
              execution_order_status: 'ASSIGNED',
              execution_order_result: null,
              schedule_event_id: 'event-001',
              schedule_status: 'SCHEDULED',
              schedule_removed: scheduleRemoved,
              visit_status: visitStatus,
              task_status: 'SCHEDULED',
            },
          ]);

        const telemetry = await service.getPlatformRelayTelemetry();

        expect(telemetry.reconciliationDiscrepancies).toBe(expected);
      },
    );

    it('el conteo deja fuera las órdenes anuladas', async () => {
      queryRunner.query.mockResolvedValue([]);
      await service.getRelayHealth();
      expect(queryRunner.query.mock.calls.at(-1)?.[0]).toMatch(
        /FROM execution_orders eo[\s\S]*WHERE eo\.tenant_id = \$1 AND NOT eo\.is_annulled/,
      );
    });

    it.each(RETURNED_CASES)('completada con observaciones: %s', async (_name, state, expected) => {
      queryRunner.query.mockResolvedValueOnce([]).mockResolvedValueOnce([
        {
          execution_order_status: 'COMPLETED_WITH_OBSERVATIONS',
          execution_order_result: state.result,
          schedule_event_id: 'event-001',
          schedule_status: state.schedule,
          schedule_removed: false,
          visit_status: state.visit,
          task_status: state.task,
        },
      ]);
      expect((await service.getRelayHealth()).reconciliationDiscrepancies).toBe(expected ? 1 : 0);
    });

    it('no cuenta como discrepancia una proyección de agenda no aplicable a una OT sin evento', async () => {
      dataSource.query.mockResolvedValueOnce([
        { id: 't0000000-0000-4000-8000-000000000001', schema_name: 'tenant_test001' },
      ]);
      queryRunner.query
        .mockResolvedValueOnce([{ pending_count: '0', oldest_age_seconds: null, dlq_size: '0' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            execution_order_status: 'CREATED',
            execution_order_result: null,
            schedule_event_id: null,
            schedule_status: null,
            visit_status: 'SCHEDULED',
            task_status: 'SCHEDULED',
          },
        ]);

      const telemetry = await service.getPlatformRelayTelemetry();

      expect(telemetry.reconciliationDiscrepancies).toBe(0);
    });
  });

  describe('getRelayHealth', () => {
    it('reporta medición sin veredicto cuando no hay umbral aprobado', async () => {
      queryRunner.query
        .mockResolvedValueOnce([
          {
            pending_count: '0',
            oldest_age_seconds: null,
          },
        ])
        .mockResolvedValueOnce([]);
      redis.get.mockResolvedValueOnce(null);

      const health = await service.getRelayHealth();

      expect(health.relayStatus).toBe('UNVERIFIED');
      expect(health.pendingEvents).toBe(0);
      expect(health.oldestPendingAgeSeconds).toBeNull();
      expect(health.lastScanAt).toBeNull();
      expect(health.lagThresholdStatus).toBe('sin umbral aprobado');
    });

    it('no inventa un veredicto aunque el lag pendiente crezca', async () => {
      queryRunner.query
        .mockResolvedValueOnce([
          {
            pending_count: '3',
            oldest_age_seconds: '180',
            dlq_size: '1',
            lag_count: '3',
            lag_min_seconds: '10',
            lag_p50_seconds: '180',
            lag_p95_seconds: '240',
            lag_p99_seconds: '240',
            lag_max_seconds: '240',
          },
        ])
        .mockResolvedValueOnce([]);
      redis.get.mockResolvedValueOnce('2026-07-30T12:00:00.000Z');

      const health = await service.getRelayHealth();

      expect(health.relayStatus).toBe('UNVERIFIED');
      expect(health.pendingEvents).toBe(3);
      expect(health.lastScanAt).toBe('2026-07-30T12:00:00.000Z');
      expect(health.dlqSize).toBe(1);
      expect(health.lagDistributionSeconds.p95Seconds).toBe(240);
    });

    it('aplica solo los umbrales explícitamente configurados', async () => {
      config.get.mockImplementation((key: string) => {
        if (key === 'OUTBOX_RELAY_LAG_DEGRADED_SECONDS') return 100;
        if (key === 'OUTBOX_RELAY_LAG_STOPPED_SECONDS') return 500;
        return undefined;
      });
      queryRunner.query
        .mockResolvedValueOnce([
          {
            pending_count: '10',
            oldest_age_seconds: '900',
          },
        ])
        .mockResolvedValueOnce([]);
      redis.get.mockResolvedValueOnce(null);

      const health = await service.getRelayHealth();

      expect(health.relayStatus).toBe('STOPPED');
      expect(health.pendingEvents).toBe(10);
      expect(health.lagThresholds).toEqual({ degradedSeconds: 100, stoppedSeconds: 500 });
      expect(health.lagThresholdStatus).toBe('configured');
    });
  });

  describe('reconcileOrder', () => {
    it('detecta discrepancia cuando la proyección no coincide con el estado canónico', async () => {
      queryRunner.query
        .mockResolvedValueOnce([
          { id: 'eo-001', status: 'IN_PROGRESS', result: null, schedule_event_id: 'event-001' },
        ])
        .mockResolvedValueOnce([{ status: 'SCHEDULED' }])
        .mockResolvedValueOnce([{ status: 'SCHEDULED' }])
        .mockResolvedValueOnce([{ task_id: LINKED_TASK_ID }])
        .mockResolvedValueOnce([{ status: 'SCHEDULED' }]);

      const result = await service.reconcileOrder('eo-001');

      expect(result.hasDiscrepancy).toBe(true);
      expect(result.expectedScheduleStatus).toBe('IN_PROGRESS');
      expect(result.expectedVisitStatus).toBe('IN_EXECUTION');
      expect(result.expectedTaskStatus).toBe('IN_PROGRESS');
      expect(result.scheduleEventStatus).toBe('SCHEDULED');
    });

    it('la heredada RESCHEDULED cuenta como SCHEDULED: no es discrepancia (reconciliación)', async () => {
      queryRunner.query
        .mockResolvedValueOnce([
          { id: 'eo-001', status: 'ASSIGNED', result: null, schedule_event_id: 'event-001' },
        ])
        .mockResolvedValueOnce([{ status: 'RESCHEDULED' }])
        .mockResolvedValueOnce([{ status: 'SCHEDULED' }])
        .mockResolvedValueOnce([{ task_id: LINKED_TASK_ID }])
        .mockResolvedValueOnce([{ status: 'SCHEDULED' }]);

      const result = await service.reconcileOrder('eo-001');

      expect(result.hasDiscrepancy).toBe(false);
      expect(result.expectedScheduleStatus).toBe('SCHEDULED');
    });

    it.each([
      [true, 'READY_TO_SCHEDULE', false],
      [false, 'READY_TO_SCHEDULE', true],
      [true, 'IN_EXECUTION', true],
    ])(
      'orden asignada, visita retirada = %s y solicitud %s: discrepancia = %s (ADR-076 D7)',
      async (removed, visitStatus, hasDiscrepancy) => {
        queryRunner.query
          .mockResolvedValueOnce([
            { id: 'eo-001', status: 'ASSIGNED', result: null, schedule_event_id: 'event-001' },
          ])
          .mockResolvedValueOnce([{ status: 'SCHEDULED', removed }])
          .mockResolvedValueOnce([{ status: visitStatus }])
          .mockResolvedValueOnce([{ task_id: LINKED_TASK_ID }])
          .mockResolvedValueOnce([{ status: 'SCHEDULED' }]);

        expect((await service.reconcileOrder('eo-001')).hasDiscrepancy).toBe(hasDiscrepancy);
      },
    );

    it.each([
      [true, false],
      [false, true],
    ])(
      'cancelada con la visita vencida, anulada = %s: discrepancia = %s',
      async (isAnnulled, hasDiscrepancy) => {
        queryRunner.query
          .mockResolvedValueOnce([
            {
              id: 'eo-001',
              status: 'CANCELLED',
              result: null,
              schedule_event_id: 'event-001',
              is_annulled: isAnnulled,
            },
          ])
          .mockResolvedValueOnce([{ status: 'EXPIRED', removed: false }])
          .mockResolvedValueOnce([{ status: 'READY_TO_SCHEDULE' }])
          .mockResolvedValueOnce([{ task_id: null }]);

        expect((await service.reconcileOrder('eo-001')).hasDiscrepancy).toBe(hasDiscrepancy);
      },
    );

    it.each(RETURNED_CASES)('completada con observaciones: %s', async (_name, state, expected) => {
      queryRunner.query
        .mockResolvedValueOnce([
          {
            id: 'eo-001',
            status: 'COMPLETED_WITH_OBSERVATIONS',
            result: state.result,
            schedule_event_id: 'event-001',
            is_annulled: false,
          },
        ])
        .mockResolvedValueOnce([{ status: state.schedule, removed: false }])
        .mockResolvedValueOnce(state.visit ? [{ status: state.visit }] : [])
        .mockResolvedValueOnce([{ task_id: LINKED_TASK_ID }])
        .mockResolvedValueOnce([{ status: state.task }]);

      expect((await service.reconcileOrder('eo-001')).hasDiscrepancy).toBe(expected);
    });

    it('RESCHEDULED no encubre una discrepancia real: una orden en curso la sigue marcando', async () => {
      queryRunner.query
        .mockResolvedValueOnce([
          { id: 'eo-001', status: 'IN_PROGRESS', result: null, schedule_event_id: 'event-001' },
        ])
        .mockResolvedValueOnce([{ status: 'RESCHEDULED' }])
        .mockResolvedValueOnce([{ status: 'IN_EXECUTION' }])
        .mockResolvedValueOnce([{ task_id: LINKED_TASK_ID }])
        .mockResolvedValueOnce([{ status: 'IN_PROGRESS' }]);

      expect((await service.reconcileOrder('eo-001')).hasDiscrepancy).toBe(true);
    });

    it('no detecta discrepancia cuando todas las proyecciones están en sync', async () => {
      queryRunner.query
        .mockResolvedValueOnce([
          {
            id: 'eo-001',
            status: 'COMPLETED',
            result: 'EXECUTED',
            schedule_event_id: 'event-001',
          },
        ])
        .mockResolvedValueOnce([{ status: 'COMPLETED' }])
        .mockResolvedValueOnce([{ status: 'CLOSED' }])
        .mockResolvedValueOnce([{ task_id: LINKED_TASK_ID }])
        .mockResolvedValueOnce([{ status: 'RESOLVED' }]);

      const result = await service.reconcileOrder('eo-001');

      expect(result.hasDiscrepancy).toBe(false);
    });

    it.each([
      ['CANCELLED', false],
      ['COMPLETED', true],
    ])(
      'OT no ejecutada con la visita en %s: discrepancia = %s (ADR-077)',
      async (scheduleStatus, hasDiscrepancy) => {
        queryRunner.query
          .mockResolvedValueOnce([
            {
              id: 'eo-001',
              status: 'NOT_EXECUTED',
              result: 'NOT_EXECUTED',
              schedule_event_id: 'event-001',
            },
          ])
          .mockResolvedValueOnce([{ status: scheduleStatus }])
          .mockResolvedValueOnce([{ status: 'REQUIRES_RESCHEDULE' }])
          .mockResolvedValueOnce([{ task_id: LINKED_TASK_ID }])
          .mockResolvedValueOnce([{ status: 'READY' }]);

        const result = await service.reconcileOrder('eo-001');

        expect(result.expectedScheduleStatus).toBe('CANCELLED');
        expect(result.hasDiscrepancy).toBe(hasDiscrepancy);
      },
    );

    it('OT pre-inicio (ASSIGNED) sin iniciar mantiene proyecciones SCHEDULED sin divergencia', async () => {
      // Sin auto-promoción por registro (remediación MOD11), la OT canónica
      // permanece en ASSIGNED mientras no ocurra start(); el reconciliador
      // espera SCHEDULED y no hay divergencia inducible por registro.
      queryRunner.query
        .mockResolvedValueOnce([
          { id: 'eo-001', status: 'ASSIGNED', result: null, schedule_event_id: 'event-001' },
        ])
        .mockResolvedValueOnce([{ status: 'SCHEDULED' }])
        .mockResolvedValueOnce([{ status: 'SCHEDULED' }])
        .mockResolvedValueOnce([{ task_id: LINKED_TASK_ID }])
        .mockResolvedValueOnce([{ status: 'SCHEDULED' }]);

      const result = await service.reconcileOrder('eo-001');

      expect(result.hasDiscrepancy).toBe(false);
      expect(result.expectedScheduleStatus).toBe('SCHEDULED');
      expect(result.expectedVisitStatus).toBe('SCHEDULED');
      expect(result.expectedTaskStatus).toBe('SCHEDULED');
    });

    it('omite de forma explícita ScheduleEvent cuando schedule_event_id es NULL', async () => {
      queryRunner.query
        .mockResolvedValueOnce([
          { id: 'eo-001', status: 'CREATED', result: null, schedule_event_id: null },
        ])
        .mockResolvedValueOnce([{ status: 'SCHEDULED' }])
        .mockResolvedValueOnce([{ task_id: LINKED_TASK_ID }])
        .mockResolvedValueOnce([{ status: 'SCHEDULED' }]);

      const result = await service.reconcileOrder('eo-001');

      expect(result.hasDiscrepancy).toBe(false);
      expect(result.scheduleEventStatus).toBeNull();
      expect(result.expectedScheduleStatus).toBeNull();
      expect(
        queryRunner.query.mock.calls.some(([sql]) => String(sql).includes('FROM schedule_events')),
      ).toBe(false);
    });

    it('no consulta la tarea cuando `task_id` no es un UUID', async () => {
      queryRunner.query
        .mockResolvedValueOnce([
          { id: 'eo-001', status: 'CANCELLED', result: 'CANCELLED', schedule_event_id: null },
        ])
        .mockResolvedValueOnce([{ status: 'CANCELLED' }])
        .mockResolvedValueOnce([{ task_id: 'TSK-123' }])
        .mockResolvedValue([]);

      const result = await service.reconcileOrder('eo-001');

      expect(result.taskStatus).toBeNull();
      expect(
        queryRunner.query.mock.calls.some(([sql]) => /FROM operational_tasks/.test(String(sql))),
      ).toBe(false);
    });

    it('maneja OT sin task_id sin error', async () => {
      queryRunner.query
        .mockResolvedValueOnce([
          {
            id: 'eo-001',
            status: 'CANCELLED',
            result: 'CANCELLED',
            schedule_event_id: 'event-001',
          },
        ])
        .mockResolvedValueOnce([{ status: 'CANCELLED' }])
        .mockResolvedValueOnce([{ status: 'CANCELLED' }])
        .mockResolvedValueOnce([{ task_id: null }]);

      const result = await service.reconcileOrder('eo-001');

      expect(result.taskStatus).toBeNull();
    });
  });
});
