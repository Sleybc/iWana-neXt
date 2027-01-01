import {
  TASK_TERMINAL_STATUSES,
  TaskResponsibleType,
  TaskStatus,
  type TaskDueFilter,
  type TaskQueue,
} from '@iwana/shared';

/**
 * Colas y filtro de vencimiento de la bandeja de tareas (spec 2027-01-01 §3).
 *
 * Un único predicado por cola, usado en el `andWhere` del listado y en el `COUNT(*) FILTER` de los
 * conteos. Se añade SIEMPRE sobre la consulta ya acotada (tenant, alcance y filtros), nunca en su
 * lugar. Los parámetros llevan prefijo `queue` para no colisionar con los de la consulta.
 */
export interface TaskQueueContext {
  /** `sub` del JWT verificado: «Mías» nunca sale de la petición. */
  actorSub: string;
  /** Zona IANA de la empresa; solo la usan los predicados con fecha. */
  timezone?: string | undefined;
  /** Instante de referencia de «hoy». */
  now: Date;
}

export interface TaskQueuePredicate {
  sql: string;
  params: Record<string, unknown>;
}

const ACTIVE_SQL = 'task.status NOT IN (:...queueTerminalStatuses)';

/** Inicio del día civil de la empresa, desplazado `days` días, como instante. */
const dayStartSql = (days: 0 | 1 | 8): string =>
  "((date_trunc('day', CAST(:queueNow AS timestamptz) AT TIME ZONE CAST(:queueTimezone AS text))" +
  ` + interval '${days} day') AT TIME ZONE CAST(:queueTimezone AS text))`;

const activeParams = () => ({ queueTerminalStatuses: [...TASK_TERMINAL_STATUSES] });

/** Activas con vencimiento en `[hoy + from, hoy + to)`; sin `from`, todo lo anterior a `to`. */
function dueRange(context: TaskQueueContext, to: 0 | 1 | 8, from?: 0): TaskQueuePredicate {
  if (!context.timezone) {
    throw new Error('El vencimiento se calcula con la zona de la empresa');
  }
  const lower = from === undefined ? '' : ` AND task.due_at >= ${dayStartSql(from)}`;
  return {
    sql: `(${ACTIVE_SQL}${lower} AND task.due_at < ${dayStartSql(to)})`,
    params: {
      ...activeParams(),
      queueNow: context.now.toISOString(),
      queueTimezone: context.timezone,
    },
  };
}

export function buildTaskDuePredicate(
  due: TaskDueFilter,
  context: TaskQueueContext,
): TaskQueuePredicate {
  switch (due) {
    case 'OVERDUE':
      return dueRange(context, 0);
    case 'TODAY':
      return dueRange(context, 1, 0);
    case 'NEXT_7_DAYS':
      return dueRange(context, 8, 0);
    case 'NONE':
      return { sql: '(task.due_at IS NULL)', params: {} };
  }
}

export function buildTaskQueuePredicate(
  queue: Exclude<TaskQueue, 'ALL'>,
  context: TaskQueueContext,
): TaskQueuePredicate {
  switch (queue) {
    case 'ACTIVE':
      return { sql: `(${ACTIVE_SQL})`, params: activeParams() };
    case 'MINE':
      return {
        sql:
          `(${ACTIVE_SQL} AND task.responsible_type = :queueResponsibleType` +
          ' AND task.responsible_ref_id = :queueActorSub)',
        params: {
          ...activeParams(),
          queueResponsibleType: TaskResponsibleType.USER,
          queueActorSub: context.actorSub,
        },
      };
    case 'OVERDUE':
      return buildTaskDuePredicate('OVERDUE', context);
    case 'DUE_TODAY':
      return buildTaskDuePredicate('TODAY', context);
    case 'BLOCKED':
      // Bloqueada ya es activa.
      return {
        sql: '(task.status = :queueBlockedStatus)',
        params: { queueBlockedStatus: TaskStatus.BLOCKED },
      };
  }
}
