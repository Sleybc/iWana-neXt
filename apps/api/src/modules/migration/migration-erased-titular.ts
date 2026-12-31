import type { QueryRunner } from 'typeorm';
import { MigrationBatchCountsSchema } from '@iwana/shared';

/**
 * Lote con un titular suprimido (H2): la supresión borra sus intermedias, así que faltan filas
 * `SUSCRIPTOR` frente a los leídos, que la simulación guarda una a una. Con `counts` ilegible no
 * se puede descartar y responde que sí. Solo vale en lotes sin purgar (la purga también quita
 * filas). Se llama con la fila del lote bloqueada, y `counts` leído
 * bajo ese bloqueo.
 */
export async function hasErasedTitular(
  qr: QueryRunner,
  tenantId: string,
  batchId: string,
  counts: unknown,
): Promise<boolean> {
  const parsed = MigrationBatchCountsSchema.safeParse(counts);
  if (!parsed.success) return true;
  const rows = (await qr.query(
    `SELECT COUNT(*)::int AS total FROM migration_staging_records
      WHERE batch_id = $1 AND tenant_id = $2 AND entity = 'SUSCRIPTOR'`,
    [batchId, tenantId],
  )) as Array<{ total: number }>;
  return (rows[0]?.total ?? 0) < (parsed.data.entidades.SUSCRIPTOR?.leidos ?? 0);
}

/**
 * Lote que volvió a traer a un titular ya suprimido: su ZIP lo contiene, así que su borrado no se
 * aplaza. No impide promover a los demás.
 */
export async function hasRejectedErasedTitular(
  qr: QueryRunner,
  tenantId: string,
  batchId: string,
): Promise<boolean> {
  const rows = (await qr.query(
    `SELECT 1 FROM migration_staging_records
      WHERE batch_id = $1 AND tenant_id = $2 AND rejection_reason = 'TITULAR_ANONIMIZADO' LIMIT 1`,
    [batchId, tenantId],
  )) as unknown[];
  return rows.length > 0;
}
