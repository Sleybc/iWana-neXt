import type { EntityManager } from 'typeorm';

/**
 * Genera el código `WO-AAAAMMDD-NNN` de una Work Order (formato único de WFM).
 *
 * Concurrencia (defecto 8b): el consecutivo se calcula bajo un advisory lock transaccional
 * `pg_advisory_xact_lock` con clave derivada de (tenantId, fecha). Serializa el COUNT+1 de
 * creaciones concurrentes del mismo tenant y día dentro de la transacción del llamador y se
 * libera al commit/rollback (compatible con pgBouncer en modo transaction).
 *
 * El consecutivo es `MAX + 1` (no `COUNT + 1`): un hueco por una OT retirada no puede hacer que
 * se repita el código de otra vigente.
 *
 * `date` es la fecha cuyo AAAAMMDD entra al código; por defecto, ahora. La importación
 * histórica (ADR-110) pasa la fecha de cierre (spec ola D, E4).
 */
export async function generateWorkOrderCode(
  manager: Pick<EntityManager, 'createQueryBuilder' | 'query'>,
  tenantId: string,
  date: Date = new Date(),
): Promise<string> {
  const datePart = date.toISOString().slice(0, 10).replace(/-/g, '');
  const prefix = `WO-${datePart}-`;

  await manager.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
    tenantId,
    datePart,
  ]);

  // Mayor consecutivo ya usado ese día (no el conteo): al retirar OT importadas (reversión de un
  // lote) el conteo cae por debajo del mayor consecutivo y repetiría un código vigente. El alias
  // sigue siendo `count`: sin huecos, ambos valores coinciden.
  const { count } = await manager
    .createQueryBuilder()
    .select(
      `COALESCE(MAX(CAST(SUBSTRING(wo.code FROM ${prefix.length + 1}) AS integer)), 0)`,
      'count',
    )
    .from('work_orders', 'wo')
    .where('wo.code LIKE :prefix', { prefix: `${prefix}%` })
    .andWhere('wo.code ~ :shape', { shape: `^WO-${datePart}-[0-9]{1,9}$` })
    .andWhere('wo.tenant_id = :tenantId', { tenantId })
    .getRawOne();

  const seq = (parseInt(count, 10) + 1).toString().padStart(3, '0');
  return `${prefix}${seq}`;
}
