import { AuditAction } from '@iwana/shared';
import { MinioStorageAdapter } from '@iwana/storage';
import { MigrationPurgeService } from './migration-purge.service';
import {
  MIGRATION_STORAGE_DELETE_TIMEOUT_MS,
  MIGRATION_UISP_USERS_PENDING_RETENTION_DAYS,
  initialBatchCounts,
} from './migration.constants';

const tenantId = '69000000-0000-4000-8000-000000000001';
const tenant = { tenantId, schemaName: 'tenant_x' };

function harness(pendingDeleted: number) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const qr = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    manager: {},
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('DELETE FROM migration_uisp_users')) {
        return [Array.from({ length: pendingDeleted }, () => ({})), pendingDeleted];
      }
      return [];
    }),
  };
  const audit = { logWithin: jest.fn().mockResolvedValue(undefined) };
  const service = new MigrationPurgeService(
    { createQueryRunner: () => qr } as never,
    { deleteObject: jest.fn() } as never,
    audit as never,
    {} as never,
  );
  return { service, calls, audit };
}

describe('MigrationPurgeService — filas PENDIENTE de usuarios de UISP (D10)', () => {
  it('borra con su PII las filas PENDIENTE leídas hace más de 30 días y audita solo el conteo', async () => {
    const { service, calls, audit } = harness(3);
    const now = new Date('2026-12-20T08:30:00Z');

    await expect(service.purgeTenant(tenant, now)).resolves.toBe(0);

    const purge = calls.find((call) => call.sql.includes('DELETE FROM migration_uisp_users'));
    expect(purge).toBeDefined();
    expect(purge!.sql).toMatch(/status = 'PENDIENTE'/u);
    expect(purge!.sql).toMatch(/COALESCE\(last_fetched_at, created_at\) <= \$2/u);
    const cutoff = new Date(
      now.getTime() - MIGRATION_UISP_USERS_PENDING_RETENTION_DAYS * 86_400_000,
    );
    expect(purge!.params).toEqual([tenantId, cutoff]);
    expect(audit.logWithin).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.DELETE,
        entityType: 'MigrationUispUsers',
        entityId: tenantId,
        userId: null,
        newValue: { retencion: 'PENDIENTE_30_DIAS', filasBorradas: 3 },
      }),
      expect.anything(),
    );
  });

  it('sin filas vencidas no audita', async () => {
    const { service, audit } = harness(0);
    await service.purgeTenant(tenant, new Date('2026-12-20T08:30:00Z'));
    expect(audit.logWithin).not.toHaveBeenCalled();
  });

  it('la retención es de 30 días', () => {
    expect(MIGRATION_UISP_USERS_PENDING_RETENTION_DAYS).toBe(30);
  });
});

const NOW = new Date('2026-12-30T08:30:00Z');
const PAST = new Date('2026-12-29T08:30:00Z');
const FUTURE = new Date('2027-01-05T08:30:00Z');
const actorId = '69000000-0000-4000-8000-0000000000aa';

interface FakeBatch {
  id: string;
  status: string;
  purge_after: Date;
  purged_at: Date | null;
  source_object_key: string | null;
  leidos?: number;
  /** `counts` que no cumple el esquema (dato de otra versión o dañado). */
  unreadable?: boolean;
}

function fakeBatch(suffix: string, overrides: Partial<FakeBatch> = {}): FakeBatch {
  const id = `69000000-0000-4000-8000-0000000000${suffix}`;
  return {
    id,
    status: 'PROMOVIDO',
    purge_after: PAST,
    purged_at: null,
    source_object_key: `tenant_x/migration/${id}/`,
    ...overrides,
  };
}

/** Lo que ve cada consulta: `selected` al elegir candidatos y `locked` ya con el bloqueo. */
function retentionHarness(locked: FakeBatch[], stagedTitulares = 0, realStorage?: unknown) {
  const rows = new Map(locked.map((batch) => [batch.id, batch]));
  const row = (batch: FakeBatch) => {
    const counts = initialBatchCounts(2);
    counts.entidades.SUSCRIPTOR = {
      leidos: batch.leidos ?? stagedTitulares,
      validos: batch.leidos ?? stagedTitulares,
      rechazados: 0,
    };
    return {
      ...batch,
      source: 'UISP_ZIP',
      counts: batch.unreadable ? { ...counts, futuro: 1 } : counts,
      rejections: {},
      created_by: actorId,
      created_at: new Date('2026-11-29T08:30:00Z'),
      promotion: null,
    };
  };
  const writes: string[] = [];
  const qr = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    manager: {},
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('DELETE FROM migration_uisp_users')) return [[], 0];
      if (sql.includes('FOR UPDATE')) {
        const found = rows.get(params[0] as string);
        return found ? [row(found)] : [];
      }
      if (sql.includes('SELECT id FROM migration_batches')) return locked.map(({ id }) => ({ id }));
      if (sql.includes('COUNT(*)')) return [{ total: stagedTitulares }];
      if (sql.includes('UPDATE migration_staging_records')) {
        writes.push(`conservadas:${String(params[0])}`);
        return [[{ id: 's1' }], 1];
      }
      if (sql.includes('DELETE FROM migration_staging_records')) {
        writes.push(`intermedias:${String(params[0])}`);
        return [[], 12];
      }
      if (sql.includes('UPDATE migration_batches')) {
        writes.push(`lote:${String(params[0])}`);
        const found = row(rows.get(params[0] as string)!);
        return [
          [
            sql.includes('purged_at = now()')
              ? { ...found, purged_at: NOW }
              : { ...found, purge_after: FUTURE },
          ],
          1,
        ];
      }
      return [];
    }),
  };
  const storage = { deleteObject: jest.fn().mockResolvedValue(undefined) };
  const audit = { logWithin: jest.fn().mockResolvedValue(undefined) };
  const service = new MigrationPurgeService(
    { createQueryRunner: () => qr } as never,
    (realStorage ?? storage) as never,
    audit as never,
    { encryptPayload: () => 'vacio' } as never,
  );
  return { service, storage, audit, writes, qr };
}

describe('MigrationPurgeService — purga automática bajo bloqueo (spec §3.4)', () => {
  it('borra ZIP e intermedias y audita con actor nulo y las filas borradas', async () => {
    const batch = fakeBatch('b1');
    const { service, storage, audit, writes } = retentionHarness([batch]);
    await expect(service.purgeTenant(tenant, NOW)).resolves.toBe(1);
    expect(storage.deleteObject.mock.calls).toEqual([
      [`${batch.source_object_key}0.zip.enc`, { signal: expect.any(AbortSignal) }],
      [`${batch.source_object_key}1.zip.enc`, { signal: expect.any(AbortSignal) }],
    ]);
    expect(writes).toEqual([
      `conservadas:${batch.id}`,
      `intermedias:${batch.id}`,
      `lote:${batch.id}`,
    ]);
    expect(audit.logWithin).toHaveBeenCalledWith(
      expect.objectContaining({
        entityId: batch.id,
        userId: null,
        newValue: { purged: true, stagingRowsDeleted: 12, stagingRowsKept: 1 },
      }),
      expect.anything(),
    );
  });

  it.each([
    ['aplazado', { purge_after: FUTURE }],
    ['ya purgado', { purged_at: PAST }],
    ['con clave de objeto ajena', { source_object_key: 'tenant_y/migration/otro/' }],
  ])('un lote %s al bloquearlo no se toca', async (_case, overrides) => {
    const { service, storage, audit, writes } = retentionHarness([fakeBatch('b1', overrides)]);
    await expect(service.purgeTenant(tenant, NOW)).resolves.toBe(0);
    expect(storage.deleteObject).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    expect(audit.logWithin).not.toHaveBeenCalled();
  });

  it('si falla el storage de un lote, ese queda pendiente, el otro se purga y el job se reintenta', async () => {
    const failing = fakeBatch('b1');
    const healthy = fakeBatch('b2');
    const { service, storage, writes, qr } = retentionHarness([failing, healthy]);
    storage.deleteObject.mockRejectedValueOnce(new Error('storage caído'));
    await expect(service.purgeTenant(tenant, NOW)).rejects.toThrow('storage caído');
    expect(writes).toEqual([
      `conservadas:${healthy.id}`,
      `intermedias:${healthy.id}`,
      `lote:${healthy.id}`,
    ]);
    expect(qr.rollbackTransaction).toHaveBeenCalledTimes(1);
  });

  describe('con conteos ilegibles', () => {
    const unreadable = () => fakeBatch('b1', { unreadable: true });
    const listing = (batch: FakeBatch) => ({
      deleteObject: jest.fn().mockResolvedValue(undefined),
      listObjects: jest.fn().mockResolvedValue([
        { key: `${batch.source_object_key}0.zip.enc` },
        { key: `${batch.source_object_key}7.zip.enc` },
        // Un storage que listara de más no puede hacernos borrar lo de otro lote.
        { key: 'tenant_x/migration/otro/0.zip.enc' },
      ]),
    });

    it.each([
      ['la purga', (s: MigrationPurgeService) => s.purgeTenant(tenant, NOW)],
      [
        'el borrado manual',
        (s: MigrationPurgeService, id: string) => s.purgeFiles(tenant, id, actorId),
      ],
    ])('%s borra lo que haya en el prefijo del lote', async (_case, run) => {
      const batch = unreadable();
      const storage = listing(batch);
      const { service, writes } = retentionHarness([batch], 0, storage);
      await run(service, batch.id);
      expect(storage.listObjects).toHaveBeenCalledWith(batch.source_object_key, {
        signal: expect.any(AbortSignal),
      });
      expect(storage.deleteObject.mock.calls.map(([key]) => key)).toEqual([
        `${batch.source_object_key}0.zip.enc`,
        `${batch.source_object_key}7.zip.enc`,
      ]);
      expect(writes).toEqual([
        `conservadas:${batch.id}`,
        `intermedias:${batch.id}`,
        `lote:${batch.id}`,
      ]);
    });

    it('si el storage no sabe listar, no toca nada', async () => {
      const batch = unreadable();
      const { service, storage, writes } = retentionHarness([batch]);
      await expect(service.purgeTenant(tenant, NOW)).resolves.toBe(0);
      await expect(service.purgeFiles(tenant, batch.id, actorId)).rejects.toMatchObject({
        status: 409,
        response: { code: 'MIGRATION_BATCH_FILES_NOT_PURGEABLE' },
      });
      expect(storage.deleteObject).not.toHaveBeenCalled();
      expect(writes).toEqual([]);
    });

    it('si listar falla, no toca nada', async () => {
      const batch = unreadable();
      const storage = listing(batch);
      storage.listObjects.mockRejectedValue(new Error('storage caído'));
      const { service, writes } = retentionHarness([batch], 0, storage);
      await expect(service.purgeTenant(tenant, NOW)).rejects.toThrow('storage caído');
      expect(storage.deleteObject).not.toHaveBeenCalled();
      expect(writes).toEqual([]);
    });
  });

  it('un solo tope cubre todos los archivos del lote y llega a la petición de MinIO', async () => {
    const minio = new MinioStorageAdapter({
      endpoint: 'http://127.0.0.1:1',
      region: 'us-east-1',
      accessKeyId: 'ficticia',
      secretAccessKey: 'ficticia',
      bucket: 'pruebas',
      forcePathStyle: true,
    });
    const send = jest.spyOn(minio['client'], 'send').mockImplementation(() => undefined as never);
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    const { service } = retentionHarness([fakeBatch('b1')], 0, minio);
    await expect(service.purgeTenant(tenant, NOW)).resolves.toBe(1);
    expect(timeout.mock.calls).toEqual([[MIGRATION_STORAGE_DELETE_TIMEOUT_MS]]);
    const signal = timeout.mock.results[0]!.value as AbortSignal;
    expect(send.mock.calls.map(([, options]) => options)).toEqual([
      { abortSignal: signal },
      { abortSignal: signal },
    ]);
    // Los demás módulos borran sin señal: sus tiempos no cambian.
    await minio.deleteObject('otro/objeto');
    send.mockImplementation(() => ({}) as never);
    await minio.listObjects('otro/');
    await minio.listObjects('otro/', { signal });
    expect(send.mock.calls.slice(2).map(([, options]) => options)).toEqual([
      {},
      {},
      { abortSignal: signal },
    ]);
    timeout.mockRestore();
  });
});

describe('MigrationPurgeService — borrar ahora y aplazar (spec §3.4)', () => {
  it.each(['PROMOVIDO', 'CONCILIADO'])(
    'borra los archivos de un lote %s con actor',
    async (status) => {
      const batch = fakeBatch('b1', { status, purge_after: FUTURE });
      const { service, storage, audit } = retentionHarness([batch]);
      await expect(service.purgeFiles(tenant, batch.id, actorId)).resolves.toMatchObject({
        id: batch.id,
        status,
        purgedAt: NOW.toISOString(),
      });
      expect(storage.deleteObject).toHaveBeenCalledTimes(2);
      expect(audit.logWithin).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: actorId,
          newValue: {
            action: 'BORRAR_ARCHIVOS',
            purged: true,
            stagingRowsDeleted: 12,
            stagingRowsKept: 1,
          },
        }),
        expect.anything(),
      );
    },
  );

  it.each([
    ['SIMULADO', {}, 'MIGRATION_BATCH_FILES_NOT_PURGEABLE'],
    ['CARGADO', {}, 'MIGRATION_BATCH_FILES_NOT_PURGEABLE'],
    ['REVERTIDO', {}, 'MIGRATION_BATCH_FILES_NOT_PURGEABLE'],
    ['PROMOVIDO', { purged_at: PAST }, 'MIGRATION_BATCH_PURGED'],
    ['PROMOVIDO', { source_object_key: 'tenant_y/x/' }, 'MIGRATION_BATCH_FILES_NOT_PURGEABLE'],
  ])('no borra a mano un lote %s %j', async (status, overrides, code) => {
    const batch = fakeBatch('b1', { status, ...overrides });
    const { service, storage, writes } = retentionHarness([batch]);
    await expect(service.purgeFiles(tenant, batch.id, actorId)).rejects.toMatchObject({
      status: 409,
      response: { code },
    });
    expect(storage.deleteObject).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it('aplaza y audita la fecha anterior, la nueva y el motivo', async () => {
    const batch = fakeBatch('b1');
    const { service, audit, storage } = retentionHarness([batch], 1);
    await expect(
      service.postponePurge(tenant, batch.id, { days: 7, reason: 'RECLAMO_EN_CURSO' }, actorId),
    ).resolves.toMatchObject({ purgeAfter: FUTURE.toISOString(), purgedAt: null });
    expect(storage.deleteObject).not.toHaveBeenCalled();
    expect(audit.logWithin).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: actorId,
        oldValue: { purgeAfter: PAST.toISOString() },
        newValue: {
          action: 'APLAZAR_BORRADO',
          purgeAfter: FUTURE.toISOString(),
          motivo: 'RECLAMO_EN_CURSO',
        },
      }),
      expect.anything(),
    );
  });

  it.each([
    ['ya purgado', { purged_at: PAST }, 'MIGRATION_BATCH_PURGED'],
    ['con un titular suprimido', { leidos: 2 }, 'MIGRATION_BATCH_ERASURE_PENDING'],
    ['con conteos ilegibles', { unreadable: true }, 'MIGRATION_BATCH_FILES_NOT_PURGEABLE'],
  ])('no aplaza un lote %s', async (_case, overrides, code) => {
    const batch = fakeBatch('b1', overrides);
    const { service, writes } = retentionHarness([batch], 1);
    await expect(
      service.postponePurge(tenant, batch.id, { days: 7, reason: 'OTRO' }, actorId),
    ).rejects.toMatchObject({ status: 409, response: { code } });
    expect(writes).toEqual([]);
  });

  it('un lote inexistente responde 404 en ambas acciones', async () => {
    const { service } = retentionHarness([]);
    const id = fakeBatch('b9').id;
    await expect(service.purgeFiles(tenant, id, actorId)).rejects.toMatchObject({ status: 404 });
    await expect(
      service.postponePurge(tenant, id, { days: 7, reason: 'OTRO' }, actorId),
    ).rejects.toMatchObject({ status: 404 });
  });
});
