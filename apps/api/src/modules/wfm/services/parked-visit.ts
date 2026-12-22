import type { EntityManager } from 'typeorm';
import { ScheduleEvent } from '@iwana/db';
import { AuditAction, ScheduleEventStatus } from '@iwana/shared';
import type { AuditService } from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import type { ExecutionOrderSchedulingPort } from '../../tasks/ports/execution-order-scheduling.port';
import { cancelOpenWorkOrder } from './work-orders.service';

/**
 * Visita en pendientes (ADR-076 D7): «Mover a pendientes» la retira de la agenda con borrado lógico,
 * en `SCHEDULED`, y la deja vinculada a su solicitud con sus órdenes abiertas.
 */

/** Sin el puerto de MOD11 la orden quedaría abierta en silencio: se falla antes de escribir. */
export function assertExecutionOrderPort(
  port: ExecutionOrderSchedulingPort | undefined,
): ExecutionOrderSchedulingPort {
  if (!port) {
    throw new Error(
      'EXECUTION_ORDER_SCHEDULING_PORT no está disponible. ' +
        'Asegúrate de que el módulo Tasks (MOD11) esté importado en WfmModule.',
    );
  }
  return port;
}

/** Estado de la visita sin dirección ni datos del suscriptor, para la auditoría. */
export const scheduleEventAuditSnapshot = (event: ScheduleEvent): Record<string, unknown> => ({
  type: event.type,
  status: event.status,
  assignedUserId: event.assignedUserId,
  organizationSiteId: event.organizationSiteId ?? null,
  scheduledStartAt: event.scheduledStartAt,
  scheduledEndAt: event.scheduledEndAt,
});

/**
 * Bloquea la visita vinculada antes de que el llamante bloquee la solicitud. Es el orden de la
 * agenda y de la proyección del worker (visita → solicitud); al revés se interbloquean.
 */
export async function lockLinkedEvent(
  manager: Pick<EntityManager, 'query'>,
  tenantId: string,
  visitRequestId: string,
): Promise<void> {
  await manager.query(
    `SELECT se.id
       FROM schedule_events se
       JOIN visit_requests vr ON vr.schedule_event_id = se.id AND vr.tenant_id = se.tenant_id
      WHERE vr.id = $1 AND vr.tenant_id = $2
        FOR UPDATE OF se`,
    [visitRequestId, tenantId],
  );
}

export const isParkedEvent = (event: Pick<ScheduleEvent, 'deletedAt' | 'status'>): boolean =>
  Boolean(event.deletedAt) && event.status === ScheduleEventStatus.SCHEDULED;

/** Visita en pendientes de una solicitud, o `null`. Quien vaya a escribirla llama antes a `lockLinkedEvent`. */
export async function findParkedEvent(
  manager: EntityManager,
  tenantId: string,
  scheduleEventId: string | null | undefined,
): Promise<ScheduleEvent | null> {
  if (!scheduleEventId) return null;
  const event = await manager.findOne(ScheduleEvent, {
    where: { id: scheduleEventId, tenantId },
    withDeleted: true,
  });
  return event && isParkedEvent(event) ? event : null;
}

/**
 * Cancela una visita en pendientes con su work order y su orden de ejecución. Una orden ya anulada,
 * cancelada o no ejecutada se deja como está; una en curso o ejecutada rechaza (409).
 */
export async function cancelParkedEvent(
  deps: { audit: AuditService; executionOrders: ExecutionOrderSchedulingPort | undefined },
  manager: EntityManager,
  tenantId: string,
  parked: ScheduleEvent,
  reason: string,
  actor: Pick<JwtPayload, 'sub'>,
): Promise<void> {
  if (parked.executionOrderId) {
    await assertExecutionOrderPort(deps.executionOrders).cancelFromSchedulingWithManager(
      manager,
      tenantId,
      parked.executionOrderId,
      parked.id,
      reason,
      actor,
      { rejectInExecution: true, acceptAlreadyUnperformed: true },
    );
  }
  if (parked.workOrderId) {
    await cancelOpenWorkOrder(manager, tenantId, parked.workOrderId, actor.sub);
  }
  await manager.update(
    ScheduleEvent,
    { id: parked.id, tenantId },
    { status: ScheduleEventStatus.CANCELLED, updatedBy: actor.sub },
  );
  const before = scheduleEventAuditSnapshot(parked);
  await deps.audit.logWithin(
    {
      action: AuditAction.UPDATE,
      entityType: 'ScheduleEvent',
      entityId: parked.id,
      userId: actor.sub,
      oldValue: before,
      newValue: { ...before, status: ScheduleEventStatus.CANCELLED, fields: ['status'] },
    },
    manager,
  );
}
