// Comandos de la orden desde la consola (spec 2027-01-01 §1, §1.1 y §3): qué
// acción de `allowedActions` los habilita, sus textos y la lectura de sus
// errores. Ni códigos ni mensajes del servidor llegan a la pantalla.
import {
  EXECUTION_ORDER_BLOCK_REASON_CODES,
  EXECUTION_ORDER_BLOCK_RESOLUTION_CODES,
  EXECUTION_ORDER_RETENTION_EXTENSION_REASON_CODES,
  type ExecutionOrderAllowedAction,
  type ExecutionOrderBlockReasonCode,
  type ExecutionOrderBlockResolutionCode,
  type ExecutionOrderHistoryRetention,
  type ExecutionOrderRetentionExtensionMonths,
  type ExecutionOrderRetentionExtensionReasonCode,
} from '@iwana/shared';
import { dayKeyOf } from '@/lib/agenda-time';
import { ApiError } from '@/lib/api-client';
import { formatDateOnlyEsCo, formatDateOnlyLongEsCo } from '@/lib/format-date';

export type ExecutionOrderCommand =
  | { kind: 'assign' | 'reassign'; assigneeId: string; reason?: string }
  | { kind: 'block'; reasonCode: ExecutionOrderBlockReasonCode; note?: string }
  | { kind: 'unblock'; resolutionCode: ExecutionOrderBlockResolutionCode; note?: string }
  | { kind: 'unblockSupervised'; resolutionCode: ExecutionOrderBlockResolutionCode; note: string }
  | { kind: 'annul'; reason: string }
  | { kind: 'followUp' }
  | {
      kind: 'extendRetention';
      months: ExecutionOrderRetentionExtensionMonths;
      reason: ExecutionOrderRetentionExtensionReasonCode;
    };

export type ExecutionOrderCommandKind = ExecutionOrderCommand['kind'];

/** `title` es el rótulo del botón y, salvo en las confirmaciones, el del diálogo. */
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
  unblockSupervised: {
    action: 'UNBLOCK_SUPERVISED',
    title: 'Desbloquear orden',
    confirm: 'Desbloquear',
    success: 'Orden desbloqueada.',
  },
  annul: {
    action: 'ANNUL',
    title: 'Anular orden',
    confirm: 'Anular orden',
    success: 'Orden anulada.',
  },
  followUp: {
    action: 'CREATE_FOLLOW_UP',
    title: 'Devolver a programación',
    confirm: 'Devolver a programación',
    success: 'Visita devuelta a programación.',
  },
  extendRetention: {
    action: 'EXTEND_RETENTION',
    title: 'Ampliar plazo',
    confirm: 'Ampliar plazo',
    success: 'Plazo del historial ampliado.',
  },
};

/** Único motivo que envía «Devolver a programación»; nunca se ve. */
export const EXECUTION_ORDER_RETURN_REASON_CODE = 'RETURN_TO_SCHEDULING';

export const EXECUTION_ORDER_PRIVACY_HELP =
  'No escribas nombres, documentos, teléfonos ni direcciones de clientes.';

/** Listas aprobadas (D2): el valor viaja a la API y nunca se ve. */
const BLOCK_REASON_LABELS: Readonly<Record<ExecutionOrderBlockReasonCode, string>> = {
  CUSTOMER_UNAVAILABLE: 'Cliente ausente o no permite el ingreso',
  SITE_ACCESS: 'Sin acceso al sitio o al punto de trabajo',
  MISSING_MATERIAL: 'Falta material o equipo',
  UNSAFE_CONDITIONS: 'Condiciones inseguras o de clima',
  NETWORK_UNAVAILABLE: 'Falla en la red',
  SUPPORT_NEEDED: 'Se necesita apoyo de otra persona',
  OTHER: 'Otro motivo',
};

const BLOCK_RESOLUTION_LABELS: Readonly<Record<ExecutionOrderBlockResolutionCode, string>> = {
  CUSTOMER_AVAILABLE: 'El cliente atendió o permitió el ingreso',
  ACCESS_RESTORED: 'Ya hay acceso al sitio',
  RESOURCE_AVAILABLE: 'Llegó el material, el equipo o el apoyo',
  CONDITIONS_OK: 'Las condiciones ya permiten trabajar',
  OTHER: 'Otra solución',
};

export const EXECUTION_ORDER_BLOCK_REASONS = EXECUTION_ORDER_BLOCK_REASON_CODES.map((value) => ({
  value,
  label: BLOCK_REASON_LABELS[value],
}));

export const EXECUTION_ORDER_BLOCK_RESOLUTIONS = EXECUTION_ORDER_BLOCK_RESOLUTION_CODES.map(
  (value) => ({ value, label: BLOCK_RESOLUTION_LABELS[value] }),
);

const RETENTION_REASON_LABELS: Readonly<
  Record<ExecutionOrderRetentionExtensionReasonCode, string>
> = {
  CLAIM_IN_PROGRESS: 'Reclamo en curso',
  WARRANTY: 'Garantía',
  INTERNAL_REVIEW: 'Revisión interna',
  AUTHORITY_REQUEST: 'Requerimiento de una autoridad',
};

export const EXECUTION_ORDER_RETENTION_REASONS =
  EXECUTION_ORDER_RETENTION_EXTENSION_REASON_CODES.map((value) => ({
    value,
    label: RETENTION_REASON_LABELS[value],
  }));

/** Vencimiento en la fecha de la empresa; `null` si todavía no se conoce su zona. */
function historyExpiryDate(
  expiresAt: string,
  timeZone: string | null,
  format: (dayKey: string) => string,
): string | null {
  return timeZone ? format(dayKeyOf(expiresAt, timeZone)) : null;
}

/** Línea del detalle (spec 2027-01-01 ampliar plazo §2). Habla solo del historial. */
export function executionOrderHistoryLine(
  retention: ExecutionOrderHistoryRetention,
  timeZone: string | null,
): string {
  if (!retention.available) return 'El historial ya no conserva motivos, autores ni notas.';
  const date = historyExpiryDate(retention.expiresAt, timeZone, formatDateOnlyLongEsCo);
  return date
    ? `El historial conserva motivos, autores y notas hasta el ${date}.`
    : 'El historial conserva motivos, autores y notas. La fecha límite no está disponible.';
}

/**
 * Cada tiempo con la fecha que resulta, tal como la calcula el servidor. Fecha corta: con la larga
 * el año se cortaba en el campo a 375 px.
 */
export function executionOrderRetentionOptionLabel(
  option: ExecutionOrderHistoryRetention['options'][number],
  timeZone: string | null,
): string {
  const date = historyExpiryDate(option.expiresAt, timeZone, formatDateOnlyEsCo);
  return `${option.months} meses · ${date ? `hasta el ${date}` : 'fecha no disponible'}`;
}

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
  /** El mensaje va en este campo de texto, no en el aviso del diálogo. */
  field?: 'note' | 'reason';
}

/** Errores que dejan vieja la orden en pantalla: hay que releerla antes de explicar. */
export function executionOrderCommandNeedsReread(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    [
      'VERSION_CONFLICT',
      'TERMINAL_EXECUTION_ORDER',
      'EXECUTION_ORDER_EVENT_MISMATCH',
      'EXECUTION_ORDER_STATUS_NOT_ALLOWED',
      'REASSIGN_REASON_REQUIRED',
      'FOLLOW_UP_NOT_ALLOWED',
      'EXECUTION_ORDER_HISTORY_PURGED',
      'EXECUTION_ORDER_RETENTION_LIMIT_REACHED',
    ].includes(error.code)
  );
}

/** El servidor solo rechaza por contenido el texto libre que trae datos de clientes. */
function rejectedTextField(details: unknown): 'note' | 'reason' | undefined {
  if (typeof details !== 'object' || details === null) return undefined;
  const fields: unknown = Reflect.get(details, 'fieldErrors');
  if (typeof fields !== 'object' || fields === null) return undefined;
  return (['note', 'reason'] as const).find((field) => field in fields);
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
    case 'EXECUTION_ORDER_STATUS_NOT_ALLOWED':
    case 'FOLLOW_UP_NOT_ALLOWED':
      return { message: EXECUTION_ORDER_ACTION_GONE, closeOnly: true };
    case 'EXECUTION_ORDER_HISTORY_PURGED':
      return {
        message:
          'El historial ya no conserva motivos, autores ni notas, así que el plazo no se puede ampliar.',
        closeOnly: true,
      };
    case 'EXECUTION_ORDER_RETENTION_LIMIT_REACHED':
      return { message: 'Ese tiempo supera el máximo que admite esta orden. Elige otro.' };
    case 'REASSIGN_REASON_REQUIRED':
      return { message: 'Escribe el motivo: la orden está bloqueada.', field: 'reason' };
    case 'VALIDATION_ERROR': {
      const field = rejectedTextField(error.details);
      return field
        ? { message: EXECUTION_ORDER_PRIVACY_HELP, field }
        : { message: GENERIC_FAILURE };
    }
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
