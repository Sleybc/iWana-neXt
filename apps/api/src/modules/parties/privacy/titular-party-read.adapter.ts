import { Injectable } from '@nestjs/common';
import { PartyStatus, type DocumentTypeParty } from '@iwana/shared';
import type { EntityManager } from 'typeorm';
import { ITitularPartyReadPort } from '../../privacy/requests/ports/titular-party-read.port';

@Injectable()
export class TitularPartyReadAdapter implements ITitularPartyReadPort {
  async findCurrentByDocument(
    documentType: DocumentTypeParty,
    documentHmac: string,
    ctx: { manager: EntityManager },
  ): Promise<string[]> {
    // FOR SHARE: la ficha no se borra, fusiona ni anonimiza hasta que termine la transacción.
    const rows = (await ctx.manager.query(
      `SELECT id::text AS id FROM party
        WHERE document_type = $1 AND document_number_hmac = $2
          AND deleted_at IS NULL AND anonymized_at IS NULL AND status <> $3
        LIMIT 2 FOR SHARE`,
      [documentType, documentHmac, PartyStatus.MERGED],
    )) as Array<{ id: string }>;
    return rows.map((row) => row.id);
  }

  async hasAnyByDocumentNumber(
    documentHmac: string,
    ctx: { manager: EntityManager },
  ): Promise<boolean> {
    const rows = (await ctx.manager.query(
      `SELECT EXISTS (
         SELECT 1 FROM party WHERE document_number_hmac = $1 AND anonymized_at IS NULL
       ) AS found`,
      [documentHmac],
    )) as Array<{ found: boolean }>;
    return rows[0]?.found === true;
  }
}
