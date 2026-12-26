// «Reagendar visitas» (spec 2026-12-17-reagendar-visitas-ux-spec): reglas y textos puros. Los
// textos de error salen del `code` del cuerpo (contrato `reschedule-visit.ts`), nunca del mensaje
// del servidor. Sin datos del cliente.
import {
  ExecutionOrderStatus,
  RESCHEDULABLE_EVENT_STATUSES,
  ScheduleEventStatus,
  type RescheduleVisitChangedDetails,
  type RescheduleVisitConflictDetails,
  type RescheduleVisitHistoryItem,
  type RescheduleVisitNotReschedulableDetails,
  type RescheduleVisitOutsideWindowDetails,
} from '@iwana/shared';
import { ApiError } from '@/lib/api-client';
import type { WfmOperatingWindowResult, WfmScheduleEvent } from '@/lib/api-client';
import { formatInstant, minutesOfDay, timeOfDay } from '@/lib/agenda-time';
import { QUICK_DURATION_OPTIONS } from './schedule-event-time';

export const RESCHEDULE_DIALOG_TITLE = 'Reagendar visita';
export const RESCHEDULE_DIALOG_DESCRIPTION =
  'Cambia el día, la hora o el responsable. Es la misma visita y el cambio queda en su historial.';
export const RESCHEDULE_OTHER_REASON = 'OTHER';
export const RESCHEDULE_OTHER_REASON_MAX = 120;

/** Cinco motivos (D2-A); el texto visible de la opción elegida es el `reason` que viaja. */
export const RESCHEDULE_REASON_OPTIONS = [
  { value: 'CLIENT_REQUEST', label: 'El cliente pidió el cambio' },
  { value: 'ASSIGNEE_UNAVAILABLE', label: 'El responsable no puede en ese horario' },
  { value: 'PRIORITY_CHANGED', label: 'Cambió la prioridad de la visita' },
  { value: 'MISSING_MATERIALS', label: 'Faltan materiales o equipo' },
  { value: RESCHEDULE_OTHER_REASON, label: 'Otro motivo' },
] as const;

const DAY_SHORT = { weekday: 'short', day: 'numeric', month: 'short' } as const;

/** «jue 17 dic» del día de la empresa en que cae el instante (sin «de», como dice la spec). */
export function formatRescheduleDay(value: string | Date, timeZone: string): string {
  return formatInstant(value, timeZone, DAY_SHORT)
    .replace(/\./g, '')
    .replace(/,/g, '')
    .replace(/ de /g, ' ');
}

/** «jue 17 dic 14:00». */
export function formatRescheduleDayTime(value: string | Date, timeZone: string): string {
  return `${formatRescheduleDay(value, timeZone)} ${timeOfDay(value, timeZone)}`;
}

/** «jue 17 dic, 14:00 a 15:00»: el resumen «Ahora» y el aviso de «cambiada por otra persona». */
export function formatRescheduleRange(
  start: string | Date,
  end: string | Date,
  timeZone: string,
): string {
  return `${formatRescheduleDay(start, timeZone)}, ${timeOfDay(start, timeZone)} a ${timeOfDay(end, timeZone)}`;
}

export function formatDurationLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/**
 * Opciones del campo «Duración»: las rápidas más las duraciones dadas que no estén en la lista
 * (la actual de la visita o del borrador), de menor a mayor. La usan «Reagendar visita» y
 * «Confirmar agendamiento».
 */
export function buildDurationSelectOptions(
  currentMinutes: readonly number[],
): { value: string; label: string }[] {
  const options = QUICK_DURATION_OPTIONS.map((option) => ({
    value: String(option.minutes),
    label: option.label,
  }));
  const known = new Set(options.map((option) => option.value));
  for (const minutes of currentMinutes) {
    if (minutes > 0 && !known.has(String(minutes))) {
      known.add(String(minutes));
      options.push({ value: String(minutes), label: formatDurationLabel(minutes) });
    }
  }
  return options.sort((left, right) => Number(left.value) - Number(right.value));
}

// ── Qué visitas se pueden reagendar ─────────────────────────────────────────────────────────────

export type RescheduleBlockKind =
  | 'closed'
  | 'overdue'
  | 'enRoute'
  | 'inProgress'
  | 'orderInExecution'
  | 'orderClosed';

export interface RescheduleBlock {
  kind: RescheduleBlockKind;
  /** Texto del detalle (§4, §6). */
  message: string;
  /** Texto del teclado cuando se intenta mover («No se puede mover: …»). */
  keyboardMessage: string;
}

const BLOCKS: Record<
  Exclude<RescheduleBlockKind, 'orderInExecution' | 'orderClosed'>,
  RescheduleBlock
> = {
  closed: {
    kind: 'closed',
    message: 'La visita está cerrada y solo puede consultarse.',
    keyboardMessage: 'No se puede mover: la visita está cerrada.',
  },
  overdue: {
    kind: 'overdue',
    message: 'Esta visita venció sin cierre. Decide qué hacer en Visitas sin realizar.',
    keyboardMessage: 'No se puede mover: la visita venció sin cierre.',
  },
  enRoute: {
    kind: 'enRoute',
    message: 'No se puede reagendar mientras la visita está en ruta.',
    keyboardMessage: 'No se puede mover: la visita está en ruta.',
  },
  inProgress: {
    kind: 'inProgress',
    message: 'No se puede reagendar mientras la visita está en progreso.',
    keyboardMessage: 'No se puede mover: la visita está en progreso.',
  },
};

const ORDER_BLOCKS: Record<'orderInExecution' | 'orderClosed', RescheduleBlock> = {
  orderInExecution: {
    kind: 'orderInExecution',
    message: 'No se puede reagendar: la orden vinculada ya está en curso.',
    keyboardMessage: 'No se puede mover: la orden vinculada ya está en curso.',
  },
  orderClosed: {
    kind: 'orderClosed',
    message: 'No se puede reagendar: la orden vinculada ya se cerró o se anuló.',
    keyboardMessage: 'No se puede mover: la orden vinculada ya se cerró o se anuló.',
  },
};

const ORDER_IN_EXECUTION = new Set<string>([
  ExecutionOrderStatus.IN_PROGRESS,
  ExecutionOrderStatus.BLOCKED,
]);
const ORDER_CLOSED = new Set<string>([
  ExecutionOrderStatus.COMPLETED,
  ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS,
  ExecutionOrderStatus.NOT_EXECUTED,
  ExecutionOrderStatus.CANCELLED,
]);

/** Orden vinculada tal como la ve el detalle (registro o detalle contractual). */
export type LinkedOrderSnapshot = { status: string; annulled?: boolean | undefined } | null;

/**
 * Por qué una visita no se puede reagendar, o `null` si sí (E6, D1-A). La orden solo se conoce en
 * el detalle; sin ella (Lista, teclado) decide el servidor y el diálogo muestra la fila de §4.
 */
export function getRescheduleBlock(
  event: Pick<WfmScheduleEvent, 'status'>,
  order?: LinkedOrderSnapshot,
): RescheduleBlock | null {
  switch (event.status) {
    case ScheduleEventStatus.COMPLETED:
    case ScheduleEventStatus.CANCELLED:
    case ScheduleEventStatus.NO_SHOW:
      return BLOCKS.closed;
    case ScheduleEventStatus.EXPIRED:
      return BLOCKS.overdue;
    case ScheduleEventStatus.EN_ROUTE:
      return BLOCKS.enRoute;
    case ScheduleEventStatus.IN_PROGRESS:
      return BLOCKS.inProgress;
    default:
      break;
  }
  if (!(RESCHEDULABLE_EVENT_STATUSES as readonly string[]).includes(event.status)) {
    return BLOCKS.closed;
  }
  if (order) {
    if (ORDER_IN_EXECUTION.has(order.status)) return ORDER_BLOCKS.orderInExecution;
    if (order.annulled === true || ORDER_CLOSED.has(order.status)) return ORDER_BLOCKS.orderClosed;
  }
  return null;
}

// ── Choques conocidos y horario de la empresa ────────────────────────────────────────────────────

const ACTIVE_CONFLICT_STATUSES = new Set<string>([
  ScheduleEventStatus.DRAFT,
  ScheduleEventStatus.SCHEDULED,
  ScheduleEventStatus.RESCHEDULED,
  ScheduleEventStatus.EN_ROUTE,
  ScheduleEventStatus.IN_PROGRESS,
]);

/** Otra visita activa del mismo responsable que se cruza con la franja; las canceladas no cuentan. */
export function findKnownConflict(
  events: readonly WfmScheduleEvent[],
  candidate: { eventId: string; assignedUserId: string; startAt: Date; endAt: Date },
): WfmScheduleEvent | null {
  const start = candidate.startAt.getTime();
  const end = candidate.endAt.getTime();
  return (
    events.find(
      (other) =>
        other.id !== candidate.eventId &&
        other.assignedUserId === candidate.assignedUserId &&
        ACTIVE_CONFLICT_STATUSES.has(other.status) &&
        new Date(other.scheduledStartAt).getTime() < end &&
        new Date(other.scheduledEndAt).getTime() > start,
    ) ?? null
  );
}

export function conflictMessage(
  assigneeName: string,
  slot: { start: string | Date; end: string | Date } | null,
  timeZone: string,
): string {
  return slot
    ? `Choca con otra visita de ${assigneeName}, de ${timeOfDay(slot.start, timeZone)} a ${timeOfDay(slot.end, timeZone)}. Elige otra hora u otro responsable.`
    : `${assigneeName} ya tiene otra visita en ese horario. Elige otra hora u otro responsable.`;
}

/** Una línea por motivo del aviso «Revisa el horario» (§3.19); vacío si la franja cabe. */
export function getScheduleWarnings(
  window: WfmOperatingWindowResult | null,
  slot: { startAt: Date; endAt: Date } | null,
  timeZone: string,
): string[] {
  if (!window || !slot) return [];
  if (window.status === 'CLOSED') {
    if (window.source === 'MISSING_CONFIGURATION') return [];
    return [
      window.source === 'HOLIDAY_BLACKOUT' && window.reason
        ? `Ese día es festivo o de cierre: ${window.reason}.`
        : 'Ese día es festivo o de cierre.',
    ];
  }
  if (!window.startTime || !window.endTime) return [];
  const opens = toMinutes(window.startTime);
  const closes = toMinutes(window.endTime);
  if (opens === null || closes === null) return [];
  const startMin = minutesOfDay(slot.startAt, timeZone);
  const endMin = minutesOfDay(slot.endAt, timeZone);
  // Una franja que cruza la medianoche sale del horario aunque su hora de fin sea «menor».
  const crossesDay = endMin <= startMin;
  return startMin < opens || endMin > closes || crossesDay
    ? [
        `Queda fuera del horario de ${window.source === 'SITE_HOURS' ? 'la sede' : 'la empresa'} (${window.startTime.slice(0, 5)} a ${window.endTime.slice(0, 5)}).`,
      ]
    : [];
}

function toMinutes(value: string): number | null {
  const [hours, minutes] = value.split(':').map(Number);
  return Number.isFinite(hours) && Number.isFinite(minutes)
    ? (hours as number) * 60 + (minutes as number)
    : null;
}

// ── Errores del servidor ─────────────────────────────────────────────────────────────────────────

export type RescheduleErrorFocus = 'time' | 'date' | 'assignee' | 'submit' | 'close' | 'refresh';

export interface RescheduleErrorView {
  kind:
    | 'network'
    | 'forbidden'
    | 'changed'
    | 'gone'
    | 'blocked'
    | 'conflict'
    | 'past'
    | 'installationWindow'
    | 'assigneeNotEligible'
    | 'settings'
    | 'generic';
  message: string;
  /** Dónde cae el foco (§4). */
  focus: RescheduleErrorFocus;
  /** El error se escribe en el campo (no en la alerta del pie). */
  field?: 'date' | 'time' | 'assignee';
  /** Sin salida: el pie queda solo con «Cerrar». */
  terminal?: boolean;
  /** Solo `changed`: la visita vigente. */
  current?: RescheduleVisitChangedDetails;
}

export interface RescheduleErrorContext {
  timeZone: string;
  assigneeName: string;
  nameOfUser: (userId: string) => string;
}

function details<T>(error: ApiError): Partial<T> {
  return error.details !== null && typeof error.details === 'object'
    ? (error.details as Partial<T>)
    : {};
}

function clock(value: string | undefined): string {
  return (value ?? '').slice(0, 5);
}

export function mapRescheduleError(
  error: unknown,
  ctx: RescheduleErrorContext,
): RescheduleErrorView {
  if (!(error instanceof ApiError)) {
    return {
      kind: 'network',
      message:
        'Se perdió la conexión. Revisa tu internet y vuelve a pulsar «Reagendar»: si el cambio ya se había guardado, no se repite.',
      focus: 'submit',
    };
  }
  switch (error.code) {
    case 'SCHEDULE_EVENT_CONFLICT': {
      const slot = details<RescheduleVisitConflictDetails>(error);
      return {
        kind: 'conflict',
        message: conflictMessage(
          ctx.assigneeName,
          slot.scheduledStartAt && slot.scheduledEndAt
            ? { start: slot.scheduledStartAt, end: slot.scheduledEndAt }
            : null,
          ctx.timeZone,
        ),
        focus: 'time',
      };
    }
    case 'SCHEDULE_EVENT_CHANGED': {
      const current = details<RescheduleVisitChangedDetails>(error);
      const hasCurrent = Boolean(
        current.scheduledStartAt && current.scheduledEndAt && current.assignedUserId,
      );
      return {
        kind: 'changed',
        message: hasCurrent
          ? `Otra persona cambió esta visita mientras la revisabas. Ahora está el ${formatRescheduleDay(current.scheduledStartAt as string, ctx.timeZone)} de ${timeOfDay(current.scheduledStartAt as string, ctx.timeZone)} a ${timeOfDay(current.scheduledEndAt as string, ctx.timeZone)} con ${ctx.nameOfUser(current.assignedUserId as string)}.`
          : 'Otra persona cambió esta visita mientras la revisabas.',
        focus: 'refresh',
        ...(hasCurrent ? { current: current as RescheduleVisitChangedDetails } : {}),
      };
    }
    case 'SCHEDULE_EVENT_NOT_RESCHEDULABLE': {
      const { status } = details<RescheduleVisitNotReschedulableDetails>(error);
      const inField =
        status === ScheduleEventStatus.EN_ROUTE || status === ScheduleEventStatus.IN_PROGRESS;
      return {
        kind: 'blocked',
        terminal: true,
        focus: 'close',
        message: inField
          ? 'La visita ya está en ruta o en progreso y no se puede reagendar.'
          : status === ScheduleEventStatus.EXPIRED
            ? 'Esta visita venció sin cierre. Decide qué hacer en Visitas sin realizar.'
            : 'Esta visita ya se cerró y no se puede reagendar.',
      };
    }
    case 'SCHEDULE_START_IN_PAST':
      return {
        kind: 'past',
        message: 'Elige una hora que todavía no haya pasado.',
        focus: 'time',
        field: 'time',
      };
    case 'INSTALLATION_OUTSIDE_WINDOW': {
      const { window } = details<RescheduleVisitOutsideWindowDetails>(error);
      return window
        ? {
            kind: 'installationWindow',
            message: `Las instalaciones se hacen de ${clock(window.startTime)} a ${clock(window.endTime)}. Elige una hora dentro de ese horario.`,
            focus: 'time',
            field: 'time',
          }
        : {
            kind: 'installationWindow',
            message: 'Ese día no se hacen instalaciones. Elige otra fecha.',
            focus: 'date',
            field: 'date',
          };
    }
    case 'SCHEDULE_ASSIGNEE_NOT_ELIGIBLE':
      return {
        kind: 'assigneeNotEligible',
        message: `${ctx.assigneeName} no puede recibir visitas. Elige otro responsable.`,
        focus: 'assignee',
        field: 'assignee',
      };
    case 'TENANT_SETTINGS_UNAVAILABLE':
      return {
        kind: 'settings',
        message:
          'No pudimos leer los ajustes de la empresa. Sin ellos no se puede reagendar. Intenta de nuevo en unos minutos.',
        focus: 'submit',
      };
    case 'EXECUTION_ORDER_IN_EXECUTION':
      return {
        kind: 'blocked',
        terminal: true,
        focus: 'close',
        message:
          'La orden vinculada ya está en curso. Coordina con el responsable antes de cambiar el horario.',
      };
    case 'TERMINAL_EXECUTION_ORDER':
    case 'EXECUTION_ORDER_ANNULLED':
      return {
        kind: 'blocked',
        terminal: true,
        focus: 'close',
        message:
          'La orden vinculada ya se cerró o se anuló, así que la visita no se puede reagendar.',
      };
    default:
      break;
  }
  if (error.status === 403) {
    return {
      kind: 'forbidden',
      terminal: true,
      focus: 'close',
      message: 'Ya no tienes acceso para reagendar visitas. Pídelo a quien administra tu empresa.',
    };
  }
  // Una orden vinculada que no existe también es 404, pero no dice que la visita se canceló.
  if (error.status === 404 && error.code !== 'EXECUTION_ORDER_NOT_FOUND') {
    return {
      kind: 'gone',
      terminal: true,
      focus: 'close',
      message:
        'Esta visita ya no está en la agenda. Otra persona la canceló o la movió a pendientes.',
    };
  }
  return {
    kind: 'generic',
    message: 'No se pudo reagendar la visita. No se cambió nada. Intenta de nuevo.',
    focus: 'submit',
  };
}

// ── Historial del detalle (N7) ───────────────────────────────────────────────────────────────────

/**
 * Líneas de una entrada del historial. Si el registro no guardó el responsable (`null`), solo se
 * muestra el cambio de hora.
 */
export function describeRescheduleEntry(
  entry: RescheduleVisitHistoryItem,
  timeZone: string,
  nameOfUser: (userId: string) => string,
): string[] {
  const lines = [
    `${formatRescheduleDayTime(entry.changedAt, timeZone)} · Reagendada de ${formatRescheduleDayTime(entry.fromStartAt, timeZone)} a ${formatRescheduleDayTime(entry.toStartAt, timeZone)}. Motivo: ${entry.reason}.`,
  ];
  if (
    entry.fromAssignedUserId &&
    entry.toAssignedUserId &&
    entry.fromAssignedUserId !== entry.toAssignedUserId
  ) {
    lines.push(
      `Responsable: ${nameOfUser(entry.fromAssignedUserId)} a ${nameOfUser(entry.toAssignedUserId)}.`,
    );
  }
  return lines;
}
