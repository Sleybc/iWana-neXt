import { ConflictException } from '@nestjs/common';
import { MigrationRevertResultSchema } from '@iwana/shared';
import { MigrationRevertService } from './migration-revert.service';

/**
 * Reversión con adjuntos de tickets (spec MOD09 adjuntos §2.3, criterio 7): se retiran antes de
 * los comentarios, se cuentan en `adjuntosTicketsRetirados` y sus objetos se purgan después del
 * commit; uno añadido a mano bloquea con un mensaje explícito y la transacción se revierte.
 * La integración contra Postgres real está en migration-promotion.postgres.integration.
 */
const scope = { tenantId: 't-1', schemaName: 'tenant_test' };
const batchId = '22222222-2222-4222-8222-222222222222';
const actorId = '33333333-3333-4333-8333-333333333333';

function build(
  options: {
    retired?: { attachments: number; manual: number; mediaAssetIds: string[] };
    revertBatch?: jest.Mock;
    purge?: jest.Mock;
    orderBlockers?: number;
    ordersRetired?: number;
    batchOrderIds?: string[];
  } = {},
) {
  const events: string[] = [];
  const qr = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(async () => {
      events.push('commit');
    }),
    rollbackTransaction: jest.fn(async () => {
      events.push('rollback');
    }),
    release: jest.fn(),
    manager: {},
    query: jest.fn(async (sql: string) => {
      if (sql.includes('FROM migration_batches')) return [{ status: 'PROMOVIDO', promotion: null }];
      return [];
    }),
  };
  const dataSource = { createQueryRunner: () => qr };
  const storage = { deleteObject: jest.fn() };
  const crm = {
    batchEntityIds: jest.fn().mockResolvedValue({ subscriberIds: [], contractIds: [] }),
    batchSubscriberIds: jest.fn().mockResolvedValue([]),
    revertBlockers: jest.fn().mockResolvedValue([]),
    revertComplement: jest.fn(),
    revertBatch: jest.fn().mockResolvedValue({
      subscribers: 1,
      contracts: 0,
      documents: 0,
      suspensionRows: 0,
      storageKeys: [],
    }),
  };
  const billing = {
    batchSubscriberIds: jest.fn().mockResolvedValue([]),
    revertBlockers: jest.fn().mockResolvedValue([]),
    revertBatch: jest.fn().mockResolvedValue({
      documents: 0,
      payments: 0,
      allocations: 0,
      pdfKeys: [],
    }),
  };
  const support = {
    batchSubscriberIds: jest.fn().mockResolvedValue([]),
    revertBlockers: jest.fn().mockResolvedValue([]),
    retireBatchAttachments: jest.fn(async () => {
      events.push('retire');
      return options.retired ?? { attachments: 0, manual: 0, mediaAssetIds: [] };
    }),
    revertBatch:
      options.revertBatch ??
      jest.fn(async () => {
        events.push('revertBatch');
        return { tickets: 2 };
      }),
    purgeImportedAttachmentFiles:
      options.purge ??
      jest.fn(async () => {
        events.push('purge');
        return 0;
      }),
  };
  const workOrders = { countReferences: jest.fn().mockResolvedValue(0) };
  const workOrderImport = {
    listBatchWorkOrderIds: jest.fn().mockResolvedValue(options.batchOrderIds ?? []),
    countPostBatchReferences: jest.fn().mockResolvedValue(options.orderBlockers ?? 0),
    revertBatch: jest.fn(async () => {
      events.push('revertOrders');
      return options.ordersRetired ?? 0;
    }),
  };
  const tags = { removeImportBatch: jest.fn().mockResolvedValue({ removed: 0 }) };
  const audit = { logWithin: jest.fn() };
  const service = new MigrationRevertService(
    dataSource as never,
    storage as never,
    crm as never,
    billing as never,
    support as never,
    workOrders as never,
    tags as never,
    audit as never,
    workOrderImport as never,
  );
  return { service, support, crm, billing, audit, events, workOrderImport, workOrders, qr };
}

describe('MigrationRevertService — adjuntos de tickets (spec MOD09 adjuntos §2.3)', () => {
  it('retira los adjuntos antes que los comentarios, los cuenta y purga sus objetos tras el commit', async () => {
    const { service, support, audit, events } = build({
      retired: { attachments: 3, manual: 0, mediaAssetIds: ['a1', 'a2', 'a3'] },
    });
    const result = MigrationRevertResultSchema.parse(await service.revert(scope, batchId, actorId));
    expect(result.adjuntosTicketsRetirados).toBe(3);
    expect(events).toEqual(['retire', 'revertBatch', 'revertOrders', 'commit', 'purge']);
    expect(support.purgeImportedAttachmentFiles).toHaveBeenCalledWith('tenant_test', [
      'a1',
      'a2',
      'a3',
    ]);
    expect(audit.logWithin.mock.calls[0]![0].newValue).toMatchObject({ adjuntosTickets: 3 });
  });

  it('sin adjuntos devuelve 0 y no purga nada', async () => {
    const { service, support } = build();
    await expect(service.revert(scope, batchId, actorId)).resolves.toMatchObject({
      adjuntosTicketsRetirados: 0,
    });
    expect(support.purgeImportedAttachmentFiles).not.toHaveBeenCalled();
  });

  it('un adjunto añadido a mano bloquea con TICKET_POSTERIOR y mensaje explícito; nada se borra', async () => {
    const { service, support, crm, events } = build({
      retired: { attachments: 3, manual: 2, mediaAssetIds: ['a1', 'a2', 'a3', 'm1', 'm2'] },
    });
    const error = await service.revert(scope, batchId, actorId).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toEqual({
      code: 'MIGRATION_REVERT_BLOCKED',
      message:
        'Hay registros creados después que dependen de este lote. Hay 2 adjuntos añadidos a mano en tickets importados: quítalos antes de revertir el lote.',
      details: { blockers: [{ motivo: 'TICKET_POSTERIOR', cantidad: 2 }] },
    });
    expect(support.revertBatch).not.toHaveBeenCalled();
    expect(crm.revertBatch).not.toHaveBeenCalled();
    expect(support.purgeImportedAttachmentFiles).not.toHaveBeenCalled();
    expect(events).toEqual(['retire', 'rollback']);
  });

  it('suma los adjuntos manuales a los demás bloqueos del mismo motivo', async () => {
    const { service, support } = build({
      retired: { attachments: 0, manual: 1, mediaAssetIds: ['m1'] },
    });
    support.revertBlockers.mockResolvedValue([{ motivo: 'TICKET_POSTERIOR', cantidad: 2 }]);
    await expect(service.revert(scope, batchId, actorId)).rejects.toMatchObject({
      response: {
        message: expect.stringContaining('Hay 1 adjunto añadido a mano en un ticket importado'),
        details: { blockers: [{ motivo: 'TICKET_POSTERIOR', cantidad: 3 }] },
      },
    });
  });

  it('un 23001 al borrar comentarios (adjunto llegado en carrera) se vuelve un bloqueo, no un 500', async () => {
    const restrict = Object.assign(new Error('restrict'), { code: '23001' });
    const { service, events } = build({ revertBatch: jest.fn().mockRejectedValue(restrict) });
    await expect(service.revert(scope, batchId, actorId)).rejects.toMatchObject({
      response: {
        code: 'MIGRATION_REVERT_BLOCKED',
        details: { blockers: [{ motivo: 'TICKET_POSTERIOR', cantidad: 1 }] },
      },
    });
    expect(events).toContain('rollback');
  });

  it('otro error de revertBatch se propaga tal cual', async () => {
    const boom = Object.assign(new Error('boom'), { code: '40001' });
    const { service } = build({ revertBatch: jest.fn().mockRejectedValue(boom) });
    await expect(service.revert(scope, batchId, actorId)).rejects.toBe(boom);
  });

  it('si la purga de objetos falla, la reversión ya confirmada se informa igual', async () => {
    const { service } = build({
      retired: { attachments: 1, manual: 0, mediaAssetIds: ['a1'] },
      purge: jest.fn().mockRejectedValue(new Error('storage caído')),
    });
    await expect(service.revert(scope, batchId, actorId)).resolves.toMatchObject({
      status: 'REVERTIDO',
      adjuntosTicketsRetirados: 1,
    });
  });
});

describe('MigrationRevertService — órdenes de trabajo importadas (ola D, CA-D6)', () => {
  it('retira las órdenes tras el soporte (enlaces y eventos) y antes de facturación y CRM', async () => {
    const { service, billing, crm, events, workOrderImport, qr } = build({ ordersRetired: 3 });
    billing.revertBatch.mockImplementation(async () => {
      events.push('billing');
      return { documents: 0, payments: 0, allocations: 0, pdfKeys: [] };
    });
    crm.revertBatch.mockImplementation(async () => {
      events.push('crm');
      return { subscribers: 1, contracts: 0, documents: 0, suspensionRows: 0, storageKeys: [] };
    });
    await service.revert(scope, batchId, actorId);
    expect(events).toEqual(['retire', 'revertBatch', 'revertOrders', 'billing', 'crm', 'commit']);
    expect(workOrderImport.revertBatch).toHaveBeenCalledWith(qr.manager, {
      tenantId: 't-1',
      batchId,
    });
  });

  it('informa TAREA en retirados y audita el conteo sin valores de UISP', async () => {
    const { service, audit } = build({ ordersRetired: 3 });
    const result = MigrationRevertResultSchema.parse(await service.revert(scope, batchId, actorId));
    expect(result.retirados).toMatchObject({ TICKET: 2, TAREA: 3 });
    expect(audit.logWithin.mock.calls[0]![0].newValue).toMatchObject({
      retirados: { TAREA: 3 },
    });
  });

  it('una orden de ejecución posterior sobre una orden del lote bloquea con ORDEN_DE_TRABAJO', async () => {
    const { service, support, crm, workOrderImport } = build({ orderBlockers: 2 });
    support.revertBlockers.mockResolvedValue([{ motivo: 'ORDEN_DE_TRABAJO', cantidad: 1 }]);
    await expect(service.revert(scope, batchId, actorId)).rejects.toMatchObject({
      response: {
        code: 'MIGRATION_REVERT_BLOCKED',
        details: { blockers: [{ motivo: 'ORDEN_DE_TRABAJO', cantidad: 3 }] },
      },
    });
    expect(workOrderImport.revertBatch).not.toHaveBeenCalled();
    expect(support.revertBatch).not.toHaveBeenCalled();
    expect(crm.revertBatch).not.toHaveBeenCalled();
  });

  it('pasa los ids de las OT del lote a CRM, soporte y tareas para contar referencias posteriores (M-2)', async () => {
    const ids = ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'];
    const { service, support, workOrders, workOrderImport, qr } = build({ batchOrderIds: ids });
    await service.revert(scope, batchId, actorId);
    expect(workOrderImport.listBatchWorkOrderIds).toHaveBeenCalledWith(qr.manager, {
      tenantId: 't-1',
      batchId,
    });
    expect(support.revertBlockers.mock.calls[0]![2]).toMatchObject({ workOrderIds: ids });
    expect(workOrders.countReferences.mock.calls[0]![1]).toMatchObject({ workOrderIds: ids });
  });

  it('una referencia posterior de tareas (conteo de countReferences) bloquea con ORDEN_DE_TRABAJO', async () => {
    const { service, workOrders, workOrderImport } = build({ batchOrderIds: ['x'] });
    workOrders.countReferences.mockResolvedValue(1);
    await expect(service.revert(scope, batchId, actorId)).rejects.toMatchObject({
      response: { details: { blockers: [{ motivo: 'ORDEN_DE_TRABAJO', cantidad: 1 }] } },
    });
    expect(workOrderImport.revertBatch).not.toHaveBeenCalled();
  });
});
