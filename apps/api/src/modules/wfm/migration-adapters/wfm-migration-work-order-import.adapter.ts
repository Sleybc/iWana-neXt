import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import {
  MigrationWorkOrderImportPort,
  type ImportedWorkOrderInput,
} from '../../migration/ports/migration-import.ports';
import { generateWorkOrderCode } from '../services/work-order-code';

function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result) && result.length === 2 && Array.isArray(result[0])) {
    return result[0] as T[];
  }
  return Array.isArray(result) ? (result as T[]) : [];
}

const JOB_EXTERNAL_ID = /^uisp:job:(\d+)$/;

/**
 * Escritura de OT históricas de la importación desde UISP (ADR-110 D3, ola D E1/E4/E6).
 * `work_orders` es de WFM: la importación solo llega por este puerto. La OT nace cerrada
 * (`SUPPORT`/`DONE`/`MIGRATION`), sin `work_order_tasks`, sin agenda y sin outbox; no pasa por
 * `WorkOrdersService` (no notifica ni valida transiciones). Sin dependencias: SQL parametrizado
 * sobre el `manager` de la transacción del llamador (el tenant viaja explícito).
 */
@Injectable()
export class WfmMigrationWorkOrderImportAdapter extends MigrationWorkOrderImportPort {
  async createImportedWorkOrder(
    manager: EntityManager,
    input: ImportedWorkOrderInput,
  ): Promise<{ workOrderId: string; created: boolean }> {
    const match = JOB_EXTERNAL_ID.exec(input.externalId);
    if (!match) {
      throw new Error('external_id de OT importada inválido: se esperaba uisp:job:<id>');
    }
    const existing = await this.findByExternalId(manager, input.tenantId, input.externalId);
    if (existing) return { workOrderId: existing, created: false };

    // Mismo generador que WFM (E4); el AAAAMMDD es el del cierre, no el de hoy.
    const code = await generateWorkOrderCode(manager, input.tenantId, input.closedAt);
    const inserted = rowsOf<{ id: string }>(
      await manager.query(
        `INSERT INTO work_orders (
           tenant_id, code, type, status, assigned_user_id, scheduled_event_id, source_context,
           summary, notes, created_by, closed_by, closed_at, created_at, updated_at,
           external_id, import_batch_id)
         VALUES ($1, $2, 'SUPPORT', 'DONE', $3, NULL, 'MIGRATION',
           $4, NULL, $5, $3, $6, $7, $7, $8, $9)
         ON CONFLICT (tenant_id, external_id) WHERE external_id IS NOT NULL DO NOTHING
         RETURNING id::text AS id`,
        [
          input.tenantId,
          code,
          input.assignedUserId,
          `Tarea importada de UISP n.º ${match[1]}`,
          input.promotedBy,
          input.closedAt,
          input.createdAt,
          input.externalId,
          input.batchId,
        ],
      ),
    );
    if (inserted[0]) return { workOrderId: inserted[0].id, created: true };

    // Otra transacción la creó entre la búsqueda y el INSERT: se reutiliza (CA-D5).
    const raced = await this.findByExternalId(manager, input.tenantId, input.externalId);
    if (!raced) throw new Error('No se pudo crear ni encontrar la OT importada');
    return { workOrderId: raced, created: false };
  }

  async refreshImportedAssignee(
    manager: EntityManager,
    input: {
      tenantId: string;
      batchId: string;
      externalId: string;
      fromUserId: string;
      toUserId: string;
    },
  ): Promise<boolean> {
    if (input.fromUserId === input.toUserId) return false;
    // No toca `updated_at`: la OT importada es histórica (su `updated_at` es la fecha de la tarea
    // en UISP, igual a `created_at`/`closed_at`); el cambio de asignado queda en la auditoría de
    // «Actualizar autores», no en la marca de edición de la OT.
    const rows = rowsOf<{ id: string }>(
      await manager.query(
        `UPDATE work_orders
            SET assigned_user_id = $5, closed_by = $5
          WHERE tenant_id = $1 AND import_batch_id = $2 AND external_id = $3
            AND assigned_user_id = $4
          RETURNING id::text AS id`,
        [input.tenantId, input.batchId, input.externalId, input.fromUserId, input.toUserId],
      ),
    );
    return rows.length > 0;
  }

  async revertBatch(
    manager: EntityManager,
    input: { tenantId: string; batchId: string },
  ): Promise<number> {
    const rows = rowsOf<{ id: string }>(
      await manager.query(
        `DELETE FROM work_orders WHERE tenant_id = $1 AND import_batch_id = $2 RETURNING id`,
        [input.tenantId, input.batchId],
      ),
    );
    return rows.length;
  }

  async listBatchWorkOrderIds(
    manager: EntityManager,
    input: { tenantId: string; batchId: string },
  ): Promise<string[]> {
    const rows = rowsOf<{ id: string }>(
      await manager.query(
        `SELECT id::text AS id FROM work_orders WHERE tenant_id = $1 AND import_batch_id = $2`,
        [input.tenantId, input.batchId],
      ),
    );
    return rows.map((row) => row.id);
  }

  /**
   * Registros de WFM que referencian OT del lote. `work_order_id` no tiene FK en estas tablas:
   * `schedule_events` (030), `work_order_tasks` (030; una OT importada nace sin tareas, así que
   * cualquiera es posterior) y `visit_requests` (034). `execution_orders` no tiene columna hacia
   * `work_orders`. Las referencias de Soporte (`support_tickets`, `ticket_work_order_links`) y de
   * Tareas (`operational_tasks`) las cuentan sus módulos con `listBatchWorkOrderIds`.
   */
  async countPostBatchReferences(
    manager: EntityManager,
    input: { tenantId: string; batchId: string },
  ): Promise<number> {
    const batchOrders = `SELECT id FROM work_orders WHERE tenant_id = $1 AND import_batch_id = $2`;
    const rows = rowsOf<{ total: number | string }>(
      await manager.query(
        `SELECT (
           (SELECT COUNT(*) FROM schedule_events
             WHERE tenant_id = $1 AND work_order_id IN (${batchOrders}))
         + (SELECT COUNT(*) FROM work_order_tasks
             WHERE tenant_id = $1 AND work_order_id IN (${batchOrders}))
         + (SELECT COUNT(*) FROM visit_requests
             WHERE tenant_id = $1 AND work_order_id IN (${batchOrders}))
         )::int AS total`,
        [input.tenantId, input.batchId],
      ),
    );
    return Number(rows[0]?.total ?? 0);
  }

  private async findByExternalId(
    manager: EntityManager,
    tenantId: string,
    externalId: string,
  ): Promise<string | null> {
    const rows = rowsOf<{ id: string }>(
      await manager.query(
        `SELECT id::text AS id FROM work_orders WHERE tenant_id = $1 AND external_id = $2`,
        [tenantId, externalId],
      ),
    );
    return rows[0]?.id ?? null;
  }
}
