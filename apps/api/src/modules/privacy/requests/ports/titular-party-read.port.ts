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
}
