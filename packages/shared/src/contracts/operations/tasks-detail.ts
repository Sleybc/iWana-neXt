import type { ScheduleEventStatus } from '../../enums/wfm/schedule-event-status.enum';
import type { VisitRequestStatus } from '../../enums/wfm/visit-request-status.enum';
import type { ExecutionOrderStatus } from '../../enums/operations/execution-order-status.enum';
import type {
  OperationalTaskAssignmentHistoryRecord,
  OperationalTaskTimelineEvent,
} from './operational-tasks';

/**
 * Contrato del detalle de una tarea — MOD11 (spec 2027-01-01-mod11-bandeja-tareas-ux §6 y §8):
 * nombres en los historiales y vínculos. Las etiquetas son solo nombre y apellido; `null` sin
 * nombre, con la cuenta eliminada o si no hay persona.
 */

/** Máximo del motivo al pasar una tarea a `BLOCKED` (`notes` de la transición). */
export const TASK_BLOCK_REASON_MAX_LENGTH = 500;

/** `GET /tasks/:id/timeline`. El motivo del bloqueo va en `payload.notes` del evento `BLOCKED`. */
export type TaskTimelineEntry = OperationalTaskTimelineEvent & { actorLabel: string | null };

/** `GET /tasks/:id/assignment-history`. */
export type TaskAssignmentHistoryEntry = OperationalTaskAssignmentHistoryRecord & {
  actorLabel: string | null;
  previousResponsibleLabel: string | null;
  newResponsibleLabel: string | null;
};

/**
 * `NONE`: no existe. `HIDDEN`: el usuario no puede verlo (puede existir). `UNAVAILABLE`: no se
 * pudo consultar; nunca significa que no exista.
 */
export const TASK_LINK_STATES = ['FOUND', 'NONE', 'HIDDEN', 'UNAVAILABLE'] as const;
export type TaskLinkState = (typeof TASK_LINK_STATES)[number];

type TaskLinkBlock<T> = ({ state: 'FOUND' } & T) | { state: Exclude<TaskLinkState, 'FOUND'> };

export type TaskVisitLink = TaskLinkBlock<{
  /** Estado de la solicitud de visita; `null` en una cita creada sin solicitud. */
  requestStatus: VisitRequestStatus | null;
  /** Estado de la cita vigente; `null` sin cita o retirada de la agenda. */
  appointmentStatus: ScheduleEventStatus | null;
  /** Inicio de la cita vigente (ISO 8601); `null` sin cita o retirada de la agenda. */
  scheduledStartAt: string | null;
  /** `null` sin permiso para abrir la solicitud, o en una cita sin solicitud. */
  visitRequestId: string | null;
  /** `null` sin permiso para abrir la cita, o sin cita vigente. */
  scheduleEventId: string | null;
}>;

export type TaskExecutionOrderLink = TaskLinkBlock<{
  number: string;
  status: ExecutionOrderStatus;
  /** `null` si el usuario no puede abrir esa orden. */
  id: string | null;
  /** Órdenes no anuladas de la tarea; `null` sin `operations.execution_orders.read`. */
  total: number | null;
}>;

export type TaskSupportTicketLink = TaskLinkBlock<{ id: string; number: string }>;

/** `GET /tasks/:id/links`. */
export interface TaskLinks {
  visit: TaskVisitLink;
  executionOrder: TaskExecutionOrderLink;
  supportTicket: TaskSupportTicketLink;
}
