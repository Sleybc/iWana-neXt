import {
  SlaBreachStatus,
  TicketFieldDecision,
  TicketPriority,
  TicketRequesterType,
  TicketStatus,
  TicketType,
} from '@iwana/shared';
import type { AssuranceTicket, InternalUser } from '@/lib/api-client';
import { EXECUTION_ORDER_STATUS_LABELS } from '@/components/operations/operations-labels';
import {
  ASSURANCE_UNAVAILABLE_ASSIGNEE_LABEL,
  getAssuranceAssigneeLabel,
} from './assurance-labels';

/**
 * Modelo de lectura de tickets compartido por la pestaña Soporte, la Vista general y el
 * detalle (spec MOD05 pestaña Soporte §5.1, §5.2; D1, D2).
 */

const TERMINAL_STATUSES = new Set<TicketStatus>([TicketStatus.CLOSED, TicketStatus.CANCELLED]);

/** Cerrado o cancelado: el detalle deja de ofrecer acciones. */
export function isTerminalTicket(ticket: Pick<AssuranceTicket, 'status'>): boolean {
  return TERMINAL_STATUSES.has(ticket.status);
}

/** Nombre del cliente precargado cuando el detalle oculta el del titular (privacidad). */
export const FOLLOW_UP_UNNAMED_SUBSCRIBER_LABEL = 'Cliente del ticket anterior';

/**
 * Cliente con el que se precarga el ticket nuevo que continúa uno cerrado (spec 2026-11-20 ticket
 * cerrado §2). Solo si el solicitante es un suscriptor; si no, la creación abre sin cliente.
 */
export function getFollowUpSubscriber(
  ticket: Pick<
    AssuranceTicket,
    'requesterType' | 'requesterRefId' | 'requester' | 'requesterDisplayName'
  >,
): { id: string; label: string } | null {
  if (ticket.requesterType !== TicketRequesterType.SUBSCRIBER || !ticket.requesterRefId)
    return null;
  const label =
    ticket.requester?.displayName?.trim() ||
    ticket.requesterDisplayName?.trim() ||
    FOLLOW_UP_UNNAMED_SUBSCRIBER_LABEL;
  return { id: ticket.requesterRefId, label };
}

/** Cuenta como abierto en listas y conteos: ni resuelto, ni cerrado, ni cancelado (D1). */
export function needsAttention(ticket: Pick<AssuranceTicket, 'status'>): boolean {
  return ticket.status !== TicketStatus.RESOLVED && !isTerminalTicket(ticket);
}

type DeadlineFields = Pick<
  AssuranceTicket,
  'status' | 'slaFirstResponseAt' | 'slaResolveByAt' | 'firstRespondedAt'
>;

/**
 * Plazo pendiente más próximo (ms) o `null` si no hay ninguno. El de solución se decide por estado:
 * un caso reabierto conserva `resolvedAt` de la resolución anterior (HLD-MOD02 v3.0 §8.4).
 */
export function getTicketDeadline(ticket: DeadlineFields): number | null {
  const deadlines = [
    ticket.firstRespondedAt ? null : ticket.slaFirstResponseAt,
    needsAttention(ticket) ? ticket.slaResolveByAt : null,
  ]
    .filter((value): value is string => Boolean(value))
    .map((value) => Date.parse(value))
    .filter(Number.isFinite);
  return deadlines.length ? Math.min(...deadlines) : null;
}

export type TicketDeadlineState = 'overdue' | 'at_risk' | 'ok';

/** Vencido o en riesgo solo informa en tickets que requieren atención. */
export function getTicketDeadlineState(
  ticket: Pick<AssuranceTicket, 'status' | 'slaBreachStatus'>,
): TicketDeadlineState {
  if (!needsAttention(ticket)) return 'ok';
  switch (ticket.slaBreachStatus) {
    case SlaBreachStatus.RESOLUTION_BREACHED:
    case SlaBreachStatus.FIRST_RESPONSE_BREACHED:
      return 'overdue';
    case SlaBreachStatus.AT_RISK:
      return 'at_risk';
    default:
      return 'ok';
  }
}

const DEADLINE_RANK: Record<TicketDeadlineState, number> = { overdue: 0, at_risk: 1, ok: 2 };

const PRIORITY_RANK: Record<TicketPriority, number> = {
  [TicketPriority.CRITICAL]: 0,
  [TicketPriority.URGENT]: 1,
  [TicketPriority.HIGH]: 2,
  [TicketPriority.NORMAL]: 3,
  [TicketPriority.LOW]: 4,
};

function timeOf(value: string | null | undefined): number {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

function closedMoment(ticket: AssuranceTicket): number {
  return timeOf(ticket.closedAt ?? ticket.resolvedAt ?? ticket.updatedAt);
}

/**
 * Abiertos primero: vencido > en riesgo → prioridad → plazo más próximo (sin plazo al
 * final) → más antiguo. Luego resueltos y cerrados, el más reciente primero.
 */
export function compareTickets(left: AssuranceTicket, right: AssuranceTicket): number {
  const leftOpen = needsAttention(left);
  const rightOpen = needsAttention(right);
  if (leftOpen !== rightOpen) return leftOpen ? -1 : 1;
  if (!leftOpen) return closedMoment(right) - closedMoment(left);

  const byDeadlineState =
    DEADLINE_RANK[getTicketDeadlineState(left)] - DEADLINE_RANK[getTicketDeadlineState(right)];
  if (byDeadlineState !== 0) return byDeadlineState;

  const byPriority = (PRIORITY_RANK[left.priority] ?? 5) - (PRIORITY_RANK[right.priority] ?? 5);
  if (byPriority !== 0) return byPriority;

  const leftDeadline = getTicketDeadline(left) ?? Number.POSITIVE_INFINITY;
  const rightDeadline = getTicketDeadline(right) ?? Number.POSITIVE_INFINITY;
  if (leftDeadline !== rightDeadline) return leftDeadline < rightDeadline ? -1 : 1;

  return timeOf(left.createdAt) - timeOf(right.createdAt);
}

/** Indicador de trabajo de campo de la fila (spec §4): paso 2 si el listado lo trae; si no, paso 1. */
export interface TicketFieldWork {
  kind: 'visit' | 'order';
  label: string;
}

const dayFormatter = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short' });
const timeFormatter = new Intl.DateTimeFormat('es-CO', {
  hour: 'numeric',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** «18 nov» (sin el «de» que pone es-CO). */
function formatShortDay(date: Date): string {
  const parts = dayFormatter.formatToParts(date);
  const day = parts.find((part) => part.type === 'day')?.value ?? '';
  const month = (parts.find((part) => part.type === 'month')?.value ?? '').replace('.', '');
  return `${day} ${month}`.trim();
}

function isDatedVisit(visit: NonNullable<AssuranceTicket['activeVisit']>): boolean {
  const dated = visit.status === 'SCHEDULED' || visit.status === 'IN_EXECUTION';
  return dated && visit.windowKind === 'SCHEDULED' && Boolean(visit.windowStartAt);
}

/** «Visita 18 nov, 8:00–12:00»; solo con ventana agendada, si no «Visita por agendar». */
function formatVisitLabel(visit: NonNullable<AssuranceTicket['activeVisit']>): string {
  if (visit.status === 'REQUIRES_RESCHEDULE') return 'Visita por reagendar';
  if (!isDatedVisit(visit) || !visit.windowStartAt) return 'Visita por agendar';
  const start = new Date(visit.windowStartAt);
  const end = visit.windowEndAt ? new Date(visit.windowEndAt) : null;
  const range = end
    ? `${timeFormatter.format(start)}–${timeFormatter.format(end)}`
    : timeFormatter.format(start);
  return `Visita ${formatShortDay(start)}, ${range}`;
}

/**
 * Ventana de la visita del detalle (spec MOD10 §3 L): «18 nov, 8:00–12:00»; si es la ventana
 * pedida y no la agendada, «(solicitada)». Sin fecha, `null`.
 */
export function formatTicketVisitWindow(
  visit: NonNullable<AssuranceTicket['activeVisit']>,
): string | null {
  if (!visit.windowStartAt) return null;
  const start = new Date(visit.windowStartAt);
  if (Number.isNaN(start.getTime())) return null;
  const end = visit.windowEndAt ? new Date(visit.windowEndAt) : null;
  const range =
    end && !Number.isNaN(end.getTime())
      ? `${timeFormatter.format(start)}–${timeFormatter.format(end)}`
      : timeFormatter.format(start);
  const label = `${formatShortDay(start)}, ${range}`;
  return visit.windowKind === 'REQUESTED' ? `${label} (solicitada)` : label;
}

export function getTicketFieldWork(
  ticket: Pick<AssuranceTicket, 'status' | 'fieldDecision' | 'workOrderId'> &
    Partial<Pick<AssuranceTicket, 'activeVisit' | 'executionOrder'>>,
): TicketFieldWork | null {
  // CA-16: una visita con fecha agendada se muestra con su fecha; la orden solo acompaña su número.
  if (ticket.activeVisit && isDatedVisit(ticket.activeVisit)) {
    const label = formatVisitLabel(ticket.activeVisit);
    return {
      kind: 'visit',
      label: ticket.executionOrder ? `${label} · ${ticket.executionOrder.number}` : label,
    };
  }
  if (ticket.executionOrder) {
    const status = EXECUTION_ORDER_STATUS_LABELS[ticket.executionOrder.status];
    return {
      kind: 'order',
      label: status
        ? `Orden ${ticket.executionOrder.number} · ${status}`
        : `Orden ${ticket.executionOrder.number}`,
    };
  }
  if (ticket.activeVisit) return { kind: 'visit', label: formatVisitLabel(ticket.activeVisit) };
  if (ticket.workOrderId) return { kind: 'order', label: 'Orden de trabajo vinculada' };
  if (
    ticket.status === TicketStatus.FIELD_SERVICE_REQUESTED ||
    ticket.fieldDecision === TicketFieldDecision.FIELD_SERVICE_REQUIRED
  ) {
    return { kind: 'visit', label: 'Visita solicitada' };
  }
  return null;
}

/**
 * Responsable de la fila (CA-4, CA-15). Con `assignedUserDisplayName` en la respuesta manda el API
 * (nulo con responsable = desactivado o inexistente); sin el campo, la lista de usuarios.
 */
export function getTicketAssigneeLabel(
  ticket: Pick<AssuranceTicket, 'assignedUserId'> &
    Partial<Pick<AssuranceTicket, 'assignedUserDisplayName'>>,
  user: InternalUser | null | undefined,
): string {
  if (ticket.assignedUserDisplayName !== undefined && ticket.assignedUserId) {
    return ticket.assignedUserDisplayName ?? ASSURANCE_UNAVAILABLE_ASSIGNEE_LABEL;
  }
  return getAssuranceAssigneeLabel(ticket.assignedUserId, user);
}

/**
 * Línea de relato de la lista (spec 2026-11-20 §3 D y F): la descripción y, si está vacía, el
 * extracto del primer comentario visible para quien consulta. Es texto escrito por usuarios: se
 * pinta como nodo de texto de React, nunca como HTML ni markdown.
 */
export function getTicketStory(ticket: {
  description?: string | null | undefined;
  firstCommentExcerpt?: string | null | undefined;
}): string | null {
  return ticket.description?.trim() || ticket.firstCommentExcerpt?.trim() || null;
}

/** «1 comentario» / «N comentarios». */
export function formatTicketCommentCount(count: number): string {
  return count === 1 ? '1 comentario' : `${count} comentarios`;
}

/**
 * Aviso al radicar una PQR (spec MOD10 2026-11-29 §3.1.7): el CUN se entrega al usuario en ese
 * momento. Sin código de operador queda pendiente y el aviso es de advertencia. Null si no es PQR.
 */
export function getPqrCreatedNotice(
  ticket: Pick<AssuranceTicket, 'type' | 'pqrCun'>,
): { tone: 'success' | 'warning'; message: string } | null {
  if (ticket.type !== TicketType.PQR) return null;
  return ticket.pqrCun
    ? { tone: 'success', message: `PQR radicada con CUN ${ticket.pqrCun}` }
    : {
        tone: 'warning',
        message:
          'PQR radicada. El CUN está pendiente porque falta el código de operador; avisa al administrador.',
      };
}

/** Acción del aviso de PQR cuando la visita quedó solicitada: se agenda después de ver el CUN. */
export const PQR_CONTINUE_TO_SCHEDULE_LABEL = 'Continuar a agendar';

/** La PQR existe pero la visita no: el formulario no se reabre para no radicar otra. */
export const PQR_VISIT_REQUEST_FAILED_MESSAGE =
  'No se pudo solicitar la visita: pídela desde el ticket en unos minutos.';

/** Mensaje final del aviso de PQR; si la visita falló, lo dice sin reabrir el formulario. */
export function formatPqrCreatedMessage(
  notice: { message: string },
  { visitFailed }: { visitFailed: boolean },
): string {
  if (!visitFailed) return notice.message;
  const sentence = notice.message.endsWith('.') ? notice.message : `${notice.message}.`;
  return `${sentence} ${PQR_VISIT_REQUEST_FAILED_MESSAGE}`;
}

/** Mínimo de la justificación de la fecha de presentación de una PQR, igual que la API. */
export const PQR_RECEIVED_AT_REASON_MIN_LENGTH = 5;

/** Bogotá no tiene horario de verano: UTC-5 todo el año (anexo SIC 4.1.2.3, hora legal). */
const BOGOTA_OFFSET_MS = 5 * 60 * 60 * 1000;

/** Valor de un `datetime-local` (`AAAA-MM-DDTHH:mm`) con la hora de Bogotá del instante dado. */
export function toBogotaDateTimeInputValue(date: Date): string {
  return new Date(date.getTime() - BOGOTA_OFFSET_MS).toISOString().slice(0, 16);
}

/** Hora de Bogotá de un `datetime-local` en ISO con offset, como la espera la API. */
export function bogotaDateTimeInputToIso(value: string): string {
  return `${value}:00-05:00`;
}

const pqrDateTimeFormatter = new Intl.DateTimeFormat('es-CO', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'America/Bogota',
});

/** Fecha de presentación y vencimiento de una PQR, siempre en hora de Bogotá (spec §3.2.3). */
export function formatPqrDateTime(value: string | Date): string {
  return pqrDateTimeFormatter.format(new Date(value));
}
