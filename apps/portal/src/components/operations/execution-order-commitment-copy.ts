// apps/portal/src/components/operations/execution-order-commitment-copy.ts
//
// C3 (OLA1, PROMPT-MOD11-CONSOLA-OT-OLA1-FE-PLATFORM-v1.0 §3 pasos 4-5):
// copy por rol y por estado de la consola de OT, implementado verbatim desde
// la tabla cerrada de AI-PROD-UX
// (`docs/informes/INFORME-MOD11-CONSOLA-OT-OLA1-PROD-UX-v1.0.md`, 12 celdas).
// Este módulo no reescribe el copy: lo centraliza para que el drawer lo
// consuma sin duplicar lógica (DRY) y sin decidir permisos en el cliente.
//
// Reglas que implementa:
// - La lente se deriva de `allowedActions` (calculadas por el backend, spec
//   §4.4) y, para supervisión, también de su permiso efectivo: en una orden en
//   curso, bloqueada o cerrada la API puede no ofrecerle ninguna acción. Solo
//   cambia textos, nunca qué botón se pinta. No se leen roles ni identidad;
//   `assignee` solo es dato descriptivo (tiene responsable o no).
// - La alerta de inicio vive SOLO en pre-inicio (CREATED, ASSIGNED, EN_ROUTE)
//   y solo para quien ni puede iniciar ni tiene acciones de supervisión: en
//   `IN_PROGRESS`, bloqueada y terminal no se renderiza para ningún rol
//   (CA-03). Un supervisor nunca ve copy dirigido a técnicos (CA-04).
// - Ninguna celda menciona la sincronización: `start()` no la valida y fuera
//   de sincronía la alerta ni se renderiza (diagnóstico A3 del informe).
import { ExecutionOrderStatus } from '@iwana/shared';
import type { ExecutionOrderAllowedAction } from '@iwana/shared';

/** Lente del espectador, derivada solo de `allowedActions`. */
export type CommitmentLens = 'executor' | 'supervision' | 'observer';

const SUPERVISION_ACTIONS: readonly ExecutionOrderAllowedAction[] = [
  'ASSIGN',
  'REASSIGN',
  'CREATE_FOLLOW_UP',
];

const REGISTRATION_ACTIONS: readonly ExecutionOrderAllowedAction[] = [
  'REGISTER_ACTIVITY',
  'REGISTER_ITEM_USAGE',
  'REGISTER_EVIDENCE',
];

export function isPreStartStatus(status: ExecutionOrderStatus): boolean {
  return (
    status === ExecutionOrderStatus.CREATED ||
    status === ExecutionOrderStatus.ASSIGNED ||
    status === ExecutionOrderStatus.EN_ROUTE
  );
}

export function getCommitmentLens(
  allowedActions: readonly ExecutionOrderAllowedAction[] | null | undefined,
  canSupervise = false,
): CommitmentLens {
  if (allowedActions?.includes('START') === true) return 'executor';
  // `UNBLOCK` solo lo recibe quien ejecuta.
  if (allowedActions?.includes('UNBLOCK') === true) return 'executor';
  if (
    canSupervise ||
    SUPERVISION_ACTIONS.some((action) => allowedActions?.includes(action) === true)
  ) {
    return 'supervision';
  }
  return 'observer';
}

export function hasRegistrationActions(
  allowedActions: readonly ExecutionOrderAllowedAction[] | null | undefined,
): boolean {
  return REGISTRATION_ACTIONS.some((action) => allowedActions?.includes(action) === true);
}

// ─── Copy verbatim de la tabla de AI-PROD-UX (12 celdas) ─────────────────────

export const START_ALERT_TITLE = 'No puedes iniciar esta orden';

const PRE_START_ASSIGNED_HELP =
  'Esta orden está asignada a ti. Cuando llegues al sitio, inicia la ejecución.';
const PRE_START_POOL_HELP =
  'Esta orden no tiene responsable. Si está disponible para tomar, puedes tomarla e iniciar la ejecución.';
const PRE_START_SUPERVISION_HELP =
  'Asigna o cambia el responsable desde aquí. El inicio lo registra el técnico en campo.';

const IN_PROGRESS_ASSIGNED_HELP =
  'La ejecución está en curso. Registra avances, evidencias y consumos desde la lista de requisitos.';
const IN_PROGRESS_POOL_HELP =
  'La ejecución está en curso. Puedes registrar avances desde la lista de requisitos.';
const IN_PROGRESS_SUPERVISION_HELP =
  'La ejecución está en curso. Sigue el avance en la lista de requisitos.';

// B0 (UX v1.1 §2 y §5, adenda A1): la orden bloqueada se muestra SIN motivo —no hay
// fuente de lectura aprobada— y el copy nombra a quién acudir, nunca el dato
// ausente. Sustituye los tres textos de OLA 1 que pedían «revisar el motivo».
// Ejecutor (con o sin asignación) y supervisión son las dos celdas vigentes.
export const BLOCKED_ALERT_TITLE = 'Orden bloqueada';
const BLOCKED_EXECUTOR_DESCRIPTION =
  'La orden está bloqueada. Contacta a supervisión para acordar cómo continuar.';
const BLOCKED_CAN_UNBLOCK_DESCRIPTION =
  'Desbloquéala cuando puedas continuar. Si necesitas ayuda, contacta a supervisión.';
const BLOCKED_SUPERVISION_DESCRIPTION =
  'Solo quien la ejecuta puede desbloquearla. Coordina el siguiente paso.';

const TERMINAL_ASSIGNED_HELP =
  'La orden está cerrada. Puedes consultar el resumen, los requisitos y el historial.';
const TERMINAL_POOL_HELP = 'La orden está cerrada. Puedes consultar el resumen y el historial.';
const TERMINAL_SUPERVISION_HELP =
  'La orden está cerrada. Puedes consultar el resultado, los requisitos y el historial.';

const START_ALERT_ASSIGNED_DESCRIPTION = 'El inicio lo registra el técnico en campo.';
const START_ALERT_POOL_DESCRIPTION =
  'Esta orden aún no tiene responsable asignado. El inicio lo registra el técnico en campo.';

// ─── Selectores ─────────────────────────────────────────────────────────────

export interface CommitmentContext {
  status: ExecutionOrderStatus;
  allowedActions: readonly ExecutionOrderAllowedAction[] | null | undefined;
  /** La orden tiene responsable (técnico o cuadrilla). Dato descriptivo, no permiso. */
  assigneePresent: boolean;
  /** Permiso efectivo de supervisión: solo elige el texto. */
  canSupervise?: boolean | undefined;
}

/**
 * Paso 5: la alerta de inicio solo se renderiza en pre-inicio para el
 * observador sin acciones de supervisión (p. ej. pool sin toma o técnico sin
 * asignación sobre una orden asignada). En progreso, bloqueada y terminal
 * nunca se renderiza (CA-03); la supervisión ve su copy, no esta alerta
 * (CA-04). `canInteract` ya excluye terminal, offline y fuera de sincronía.
 */
export function shouldRenderStartAlert(context: CommitmentContext): boolean {
  if (!isPreStartStatus(context.status)) return false;
  return getCommitmentLens(context.allowedActions, context.canSupervise) === 'observer';
}

export function getStartAlertDescription(assigneePresent: boolean): string {
  return assigneePresent ? START_ALERT_ASSIGNED_DESCRIPTION : START_ALERT_POOL_DESCRIPTION;
}

/** Ayuda pre-inicio junto al botón o a las acciones de supervisión. Null = la alerta cubre el caso. */
export function getPreStartHelp(context: CommitmentContext): string | null {
  const lens = getCommitmentLens(context.allowedActions, context.canSupervise);
  if (lens === 'supervision') return PRE_START_SUPERVISION_HELP;
  if (lens === 'executor') {
    return context.assigneePresent ? PRE_START_ASSIGNED_HELP : PRE_START_POOL_HELP;
  }
  return null;
}

/** Contexto de copy derivado de la orden (único sitio que lo arma). */
export function commitmentContextOf(
  order: {
    status: ExecutionOrderStatus;
    allowedActions?: readonly ExecutionOrderAllowedAction[] | null;
    assignee?: unknown;
  },
  canSupervise = false,
): CommitmentContext {
  return {
    status: order.status,
    allowedActions: order.allowedActions,
    assigneePresent: order.assignee != null,
    canSupervise,
  };
}

/** Ayuda en curso; se muestra en la fila del título de Requisitos (defecto 1, opción C). */
export function getInProgressHelpForOrder(
  order: Parameters<typeof commitmentContextOf>[0],
  canSupervise = false,
): string | null {
  return order.status === ExecutionOrderStatus.IN_PROGRESS
    ? getInProgressHelp(commitmentContextOf(order, canSupervise))
    : null;
}

/** Ayuda en curso bajo el checklist activo. Null = observador puro sin registro (solo "sin alerta"). */
export function getInProgressHelp(context: CommitmentContext): string | null {
  const lens = getCommitmentLens(context.allowedActions, context.canSupervise);
  if (lens === 'supervision') return IN_PROGRESS_SUPERVISION_HELP;
  if (lens === 'executor' || hasRegistrationActions(context.allowedActions)) {
    return context.assigneePresent ? IN_PROGRESS_ASSIGNED_HELP : IN_PROGRESS_POOL_HELP;
  }
  return null;
}

export interface BlockedCopy {
  title: string;
  description: string;
}

export function getBlockedCopy(context: CommitmentContext): BlockedCopy {
  const lens = getCommitmentLens(context.allowedActions, context.canSupervise);
  return {
    title: BLOCKED_ALERT_TITLE,
    // Con `UNBLOCK` no se le manda a pedir lo que el botón ya le deja hacer.
    description: context.allowedActions?.includes('UNBLOCK')
      ? BLOCKED_CAN_UNBLOCK_DESCRIPTION
      : lens === 'supervision'
        ? BLOCKED_SUPERVISION_DESCRIPTION
        : BLOCKED_EXECUTOR_DESCRIPTION,
  };
}

/** Ayuda terminal en el bloque de cierre de solo lectura. */
export function getTerminalHelp(context: CommitmentContext): string {
  const lens = getCommitmentLens(context.allowedActions, context.canSupervise);
  if (lens === 'supervision') return TERMINAL_SUPERVISION_HELP;
  return context.assigneePresent ? TERMINAL_ASSIGNED_HELP : TERMINAL_POOL_HELP;
}
