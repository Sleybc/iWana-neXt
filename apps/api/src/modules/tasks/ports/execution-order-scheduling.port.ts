import { EntityManager } from 'typeorm';
import { WfmWorkType } from '@iwana/shared';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import type { CreateExecutionOrderFromSchedulingInput } from '../services/execution-orders.service';

export const EXECUTION_ORDER_SCHEDULING_PORT = Symbol('EXECUTION_ORDER_SCHEDULING_PORT');

export interface LinkExecutionOrderToScheduleInput {
  executionOrderId: string;
  scheduleEventId: string;
  organizationSiteId: string | null;
  assignedTechnicianId: string;
  workType: WfmWorkType;
  plannedWindowStartAt: string;
  plannedWindowEndAt: string;
}

export interface RescheduleExecutionOrderInput {
  executionOrderId: string;
  scheduleEventId: string;
  plannedWindowStartAt: string;
  plannedWindowEndAt: string;
  /** Responsable nuevo; ausente = no cambia. Se cambia en la misma transacción que la visita. */
  assignedTechnicianId?: string;
  /** Datos corregidos mientras la visita estaba en pendientes; ausente = no cambian. */
  details?: {
    serviceAddress: string | null;
    municipality: string | null;
    sector: string | null;
    workSummary?: string;
    /** `null` borra las instrucciones. */
    workInstructions?: string | null;
  };
  /** Solo comprueba, con la fila bloqueada, que la orden admite cambiar su cita; no escribe. */
  checkOnly?: boolean;
}

export interface CancelExecutionOrderFromScheduleOptions {
  /** Cancelar la visita: rechaza con `EXECUTION_ORDER_IN_EXECUTION` si la orden está en curso o bloqueada. */
  rejectInExecution?: boolean;
  /** Decisión del coordinador: una orden ya cerrada como no ejecutada o cancelada se deja igual. */
  acceptAlreadyUnperformed?: boolean;
}

/** Puerto tipado MOD09→MOD11; MOD09 no importa servicios ni entidades de MOD11. */
export interface ExecutionOrderSchedulingPort {
  createFromSchedulingWithManager(
    manager: EntityManager,
    tenantId: string,
    input: CreateExecutionOrderFromSchedulingInput,
    actor: JwtPayload,
  ): Promise<{ id: string; executionOrderNumber: string; status: string }>;

  /** Vincula por MOD11 una OT despachada a un evento ya creado por MOD09. */
  linkFromSchedulingWithManager(
    manager: EntityManager,
    tenantId: string,
    input: LinkExecutionOrderToScheduleInput,
    actor: JwtPayload,
  ): Promise<{ id: string; status: string; originContext: string; originRefId: string | null }>;

  /** Propaga una reprogramación de MOD09 a la OT ya vinculada. */
  rescheduleFromSchedulingWithManager(
    manager: EntityManager,
    tenantId: string,
    input: RescheduleExecutionOrderInput,
    actor: JwtPayload,
  ): Promise<{ id: string; status: string }>;

  /** Cancela una OT desde la agenda de WFM usando el manager transaccional activo. */
  cancelFromSchedulingWithManager(
    manager: EntityManager,
    tenantId: string,
    executionOrderId: string,
    scheduleEventId: string,
    reason: string,
    actor: Pick<JwtPayload, 'sub'>,
    options?: CancelExecutionOrderFromScheduleOptions,
  ): Promise<{ id: string; status: string }>;
}
