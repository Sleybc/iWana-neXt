import { ConflictException, NotFoundException } from '@nestjs/common';
import { AuditAction } from '@iwana/shared';
import { createHangingStorage } from './test/hanging-storage';
import { MigrationBatchesService } from './migration-batches.service';
import { initialBatchCounts } from './migration.constants';

const TENANT = '00000000-0000-4000-8000-000000000001';
const BATCH = '00000000-0000-4000-8000-0000000000b1';
const ACTOR = '00000000-0000-4000-8000-0000000000aa';
const scope = { tenantId: TENANT, schemaName: 'tenant_test' };
const PREFIX = `tenant_test/migration/${BATCH}/`;

const qr = { query: jest.fn(), manager: {} };

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  runInTenantSchema: (_ds: unknown, _schema: string, fn: (runner: unknown) => unknown) => fn(qr),
}));

function counts(files: number, procesamiento: 'PENDIENTE' | 'COMPLETADO' | 'FALLIDO') {
  return { ...initialBatchCounts(files), procesamiento };
}

/** Eliminar lote (ADR-110 v1.4 D16). */
describe('MigrationBatchesService.deleteBatch', () => {
  const storage = { deleteObject: jest.fn().mockResolvedValue(undefined) };
  const audit = { logWithin: jest.fn().mockResolvedValue(undefined) };
  let service: MigrationBatchesService;

  function batchRow(status: string, procesamiento: 'PENDIENTE' | 'COMPLETADO' | 'FALLIDO') {
    qr.query.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT')) {
        return [{ status, counts: counts(2, procesamiento), source_object_key: PREFIX }];
      }
      return [];
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    service = new MigrationBatchesService(
      {} as never,
      storage as never,
      {} as never,
      {} as never,
      audit as never,
      {} as never,
    );
  });

  it.each([
    ['SIMULADO', 'COMPLETADO'],
    ['SIMULADO', 'FALLIDO'],
    ['REVERTIDO', 'COMPLETADO'],
  ] as const)('elimina un lote %s (%s): ZIP, fila y auditoría', async (status, processing) => {
    batchRow(status, processing);
    await service.deleteBatch(scope, BATCH, ACTOR);
    expect(storage.deleteObject).toHaveBeenCalledTimes(2);
    expect(storage.deleteObject).toHaveBeenCalledWith(expect.stringContaining(PREFIX), {
      signal: expect.any(AbortSignal),
    });
    expect(qr.query).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM migration_batches'),
      [BATCH, TENANT],
    );
    expect(audit.logWithin).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.DELETE,
        entityId: BATCH,
        userId: ACTOR,
        oldValue: { status, files: 2 },
      }),
      qr.manager,
    );
  });

  it.each([
    ['CARGADO', 'COMPLETADO', 'Revierte el lote antes de eliminarlo.'],
    ['PROMOVIDO', 'COMPLETADO', 'Revierte el lote antes de eliminarlo.'],
    ['CONCILIADO', 'COMPLETADO', 'Revierte el lote antes de eliminarlo.'],
    ['SIMULADO', 'PENDIENTE', 'La simulación del lote sigue en curso.'],
  ] as const)('rechaza un lote %s (%s) sin tocar nada', async (status, processing, message) => {
    batchRow(status, processing);
    const error = await service.deleteBatch(scope, BATCH, ACTOR).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    expect(error).toMatchObject({ response: { code: 'MIGRATION_BATCH_NOT_DELETABLE', message } });
    expect(storage.deleteObject).not.toHaveBeenCalled();
    expect(audit.logWithin).not.toHaveBeenCalled();
  });

  describe('con conteos ilegibles', () => {
    const unreadable = (row: Record<string, unknown> = {}) =>
      qr.query.mockImplementation(async (sql: string) =>
        sql.includes('SELECT')
          ? [{ status: 'REVERTIDO', counts: { otro: 1 }, source_object_key: PREFIX, ...row }]
          : [],
      );
    const withStorage = (custom: unknown) =>
      new MigrationBatchesService(
        {} as never,
        custom as never,
        {} as never,
        {} as never,
        audit as never,
        {} as never,
      );
    const notDeleted = () => {
      expect(qr.query).not.toHaveBeenCalledWith(
        expect.stringContaining('DELETE FROM migration_batches'),
        expect.anything(),
      );
      expect(audit.logWithin).not.toHaveBeenCalled();
    };

    it('borra lo que haya en el prefijo del lote y audita cuántos', async () => {
      unreadable();
      const listObjects = jest
        .fn()
        .mockResolvedValue([0, 1, 2].map((n) => ({ key: `${PREFIX}${n}.zip.enc` })));
      await withStorage({ ...storage, listObjects }).deleteBatch(scope, BATCH, ACTOR);
      expect(listObjects).toHaveBeenCalledWith(PREFIX, { signal: expect.any(AbortSignal) });
      expect(storage.deleteObject).toHaveBeenCalledTimes(3);
      expect(audit.logWithin).toHaveBeenCalledWith(
        expect.objectContaining({ oldValue: { status: 'REVERTIDO', files: 3 } }),
        qr.manager,
      );
    });

    it.each([
      ['el storage no sabe listar', {}, undefined],
      [
        'la clave de objeto es ajena',
        { source_object_key: 'tenant_x/migration/otro/' },
        jest.fn().mockResolvedValue([]),
      ],
    ])('si %s, rechaza y conserva la fila', async (_case, row, listObjects) => {
      unreadable(row);
      await expect(
        withStorage({ ...storage, listObjects }).deleteBatch(scope, BATCH, ACTOR),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'MIGRATION_BATCH_NOT_DELETABLE' },
      });
      expect(storage.deleteObject).not.toHaveBeenCalled();
      notDeleted();
    });

    it('si listar falla o no responde a tiempo, conserva la fila', async () => {
      unreadable();
      const listObjects = jest.fn().mockRejectedValue(new Error('storage caído'));
      await expect(
        withStorage({ ...storage, listObjects }).deleteBatch(scope, BATCH, ACTOR),
      ).rejects.toThrow('storage caído');
      const hanging = createHangingStorage();
      try {
        await expect(
          withStorage(hanging.storage).deleteBatch(scope, BATCH, ACTOR),
        ).rejects.toMatchObject({ status: 409, response: { code: 'MIGRATION_BATCH_BUSY' } });
      } finally {
        hanging.restore();
      }
      notDeleted();
    });
  });

  it('un lote inexistente responde 404', async () => {
    qr.query.mockResolvedValue([]);
    await expect(service.deleteBatch(scope, BATCH, ACTOR)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('si el borrado del ZIP falla, el lote se conserva', async () => {
    batchRow('REVERTIDO', 'COMPLETADO');
    storage.deleteObject.mockRejectedValueOnce(new Error('storage caído'));
    await expect(service.deleteBatch(scope, BATCH, ACTOR)).rejects.toThrow('storage caído');
    expect(qr.query).not.toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM migration_batches'),
      expect.anything(),
    );
  });
});
