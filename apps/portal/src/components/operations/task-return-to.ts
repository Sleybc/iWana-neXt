import { resolveReturnTo } from '@/components/shared/return-to';

export const TASKS_PATH = '/dashboard/operations/tasks';
export const NEW_TASK_PATH = `${TASKS_PATH}/new`;

const ASSURANCE_PATH = '/dashboard/assurance';
const ASSURANCE_TICKET_PATH =
  /^\/dashboard\/assurance\/tickets\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * R8 / D5-3: «Nueva tarea» vuelve a la bandeja de tareas o al caso de Mesa de ayuda que la originó
 * (su detalle o el listado con su query). Cualquier otro valor se descarta.
 */
export const TASK_RETURN_TO_ALLOWED = [TASKS_PATH, ASSURANCE_PATH, ASSURANCE_TICKET_PATH] as const;

export function resolveTaskReturnTo(value: string | null | undefined): string | null {
  return resolveReturnTo(value, TASK_RETURN_TO_ALLOWED);
}

/** Alta de una tarea vinculada a un caso: el caso viaja como `ticketId` y como destino de retorno. */
export function buildLinkedTaskHref(ticketId: string, returnTo: string): string {
  const params = new URLSearchParams({ ticketId, fromAssurance: '1', returnTo });
  return `${NEW_TASK_PATH}?${params.toString()}`;
}
