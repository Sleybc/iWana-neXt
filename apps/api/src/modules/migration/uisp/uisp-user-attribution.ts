import type { MigrationEntity } from '@iwana/shared';
import type { ImportedTicketComment, ImportedTicketEvent } from '../ports/migration-import.ports';
import {
  firstCommentActivityUserId,
  jobLinkEntries,
  ticketCommentEntries,
  ticketHistoryEntries,
} from './uisp-promotion-mapping';
import { uispUserNumber as stagedUserNumber } from './uisp-staged-user-refs';

/**
 * Atribución de tickets, comentarios y pagos importados al personal de iWana por la
 * equivalencia `USUARIO` (ADR-110 D15; spec «usuarios» §2.6). Pura: `resolve` traduce el
 * número de UISP al usuario vigente de iWana o devuelve `null` (sin equivalencia o usuario
 * borrado), y en ese caso el puerto deja la fila a nombre de quien importa.
 */
type Raw = Record<string, unknown> | null | undefined;
export type UispUserResolver = (uispUserId: string) => string | null;

/**
 * Número de usuario de UISP canónico (texto, como `external_value` de la equivalencia) o
 * `null`. Misma regla que las filas de revisión (entero positivo que cabe en `integer`).
 */
export function uispUserNumber(value: unknown): string | null {
  const number = stagedUserNumber(value);
  return number === null ? null : String(number);
}

export interface TicketAttribution {
  assignedUserId: string | null;
  /** Autor de la primera actividad de comentario (orden de UISP, aunque esté vacía) si tiene equivalencia. */
  createdByUserId: string | null;
  comments: Array<ImportedTicketComment & { authorUserId: string | null }>;
  /** Cambios de estado y reasignaciones con actor y asignados resueltos (spec ola B §3.1). */
  history: ImportedTicketEvent[];
}

/**
 * Asignado (`assignedUserId`), autor de cada comentario (`activity[].userId`) y creador del
 * ticket. El creador es el autor de la **primera actividad de comentario** (la que abre el
 * ticket, aunque venga vacía y no se importe): si es del cliente o no tiene equivalencia, el
 * ticket queda a nombre de quien importa (no se toma el autor de un comentario posterior, que
 * no abrió el ticket).
 */
export function ticketAttribution(
  raw: Raw,
  resolve: UispUserResolver,
  /** Actividad leída por API (`derived.apiActivity`, ola D); se une a la del ZIP. */
  apiActivity?: unknown,
): TicketAttribution {
  const lookup = (value: unknown) => {
    const number = uispUserNumber(value);
    return number === null ? null : resolve(number);
  };
  const comments = ticketCommentEntries(raw).map(({ comment, userId }) => ({
    ...comment,
    // El comentario del cliente (D-B1) nunca lleva usuario, aunque haya equivalencia.
    authorUserId: comment.authorKind === 'CUSTOMER' ? null : lookup(userId),
  }));
  const history = ticketHistoryEntries(raw, apiActivity).map((entry): ImportedTicketEvent => {
    const base = {
      type: entry.type,
      occurredAt: entry.occurredAt,
      actorUserId: lookup(entry.userId),
    };
    if (entry.kind === 'STATUS') return { ...base, payload: { from: entry.from, to: entry.to } };
    return {
      ...base,
      payload:
        entry.type === 'ASSIGNED'
          ? { assignedUserId: lookup(entry.assignee) }
          : {
              previousAssignedUserId: lookup(entry.previousAssignee),
              assignedUserId: lookup(entry.assignee),
            },
    };
  });
  return {
    assignedUserId: lookup(raw?.['assignedUserId']),
    createdByUserId: lookup(firstCommentActivityUserId(raw)),
    comments,
    history,
  };
}

export function paymentAttribution(
  raw: Raw,
  resolve: UispUserResolver,
): { createdBy: string | null } {
  const number = uispUserNumber(raw?.['userId']);
  return { createdBy: number === null ? null : resolve(number) };
}

export interface TaskAttribution {
  /** Técnico con equivalencia vigente, o `null` (la orden queda a nombre de quien promueve). */
  assignedUserId: string | null;
  /** Fecha y autor del `assignment_job` de esta tarea en el ticket; `null` si no existe. */
  link: { occurredAt: string; actorUserId: string | null } | null;
}

/**
 * Atribución de una tarea (ola D): el técnico (`derived.assignedUserId`) y, si la actividad del
 * ticket (ZIP y API) trae el `assignment_job` de esa tarea, su fecha y autor.
 */
export function taskAttribution(
  derived: Raw,
  ticketPayload: { raw?: Raw; derived?: Record<string, unknown> | null } | null | undefined,
  resolve: UispUserResolver,
): TaskAttribution {
  const lookup = (value: unknown) => {
    const number = uispUserNumber(value);
    return number === null ? null : resolve(number);
  };
  const jobId = String(derived?.['jobId'] ?? '');
  const entry = jobLinkEntries(ticketPayload).find((candidate) => candidate.jobId === jobId);
  return {
    assignedUserId: lookup(derived?.['assignedUserId']),
    link: entry ? { occurredAt: entry.occurredAt, actorUserId: lookup(entry.userId) } : null,
  };
}

/** Números de UISP de un registro que atribuyen algo al importarlo (sin repetir). */
export function referencedUserNumbers(
  entity: MigrationEntity,
  raw: Raw,
  apiActivity?: unknown,
): string[] {
  const numbers = new Set<string>();
  const add = (value: unknown) => {
    const number = uispUserNumber(value);
    if (number !== null) numbers.add(number);
  };
  if (entity === 'TICKET') {
    add(raw?.['assignedUserId']);
    for (const entry of ticketCommentEntries(raw)) add(entry.userId);
    // El comentario vacío que abre el ticket no se importa, pero atribuye su creador.
    add(firstCommentActivityUserId(raw));
    for (const entry of ticketHistoryEntries(raw, apiActivity)) {
      add(entry.userId);
      if (entry.kind === 'ASSIGNMENT') {
        add(entry.assignee);
        add(entry.previousAssignee);
      }
    }
    // Autor de «tarea añadida» (`WORK_ORDER_LINKED`, ola D).
    for (const link of jobLinkEntries({ raw, derived: { apiActivity } })) add(link.userId);
  } else if (entity === 'TAREA') {
    add(raw?.['assignedUserId']);
  } else if (entity === 'PAGO') {
    add(raw?.['userId']);
  }
  return [...numbers];
}
