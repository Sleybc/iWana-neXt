// Acciones del detalle de la tarea según estado, permisos y lo que consta de visita y orden
// (spec 2027-01-01 §6.1 y §6.2). Funciones puras: la pantalla solo las pinta.
import {
  mapTaskTypeToWfmWorkType,
  TASK_ASSIGNEE_TARGET_STATUSES,
  TASK_STATUS_TRANSITIONS,
  TaskExecutionMode,
  TaskStatus,
  TaskType,
} from '@iwana/shared';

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
export type TaskWorkState = 'loading' | 'open' | 'none' | 'unknown';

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
  visit: TaskWorkState;
  order: TaskWorkState;
  /** La orden abierta tiene enlace para esta persona. */
  canOpenOrder: boolean;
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
    (can.transition ||
      (can.transitionAssigned && input.isOwn && TASK_ASSIGNEE_TARGET_STATUSES.includes(to)));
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
    if (order === 'open' && input.canOpenOrder) primary = { kind: 'openOrder' };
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
  visit: TaskWorkState,
  order: TaskWorkState,
): OpenWorkWarning | null {
  if (visit === 'open') return order === 'open' ? 'both' : 'visit';
  if (order === 'open') return 'order';
  if (!taskTypeAllowsVisit(type)) return null;
  return visit === 'none' && order === 'none' ? null : 'unknown';
}
