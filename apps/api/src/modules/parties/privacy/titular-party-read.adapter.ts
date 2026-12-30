import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PartyStatus, normalizeDocumentNumber, type DocumentTypeParty } from '@iwana/shared';
import type { EntityManager } from 'typeorm';
import { looksLikeEncryptedAesGcm } from '../../../common/crypto/aes-gcm.util';
import {
  ITitularPartyReadPort,
  type PartyNumber,
  type TitularPartyMatch,
} from '../../privacy/requests/ports/titular-party-read.port';
import { createPartyPiiCrypto } from '../party-pii.util';

@Injectable()
export class TitularPartyReadAdapter implements ITitularPartyReadPort {
  /** Sin configuración, el número de una ficha sin huella cuenta como ilegible. */
  constructor(@Optional() private readonly config?: ConfigService) {}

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

  async findByNumbers(
    documentHmacs: string[],
    ctx: { manager: EntityManager },
  ): Promise<PartyNumber[]> {
    const rows = (await ctx.manager.query(
      `SELECT id::text AS id, document_type AS type, document_number_hmac AS hmac,
              CASE WHEN document_number_hmac IS NULL THEN document_number END AS number
         FROM party
        WHERE anonymized_at IS NULL
          AND (document_number_hmac = ANY($1::text[]) OR document_number_hmac IS NULL)
        ORDER BY id`,
      [documentHmacs],
    )) as Array<PartyNumber & { number: string | null }>;
    return rows.flatMap(({ number, ...party }) => {
      if (party.hmac) return [party];
      try {
        const pii = this.config && createPartyPiiCrypto(this.config);
        const plain = looksLikeEncryptedAesGcm(number ?? '')
          ? pii!.decrypt(number!)
          : (number ?? '');
        // Una ficha sin número no se parece a nadie.
        if (!normalizeDocumentNumber(party.type, plain)) return [];
        return [{ ...party, hmac: pii!.documentHmac(party.type, plain) }];
      } catch {
        return [party];
      }
    });
  }
}
