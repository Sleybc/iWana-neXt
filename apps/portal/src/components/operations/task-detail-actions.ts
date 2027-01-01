// Acciones del detalle de la tarea según estado, permisos y lo que consta de visita y orden
// (spec 2027-01-01 §6.1 y §6.2). Funciones puras: la pantalla solo las pinta.
import { mapTaskTypeToWfmWorkType, TaskExecutionMode, TaskStatus, TaskType } from '@iwana/shared';

// atajo: copia de `STATUS_TRANSITIONS` y `TECHNICIAN_ALLOWED_TARGET_STATUSES` de
// `apps/api/src/modules/tasks/services/tasks.service.ts`, que no las exporta; la fuente única llega
// con el paso 2.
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

const ASSIGNEE_TARGETS: ReadonlySet<TaskStatus> = new Set([
  TaskStatus.IN_PROGRESS,
  TaskStatus.PENDING_INTERNAL,
  TaskStatus.PENDING_EXTERNAL,
  TaskStatus.BLOCKED,
  TaskStatus.RESOLVED,
]);

/** Orden en que se listan en «Más acciones»; «Cancelar tarea» va aparte, tras el separador. */
const MENU_ORDER: readonly TaskStatus[] = [
  TaskStatus.IN_PROGRESS,
  TaskStatus.READY,
  TaskStatus.SCHEDULED,
  TaskStatus.PENDING_INTERNAL,
  TaskStatus.PENDING_EXTERNAL,
  TaskStatus.RESOLVED,
  TaskStatus.BLOCKED,
  TaskStatus.CANCELLED,
];

export const TASK_TRANSITION_LABELS: Record<TaskStatus, string> = {
  [TaskStatus.OPEN]: 'Reabrir',
  [TaskStatus.READY]: 'Marcar como lista',
  [TaskStatus.SCHEDULED]: 'Marcar como programada',
  [TaskStatus.IN_PROGRESS]: 'Marcar en progreso',
  [TaskStatus.PENDING_INTERNAL]: 'Pasar a pendiente interno',
  [TaskStatus.PENDING_EXTERNAL]: 'Pasar a pendiente externo',
  [TaskStatus.BLOCKED]: 'Bloquear',
  [TaskStatus.RESOLVED]: 'Resolver',
  [TaskStatus.CANCELLED]: 'Cancelar tarea',
};

export function isTerminalTaskStatus(status: TaskStatus): boolean {
  return TASK_STATUS_TRANSITIONS[status].length === 0;
}

/** Lo que consta de la visita o la orden abierta; `unknown` = no se puede afirmar. */
export type TaskLinkState = 'loading' | 'open' | 'none' | 'unknown';

export interface TaskActionInput {
  status: TaskStatus;
  type: TaskType;
  executionMode: TaskExecutionMode;
  /** La tarea tiene por responsable a la persona de la sesión. */
  isOwn: boolean;
  can: {
    transition: boolean;
    transitionAssigned: boolean;
    manage: boolean;
    readUsers: boolean;
    requestVisit: boolean;
  };
  visit: TaskLinkState;
  order: TaskLinkState;
}

export type TaskAction =
  | { kind: 'transition'; to: TaskStatus }
  | { kind: 'openOrder' }
  | { kind: 'requestVisit' }
  | { kind: 'edit' }
  | { kind: 'reassign' };

export interface TaskActions {
  primary: TaskAction | null;
  /** La primaria depende de una consulta en curso: no se pinta todavía. */
  pending: boolean;
  /** «Más acciones», sin la cancelación. */
  menu: TaskAction[];
  canCancel: boolean;
}

export function taskTypeAllowsVisit(type: TaskType): boolean {
  return mapTaskTypeToWfmWorkType(type) !== null;
}

export function getTaskActions(input: TaskActionInput): TaskActions {
  const { status, can, visit, order } = input;
  if (isTerminalTaskStatus(status)) {
    return { primary: null, pending: false, menu: [], canCancel: false };
  }

  const mayReach = (to: TaskStatus) =>
    TASK_STATUS_TRANSITIONS[status].includes(to) &&
    (can.transition || (can.transitionAssigned && input.isOwn && ASSIGNEE_TARGETS.has(to)));
  const main = status === TaskStatus.IN_PROGRESS ? TaskStatus.RESOLVED : TaskStatus.IN_PROGRESS;

  const needsField =
    can.requestVisit &&
    taskTypeAllowsVisit(input.type) &&
    (input.executionMode === TaskExecutionMode.SCHEDULED ||
      input.executionMode === TaskExecutionMode.FIELD_SERVICE);
  const visitFirst = status === TaskStatus.OPEN || status === TaskStatus.READY;
  const canRequestVisit = needsField && visit === 'none';

  const pending = order === 'loading' || (needsField && visitFirst && visit === 'loading');
  let primary: TaskAction | null = null;
  if (!pending) {
    if (order === 'open') primary = { kind: 'openOrder' };
    else if (canRequestVisit && visitFirst) primary = { kind: 'requestVisit' };
    else if (mayReach(main)) primary = { kind: 'transition', to: main };
  }

  const replaced = primary?.kind === 'openOrder' || primary?.kind === 'requestVisit';
  const menu: TaskAction[] = MENU_ORDER.filter(
    (to) => to !== TaskStatus.CANCELLED && mayReach(to) && (to !== main || replaced),
  ).map((to) => ({ kind: 'transition', to }));
  if (canRequestVisit && primary?.kind !== 'requestVisit') menu.push({ kind: 'requestVisit' });
  if (can.manage) menu.push({ kind: 'edit' });
  if (can.manage && can.readUsers) menu.push({ kind: 'reassign' });

  return { primary, pending, menu, canCancel: mayReach(TaskStatus.CANCELLED) };
}

/** Qué consta abierto; `unknown`: podría haberlo y no se sabe. */
export type OpenWorkWarning = 'both' | 'visit' | 'order' | 'unknown';

/**
 * Aviso de resolver o cancelar (D2): `open` si consta una visita u orden abierta; `unknown` si el
 * tipo admite visita y no se pudo consultar; `null` si no hay nada que avisar.
 */
export function getOpenWorkWarning(
  type: TaskType,
  visit: TaskLinkState,
  order: TaskLinkState,
): OpenWorkWarning | null {
  if (visit === 'open') return order === 'open' ? 'both' : 'visit';
  if (order === 'open') return 'order';
  if (!taskTypeAllowsVisit(type)) return null;
  return visit === 'none' && order === 'none' ? null : 'unknown';
}
