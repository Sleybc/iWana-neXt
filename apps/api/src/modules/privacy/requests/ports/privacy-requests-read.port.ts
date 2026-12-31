import type { RequestStatus, RequestSummary } from '@iwana/shared';
import type { EntityManager } from 'typeorm';

export abstract class IPrivacyRequestsReadPort {
  abstract listForParty(partyId: string): Promise<RequestSummary[]>;
  /** De esas fichas, las que tienen alguna solicitud fuera de `statuses`, en la transacción del llamante. */
  abstract partyIdsWithRequestNotIn(
    partyIds: string[],
    statuses: RequestStatus[],
    ctx: { manager: EntityManager },
  ): Promise<string[]>;
  abstract dueCounts(today: string): Promise<{
    overdue: number;
    dueSoon: number;
    overdueTasks: number;
    /** Supresiones negadas por contrato que esperan la decisión de una persona. */
    pendingReviews: number;
  }>;
}
