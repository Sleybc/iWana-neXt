import { Injectable } from '@nestjs/common';
import {
  MigrationWorkOrderReferencesPort,
  type MigrationBatchEntityIds,
  type MigrationReadContext,
} from '../../migration/ports/migration-import.ports';

/**
 * Lectura de referencias de Tareas para la reversión de un lote de importación (ADR-110 D7, ola D):
 * una orden de ejecución sobre un titular importado, o una tarea operativa con `work_order_id` de
 * una OT del lote (`ids.workOrderIds`, columna sin FK), bloquea la reversión. Solo cuenta; no
 * devuelve datos.
 */
@Injectable()
export class TasksMigrationReferencesAdapter extends MigrationWorkOrderReferencesPort {
  async countReferences(ctx: MigrationReadContext, ids: MigrationBatchEntityIds): Promise<number> {
    let total = 0;
    if (ids.subscriberIds.length > 0) {
      const rows = (await ctx.manager.query(
        `SELECT COUNT(*)::int AS total FROM execution_orders
          WHERE tenant_id = $1 AND subscriber_id = ANY($2::varchar[])`,
        [ctx.tenantId, ids.subscriberIds],
      )) as Array<{ total: number }>;
      total += Number(rows[0]?.total ?? 0);
    }
    const workOrderIds = ids.workOrderIds ?? [];
    if (workOrderIds.length > 0) {
      const rows = (await ctx.manager.query(
        `SELECT COUNT(*)::int AS total FROM operational_tasks
          WHERE tenant_id = $1 AND work_order_id = ANY($2::varchar[])`,
        [ctx.tenantId, workOrderIds],
      )) as Array<{ total: number }>;
      total += Number(rows[0]?.total ?? 0);
    }
    return total;
  }
}
