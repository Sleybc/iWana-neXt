import { ConflictException, Logger } from '@nestjs/common';
import type { StoragePort } from '@iwana/storage';
import { MigrationBatchCountsSchema } from '@iwana/shared';
import {
  MIGRATION_STORAGE_DELETE_TIMEOUT_MS,
  migrationObjectKey,
  migrationObjectPrefix,
} from './migration.constants';

const logger = new Logger('MigrationBatchObjects');

/** Otra operación retiene el lote, o el storage no respondió a tiempo: se puede reintentar. */
export function batchBusy(message: string): ConflictException {
  return new ConflictException({ code: 'MIGRATION_BATCH_BUSY', message });
}

/**
 * Borra los ZIP cifrados de un lote, con un solo tope de tiempo para todos; devuelve cuántos.
 * Con `counts` ilegible no se sabe cuántos son y se listan por el prefijo del lote. Devuelve
 * `null`, sin borrar nada, si la clave de objeto no es del lote o el storage no sabe listar.
 */
export async function deleteBatchObjects(
  storage: StoragePort,
  schemaName: string,
  batch: { id: string; source_object_key: string; counts: unknown },
): Promise<number | null> {
  const prefix = migrationObjectPrefix(schemaName, batch.id);
  if (batch.source_object_key !== prefix) {
    logger.warn(`[migration] Lote ${batch.id}: clave de objeto ajena; no se borra storage.`);
    return null;
  }
  const signal = AbortSignal.timeout(MIGRATION_STORAGE_DELETE_TIMEOUT_MS);
  const counts = MigrationBatchCountsSchema.safeParse(batch.counts);
  try {
    let keys: string[];
    if (counts.success) {
      const files = counts.data.archivos.recibidos;
      keys = Array.from({ length: files }, (_, index) => migrationObjectKey(prefix, index));
    } else {
      if (!storage.listObjects) {
        logger.error(`[migration] Lote ${batch.id}: conteos ilegibles y el storage no lista.`);
        return null;
      }
      const listed = await storage.listObjects(prefix, { signal });
      keys = listed.map(({ key }) => key).filter((key) => key.startsWith(prefix));
      logger.warn(
        `[migration] Lote ${batch.id}: conteos ilegibles; se borran los ${keys.length} objetos de su prefijo.`,
      );
    }
    for (const key of keys) await storage.deleteObject(key, { signal });
    return keys.length;
  } catch (error) {
    if (!signal.aborted) throw error;
    throw batchBusy('El almacenamiento no respondió a tiempo. Intenta de nuevo en un momento.');
  }
}
