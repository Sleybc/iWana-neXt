import { MAINTENANCE_JOB_RETENTION } from '@iwana/shared';
import { Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { bogotaCivilDate } from '../ports/privacy-tenant-query';
import {
  makeRetentionExpiryTenantJobId,
  RetentionExpiryProcessor,
} from './retention-expiry.processor';

const TENANT = '11111111-1111-4111-8111-111111111111';
const RUN = '22222222-2222-4222-8222-222222222222';

function processorWith(overrides: Record<string, unknown> = {}): {
  processor: RetentionExpiryProcessor;
  queue: { add: jest.Mock; removeRepeatable: jest.Mock };
  service: { runTenantBatch: jest.Mock };
  dataSource: { query: jest.Mock };
} {
  const queue = {
    add: jest.fn(async () => undefined),
    removeRepeatable: jest.fn(async () => true),
  };
  const service = {
    runTenantBatch: jest.fn(async () => ({
      status: 'COMPLETE',
      nextCursor: null,
      counts: {},
      reasonCounts: {},
    })),
  };
  const queryRunner = {
    connect: jest.fn(async () => undefined),
    startTransaction: jest.fn(async () => undefined),
    query: jest.fn(async () => undefined),
    commitTransaction: jest.fn(async () => undefined),
    rollbackTransaction: jest.fn(async () => undefined),
    release: jest.fn(async () => undefined),
    manager: {},
  };
  const dataSource = {
    query: jest.fn(async () => []),
    createQueryRunner: jest.fn(() => queryRunner),
  };
  const processor = new RetentionExpiryProcessor(
    dataSource as never,
    queue as never,
    service as never,
  );
  Object.assign(processor, overrides);
  return { processor, queue, service, dataSource };
}

describe('RetentionExpiryProcessor (H-EXP B2, ADR-105)', () => {
  it('rechaza como terminal un payload con campos de más', async () => {
    const { processor } = processorWith();
    await expect(
      processor.process({
        name: 'privacy-retention-expiry-tenant',
        data: { version: 1, tenantId: TENANT, runId: RUN, schemaName: 'tenant_demo' },
      } as never),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('rechaza como terminal un tenant inactivo o borrado sin tocar tablas tenant', async () => {
    const { processor, dataSource, service } = processorWith();
    dataSource.query.mockResolvedValueOnce([
      {
        id: TENANT,
        slug: 'demo',
        schema_name: 'tenant_demo',
        status: 'INACTIVE',
        deleted_at: null,
      },
    ]);
    await expect(
      processor.process({
        name: 'privacy-retention-expiry-tenant',
        data: { version: 1, tenantId: TENANT, runId: RUN },
      } as never),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(service.runTenantBatch).not.toHaveBeenCalled();
  });

  it('reencola el siguiente lote mientras el resultado sea CONTINUE', async () => {
    const { processor, queue, dataSource, service } = processorWith();
    dataSource.query.mockResolvedValueOnce([
      { id: TENANT, slug: 'demo', schema_name: 'tenant_demo', status: 'ACTIVE', deleted_at: null },
    ]);
    service.runTenantBatch.mockResolvedValueOnce({
      status: 'CONTINUE',
      nextCursor: { phase: 'TITULAR', eligibleOn: '2026-11-08', id: TENANT },
      counts: { titulares: 100, prospectos: 0, solicitudes: 0, failed: 0 },
      reasonCounts: {},
    });
    await processor.process({
      name: 'privacy-retention-expiry-tenant',
      data: { version: 1, tenantId: TENANT, runId: RUN },
    } as never);
    expect(queue.add).toHaveBeenCalledWith(
      'privacy-retention-expiry-tenant',
      { version: 1, tenantId: TENANT, runId: RUN },
      expect.objectContaining({ attempts: 5, ...MAINTENANCE_JOB_RETENTION }),
    );
    // BullMQ rechaza al encolar un jobId propio con «:»; el doble no lo valida.
    const { jobId } = queue.add.mock.calls[0]![2] as { jobId: string };
    expect(jobId).not.toContain(':');
    expect(jobId).not.toBe(makeRetentionExpiryTenantJobId(TENANT, bogotaCivilDate(new Date())));
  });

  it.each([
    [
      'con cursor sigue con el lote siguiente',
      { phase: 'SOLICITUD', eligibleOn: '2026-11-08', id: RUN },
      1,
    ],
    ['sin cursor termina', null, 0],
  ])('ATTENTION_REQUIRED %s y deja rastro del lote', async (_case, nextCursor, enqueued) => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const { processor, queue, dataSource, service } = processorWith();
    dataSource.query.mockResolvedValueOnce([
      { id: TENANT, slug: 'demo', schema_name: 'tenant_demo', status: 'ACTIVE', deleted_at: null },
    ]);
    service.runTenantBatch.mockResolvedValueOnce({
      status: 'ATTENTION_REQUIRED',
      nextCursor,
      counts: { titulares: 0, prospectos: 0, solicitudes: 99, failed: 1 },
      reasonCounts: { REQUEST_ACTIVE_HOLD: 1 },
    });
    await processor.process({
      name: 'privacy-retention-expiry-tenant',
      data: { version: 1, tenantId: TENANT, runId: RUN },
    } as never);
    expect(queue.add).toHaveBeenCalledTimes(enqueued);
    expect(log.mock.calls).toEqual([
      [
        `[retention-expiry] Lote clasificado: tenantId=${TENANT} runId=${RUN} status=ATTENTION_REQUIRED ` +
          'pendientes de decisión={"titulares":0,"prospectos":0,"solicitudes":99} ' +
          'requieren revisión=1 motivos={"REQUEST_ACTIVE_HOLD":1}',
      ],
    ]);
    log.mockRestore();
  });

  it('solo clasifica', async () => {
    const { processor, dataSource, service } = processorWith();
    dataSource.query.mockResolvedValueOnce([
      { id: TENANT, slug: 'demo', schema_name: 'tenant_demo', status: 'ACTIVE', deleted_at: null },
    ]);
    await processor.process({
      name: 'privacy-retention-expiry-tenant',
      data: { version: 1, tenantId: TENANT, runId: RUN },
    } as never);
    expect(service.runTenantBatch).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ mode: 'classify', runId: RUN }),
    );
  });

  it('programa el barrido diario a las 04:00 de Bogotá al arrancar', async () => {
    const { processor, queue } = processorWith();
    await processor.onApplicationBootstrap();
    expect(queue.add).toHaveBeenCalledWith(
      'privacy-retention-expiry-sweep',
      {},
      expect.objectContaining({
        repeat: expect.objectContaining({ pattern: '0 4 * * *', tz: 'America/Bogota' }),
      }),
    );
  });

  it('retira el repetible antes de registrarlo con la retención de mantenimiento', async () => {
    const { processor, queue } = processorWith();
    await processor.onApplicationBootstrap();
    const repeat = { pattern: '0 4 * * *', tz: 'America/Bogota' };
    expect(queue.removeRepeatable).toHaveBeenCalledWith(
      'privacy-retention-expiry-sweep',
      repeat,
      'privacy-retention-expiry',
    );
    expect(queue.add).toHaveBeenCalledWith(
      'privacy-retention-expiry-sweep',
      {},
      { repeat, jobId: 'privacy-retention-expiry', ...MAINTENANCE_JOB_RETENTION },
    );
    expect(queue.removeRepeatable.mock.invocationCallOrder[0]).toBeLessThan(
      queue.add.mock.invocationCallOrder[0] as number,
    );
  });

  it('encola un job por empresa activa con la retención de mantenimiento', async () => {
    const { processor, queue, dataSource } = processorWith();
    dataSource.query.mockResolvedValueOnce([
      { id: TENANT, slug: 'demo', schema_name: 'tenant_demo' },
    ]);
    await processor.process({ name: 'privacy-retention-expiry-sweep', data: {} } as never);
    expect(queue.add).toHaveBeenCalledWith(
      'privacy-retention-expiry-tenant',
      expect.objectContaining({ version: 1, tenantId: TENANT }),
      expect.objectContaining({ attempts: 5, ...MAINTENANCE_JOB_RETENTION }),
    );
  });
});
