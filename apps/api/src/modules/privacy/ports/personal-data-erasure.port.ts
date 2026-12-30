import type { EntityManager } from 'typeorm';
import { DocumentTypeParty, type ErasureBlocker, type ErasureCategory } from '@iwana/shared';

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

/** Un número de documento como puede estar guardado en otra fila. */
export interface ProspectDocument {
  type: DocumentTypeParty | null;
  hmacs: string[];
  /** Con el dígito de verificación de un NIT calculado o quitado. */
  doubtful: string[];
}

export interface UnlinkedSubscriber {
  id: string;
  expedienteId: string | null;
  /** Falso si no se sabe si es la misma persona. */
  proven: boolean;
}

/** Suscriptor que tiene, o puede tener, el número de un prospecto. */
export interface ProspectSubscriber extends UnlinkedSubscriber {
  /** Su ficha puede tener otro número: al suscriptor se le puede cambiar el documento aparte. */
  partyId: string | null;
  /** Huella de su número tal como se escribió. */
  hmac: string | null;
  /** Solo se le parece porque su número no se puede leer. */
  unreadable: boolean;
}

export interface ProspectIdentity {
  expedienteId: string;
  /** Vacío si el prospecto no dejó ningún número. */
  documents: ProspectDocument[];
  /** Tiene un número que no se puede leer. */
  unreadable: boolean;
  subscribers: ProspectSubscriber[];
  /** Otras oportunidades con alguno de sus números. */
  otherExpedienteIds: string[];
  /** Otras con un número que no se puede leer: no se sabe si son de la misma persona. */
  illegibleExpedienteIds?: string[];
}

/** Su número puede llevar pegado el dígito de verificación; sin tipo, no se sabe. */
const WITH_DIGIT = [DocumentTypeParty.NIT, DocumentTypeParty.RUT, null];

/**
 * ¿Es del prospecto una fila con ese número? Null si es otro número. No lo prueban otro tipo de
 * documento o ninguno, ni un dígito de verificación de diferencia.
 */
export function matchProspectDocument(
  documents: ProspectDocument[],
  other: { type: DocumentTypeParty | null; hmacs: string[] },
): { proven: boolean; document: TitularDocument } | null {
  let doubt: TitularDocument | null = null;
  for (const { type, hmacs, doubtful } of documents) {
    const hmac = other.hmacs.find((item) => hmacs.includes(item));
    if (hmac && type && type === other.type) return { proven: true, document: { type, hmac } };
    const mayHaveDigit = WITH_DIGIT.includes(type) || WITH_DIGIT.includes(other.type);
    const possible = hmac ?? (mayHaveDigit && other.hmacs.find((item) => doubtful.includes(item)));
    if (possible) doubt ??= { type, hmac: possible };
  }
  return doubt && { proven: false, document: doubt };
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
  /** Con qué se reconoce a cada prospecto en las fichas y los suscriptores; omite a los anonimizados. */
  abstract prospectIdentities(
    expedienteIds: string[],
    ctx: { manager: EntityManager },
  ): Promise<ProspectIdentity[]>;
  /**
   * Toma hasta el commit al prospecto, sus otras oportunidades y lo que haya con su número, en el orden de `lockScope`, y
   * reserva sus documentos frente a un alta. Nunca espera: falso, y sin tomar nada, si otra sesión
   * tiene algo. Así un lote acumula los de muchas personas sin cruzarse con quien espera por él.
   */
  abstract tryLockProspect(
    scope: {
      expedienteIds: string[];
      partyIds: string[];
      subscriberIds: string[];
      documents: TitularDocument[];
    },
    ctx: { manager: EntityManager },
  ): Promise<boolean>;
  /** Documento de la ficha del titular. */
  abstract titularDocument(
    partyId: string,
    ctx: { manager: EntityManager },
  ): Promise<TitularPartyDocument>;
  abstract plan(
    target: PersonalDataErasureTarget,
    ctx: { manager: EntityManager },
  ): Promise<PersonalDataErasurePlan>;
  /**
   * No borra archivos: devuelve sus claves. Quien llama las pasa a `removeFiles` como último acto
   * antes del commit, después de sus escrituras y de la constancia.
   */
  abstract anonymize(
    input: PersonalDataErasureTarget & { expedienteIds: string[]; actorId: string },
    ctx: { manager: EntityManager },
  ): Promise<{ categories: ErasureCategory[]; changedRows: number; fileKeys: string[] }>;
  /** Borra del almacenamiento. No se deshace: dentro de la transacción, para revertir si falla. */
  abstract removeFiles(fileKeys: string[]): Promise<void>;
}
