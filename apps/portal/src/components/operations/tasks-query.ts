// apps/portal/src/components/operations/tasks-query.ts
// URL ⇄ `ListTasksQuery` para la bandeja de tareas (spec 2027-01-01 §3, ADR-065 §9: cola, filtros,
// orden, página, tamaño y detalle abierto viven en la URL). El texto buscado no: puede ser el nombre
// de un cliente.
import {
  TASK_DUE_FILTERS,
  TASK_QUEUES,
  TASK_TERMINAL_STATUSES,
  TaskPriority,
  TaskStatus,
  TaskType,
  type TaskDueFilter,
  type TaskQueue,
  type TaskQueueCounts,
} from '@iwana/shared';
import type { ListTasksQuery } from '@/lib/api-client';

/** Orden de la bandeja: `createdAt` es el orden con que responde el servidor sin pedir otro. */
export type TaskSort = 'dueAt' | 'createdAt';

/** Parámetros de bandeja + detalle abierto (`?taskId=`). */
export interface TasksInboxQuery extends Omit<ListTasksQuery, 'sortBy' | 'sortDir'> {
  sortBy?: TaskSort;
  taskId?: string;
}

/**
 * Parche de query con `undefined` explícito (exactOptionalPropertyTypes):
 * `undefined` elimina la clave al re-serializar; `page: undefined` reinicia a 1.
 */
export type TasksInboxQueryPatch = {
  [K in keyof TasksInboxQuery]?: TasksInboxQuery[K] | undefined;
};

function optionalEnumValue<T extends string>(
  value: string | null,
  allowed: readonly string[],
): T | undefined {
  if (value && (allowed as readonly string[]).includes(value)) {
    return value as T;
  }
  return undefined;
}

function optionalNonEmptyText(value: string | null): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function optionalPositiveInt(value: string | null): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

type QueueSource = Pick<
  TasksInboxQueryPatch,
  'queue' | 'status' | 'type' | 'responsibleRefId' | 'ticketId' | 'priority' | 'due'
>;

/** Un enlace con filtros explícitos no se reinterpreta: sin `queue`, abre en «Todas» (D1). */
function defaultTaskQueue(query: QueueSource): TaskQueue {
  return query.status ||
    query.type ||
    query.responsibleRefId ||
    query.ticketId ||
    query.priority ||
    query.due
    ? 'ALL'
    : 'ACTIVE';
}

export function resolveTaskQueue(query: QueueSource): TaskQueue {
  return query.queue ?? defaultTaskQueue(query);
}

export function defaultTaskSort(queue: TaskQueue): TaskSort {
  return queue === 'ALL' ? 'createdAt' : 'dueAt';
}

/**
 * Cola tras elegir un estado o un responsable en los filtros: si la cola no puede contenerlos
 * (las demás solo traen activas), pasa a «Todas» en vez de quedar vacía.
 */
export function queueAfterFilter(
  queue: TaskQueue,
  chosen: { status?: TaskStatus | undefined; responsibleRefId?: string | undefined },
): TaskQueue {
  const { status, responsibleRefId } = chosen;
  if (queue === 'ALL') return queue;
  if (status && TASK_TERMINAL_STATUSES.includes(status)) return 'ALL';
  if (status && queue === 'BLOCKED' && status !== TaskStatus.BLOCKED) return 'ALL';
  if (responsibleRefId && queue === 'MINE') return 'ALL';
  return queue;
}

/** `queueCounts` completo o nada: nunca se pinta un cero inventado. */
export function readTaskQueueCounts(value: unknown): TaskQueueCounts | null {
  if (!value || typeof value !== 'object') return null;
  const counts = value as Record<string, unknown>;
  return TASK_QUEUES.every((queue) => typeof counts[queue] === 'number')
    ? (value as TaskQueueCounts)
    : null;
}

/** Lee la query de la bandeja desde la URL, ignorando valores no válidos. */
export function parseTasksInboxQuery(params: URLSearchParams): TasksInboxQuery {
  const query: TasksInboxQuery = {};
  const status = optionalEnumValue<TaskStatus>(params.get('status'), Object.values(TaskStatus));
  const type = optionalEnumValue<TaskType>(params.get('type'), Object.values(TaskType));
  const responsibleRefId = optionalNonEmptyText(params.get('responsibleRefId'));
  const ticketId = optionalNonEmptyText(params.get('ticketId'));
  const page = optionalPositiveInt(params.get('page'));
  const limit = optionalPositiveInt(params.get('limit'));
  const taskId = optionalNonEmptyText(params.get('taskId'));
  const queue = optionalEnumValue<TaskQueue>(params.get('queue'), TASK_QUEUES);
  const priority = optionalEnumValue<TaskPriority>(
    params.get('priority'),
    Object.values(TaskPriority),
  );
  const due = optionalEnumValue<TaskDueFilter>(params.get('due'), TASK_DUE_FILTERS);
  const sortBy = optionalEnumValue<TaskSort>(params.get('sortBy'), ['dueAt', 'createdAt']);

  if (queue) query.queue = queue;
  if (priority) query.priority = priority;
  if (due) query.due = due;
  if (sortBy) query.sortBy = sortBy;
  if (status) query.status = status;
  if (type) query.type = type;
  if (responsibleRefId) query.responsibleRefId = responsibleRefId;
  if (ticketId) query.ticketId = ticketId;
  if (page) query.page = page;
  if (limit) query.limit = limit;
  if (taskId) query.taskId = taskId;
  return query;
}

/** Serializa la query de bandeja omitiendo valores por defecto y vacíos.
 * Acepta el parche (con `undefined`) porque serializa solo valores definidos. */
export function serializeTasksInboxQuery(query: TasksInboxQueryPatch): string {
  const next = new URLSearchParams();
  const queue = resolveTaskQueue(query);
  if (queue !== defaultTaskQueue(query)) next.set('queue', queue);
  if (query.priority) next.set('priority', query.priority);
  if (query.due) next.set('due', query.due);
  if (query.sortBy && query.sortBy !== defaultTaskSort(queue)) next.set('sortBy', query.sortBy);
  if (query.status) next.set('status', query.status);
  if (query.type) next.set('type', query.type);
  if (query.responsibleRefId) next.set('responsibleRefId', query.responsibleRefId);
  if (query.ticketId) next.set('ticketId', query.ticketId);
  if (query.page && query.page > 1) next.set('page', String(query.page));
  if (query.limit && query.limit !== 20) next.set('limit', String(query.limit));
  if (query.taskId) next.set('taskId', query.taskId);
  return next.toString();
}
