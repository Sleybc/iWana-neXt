import type { EntityManager } from 'typeorm';
import type { DocumentTypeParty, ErasureBlocker, ErasureCategory } from '@iwana/shared';

/** Documento de una persona; `type` nulo si no se conoce. */
export interface TitularDocument {
  type: DocumentTypeParty | null;
  hmac: string | null;
}

/** Al anonimizar la ficha se pierde su número: ya no hay con qué comparar el de la solicitud. */
export interface TitularPartyDocument extends TitularDocument {
  anonymized: boolean;
}

/**
 * Con ficha, al titular se le busca por el documento de ella. Si la solicitud trae otro número, o la
 * ficha no tiene, ese número puede ser de otra persona.
 */
export function isTitularNumberReconciled(own: TitularDocument, party: TitularDocument): boolean {
  return !own.hmac || own.hmac === party.hmac;
}

export interface PersonalDataErasureTarget {
  requestId: string;
  partyId: string | null;
  /** Otras fichas del mismo titular: entran completas en la misma supresión. */
  additionalPartyIds?: string[];
  requesterDocumentHmac: string | null;
  /** Sin tipo, los expedientes se buscan solo por número. */
  requesterDocumentType?: DocumentTypeParty | null;
  /**
   * Alcance explícito de prospecto (H-EXP B2-R2, D-EXP-2): un único
   * expediente DESCARTADO sin suscriptor ni contrato enlazados. Con él,
   * `resolve()` toma solo ese expediente, lo revalida en la transacción con
   * `FOR UPDATE` y nunca amplía por HMAC. Sin él, el comportamiento es
   * idéntico al histórico (candidatos por HMAC del titular).
   */
  prospectExpedienteId?: string;
}
export interface PersonalDataErasurePlan {
  candidateExpedienteIds: string[];
  blockers: Extract<
    ErasureBlocker,
    | 'UNRECONCILED_TITULAR'
    | 'ACTIVE_USER_ACCOUNT'
    | 'SUPPLIER_PROFILE_LINKED'
    // Quedaron fuera expedientes con el mismo número y otro tipo de documento.
    | 'TITULAR_DOCUMENT_REVIEW'
  >[];
  counts: Record<ErasureCategory, number>;
}
export abstract class IPersonalDataErasurePort {
  /** Documento de la ficha del titular. */
  abstract titularDocument(
    partyId: string,
    ctx: { manager: EntityManager },
  ): Promise<TitularPartyDocument>;
  abstract plan(
    target: PersonalDataErasureTarget,
    ctx: { manager: EntityManager },
  ): Promise<PersonalDataErasurePlan>;
  abstract anonymize(
    input: PersonalDataErasureTarget & { expedienteIds: string[]; actorId: string },
    ctx: { manager: EntityManager },
  ): Promise<{ categories: ErasureCategory[]; changedRows: number }>;
}
