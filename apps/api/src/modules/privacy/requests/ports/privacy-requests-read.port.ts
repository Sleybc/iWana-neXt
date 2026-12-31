import type { DocumentTypeParty, RequestStatus, RequestSummary } from '@iwana/shared';
import type { EntityManager } from 'typeorm';

/** Supresión pedida por el propio titular (no por un representante), aún sin minimizar. */
export interface TitularSuppressionRequest {
  id: string;
  partyId: string | null;
  documentHmac: string;
  documentType: DocumentTypeParty;
  /** `erased_at` fijado: la supresión se cumplió al resolverla. */
  erased: boolean;
  /** Negada por deber de conservación: la cumple después el vencimiento, sin fijar `erased_at`. */
  deniedForRetention: boolean;
}

export abstract class IPrivacyRequestsReadPort {
  /**
   * Supresiones de titular cuya huella de documento está entre `documentHmacs`. Con `lock`
   * (quien va a crear o completar al titular) espera a la resolución en curso y la frena hasta el
   * commit del llamador.
   */
  abstract titularSuppressionRequests(
    documentHmacs: string[],
    ctx: { manager: EntityManager; lock?: boolean },
  ): Promise<TitularSuppressionRequest[]>;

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
