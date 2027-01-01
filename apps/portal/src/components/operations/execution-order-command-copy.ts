// Comandos de la orden desde la consola (spec 2027-01-01 §1, §1.1 y §3): qué
// acción de `allowedActions` los habilita, sus textos y la lectura de sus
// errores. Ni códigos ni mensajes del servidor llegan a la pantalla.
import type { ExecutionOrderAllowedAction } from '@iwana/shared';
import { ApiError } from '@/lib/api-client';

export type ExecutionOrderCommand =
  | { kind: 'assign' | 'reassign'; assigneeId: string; reason?: string }
  | { kind: 'block'; reasonCode: string }
  | { kind: 'unblock'; resolutionCode: string };

export type ExecutionOrderCommandKind = ExecutionOrderCommand['kind'];

export const EXECUTION_ORDER_COMMAND_COPY: Readonly<
  Record<
    ExecutionOrderCommandKind,
    { action: ExecutionOrderAllowedAction; title: string; confirm: string; success: string }
  >
> = {
  assign: {
    action: 'ASSIGN',
    title: 'Asignar responsable',
    confirm: 'Asignar',
    success: 'Responsable asignado.',
  },
  reassign: {
    action: 'REASSIGN',
    title: 'Reasignar responsable',
    confirm: 'Reasignar',
    success: 'Responsable cambiado.',
  },
  block: {
    action: 'BLOCK',
    title: 'Reportar bloqueo',
    confirm: 'Bloquear orden',
    success: 'Orden bloqueada.',
  },
  unblock: {
    action: 'UNBLOCK',
    title: 'Desbloquear orden',
    confirm: 'Desbloquear',
    success: 'Orden desbloqueada.',
  },
};

/** Listas aprobadas (D2): el valor viaja a la API y nunca se ve. */
export const EXECUTION_ORDER_BLOCK_REASONS = [
  { value: 'CUSTOMER_UNAVAILABLE', label: 'Cliente ausente o no permite el ingreso' },
  { value: 'SITE_ACCESS', label: 'Sin acceso al sitio o al punto de trabajo' },
  { value: 'MISSING_MATERIAL', label: 'Falta material o equipo' },
  { value: 'UNSAFE_CONDITIONS', label: 'Condiciones inseguras o de clima' },
  { value: 'NETWORK_UNAVAILABLE', label: 'Falla en la red' },
  { value: 'SUPPORT_NEEDED', label: 'Se necesita apoyo de otra persona' },
  { value: 'OTHER', label: 'Otro motivo' },
];

export const EXECUTION_ORDER_BLOCK_RESOLUTIONS = [
  { value: 'CUSTOMER_AVAILABLE', label: 'El cliente atendió o permitió el ingreso' },
  { value: 'ACCESS_RESTORED', label: 'Ya hay acceso al sitio' },
  { value: 'RESOURCE_AVAILABLE', label: 'Llegó el material, el equipo o el apoyo' },
  { value: 'CONDITIONS_OK', label: 'Las condiciones ya permiten trabajar' },
  { value: 'OTHER', label: 'Otra solución' },
];

export const EXECUTION_ORDER_ASSIGN_NEEDS_PLANNING =
  'Para asignar desde aquí necesitas acceso a la planificación de la agenda. Pídelo a quien administra los accesos.';
export const EXECUTION_ORDER_ACTION_GONE = 'La orden cambió y esta acción ya no está disponible.';

const GENERIC_FAILURE =
  'No pudimos guardar el cambio. Lo que escribiste sigue aquí: inténtalo de nuevo.';

export interface ExecutionOrderCommandFailure {
  message: string;
  /** Solo queda «Cerrar»; lo escrito sigue visible. */
  closeOnly?: boolean;
  /** La persona elegida dejó de ser elegible: la lista se vuelve a pedir. */
  reloadPeople?: boolean;
}

/** Errores que dejan vieja la orden en pantalla: hay que releerla antes de explicar. */
export function executionOrderCommandNeedsReread(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    ['VERSION_CONFLICT', 'TERMINAL_EXECUTION_ORDER', 'EXECUTION_ORDER_EVENT_MISMATCH'].includes(
      error.code,
    )
  );
}

export function describeExecutionOrderCommandError(
  error: unknown,
  personName: string,
): ExecutionOrderCommandFailure {
  if (!(error instanceof ApiError)) return { message: GENERIC_FAILURE };
  switch (error.code) {
    case 'VERSION_CONFLICT':
      return {
        message:
          'La orden cambió mientras trabajabas. Ya cargamos la versión actual: revisa y vuelve a confirmar.',
      };
    case 'TERMINAL_EXECUTION_ORDER':
      return { message: 'La orden ya está cerrada y no admite cambios.', closeOnly: true };
    case 'SCHEDULE_EVENT_CONFLICT':
      return {
        message: `${personName} ya tiene una visita a esa hora. Elige otra persona o cambia el horario en la agenda.`,
      };
    case 'INSTALLATION_OUTSIDE_WINDOW':
      return {
        message: `La visita queda fuera del horario operativo de ${personName}. Elige otra persona o cambia el horario en la agenda.`,
      };
    case 'SCHEDULE_ASSIGNEE_NOT_ELIGIBLE':
      return {
        message: 'Esa persona ya no puede recibir visitas. Elige otra.',
        reloadPeople: true,
      };
    case 'EXECUTION_ORDER_EVENT_MISMATCH':
      return {
        message: 'La visita de esta orden cambió. Revisa la agenda antes de reintentar.',
      };
    default:
      if (error.status === 403) {
        return {
          message:
            'Ya no tienes permiso para hacer este cambio. Pídelo a quien administra los accesos.',
          closeOnly: true,
        };
      }
      return error.status === 404
        ? {
            message:
              'No puedes hacer este cambio en la sede de esta orden. Pídelo a quien la supervisa.',
            closeOnly: true,
          }
        : { message: GENERIC_FAILURE };
  }
}
