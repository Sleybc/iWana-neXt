import type { DocumentTypeParty } from '@iwana/shared';
import type { EntityManager } from 'typeorm';

/** Puerto de Privacy para localizar la ficha del titular en Parties. */
export abstract class ITitularPartyReadPort {
  /** Ids de las fichas vigentes con ese tipo y documento; dos como máximo: bastan para saber que hay varias. */
  abstract findCurrentByDocument(
    documentType: DocumentTypeParty,
    documentHmac: string,
    ctx: { manager: EntityManager },
  ): Promise<string[]>;

  /**
   * ¿Queda alguna ficha sin anonimizar con ese número, sin importar su tipo de documento ni si
   * está borrada o fusionada? Puede ser del titular o de otra persona: solo dice que hay que revisar.
   */
  abstract hasAnyByDocumentNumber(
    documentHmac: string,
    ctx: { manager: EntityManager },
  ): Promise<boolean>;
}
