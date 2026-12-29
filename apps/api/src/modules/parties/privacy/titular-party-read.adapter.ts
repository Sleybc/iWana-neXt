import { Injectable } from '@nestjs/common';
import { PartyStatus, type DocumentTypeParty } from '@iwana/shared';
import type { EntityManager } from 'typeorm';
import {
  ITitularPartyReadPort,
  type TitularPartyMatch,
} from '../../privacy/requests/ports/titular-party-read.port';

@Injectable()
export class TitularPartyReadAdapter implements ITitularPartyReadPort {
  async findByDocument(
    documentType: DocumentTypeParty | null,
    documentHmac: string,
    ctx: { manager: EntityManager; lock: boolean },
  ): Promise<TitularPartyMatch[]> {
    // NO KEY UPDATE y no SHARE: quien anonimiza ya tiene el bloqueo y dos resoluciones del mismo
    // titular no se traban.
    return (await ctx.manager.query(
      `SELECT id::text AS id, document_type IS NOT DISTINCT FROM $1 AS "sameType",
              CASE WHEN status = $3 THEN 'MERGED'
                   WHEN deleted_at IS NOT NULL THEN 'DELETED'
                   ELSE 'CURRENT' END AS state
         FROM party
        WHERE document_number_hmac = $2 AND anonymized_at IS NULL
        ORDER BY id ${ctx.lock ? 'FOR NO KEY UPDATE' : ''}`,
      [documentType, documentHmac, PartyStatus.MERGED],
    )) as TitularPartyMatch[];
  }
}
