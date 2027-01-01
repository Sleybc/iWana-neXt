import { ExecutionOrderResult, WfmWorkType } from '@iwana/shared';
import { EntityManager } from 'typeorm';

/** Hecho del cierre que Assurance necesita para dejar historial y decidir si resuelve. */
export interface ClosedExecutionOrderNotice {
  ticketId: string;
  executionOrderId: string;
  result: ExecutionOrderResult;
  workType: WfmWorkType;
  /** Oportunidad que nombra la orden (origen CRM); `null` si no lleva una. */
  expedienteId: string | null;
  tenantId: string;
  actorUserId: string;
}

export interface AssuranceExecutionOrderNotifierPort {
  notifyClosed(input: ClosedExecutionOrderNotice & { schemaName: string }): Promise<void>;

  notifyClosedWithManager(manager: EntityManager, input: ClosedExecutionOrderNotice): Promise<void>;
}

export const ASSURANCE_EXECUTION_ORDER_NOTIFIER_PORT = 'ASSURANCE_EXECUTION_ORDER_NOTIFIER_PORT';
