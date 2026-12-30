import type { DocumentTypeParty } from '@iwana/shared';
import type { EntityManager } from 'typeorm';

export interface TitularPartyMatch {
  id: string;
  state: 'CURRENT' | 'DELETED' | 'MERGED';
  /** false: el tipo de documento es otro o no se indicó; puede ser otra persona. */
  sameType: boolean;
}

export interface PartyNumber {
  id: string;
  type: DocumentTypeParty;
  /** Nulo si la ficha tiene un número que no se puede leer: puede ser de cualquiera. */
  hmac: string | null;
}

/** Puerto de Privacy para localizar la ficha del titular en Parties. */
export abstract class ITitularPartyReadPort {
  /**
   * Fichas sin anonimizar con ese número de documento, de cualquier tipo. Con `lock` no cambian
   * hasta que termine la transacción; la vista previa no lo pide para no esperar a otros procesos.
   */
  abstract findByDocument(
    documentType: DocumentTypeParty | null,
    documentHmac: string,
    ctx: { manager: EntityManager; lock: boolean },
  ): Promise<TitularPartyMatch[]>;

  /** Fichas sin anonimizar, en cualquier estado, con alguno de esos números o con uno ilegible. */
  abstract findByNumbers(
    documentHmacs: string[],
    ctx: { manager: EntityManager },
  ): Promise<PartyNumber[]>;
}
