import type { BadgeProps } from '@iwana/ui';
import {
  TaskExecutionMode,
  TaskOriginContext,
  TaskPriority,
  TaskRecipientType,
  TaskResponsibleType,
  TaskStatus,
  TaskTimelineEventType,
  TaskType,
  ExecutionOrderStatus,
  ExecutionOrderResult,
  WfmWorkType,
  type TaskDueFilter,
  type TaskQueue,
} from '@iwana/shared';
import { formatInstantDateTime, TIME_UNAVAILABLE_LABEL } from '@/lib/agenda-time';

export type OperationsBadgeVariant = NonNullable<BadgeProps['variant']>;

export const EXECUTION_ORDER_STATUS_LABELS: Record<ExecutionOrderStatus, string> = {
  [ExecutionOrderStatus.CREATED]: 'Creada',
  [ExecutionOrderStatus.ASSIGNED]: 'Asignada',
  [ExecutionOrderStatus.EN_ROUTE]: 'En ruta',
  [ExecutionOrderStatus.IN_PROGRESS]: 'En progreso',
  [ExecutionOrderStatus.BLOCKED]: 'Bloqueada',
  [ExecutionOrderStatus.COMPLETED]: 'Ejecutada',
  [ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS]: 'Completada con observaciones',
  [ExecutionOrderStatus.NOT_EXECUTED]: 'No ejecutada',
  [ExecutionOrderStatus.CANCELLED]: 'Cancelada',
};

export const EXECUTION_ORDER_RESULT_LABELS: Record<ExecutionOrderResult, string> = {
  [ExecutionOrderResult.EXECUTED]: 'Ejecutada',
  [ExecutionOrderResult.EXECUTED_WITH_OBSERVATIONS]: 'Ejecutada con observaciones',
  [ExecutionOrderResult.NOT_EXECUTED]: 'No ejecutada',
  [ExecutionOrderResult.REQUIRES_FOLLOW_UP]: 'Requiere seguimiento',
  [ExecutionOrderResult.CANCELLED]: 'Cancelada',
};

export const EXECUTION_ORDER_STATUS_VARIANTS: Record<ExecutionOrderStatus, OperationsBadgeVariant> =
  {
    [ExecutionOrderStatus.CREATED]: 'neutral',
    [ExecutionOrderStatus.ASSIGNED]: 'primary',
    [ExecutionOrderStatus.EN_ROUTE]: 'primary',
    [ExecutionOrderStatus.IN_PROGRESS]: 'primary',
    [ExecutionOrderStatus.BLOCKED]: 'warning',
    [ExecutionOrderStatus.COMPLETED]: 'lime',
    [ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS]: 'warning',
    [ExecutionOrderStatus.NOT_EXECUTED]: 'error',
    [ExecutionOrderStatus.CANCELLED]: 'error',
  };

export const EXECUTION_ORDER_RESULT_VARIANTS: Record<ExecutionOrderResult, OperationsBadgeVariant> =
  {
    [ExecutionOrderResult.EXECUTED]: 'success',
    [ExecutionOrderResult.EXECUTED_WITH_OBSERVATIONS]: 'warning',
    [ExecutionOrderResult.NOT_EXECUTED]: 'error',
    [ExecutionOrderResult.REQUIRES_FOLLOW_UP]: 'neutral',
    [ExecutionOrderResult.CANCELLED]: 'error',
  };

export const EXECUTION_ORDER_WORK_TYPE_LABELS: Record<WfmWorkType, string> = {
  INSTALLATION: 'Instalación',
  SUPPORT: 'Soporte',
  TECHNICAL_VISIT: 'Visita técnica',
  MAINTENANCE: 'Mantenimiento',
  RETIREMENT: 'Retiro',
};

export const TASK_TYPE_LABELS: Record<TaskType, string> = {
  [TaskType.CUSTOMER_SUPPORT]: 'Soporte al cliente',
  [TaskType.INTERNAL_OPERATION]: 'Operación interna',
  [TaskType.INSTALLATION]: 'Instalación',
  [TaskType.FIELD_VISIT]: 'Visita de campo',
  [TaskType.BACKOFFICE]: 'Trámite administrativo',
  [TaskType.COLLECTION]: 'Cobranza',
  [TaskType.REVIEW]: 'Revisión',
};

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  [TaskStatus.OPEN]: 'Abierta',
  [TaskStatus.READY]: 'Lista',
  [TaskStatus.SCHEDULED]: 'Programada',
  [TaskStatus.IN_PROGRESS]: 'En progreso',
  [TaskStatus.PENDING_EXTERNAL]: 'Pendiente externo',
  [TaskStatus.PENDING_INTERNAL]: 'Pendiente interno',
  [TaskStatus.BLOCKED]: 'Bloqueada',
  [TaskStatus.RESOLVED]: 'Resuelta',
  [TaskStatus.CANCELLED]: 'Cancelada',
};

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  [TaskPriority.LOW]: 'Baja',
  [TaskPriority.NORMAL]: 'Normal',
  [TaskPriority.HIGH]: 'Alta',
  [TaskPriority.URGENT]: 'Urgente',
};

export const TASK_RECIPIENT_TYPE_LABELS: Record<TaskRecipientType, string> = {
  [TaskRecipientType.SUBSCRIBER]: 'Suscriptor',
  [TaskRecipientType.PROSPECT]: 'Prospecto',
  [TaskRecipientType.INTERNAL_USER]: 'Usuario interno',
  [TaskRecipientType.INTERNAL_AREA]: 'Área interna',
  [TaskRecipientType.CONTRACTOR]: 'Contratista',
  [TaskRecipientType.EXTERNAL_PARTY]: 'Tercero externo',
};

export const TASK_QUEUE_LABELS: Record<TaskQueue, string> = {
  ACTIVE: 'Activas',
  MINE: 'Mías',
  OVERDUE: 'Vencidas',
  DUE_TODAY: 'Vencen hoy',
  BLOCKED: 'Bloqueadas',
  ALL: 'Todas',
};

export const TASK_DUE_FILTER_LABELS: Record<TaskDueFilter, string> = {
  OVERDUE: 'Vencidas',
  TODAY: 'Vencen hoy',
  NEXT_7_DAYS: 'En los próximos 7 días',
  NONE: 'Sin fecha',
};

export const TASK_EXECUTION_MODE_LABELS: Record<TaskExecutionMode, string> = {
  [TaskExecutionMode.IMMEDIATE]: 'Inmediata',
  [TaskExecutionMode.DUE_DATE]: 'Con fecha límite',
  [TaskExecutionMode.SCHEDULED]: 'Programada',
  [TaskExecutionMode.FIELD_SERVICE]: 'Trabajo de campo',
};

export const TASK_ORIGIN_CONTEXT_LABELS: Record<TaskOriginContext, string> = {
  [TaskOriginContext.ASSURANCE]: 'Mesa de ayuda',
  [TaskOriginContext.CRM]: 'CRM',
  [TaskOriginContext.WFM]: 'Programación',
  [TaskOriginContext.BILLING]: 'Facturación',
  [TaskOriginContext.MANUAL]: 'Manual',
  [TaskOriginContext.SYSTEM]: 'Sistema',
};

export const TASK_TIMELINE_EVENT_LABELS: Record<TaskTimelineEventType, string> = {
  [TaskTimelineEventType.CREATED]: 'Creada',
  [TaskTimelineEventType.TASK_CREATED_FROM_TICKET]: 'Creada desde un caso',
  [TaskTimelineEventType.ASSIGNED]: 'Asignada',
  [TaskTimelineEventType.REASSIGNED]: 'Reasignada',
  [TaskTimelineEventType.STATUS_CHANGED]: 'Cambio de estado',
  [TaskTimelineEventType.SCHEDULE_LINKED]: 'Agenda vinculada',
  [TaskTimelineEventType.WORK_ORDER_LINKED]: 'Orden vinculada',
  [TaskTimelineEventType.BLOCKED]: 'Bloqueada',
  [TaskTimelineEventType.RESOLVED]: 'Resuelta',
  [TaskTimelineEventType.CANCELLED]: 'Cancelada',
};

export function getTaskTypeLabel(value: TaskType): string {
  return TASK_TYPE_LABELS[value];
}

export function getTaskStatusLabel(value: TaskStatus): string {
  return TASK_STATUS_LABELS[value];
}

export function getTaskPriorityLabel(value: TaskPriority): string {
  return TASK_PRIORITY_LABELS[value];
}

/** Fecha y hora en la zona de la empresa; `timeZone` nulo (aún no llegó o falló) no pinta hora. */
export function formatTaskDateTime(
  value: string | Date | null | undefined,
  timeZone: string | null,
): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return timeZone ? formatInstantDateTime(date, timeZone) : TIME_UNAVAILABLE_LABEL;
}
