import type { EntityManager } from 'typeorm';

/**
 * Bloqueo de transacción por empresa y persona de destino. Se toma ANTES de comprobar el choque:
 * dos cambios hacia la misma persona se esperan, y el segundo ve el guardado del primero. Bloquear
 * la fila de la propia visita no basta, porque las dos visitas en competencia son distintas.
 *
 * Orden único de bloqueos en todos los caminos: persona de destino → visita → orden. Se libera al
 * cerrar la transacción; funciona con pgBouncer en modo transacción.
 */
export async function lockScheduleAssignee(
  manager: Pick<EntityManager, 'query'>,
  tenantId: string,
  assignedUserId: string,
): Promise<void> {
  await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `wfm:assignee:${tenantId}:${assignedUserId.toLowerCase()}`,
  ]);
}
