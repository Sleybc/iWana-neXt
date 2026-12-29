import { canonicalTitularId } from '../../crm/ports/canonical-titular-id';
import type { TitularWriteReference } from '../../crm/ports/titular-write-reference';

export function ticketTitularReferences(ticket: {
  requesterType: string;
  requesterRefId?: string | null | undefined;
  subjectType?: string | null | undefined;
  subjectRefId?: string | null | undefined;
}): TitularWriteReference[] {
  const refs: TitularWriteReference[] = [];
  if (ticket.requesterType === 'SUBSCRIBER' && ticket.requesterRefId)
    refs.push({ type: 'SUBSCRIBER', id: ticket.requesterRefId });
  if (
    ticket.subjectRefId &&
    (ticket.subjectType === 'SUBSCRIBER' ||
      ticket.subjectType === 'CONTRACT' ||
      ticket.subjectType === 'EXPEDIENTE')
  )
    refs.push({ type: ticket.subjectType, id: ticket.subjectRefId });
  return refs;
}

/** Referencias de un ticket tal como se guardan: el id de un titular, siempre en la misma forma. */
export function storedTicketReferences(ticket: Parameters<typeof ticketTitularReferences>[0]) {
  const stored = (isTitular: boolean, refId: string | null | undefined): string | null =>
    (isTitular && refId && canonicalTitularId(refId)) || (refId ?? null);
  return {
    requesterRefId: stored(ticket.requesterType === 'SUBSCRIBER', ticket.requesterRefId),
    subjectRefId: stored(
      ['SUBSCRIBER', 'CONTRACT', 'EXPEDIENTE'].includes(ticket.subjectType ?? ''),
      ticket.subjectRefId,
    ),
  };
}
