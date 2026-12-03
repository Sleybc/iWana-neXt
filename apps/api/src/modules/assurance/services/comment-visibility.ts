import { AccessPermissionKey, TicketTimelineEventType } from '@iwana/shared';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';

/**
 * Regla única de visibilidad de comentarios internos: la usan el detalle de comentarios, los
 * adjuntos y el resumen del listado (spec MOD05 Soporte vista dividida §3 F, CA-9 y CA-10). La da
 * el permiso `assurance.tickets.internal_comments.read` (ADR-120 ola 4), no el rol.
 */
export function canSeeInternal(permissions: ReadonlySet<string>): boolean {
  return permissions.has(AccessPermissionKey.ASSURANCE_TICKETS_INTERNAL_COMMENTS_READ);
}

/**
 * Quita `payload.note` de los eventos de historial para quien no gestiona los tickets
 * (`assurance.tickets.manage`; decisión del usuario 2026-11-20: «solo gestión»), salvo el
 * responsable de ESE evento (`payload.assignedUserId === actor.sub`): la nota va dirigida a él
 * (spec MOD10 asignación visible D5). Se decide por evento: un responsable anterior no ve las notas
 * de asignaciones posteriores a otra persona.
 */
const ASSIGNMENT_EVENT_TYPES: readonly string[] = [
  TicketTimelineEventType.ASSIGNED,
  TicketTimelineEventType.REASSIGNED,
];

export function redactAssignmentNotes<
  T extends { eventType: string; payload: Record<string, unknown> | null },
>(events: T[], actor: Pick<JwtPayload, 'sub'>, permissions: ReadonlySet<string>): T[] {
  if (permissions.has(AccessPermissionKey.ASSURANCE_TICKETS_MANAGE)) return events;
  return events.map((event) => {
    if (!ASSIGNMENT_EVENT_TYPES.includes(event.eventType)) return event;
    if (!event.payload || !('note' in event.payload)) return event;
    if (actor.sub && event.payload.assignedUserId === actor.sub) return event;
    const { note: _note, ...payload } = event.payload;
    return { ...event, payload };
  });
}
