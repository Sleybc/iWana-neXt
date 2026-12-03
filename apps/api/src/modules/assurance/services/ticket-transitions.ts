import { ConflictException, ForbiddenException } from '@nestjs/common';
import {
  AccessPermissionKey,
  TicketStatus,
  TicketType,
  type TicketAllowedTransition,
} from '@iwana/shared';
import type { ReadAccessScope } from '../../access-control/decorators/read-scope-permissions.decorator';

/** Destinos que admite el servidor desde cada estado (H8). */
export const VALID_TRANSITIONS: Readonly<Record<TicketStatus, readonly TicketStatus[]>> = {
  [TicketStatus.OPEN]: [TicketStatus.ASSIGNED, TicketStatus.IN_PROGRESS, TicketStatus.CANCELLED],
  [TicketStatus.ASSIGNED]: [
    TicketStatus.IN_PROGRESS,
    TicketStatus.PENDING_CUSTOMER,
    TicketStatus.PENDING_INTERNAL,
    TicketStatus.CANCELLED,
  ],
  [TicketStatus.IN_PROGRESS]: [
    TicketStatus.PENDING_CUSTOMER,
    TicketStatus.PENDING_INTERNAL,
    TicketStatus.FIELD_SERVICE_REQUESTED,
    TicketStatus.RESOLVED,
    TicketStatus.CANCELLED,
  ],
  [TicketStatus.PENDING_CUSTOMER]: [
    TicketStatus.IN_PROGRESS,
    TicketStatus.RESOLVED,
    TicketStatus.CANCELLED,
  ],
  [TicketStatus.PENDING_INTERNAL]: [
    TicketStatus.IN_PROGRESS,
    TicketStatus.FIELD_SERVICE_REQUESTED,
    TicketStatus.CANCELLED,
  ],
  [TicketStatus.FIELD_SERVICE_REQUESTED]: [
    TicketStatus.IN_PROGRESS,
    TicketStatus.RESOLVED,
    TicketStatus.CANCELLED,
  ],
  [TicketStatus.RESOLVED]: [TicketStatus.CLOSED, TicketStatus.IN_PROGRESS],
  [TicketStatus.CLOSED]: [],
  [TicketStatus.CANCELLED]: [],
};

/**
 * Con alcance «asignados» (permiso `read_assigned` o `manage_assigned` sin su par «todos») solo se
 * opera el ticket propio (ADR-120 ola 4, D-2); fuera de él, 403. El alcance sale de los permisos
 * del request, nunca del rol.
 */
export function assertTicketScope(
  ticket: { assignedUserId: string | null },
  actor: { sub: string },
  scope: ReadAccessScope,
): void {
  if (scope !== 'ALL' && ticket.assignedUserId !== actor.sub) {
    throw new ForbiddenException('No tienes acceso a este ticket');
  }
}

/**
 * Destinos que el servidor acepta pero no se ofrecen (D-API-1, 2026-11-16): «Visita técnica
 * solicitada» se alcanza con «Solicitar visita», que crea la visita; el cambio directo no.
 */
export const TICKET_TRANSITIONS_NOT_OFFERED: readonly TicketStatus[] = [
  TicketStatus.FIELD_SERVICE_REQUESTED,
];

/**
 * Los destinos que exigen registro PQR completo. RESOLVED no: resolver la PQR completa su
 * registro (spec 2026-11-29-mod10-pqr-resolucion-registro).
 */
const PQR_COMPLETION_TARGETS: readonly TicketStatus[] = [TicketStatus.CLOSED];

/** Regla única de transición: la usan el `PATCH` y la lista de destinos del detalle. */
export function isValidTicketTransition(from: TicketStatus, to: TicketStatus): boolean {
  return (VALID_TRANSITIONS[from] ?? []).includes(to);
}

/** ¿Debe validarse el registro PQR antes de este cambio? */
export function requiresPqrCompletion(type: TicketType, to: TicketStatus): boolean {
  return type === TicketType.PQR && PQR_COMPLETION_TARGETS.includes(to);
}

/** ¿Algún destino ofrecido desde este estado exige comprobar el registro PQR? */
export function needsPqrCompletionCheck(type: TicketType, from: TicketStatus): boolean {
  return (VALID_TRANSITIONS[from] ?? []).some((to) => requiresPqrCompletion(type, to));
}

/**
 * ¿Puede quien consulta cambiar el estado de este ticket? Mismas guardas que el `PATCH` (D-5):
 * `assurance.tickets.manage`, o `manage_assigned` con el ticket asignado a quien consulta.
 */
export function canChangeTicketStatus(
  ticket: { assignedUserId: string | null },
  actor: { sub: string },
  permissions: ReadonlySet<string>,
): boolean {
  if (permissions.has(AccessPermissionKey.ASSURANCE_TICKETS_MANAGE)) return true;
  return (
    permissions.has(AccessPermissionKey.ASSURANCE_TICKETS_MANAGE_ASSIGNED) &&
    ticket.assignedUserId === actor.sub
  );
}

/**
 * Lista de estados destino para quien consulta (spec §5). Nunca nula: vacía en estado
 * terminal o sin permiso. `requiresNote` solo en RESOLVED (`TransitionTicketSchema`).
 */
export function allowedTicketTransitions(
  ticket: { status: TicketStatus; type: TicketType; assignedUserId: string | null },
  actor: { sub: string },
  permissions: ReadonlySet<string>,
  pqrRecordComplete: boolean,
): TicketAllowedTransition[] {
  if (!canChangeTicketStatus(ticket, actor, permissions)) return [];
  return (VALID_TRANSITIONS[ticket.status] ?? [])
    .filter((status) => !TICKET_TRANSITIONS_NOT_OFFERED.includes(status))
    .map((status) => ({
      status,
      requiresNote: status === TicketStatus.RESOLVED,
      blockedReason:
        requiresPqrCompletion(ticket.type, status) && !pqrRecordComplete
          ? ('PQR_RECORD_INCOMPLETE' as const)
          : null,
    }));
}

/** Estados en solo lectura para personas: sin comentarios, adjuntos ni reasignación (spec 2026-11-20). */
export const READ_ONLY_TICKET_STATUSES: readonly TicketStatus[] = [
  TicketStatus.CLOSED,
  TicketStatus.CANCELLED,
];

export const TICKET_CLOSED_READ_ONLY = 'TICKET_CLOSED_READ_ONLY';

/**
 * Rechaza con 409 las escrituras de personas sobre un ticket cerrado o cancelado. Se llama con el
 * ticket leído con bloqueo dentro de la misma transacción de la escritura. Lo que escribe el
 * sistema (aviso de cierre de orden, historial, importación UISP) no pasa por aquí.
 */
export function assertTicketWritable(ticket: { status: TicketStatus }): void {
  if (READ_ONLY_TICKET_STATUSES.includes(ticket.status)) {
    throw new ConflictException({
      code: TICKET_CLOSED_READ_ONLY,
      message: 'Este ticket está cerrado. Si el caso continúa, crea uno nuevo.',
    });
  }
}
