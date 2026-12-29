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
    // Quedaron fuera expedientes o suscriptores sin ficha con el mismo número y otro tipo,
    // o suscriptores sin ficha que no se sabe si son suyos.
    | 'TITULAR_DOCUMENT_REVIEW'
  >[];
  counts: Record<ErasureCategory, number>;
}
export abstract class IPersonalDataErasurePort {
  /**
   * Toma hasta el commit al titular para bloquear sus datos, en el orden de `lockScope`: sus
   * suscriptores, también los que sin ficha son suyos, y después sus fichas.
   */
  abstract lockTitular(
    partyId: string,
    document: TitularDocument,
    ctx: { manager: EntityManager },
  ): Promise<void>;
  /**
   * Toma todo el alcance antes de decidir, en el orden de altas y conversiones: suscriptores,
   * expedientes (del documento, enlazados o indicados) y fichas, cada grupo por id. Lanza
   * `PRIVACY_ERASURE_CANDIDATES_CHANGED` si durante la espera apareció un suscriptor o expediente.
   */
  abstract lockScope(
    target: PersonalDataErasureTarget & { expedienteIds?: string[] },
    ctx: { manager: EntityManager },
  ): Promise<void>;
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
