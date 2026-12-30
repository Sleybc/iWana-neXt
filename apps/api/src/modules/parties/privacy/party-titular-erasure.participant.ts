import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { QueryRunner } from 'typeorm';
import { PartyRoleType } from '@iwana/shared';
import {
  anonymizeConfiguredTable,
  columnOf,
  loadErasureKeys,
  lockClause,
  markAnonymizedRows,
  readTenantColumns,
  type FieldRule,
} from '../../crm/privacy-adapters/titular-erasure/titular-erasure-sql';
import type {
  TitularDocument,
  TitularPartyDocument,
} from '../../privacy/ports/personal-data-erasure.port';
import {
  erasurePartyIds,
  type TitularErasureParticipant,
  type TitularErasureScope,
  type TitularErasureTableResult,
} from '../../crm/privacy-adapters/titular-erasure/titular-erasure.types';

const PARTY_RULES: FieldRule[] = [
  { column: 'document_type', kind: 'marker', marker: 'OTHER' },
  { column: 'document_number', kind: 'encrypted-marker', marker: 'ANONIMIZADO' },
  { column: 'document_number_hmac', kind: 'null' },
  { column: 'document_number_hash', kind: 'legacy-hash', marker: 'party-document' },
  { column: 'verification_digit', kind: 'null' },
  { column: 'display_name', kind: 'marker' },
  { column: 'legal_name', kind: 'null' },
  { column: 'birth_date', kind: 'null' },
  { column: 'incorporation_date', kind: 'null' },
  { column: 'notes', kind: 'null' },
  { column: 'address', kind: 'null' },
  { column: 'latitude', kind: 'null' },
  { column: 'longitude', kind: 'null' },
  { column: 'city', kind: 'null' },
  { column: 'department', kind: 'null' },
];

const PARTY_CONTACT_RULES: FieldRule[] = [
  { column: 'value', kind: 'null', notNullFallback: 'marker' },
  { column: 'value_encrypted', kind: 'null' },
  { column: 'value_hmac', kind: 'null' },
  { column: 'metadata', kind: 'null' },
  { column: 'is_primary', kind: 'false' },
  { column: 'verified_at', kind: 'null' },
];

@Injectable()
export class PartyTitularErasureParticipant implements TitularErasureParticipant {
  constructor(private readonly config: ConfigService) {}

  async plan(scope: TitularErasureScope, qr: QueryRunner): Promise<TitularErasureTableResult[]> {
    return this.run(scope, qr, 'dry-run');
  }

  async apply(
    scope: TitularErasureScope,
    qr: QueryRunner,
    mode: 'dry-run' | 'apply',
  ): Promise<TitularErasureTableResult[]> {
    return this.run(scope, qr, mode);
  }

  async document(partyId: string, qr: QueryRunner): Promise<TitularPartyDocument> {
    const none = { type: null, hmac: null, anonymized: false };
    if (!columnOf(await readTenantColumns(qr), 'party', 'document_number_hmac')) return none;
    const rows = (await qr.query(
      `SELECT document_type AS type, document_number_hmac AS hmac,
              anonymized_at IS NOT NULL AS anonymized
         FROM party WHERE id = $1`,
      [partyId],
    )) as TitularPartyDocument[];
    return rows[0] ?? none;
  }

  /** Fichas indicadas y del documento. `NO KEY UPDATE`: el mismo cerrojo del alta. */
  async findScopeIds(
    qr: QueryRunner,
    partyIds: string[],
    documentHmac: string | null,
    lock: boolean | 'SKIP LOCKED',
  ): Promise<string[]> {
    const rows = (await qr.query(
      `SELECT id::text AS id FROM party WHERE id = ANY($1::uuid[]) OR document_number_hmac = $2
        ORDER BY id ${lockClause('NO KEY UPDATE', lock)}`,
      [partyIds, documentHmac],
    )) as Array<{ id: string }>;
    return rows.map((row) => row.id);
  }

  /** Reserva sin esperar los documentos que un alta en curso puede estar usando: su misma clave. */
  async tryLockDocuments(qr: QueryRunner, documents: TitularDocument[]): Promise<boolean> {
    const rows = (await qr.query(
      `SELECT pg_try_advisory_xact_lock(hashtextextended(document, 0)) AS taken
         FROM unnest($1::text[]) AS documents(document)`,
      [documents.map(({ type, hmac }) => `party:${type}:${hmac}`)],
    )) as Array<{ taken: boolean }>;
    return rows.every((row) => row.taken);
  }

  /** Alguna ficha es proveedor, aunque no tenga perfil: el rol sin terminar. */
  async hasSupplierRole(partyIds: string[], qr: QueryRunner): Promise<boolean> {
    const rows = (await qr.query(
      `SELECT EXISTS (
         SELECT 1 FROM party_role
          WHERE party_id = ANY($1::uuid[]) AND role = $2 AND (valid_to IS NULL OR valid_to > now())
       ) AS linked`,
      [partyIds, PartyRoleType.SUPPLIER],
    )) as Array<{ linked: boolean }>;
    return rows[0]?.linked === true;
  }

  private async run(
    scope: TitularErasureScope,
    qr: QueryRunner,
    mode: 'dry-run' | 'apply',
  ): Promise<TitularErasureTableResult[]> {
    const keys = scope.cryptoKeys ?? loadErasureKeys(this.config);
    const columns = await readTenantColumns(qr);
    const partyIds = erasurePartyIds(scope);
    const party = await anonymizeConfiguredTable(
      qr,
      'party',
      partyIds,
      PARTY_RULES,
      columns,
      keys,
      mode,
    );
    if (mode === 'apply' && scope.requestId && partyIds.length > 0) {
      const marker = await markAnonymizedRows(qr, 'party', partyIds, scope.requestId, columns);
      if (marker.residual > 0)
        throw new Error('No se pudo verificar la marca de anonimización del Party.');
    }

    let contactIds: string[] = [];
    if (partyIds.length > 0) {
      const rows = (await qr.query(
        'SELECT id::text FROM party_contact WHERE party_id = ANY($1::uuid[]) FOR UPDATE',
        [partyIds],
      )) as Array<{ id: string }>;
      contactIds = rows.map((row) => row.id);
    }
    const contacts = await anonymizeConfiguredTable(
      qr,
      'party_contact',
      contactIds,
      PARTY_CONTACT_RULES,
      columns,
      keys,
      mode,
    );
    return [
      { table: 'party', category: 'IDENTIFICACION', ...party },
      { table: 'party_contact', category: 'CONTACTO', ...contacts },
    ];
  }
}
