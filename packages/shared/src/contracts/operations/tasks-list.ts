import { z } from 'zod';
import { TaskPriority, TaskStatus } from '../../enums/tasks';
import { ListOperationalTasksParams, ListOperationalTasksResponse } from './operational-tasks';

/**
 * Contrato del listado de tareas con colas (`GET /tasks`) y transiciones de estado — MOD11
 * (spec 2027-01-01-mod11-bandeja-tareas-ux §3 y §8). Aditivo sobre `operational-tasks.ts`:
 * sin `queue`, `priority`, `due` ni `sortBy` la respuesta es la v1.
 */

/** Colas de la bandeja, en el orden en que se muestran. */
export const TASK_QUEUES = ['ACTIVE', 'MINE', 'OVERDUE', 'DUE_TODAY', 'BLOCKED', 'ALL'] as const;
export const TaskQueueSchema = z.enum(TASK_QUEUES);
export type TaskQueue = z.infer<typeof TaskQueueSchema>;

/**
 * Filtro por vencimiento. Los días son civiles, en la zona de la empresa. Con fecha, solo tareas
 * activas; `NONE` es «sin fecha», activa o no. `NEXT_7_DAYS` es hoy y los siete días siguientes.
 */
export const TASK_DUE_FILTERS = ['OVERDUE', 'TODAY', 'NEXT_7_DAYS', 'NONE'] as const;
export const TaskDueFilterSchema = z.enum(TASK_DUE_FILTERS);
export type TaskDueFilter = z.infer<typeof TaskDueFilterSchema>;

/** Estados sin salida; toda otra tarea está activa. */
export const TASK_TERMINAL_STATUSES: readonly TaskStatus[] = [
  TaskStatus.RESOLVED,
  TaskStatus.CANCELLED,
];

/** Destinos válidos de cada estado. */
export const TASK_STATUS_TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  [TaskStatus.OPEN]: [
    TaskStatus.READY,
    TaskStatus.IN_PROGRESS,
    TaskStatus.PENDING_INTERNAL,
    TaskStatus.PENDING_EXTERNAL,
    TaskStatus.BLOCKED,
    TaskStatus.CANCELLED,
  ],
  [TaskStatus.READY]: [
    TaskStatus.SCHEDULED,
    TaskStatus.IN_PROGRESS,
    TaskStatus.BLOCKED,
    TaskStatus.CANCELLED,
  ],
  [TaskStatus.SCHEDULED]: [TaskStatus.IN_PROGRESS, TaskStatus.BLOCKED, TaskStatus.CANCELLED],
  [TaskStatus.IN_PROGRESS]: [
    TaskStatus.PENDING_INTERNAL,
    TaskStatus.PENDING_EXTERNAL,
    TaskStatus.BLOCKED,
    TaskStatus.RESOLVED,
    TaskStatus.CANCELLED,
  ],
  [TaskStatus.PENDING_INTERNAL]: [
    TaskStatus.READY,
    TaskStatus.IN_PROGRESS,
    TaskStatus.BLOCKED,
    TaskStatus.CANCELLED,
  ],
  [TaskStatus.PENDING_EXTERNAL]: [
    TaskStatus.READY,
    TaskStatus.IN_PROGRESS,
    TaskStatus.BLOCKED,
    TaskStatus.CANCELLED,
  ],
  [TaskStatus.BLOCKED]: [TaskStatus.READY, TaskStatus.IN_PROGRESS, TaskStatus.CANCELLED],
  [TaskStatus.RESOLVED]: [],
  [TaskStatus.CANCELLED]: [],
};

/** Destinos a los que puede pasar quien solo transiciona sus tareas asignadas. */
export const TASK_ASSIGNEE_TARGET_STATUSES: readonly TaskStatus[] = [
  TaskStatus.IN_PROGRESS,
  TaskStatus.PENDING_INTERNAL,
  TaskStatus.PENDING_EXTERNAL,
  TaskStatus.BLOCKED,
  TaskStatus.RESOLVED,
];

/** Conteo por cola con el mismo alcance y filtros que el listado de la petición. */
export type TaskQueueCounts = Record<TaskQueue, number>;

export interface ListTasksQuery extends ListOperationalTasksParams {
  /** Su presencia añade `queueCounts` y publica `dueAt` en `meta.capabilities.sortableFields`. */
  queue?: TaskQueue;
  priority?: TaskPriority;
  due?: TaskDueFilter;
}

export type ListTasksResponse = ListOperationalTasksResponse & {
  /** Presente solo si la petición trae `queue`: el `meta.total` que daría cada cola. */
  queueCounts?: TaskQueueCounts;
};

/**
 * `POST /tasks/search`: el texto va en el cuerpo, nunca en la URL (puede ser el nombre de un
 * cliente). Busca en número, título y etiqueta del destinatario, sin distinguir mayúsculas ni
 * tildes (la eñe cuenta como ene). Con un titular que no se puede servir, la tarea coincide solo
 * por número.
 */
export const TASK_SEARCH_MIN_LENGTH = 2;
export const TASK_SEARCH_MAX_LENGTH = 100;
/**
 * Quita tildes y demás marcas combinantes (U+0300 a U+036F). La búsqueda pliega igual el texto y,
 * en SQL, las columnas.
 */
export const foldTaskSearchText = (value: string): string =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export const TaskSearchTermSchema = z
  .string()
  .trim()
  .min(TASK_SEARCH_MIN_LENGTH)
  .max(TASK_SEARCH_MAX_LENGTH)
  .regex(/^\P{Cc}*$/u, 'El texto de búsqueda no admite caracteres de control.')
  // Solo tildes sueltas dejaría un patrón vacío, que coincide con todo.
  .refine(
    (value) => foldTaskSearchText(value).trim().length >= TASK_SEARCH_MIN_LENGTH,
    'Escribe al menos dos letras o números.',
  );

export interface SearchTasksRequest extends ListTasksQuery {
  search: string;
}

/** Códigos de error del listado (y de la búsqueda) que no dependen del texto. */
export const TASK_LIST_ERROR_CODES = {
  /** 503: sin la zona horaria de la empresa no se calculan colas ni vencimientos. */
  TIMEZONE_UNAVAILABLE: 'TASK_TIMEZONE_UNAVAILABLE',
} as const;

/** Códigos de error propios de la búsqueda; ninguno repite el texto buscado. */
export const TASK_SEARCH_ERROR_CODES = {
  /** 422: demasiados clientes distintos coinciden; hay que precisar el texto. */
  TOO_BROAD: 'TASK_SEARCH_TOO_BROAD',
  /** 503: no se pudo comprobar el estado de los titulares; no se devuelven resultados. */
  HOLDER_CHECK_UNAVAILABLE: 'TASK_SEARCH_HOLDER_CHECK_UNAVAILABLE',
  /** 503: la base cortó la consulta por tiempo. */
  TIMEOUT: 'TASK_SEARCH_TIMEOUT',
  /** 500: fallo inesperado. */
  FAILED: 'TASK_SEARCH_FAILED',
} as const;
