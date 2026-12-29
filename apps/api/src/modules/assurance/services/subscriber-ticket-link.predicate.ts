import { TicketRequesterType, TicketSubjectType } from '@iwana/shared';
import { Brackets } from 'typeorm';
import { canonicalTitularId } from '../../crm/ports/canonical-titular-id';
import { ticketReferenceMatches } from '../privacy/ticket-scope';

const matches = (column: 'requester_ref_id' | 'subject_ref_id', parameter: string) =>
  ticketReferenceMatches(column, `:${parameter}::text[]`, 'st.');
const canonical = (ids: readonly string[]) => ids.map((id) => canonicalTitularId(id) ?? id);

/**
 * Regla única de vínculo ticket → suscriptor (alias `st` de `support_tickets`): solicitante
 * suscriptor, asunto suscriptor, asunto un contrato suyo o asunto el expediente del que nació
 * (el ticket de instalación automático se ata al expediente, no al suscriptor). La usan el listado de tickets por
 * suscriptor y el puerto `AssuranceSubscriberTicketsReadPort` (franja de visitas, H13).
 */
export function subscriberTicketLinkPredicate(
  subscriberId: string,
  subscriberContractIds: readonly string[],
  subscriberExpedienteId: string | null,
): Brackets {
  const subscriberIds = canonical([subscriberId]);
  return new Brackets((subscriberQuery) => {
    subscriberQuery
      .where(
        `(st.requester_type = :subscriberRequesterType AND ${matches('requester_ref_id', 'subscriberIds')})`,
        { subscriberRequesterType: TicketRequesterType.SUBSCRIBER, subscriberIds },
      )
      .orWhere(
        `(st.subject_type = :subscriberSubjectType AND ${matches('subject_ref_id', 'subscriberIds')})`,
        { subscriberSubjectType: TicketSubjectType.SUBSCRIBER, subscriberIds },
      );
    if (subscriberContractIds.length > 0) {
      subscriberQuery.orWhere(
        `(st.subject_type = :contractSubjectType AND ${matches('subject_ref_id', 'subscriberContractIds')})`,
        {
          contractSubjectType: TicketSubjectType.CONTRACT,
          subscriberContractIds: canonical(subscriberContractIds),
        },
      );
    }
    if (subscriberExpedienteId) {
      subscriberQuery.orWhere(
        `(st.subject_type = :expedienteSubjectType AND ${matches('subject_ref_id', 'subscriberExpedienteIds')})`,
        {
          expedienteSubjectType: TicketSubjectType.EXPEDIENTE,
          subscriberExpedienteIds: canonical([subscriberExpedienteId]),
        },
      );
    }
  });
}
