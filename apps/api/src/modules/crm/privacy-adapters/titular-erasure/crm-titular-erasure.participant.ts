import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EntityManager, QueryRunner } from 'typeorm';
import { TenantContext } from '@iwana/db';
import { STORAGE_PORT, type StoragePort } from '@iwana/storage';
import {
  calculateNitVerificationDigit,
  DocumentTypeParty,
  normalizeDocumentNumber,
  type ErasureCategory,
} from '@iwana/shared';
import { decryptAes256Gcm, looksLikeEncryptedAesGcm } from '../../../../common/crypto/aes-gcm.util';
import {
  matchProspectDocument,
  type ProspectIdentity,
  type ProspectSubscriber,
  type TitularDocument,
  type UnlinkedSubscriber,
} from '../../../privacy/ports/personal-data-erasure.port';
import {
  ANONYMIZED,
  anonymizeConfiguredTable,
  columnOf,
  hmacForErasure,
  loadErasureKeys,
  lockClause,
  markAnonymizedRows,
  normalizeErasureRows,
  quoteErasureIdentifier,
  readTenantColumns,
  selectErasureColumnValues,
  selectErasureIds,
  tableExists,
  type ErasureKeys,
  type FieldRule,
  type TenantColumn,
} from './titular-erasure-sql';
import type {
  TitularErasureParticipant,
  TitularErasureScope,
  TitularErasureTableResult,
} from './titular-erasure.types';

/** El expediente usa un catálogo propio (PEP, PPT, OTRO…): lo que Parties no distingue es OTHER. */
function partyDocumentType(stored: string): DocumentTypeParty {
  if (stored === 'NIT_PERSONA') return DocumentTypeParty.NIT;
  return (
    Object.values(DocumentTypeParty).find((type) => type === stored) ?? DocumentTypeParty.OTHER
  );
}

/** Un jurídico puede tener solo el NIT, sin tipo de documento. */
function subscriberDocumentType(row: {
  type: string | null;
  nit: string | null;
}): DocumentTypeParty | null {
  if (row.type) return partyDocumentType(row.type);
  return row.nit ? DocumentTypeParty.NIT : null;
}

interface StoredDocument {
  type: DocumentTypeParty | null;
  /** HMAC de la columna y de cada número normalizado. */
  hmacs: string[];
  /** HMAC del NIT al calcularle o quitarle el dígito: una coincidencia solo aquí no prueba nada. */
  doubtful: string[];
  /** Hay un número cifrado que no se puede leer. */
  unreadable: boolean;
}

/** El número de una fila tal como se guardó y normalizado, para compararlo sin que cuente el formato. */
function storedDocument(
  type: DocumentTypeParty | null,
  hmac: string | null,
  value: string | null,
  keys: ErasureKeys,
  options: {
    verificationDigit?: string | null;
    againstNit?: boolean;
    /** Contra un NIT o un RUT, cualquier tipo de documento. */
    anyType?: boolean;
  } = {},
): StoredDocument {
  const hmacs = hmac ? [hmac] : [];
  let number = value ?? '';
  try {
    if (looksLikeEncryptedAesGcm(number))
      number = decryptAes256Gcm(number, keys.activeEncryptionKey, keys.previousEncryptionKey);
  } catch {
    return { type, hmacs, doubtful: [], unreadable: true };
  }
  const hash = (forms: string[]) =>
    forms
      .map((form) => normalizeDocumentNumber(type ?? DocumentTypeParty.OTHER, form))
      .flatMap((form) => (form ? [hmacForErasure(form, keys.hashKey)] : []));
  const forms = [number];
  let base = number;
  if (type === DocumentTypeParty.NIT) {
    // El dígito escrito tras un guion o en su columna sí se sabe que es el de verificación.
    base = number.replace(/-\s*\d\s*$/u, '');
    forms.push(base);
    if (base && options.verificationDigit) forms.push(`${base}${options.verificationDigit}`);
  }
  // El NIT de una persona natural es su cédula más el dígito; entre dos cédulas no hay dígito.
  const mayDifferInDigit =
    type === DocumentTypeParty.NIT ||
    options.anyType ||
    (options.againstNit && (!type || type === DocumentTypeParty.CC));
  const doubtful = mayDifferInDigit ? nitDigitVariants(base.replace(/\D/gu, '')) : [];
  return { type, hmacs: [...hmacs, ...hash(forms)], doubtful: hash(doubtful), unreadable: false };
}

/** El NIT con su dígito calculado y, si el último coincide con el calculado, sin él. */
function nitDigitVariants(nit: string): string[] {
  // El cálculo lanza con más de 15 cifras.
  if (!/^\d{2,15}$/u.test(nit)) return [];
  const base = nit.slice(0, -1);
  return [
    `${nit}${calculateNitVerificationDigit(nit)}`,
    ...(calculateNitVerificationDigit(base) === nit.slice(-1) ? [base] : []),
  ];
}

/**
 * Se anula en la misma pasada que las reglas del expediente, antes de la marca. Va fuera de
 * `CRM_RULES` porque esas reglas son el catálogo monótono de la migración 178; en una fila ya
 * anonimizada el disparador rechaza cualquier cambio de la columna.
 */
const EXPEDIENTE_UNLOGGED_RULES: FieldRule[] = [{ column: 'next_contact_at', kind: 'null' }];

export const CRM_RULES: Record<string, FieldRule[]> = {
  expediente_records: [
    { column: 'full_name', kind: 'marker' },
    { column: 'source', kind: 'marker', marker: 'OTRO' },
    { column: 'document_type', kind: 'null' },
    { column: 'document_number_encrypted', kind: 'null', notNullFallback: 'encrypted-marker' },
    { column: 'document_number_hmac', kind: 'null' },
    { column: 'document_number_hash', kind: 'legacy-hash', marker: 'document' },
    { column: 'gender', kind: 'null' },
    { column: 'birth_date', kind: 'null' },
    { column: 'person_type', kind: 'null' },
    { column: 'company_name', kind: 'null' },
    { column: 'first_name', kind: 'null' },
    { column: 'last_name', kind: 'null' },
    { column: 'primary_contact_name', kind: 'null' },
    { column: 'primary_contact_role', kind: 'null' },
    { column: 'phone_primary_encrypted', kind: 'null' },
    { column: 'phone_secondary_encrypted', kind: 'null' },
    { column: 'email_primary_encrypted', kind: 'null' },
    { column: 'email_secondary', kind: 'null' },
    { column: 'alt_contact_name', kind: 'null' },
    { column: 'alt_contact_phone_encrypted', kind: 'null' },
    { column: 'contact_preference', kind: 'null' },
    { column: 'best_contact_time', kind: 'null' },
    { column: 'address', kind: 'null' },
    { column: 'municipality', kind: 'null' },
    { column: 'department', kind: 'null' },
    { column: 'postal_code', kind: 'null' },
    { column: 'stratum', kind: 'null' },
    { column: 'neighborhood', kind: 'null' },
    { column: 'zone_type', kind: 'null' },
    { column: 'latitude', kind: 'null' },
    { column: 'longitude', kind: 'null' },
    { column: 'access_references', kind: 'null' },
    { column: 'source_detail', kind: 'null' },
    { column: 'campaign', kind: 'null' },
    { column: 'estimated_budget', kind: 'null' },
    { column: 'commercial_notes', kind: 'null' },
    { column: 'technical_observations', kind: 'null' },
    { column: 'estimated_equipment', kind: 'null' },
    { column: 'identity_verified', kind: 'null' },
    { column: 'document_supports', kind: 'null', notNullFallback: 'empty-json' },
    { column: 'fiscal_name', kind: 'null' },
    { column: 'fiscal_document', kind: 'null' },
    { column: 'fiscal_document_encrypted', kind: 'null' },
    { column: 'fiscal_document_hmac', kind: 'null' },
    { column: 'fiscal_address', kind: 'null' },
    { column: 'rut_reference', kind: 'null' },
    { column: 'installation_address', kind: 'null' },
    { column: 'site_contact_name', kind: 'null' },
    { column: 'site_contact_phone_encrypted', kind: 'null' },
    { column: 'availability_window', kind: 'null' },
    { column: 'special_access_notes', kind: 'null' },
    { column: 'required_materials', kind: 'null' },
    { column: 'discard_reason', kind: 'null' },
    { column: 'last_reschedule_reason', kind: 'null' },
    { column: 'last_reschedule_notes', kind: 'null' },
    { column: 'conformity_evidence_ref', kind: 'null' },
  ],
  contact_attempts: [{ column: 'notes', kind: 'null' }],
  consent_records: [
    { column: 'ip_address', kind: 'null' },
    { column: 'evidence_ref', kind: 'null' },
    { column: 'revoked_reason', kind: 'null' },
  ],
  coverage_checks: [
    { column: 'latitude', kind: 'null' },
    { column: 'longitude', kind: 'null' },
    { column: 'address_used', kind: 'null' },
    { column: 'snapshot_json', kind: 'empty-json', notNullFallback: 'empty-json' },
  ],
  subscribers: [
    { column: 'document_type', kind: 'marker' },
    { column: 'document_number_encrypted', kind: 'null' },
    { column: 'document_number_hmac', kind: 'null' },
    { column: 'document_number_hash', kind: 'legacy-hash', marker: 'subscriber-document' },
    { column: 'email_hmac', kind: 'null' },
    { column: 'email_hash', kind: 'legacy-hash', marker: 'subscriber-email' },
    { column: 'phone_hmac', kind: 'null' },
    { column: 'phone_hash', kind: 'legacy-hash', marker: 'subscriber-phone' },
    { column: 'first_name', kind: 'marker' },
    { column: 'last_name', kind: 'marker' },
    { column: 'stratum', kind: 'null' },
    { column: 'birth_date', kind: 'null' },
    { column: 'nit', kind: 'marker' },
    { column: 'nit_verification_digit', kind: 'null' },
    { column: 'business_name', kind: 'marker' },
    { column: 'commercial_name', kind: 'null' },
    { column: 'legal_representative_id', kind: 'null' },
    { column: 'email_encrypted', kind: 'null', notNullFallback: 'encrypted-marker' },
    { column: 'phone_encrypted', kind: 'null', notNullFallback: 'encrypted-marker' },
    { column: 'alt_contact_name', kind: 'null' },
    { column: 'alt_contact_phone_encrypted', kind: 'null' },
    { column: 'whatsapp', kind: 'null' },
    { column: 'whatsapp_encrypted', kind: 'null' },
    { column: 'whatsapp_hmac', kind: 'null' },
    { column: 'address', kind: 'null', notNullFallback: 'marker' },
    { column: 'neighborhood', kind: 'null' },
    { column: 'city', kind: 'null' },
    { column: 'department', kind: 'null' },
    { column: 'postal_code', kind: 'null' },
    { column: 'latitude', kind: 'null' },
    { column: 'longitude', kind: 'null' },
    { column: 'manual_override_reason', kind: 'null' },
    { column: 'external_id', kind: 'null' },
  ],
  operational_responsibility_history: [{ column: 'notes', kind: 'null' }],
  status_changes: [{ column: 'reason', kind: 'null' }],
  sales_attributions: [
    { column: 'notes', kind: 'null' },
    { column: 'revoked_reason', kind: 'null' },
  ],
  subscriber_tax_assignments: [{ column: 'reason', kind: 'null' }],
  crm_lifecycle_changes: [{ column: 'note_encrypted', kind: 'null' }],
  // MOD05 D3: texto libre cifrado y NOT NULL; queda el marcador cifrado.
  subscriber_note: [{ column: 'body_encrypted', kind: 'encrypted-marker' }],
  // Cierre de venta (ADR-109 D5): snapshot cifrado del contrato (documento completo); el
  // CHECK de PENDING exige valor, queda el marcador cifrado y el worker no lo procesa.
  contract_document_generations: [{ column: 'snapshot_encrypted', kind: 'encrypted-marker' }],
  // Bloque D (ADR-109 D1): quien firmó (cifrado, NOT NULL → marcador) y la ubicación aproximada.
  contract_signatures: [
    { column: 'signer_encrypted', kind: 'encrypted-marker' },
    { column: 'location_latitude', kind: 'null' },
    { column: 'location_longitude', kind: 'null' },
  ],
};

export const CONTRACT_LOCATION_RULES: FieldRule[] = [
  { column: 'installation_city', kind: 'null' },
  { column: 'installation_department', kind: 'null' },
  { column: 'installation_stratum', kind: 'null' },
  { column: 'installation_address', kind: 'null' },
  { column: 'installation_postal_code', kind: 'null' },
  { column: 'installation_notes', kind: 'null' },
];

export const CONTRACT_FISCAL_RULES: FieldRule[] = [
  { column: 'fiscal_name', kind: 'null' },
  { column: 'fiscal_document', kind: 'null' },
  { column: 'fiscal_document_encrypted', kind: 'null' },
  { column: 'fiscal_document_hmac', kind: 'null' },
  { column: 'fiscal_address', kind: 'null' },
];

export const CONTRACT_COMMERCIAL_RULES: FieldRule[] = [{ column: 'alias', kind: 'marker' }];

const CHILD_TABLES = ['contact_attempts', 'consent_records', 'coverage_checks'] as const;

const SNAPSHOT_PERSONAL_KEYS = new Set([
  'name',
  'fullname',
  'firstname',
  'lastname',
  'latitude',
  'longitude',
  'email',
]);

function isPersonalSnapshotKey(key: string): boolean {
  const normalized = key.replace(/[^a-z0-9]/giu, '').toLowerCase();
  return (
    SNAPSHOT_PERSONAL_KEYS.has(normalized) ||
    normalized.startsWith('document') ||
    normalized.startsWith('phone') ||
    normalized.startsWith('address') ||
    normalized.startsWith('fiscal')
  );
}

function redactSnapshot(value: unknown): { value: unknown; changed: boolean; residual: number } {
  if (Array.isArray(value)) {
    let changed = false;
    let residual = 0;
    const next = value.map((item) => {
      const redacted = redactSnapshot(item);
      changed ||= redacted.changed;
      residual += redacted.residual;
      return redacted.value;
    });
    return { value: next, changed, residual };
  }
  if (typeof value !== 'object' || value === null) return { value, changed: false, residual: 0 };
  let changed = false;
  let residual = 0;
  const next: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (isPersonalSnapshotKey(key)) {
      changed = true;
      continue;
    }
    const redacted = redactSnapshot(item);
    changed ||= redacted.changed;
    residual += redacted.residual;
    next[key] = redacted.value;
  }
  return { value: next, changed, residual };
}

function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

async function redactSnapshots(
  qr: QueryRunner,
  table: 'contracts' | 'quotes',
  ids: string[],
  snapshotColumns: string[],
  mode: 'dry-run' | 'apply',
  updatedAtAdvanced: Set<string>,
): Promise<{ selected: number; changed: number; residual: number }> {
  if (ids.length === 0 || snapshotColumns.length === 0) {
    return { selected: 0, changed: 0, residual: 0 };
  }
  const projection = ['id', ...snapshotColumns].map((column) => `"${column}"`).join(', ');
  const rows = (await qr.query(
    `SELECT ${projection} FROM "${table}" WHERE id = ANY($1::uuid[]) FOR UPDATE`,
    [ids],
  )) as Array<Record<string, unknown>>;
  const columns = await readTenantColumns(qr);
  let changed = 0;
  let residual = 0;
  for (const row of rows) {
    const rowId = String(row['id']);
    let rowChanged = false;
    for (const column of snapshotColumns) {
      const current = parseJson(row[column]);
      const result = redactSnapshot(current);
      if (result.changed) {
        rowChanged = true;
        if (mode === 'apply') {
          const versionKey = `${table}:${rowId}`;
          const shouldAdvanceUpdatedAt =
            columnOf(columns, table, 'updated_at') && !updatedAtAdvanced.has(versionKey);
          const updated = (await qr.query(
            `UPDATE "${table}" SET "${column}" = $2::jsonb${shouldAdvanceUpdatedAt ? ", updated_at = GREATEST(date_trunc('milliseconds', clock_timestamp()), date_trunc('milliseconds', updated_at) + interval '1 millisecond')" : ''}
              WHERE id = $1 AND "${column}" IS DISTINCT FROM $2::jsonb RETURNING id`,
            [rowId, JSON.stringify(result.value)],
          )) as Array<{ id: string }>;
          if (shouldAdvanceUpdatedAt && updated[0]) updatedAtAdvanced.add(versionKey);
        }
      }
      residual += result.residual;
      if (mode === 'dry-run' && result.changed) residual += 1;
    }
    if (rowChanged) changed += 1;
  }
  if (mode === 'apply') {
    residual = 0;
    const after = (await qr.query(
      `SELECT ${projection} FROM "${table}" WHERE id = ANY($1::uuid[])`,
      [ids],
    )) as Array<Record<string, unknown>>;
    for (const row of after) {
      for (const column of snapshotColumns) {
        residual += redactSnapshot(parseJson(row[column])).residual;
        const check = redactSnapshot(parseJson(row[column]));
        if (check.changed) residual += 1;
      }
    }
  }
  return { selected: rows.length, changed, residual };
}

function fieldResult(
  table: string,
  category: ErasureCategory,
  result: { selected: number; changed: number; residual: number },
): TitularErasureTableResult {
  return { table, category, ...result };
}

async function selectNonNullTextRows(
  qr: QueryRunner,
  table: string,
  columns: Map<string, TenantColumn>,
  scopePredicates: string[],
  parameters: unknown[],
  textColumns: string[],
): Promise<{ ids: string[]; selected: number }> {
  const availableTextColumns = textColumns.filter((column) => columnOf(columns, table, column));
  if (availableTextColumns.length === 0 || scopePredicates.length === 0) {
    return { ids: [], selected: 0 };
  }

  const nonNullPredicate = availableTextColumns
    .map((column) => `${quoteErasureIdentifier(column)} IS NOT NULL`)
    .join(' OR ');
  const ids = await selectErasureIds(
    qr,
    table,
    columns,
    [`(${scopePredicates.join(' OR ')}) AND (${nonNullPredicate})`],
    parameters,
  );
  if (ids.length === 0) return { ids, selected: 0 };

  const countExpression = availableTextColumns
    .map((column) => `COUNT(${quoteErasureIdentifier(column)})`)
    .join(' + ');
  const countRows = normalizeErasureRows<{ selected: number | string }>(
    await qr.query(
      `SELECT (${countExpression})::int AS selected
         FROM ${quoteErasureIdentifier(table)}
        WHERE "id" = ANY($1::uuid[])`,
      [ids],
    ),
  );
  return { ids, selected: Number(countRows[0]?.selected ?? 0) };
}

async function anonymizeNonNullTextRows(
  qr: QueryRunner,
  table: string,
  category: ErasureCategory,
  columns: Map<string, TenantColumn>,
  scopePredicates: string[],
  parameters: unknown[],
  rules: FieldRule[],
  keys: ErasureKeys,
  mode: 'dry-run' | 'apply',
  updatedAtAdvanced: Set<string>,
): Promise<TitularErasureTableResult> {
  const selected = await selectNonNullTextRows(
    qr,
    table,
    columns,
    scopePredicates,
    parameters,
    rules.map((rule) => rule.column),
  );
  const result = await anonymizeConfiguredTable(
    qr,
    table,
    selected.ids,
    rules,
    columns,
    keys,
    mode,
    undefined,
    updatedAtAdvanced,
  );
  return fieldResult(table, category, { ...result, selected: selected.selected });
}

@Injectable()
export class CrmTitularErasureParticipant implements TitularErasureParticipant {
  private readonly logger = new Logger(CrmTitularErasureParticipant.name);

  constructor(
    private readonly config: ConfigService,
    /**
     * Storage privado de los soportes documentales (ADR-110 D13). Opcional para el CLI: sin
     * él, `apply` falla cerrado si el titular tiene soportes en lugar de dejar los archivos.
     */
    @Optional() @Inject(STORAGE_PORT) private readonly storage?: StoragePort,
  ) {}

  async resolveScope(scope: TitularErasureScope, qr: QueryRunner): Promise<void> {
    const related = (scope.relatedIds ??= {});
    const columns = await readTenantColumns(qr);
    const contractIds = await this.idsForContracts(qr, columns, scope.subscriberIds);
    related.contractIds = contractIds;
    await this.publishTitularKeys(scope, qr, columns);
    const candidateIds = await selectErasureColumnValues(
      qr,
      'contracts',
      'stratum_evidence_media_id',
      contractIds,
      columns,
    );
    const uniqueCandidates = [...new Set(candidateIds)];
    if (
      uniqueCandidates.length > 0 &&
      columnOf(columns, 'contracts', 'subscriber_id') &&
      columnOf(columns, 'contracts', 'stratum_evidence_media_id')
    ) {
      const sharedRows = (await qr.query(
        `SELECT stratum_evidence_media_id::text AS id FROM contracts
          WHERE stratum_evidence_media_id = ANY($1::uuid[])
            AND (subscriber_id IS NULL OR subscriber_id <> ALL($2::uuid[])) FOR SHARE`,
        [uniqueCandidates, scope.subscriberIds],
      )) as Array<{ id: string }>;
      const shared = new Set(sharedRows.map((row) => row.id));
      related.stratumEvidenceMediaIds = uniqueCandidates.filter((id) => !shared.has(id));
    } else {
      related.stratumEvidenceMediaIds = uniqueCandidates;
    }
  }

  /**
   * Con qué reconocer al titular en las intermedias de la importación, que CRM no lee. El HMAC va
   * sin tipo, como lo cruza la simulación (UISP solo distingue CC y NIT). Con ficha vale también el
   * documento con que se busca al titular: puede no tener suscriptor ni expediente. Un prospecto
   * (sin ficha ni suscriptor) nunca amplía su alcance por documento.
   */
  private async publishTitularKeys(
    scope: TitularErasureScope,
    qr: QueryRunner,
    columns: Map<string, TenantColumn>,
  ): Promise<void> {
    const related = (scope.relatedIds ??= {});
    related.subscriberExternalIds = [];
    related.titularDocumentHmacs = [];
    if (!scope.partyId && scope.subscriberIds.length === 0) return;
    const own = scope.partyId ? scope.requesterDocumentHmac : null;
    // Un schema anterior a la importación no tiene lotes.
    if (!columnOf(columns, 'subscribers', 'external_id')) return;
    const keys = scope.cryptoKeys ?? loadErasureKeys(this.config);
    const rows = (await qr.query(
      `SELECT external_id, document_type AS type, document_number_hmac AS hmac,
              document_number_encrypted AS number, nit, nit_verification_digit AS nit_digit
         FROM subscribers WHERE id = ANY($1::uuid[]) AND anonymized_at IS NULL`,
      [scope.subscriberIds],
    )) as Array<
      Record<'external_id' | 'type' | 'hmac' | 'number' | 'nit' | 'nit_digit', string | null>
    >;
    const expedientes = await this.findExpedienteDocuments(
      qr,
      scope.expedienteIds,
      scope.subscriberIds,
    );
    related.subscriberExternalIds = [
      ...new Set(rows.flatMap((row) => (row.external_id ? [row.external_id] : []))),
    ];
    related.titularDocumentHmacs = [
      ...new Set([
        ...rows.flatMap((row) => [
          ...(row.hmac ? [row.hmac] : []),
          ...storedDocument(subscriberDocumentType(row), row.hmac, row.number, keys).hmacs,
          ...storedDocument(DocumentTypeParty.NIT, null, row.nit, keys, {
            verificationDigit: row.nit_digit,
          }).hmacs,
        ]),
        ...expedientes.flatMap(({ hmac }) => (hmac ? [hmac] : [])),
        ...(own ? [own] : []),
      ]),
    ];
  }

  /**
   * Expedientes con ese número. `own` es false si el tipo informado es otro: puede ser otra
   * persona, salvo que lo enlace un suscriptor de una ficha del titular.
   */
  async findExpedientesByDocument(
    qr: QueryRunner,
    document: TitularDocument,
    partyIds: string[],
  ): Promise<Array<{ id: string; own: boolean; linked: boolean; anonymized: boolean }>> {
    const columns = await readTenantColumns(qr);
    if (
      !columnOf(columns, 'expediente_records', 'document_number_hmac') ||
      !tableExists(columns, 'expediente_records')
    ) {
      return [];
    }
    const rows = (await qr.query(
      `SELECT e.id::text AS id, e.document_type AS type, e.anonymized_at IS NOT NULL AS anonymized,
              EXISTS (
                SELECT 1 FROM subscribers s WHERE s.expediente_id = e.id AND s.party_id = ANY($2::uuid[])
              ) AS linked
         FROM expediente_records e
        WHERE e.document_number_hmac = $1 ORDER BY e.id::text FOR SHARE OF e`,
      [document.hmac, partyIds],
    )) as Array<{ id: string; type: string | null; anonymized: boolean; linked: boolean }>;
    return rows.map((row) => ({
      id: row.id,
      own:
        !document.type || !row.type || row.linked || partyDocumentType(row.type) === document.type,
      linked: row.linked,
      anonymized: row.anonymized,
    }));
  }

  /** Documento de los expedientes sin anonimizar indicados o enlazados (`linked`) por esos suscriptores. */
  async findExpedienteDocuments(
    qr: QueryRunner,
    expedienteIds: string[],
    subscriberIds: string[],
  ): Promise<Array<TitularDocument & { linked: boolean }>> {
    const rows = (await qr.query(
      `SELECT document_type AS type, document_number_hmac AS hmac, linked
         FROM (SELECT e.*, EXISTS (
                        SELECT 1 FROM subscribers s
                         WHERE s.expediente_id = e.id AND s.id = ANY($2::uuid[])) AS linked
                 FROM expediente_records e WHERE e.anonymized_at IS NULL) e
        WHERE document_number_hmac IS NOT NULL AND (linked OR id = ANY($1::uuid[]))`,
      [expedienteIds, subscriberIds],
    )) as Array<{ type: string | null; hmac: string; linked: boolean }>;
    return rows.map((row) => ({ ...row, type: row.type ? partyDocumentType(row.type) : null }));
  }

  /**
   * Suscriptores sin ficha y sin anonimizar con ese número: el borrado no los alcanza. No prueban
   * identidad otro tipo de documento o ninguno, un número ilegible ni un NIT que solo coincide
   * calculándole o quitándole el dígito de verificación.
   */
  async findUnlinkedSubscribers(
    qr: Pick<EntityManager, 'query'>,
    document: TitularDocument,
    keys?: ErasureKeys,
  ): Promise<UnlinkedSubscriber[]> {
    const { type, hmac } = document;
    if (!hmac) return [];
    const rows = await this.readSubscribers(qr, keys ?? loadErasureKeys(this.config), {
      againstNit: type === DocumentTypeParty.NIT,
    });
    return rows.flatMap(({ id, expedienteId, documents, unreadable }) => {
      const matching = documents.filter(({ hmacs }) => hmacs.includes(hmac));
      if (
        matching.length === 0 &&
        !unreadable &&
        !documents.some(({ doubtful }) => doubtful.includes(hmac))
      )
        return [];
      const proven = matching.some((own) => type !== null && own.type === type);
      return [{ id, expedienteId, proven }];
    });
  }

  /**
   * Lee y descifra una sola vez las oportunidades y los suscriptores para todos los prospectos. Tengan
   * ficha o no: la suya puede llevar otro número. No basta la huella en SQL: es la del número tal como
   * se escribió.
   */
  async prospectIdentities(
    qr: Pick<EntityManager, 'query'>,
    expedienteIds: string[],
  ): Promise<ProspectIdentity[]> {
    const keys = loadErasureKeys(this.config);
    const rows = (await qr.query(
      `SELECT id::text AS id, document_type AS type, document_number_hmac AS hmac,
              document_number_encrypted AS number,
              COALESCE(fiscal_document_encrypted, fiscal_document) AS fiscal
         FROM expediente_records
        WHERE tenant_id = $1 AND anonymized_at IS NULL ORDER BY id`,
      [TenantContext.getOrThrow().tenantId],
    )) as Array<{ id: string } & Record<'type' | 'hmac' | 'number' | 'fiscal', string | null>>;
    const expedientes = rows.map((row) => {
      const type = row.type ? partyDocumentType(row.type) : null;
      const documents = [
        storedDocument(type, row.hmac, row.number, keys, { anyType: true }),
        storedDocument(DocumentTypeParty.NIT, null, row.fiscal, keys),
      ];
      return {
        expedienteId: row.id,
        documents: documents.filter(({ hmacs }) => hmacs.length > 0),
        unreadable: documents.some((document) => document.unreadable),
        subscribers: [] as ProspectSubscriber[],
        otherExpedienteIds: [] as string[],
      };
    });
    const expedientesOf = new Map<string, string[]>();
    for (const { expedienteId, documents } of expedientes)
      for (const hmac of new Set(documents.flatMap(({ hmacs }) => hmacs)))
        expedientesOf.set(hmac, [...(expedientesOf.get(hmac) ?? []), expedienteId]);
    const wanted = new Set(expedienteIds);
    const identities = expedientes.filter(({ expedienteId }) => wanted.has(expedienteId));
    const numbered = identities.filter(({ documents }) => documents.length > 0);
    if (numbered.length === 0) return identities;
    const subscribers = await this.readSubscribers(qr, keys, { linked: true });
    const illegibleExpedientes = expedientes.filter((expediente) => expediente.unreadable);
    const illegible = subscribers.filter((subscriber) => subscriber.unreadable);
    const byHmac = new Map<string, typeof subscribers>();
    for (const subscriber of subscribers)
      for (const hmac of new Set(subscriber.documents.flatMap(({ hmacs }) => hmacs)))
        byHmac.set(hmac, [...(byHmac.get(hmac) ?? []), subscriber]);
    for (const identity of numbered) {
      const same = identity.documents.flatMap(({ hmacs }) =>
        hmacs.flatMap((hmac) => expedientesOf.get(hmac)!),
      );
      identity.otherExpedienteIds = [...new Set(same)].filter((id) => id !== identity.expedienteId);
      const illegibleExpedienteIds = illegibleExpedientes
        .map(({ expedienteId }) => expedienteId)
        .filter((id) => id !== identity.expedienteId && !identity.otherExpedienteIds.includes(id));
      Object.assign(identity, { illegibleExpedienteIds });
      const forms = identity.documents.flatMap(({ hmacs, doubtful }) => [...hmacs, ...doubtful]);
      const candidates = new Set([
        ...illegible,
        ...forms.flatMap((form) => byHmac.get(form) ?? []),
      ]);
      for (const { id, partyId, expedienteId, hmac, documents, unreadable } of candidates) {
        const matches = documents.map((own) => matchProspectDocument(identity.documents, own));
        const matched = matches.some((match) => match);
        if (unreadable || matched)
          identity.subscribers.push({
            id,
            partyId,
            expedienteId,
            hmac,
            proven: matches.some((match) => match?.proven),
            unreadable: !matched,
          });
      }
    }
    return identities;
  }

  /** Sin anonimizar y sin ficha; con `linked`, también los que la tienen, y avisa quien los usa. */
  private async readSubscribers(
    qr: Pick<EntityManager, 'query'>,
    keys: ErasureKeys,
    { linked = false, againstNit = false },
  ): Promise<
    Array<{
      id: string;
      partyId: string | null;
      expedienteId: string | null;
      hmac: string | null;
      documents: StoredDocument[];
      unreadable: boolean;
    }>
  > {
    // El número no viaja como parámetro: se compara aquí.
    const rows = (await qr.query(
      `SELECT id::text AS id, party_id::text AS party_id, expediente_id::text AS expediente_id,
              document_type AS type,
              document_number_hmac AS hmac, document_number_encrypted AS number, nit,
              nit_verification_digit AS nit_digit
         FROM subscribers
        WHERE ${linked ? '' : 'party_id IS NULL AND '}anonymized_at IS NULL AND tenant_id = $1
        ORDER BY id`,
      [TenantContext.getOrThrow().tenantId],
    )) as Array<
      { id: string } & Record<
        'party_id' | 'expediente_id' | 'type' | 'hmac' | 'number' | 'nit' | 'nit_digit',
        string | null
      >
    >;
    const subscribers = rows.map((row) => {
      const documents = [
        storedDocument(subscriberDocumentType(row), row.hmac, row.number, keys, { againstNit }),
        storedDocument(DocumentTypeParty.NIT, null, row.nit, keys, {
          verificationDigit: row.nit_digit,
        }),
      ];
      return {
        id: row.id,
        partyId: row.party_id,
        expedienteId: row.expediente_id,
        hmac: row.hmac,
        documents,
        unreadable: documents.some((document) => document.unreadable),
      };
    });
    const unreadable = subscribers.flatMap((row) => (row.unreadable && !linked ? [row.id] : []));
    if (unreadable.length > 0)
      this.logger.warn(
        `${unreadable.length} suscriptor(es) sin ficha con un número de documento ilegible: revísalos antes de suprimir. Identificadores (máximo 20): ${unreadable.slice(0, 20).join(', ')}.`,
      );
    return subscribers;
  }

  /**
   * Suscriptores de las fichas y, después, expedientes del documento, enlazados o indicados. Con
   * `lock` los toma en ese orden, el de `assertTitularWritable`.
   */
  async findScopeIds(
    qr: QueryRunner,
    scope: {
      partyIds: string[];
      documentHmac: string | null;
      expedienteIds: string[];
      subscriberIds?: string[];
    },
    lock: boolean | 'SKIP LOCKED',
  ): Promise<string[]> {
    const subscriberIds = await this.findScopeSubscriberIds(
      qr,
      scope.partyIds,
      scope.subscriberIds ?? [],
      lock,
    );
    const expedientes = (await qr.query(
      `SELECT id::text AS id FROM expediente_records
        WHERE document_number_hmac = $1 OR id = ANY($2::uuid[])
           OR id IN (SELECT expediente_id FROM subscribers WHERE party_id = ANY($3::uuid[]))
        ORDER BY id ${lockClause('UPDATE', lock)}`,
      [scope.documentHmac, scope.expedienteIds, scope.partyIds],
    )) as Array<{ id: string }>;
    return [...subscriberIds, ...expedientes.map((row) => row.id)];
  }

  /** Suscriptores de las fichas y los indicados. */
  async findScopeSubscriberIds(
    qr: QueryRunner,
    partyIds: string[],
    subscriberIds: string[],
    lock: boolean | 'SKIP LOCKED',
  ): Promise<string[]> {
    const rows = (await qr.query(
      `SELECT id::text AS id FROM subscribers
        WHERE party_id = ANY($1::uuid[]) OR id = ANY($2::uuid[]) ORDER BY id ${lockClause('UPDATE', lock)}`,
      [partyIds, subscriberIds],
    )) as Array<{ id: string }>;
    return rows.map((row) => row.id);
  }

  async findSubscriberIds(qr: QueryRunner, partyIds: string[]): Promise<string[]> {
    if (partyIds.length === 0) return [];
    const columns = await readTenantColumns(qr);
    if (!tableExists(columns, 'subscribers') || !columnOf(columns, 'subscribers', 'party_id')) {
      return [];
    }
    const rows = (await qr.query(
      `SELECT id::text FROM subscribers WHERE party_id = ANY($1::uuid[]) ORDER BY id::text FOR UPDATE`,
      [partyIds],
    )) as Array<{ id: string }>;
    return rows.map((row) => row.id);
  }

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

  private async run(
    scope: TitularErasureScope,
    qr: QueryRunner,
    mode: 'dry-run' | 'apply',
  ): Promise<TitularErasureTableResult[]> {
    const columns = await readTenantColumns(qr);
    const keys = scope.cryptoKeys ?? loadErasureKeys(this.config);
    const results: TitularErasureTableResult[] = [];
    const updatedAtAdvanced = new Set<string>();
    const idSets: Record<string, string[]> = {
      expediente_records: scope.expedienteIds,
      subscribers: scope.subscriberIds,
    };
    for (const table of ['expediente_records', 'subscribers'] as const) {
      // D-K2A-3: el CHECK de la 176 solo admite el documento en NULL en una fila ya marcada.
      if (mode === 'apply' && table === 'subscribers') {
        if (!scope.requestId)
          throw new Error('Falta el identificador de la solicitud de supresión.');
        const marker = await markAnonymizedRows(
          qr,
          table,
          scope.subscriberIds,
          scope.requestId,
          columns,
          updatedAtAdvanced,
        );
        if (marker.residual > 0)
          throw new Error('No se pudo verificar la marca de anonimización de suscriptores.');
      }
      const result = await anonymizeConfiguredTable(
        qr,
        table,
        idSets[table] ?? [],
        [
          ...(CRM_RULES[table] ?? []),
          ...(table === 'expediente_records' ? EXPEDIENTE_UNLOGGED_RULES : []),
        ],
        columns,
        keys,
        mode,
        undefined,
        updatedAtAdvanced,
      );
      results.push(
        fieldResult(table, table === 'subscribers' ? 'IDENTIFICACION' : 'IDENTIFICACION', result),
      );
      if (mode === 'apply' && table === 'expediente_records') {
        if (!scope.requestId)
          throw new Error('Falta el identificador de la solicitud de supresión.');
        const marker = await markAnonymizedRows(
          qr,
          table,
          scope.expedienteIds,
          scope.requestId,
          columns,
          updatedAtAdvanced,
        );
        if (marker.residual > 0)
          throw new Error('No se pudo verificar la marca de anonimización de expedientes.');
      }
    }

    for (const table of CHILD_TABLES) {
      const childIds = await this.childIds(qr, columns, table, scope.expedienteIds);
      const category: ErasureCategory =
        table === 'contact_attempts'
          ? 'CONTACTO'
          : table === 'consent_records'
            ? 'EVIDENCIA_CONSENTIMIENTO'
            : 'UBICACION';
      results.push(
        fieldResult(
          table,
          category,
          await anonymizeConfiguredTable(
            qr,
            table,
            childIds,
            CRM_RULES[table] ?? [],
            columns,
            keys,
            mode,
            undefined,
            updatedAtAdvanced,
          ),
        ),
      );
    }

    const lifecycleChangeIds = await selectErasureIds(
      qr,
      'crm_lifecycle_changes',
      columns,
      scope.subscriberIds.length > 0
        ? ['subscriber_id = ANY($1::uuid[]) AND note_encrypted IS NOT NULL']
        : [],
      scope.subscriberIds.length > 0 ? [scope.subscriberIds] : [],
    );
    results.push(
      fieldResult(
        'crm_lifecycle_changes',
        'COMERCIAL',
        await anonymizeConfiguredTable(
          qr,
          'crm_lifecycle_changes',
          lifecycleChangeIds,
          CRM_RULES['crm_lifecycle_changes'] ?? [],
          columns,
          keys,
          mode,
          undefined,
          updatedAtAdvanced,
        ),
      ),
    );

    const noteIds = await selectErasureIds(
      qr,
      'subscriber_note',
      columns,
      scope.subscriberIds.length > 0 ? ['subscriber_id = ANY($1::uuid[])'] : [],
      scope.subscriberIds.length > 0 ? [scope.subscriberIds] : [],
    );
    results.push(
      fieldResult(
        'subscriber_note',
        'COMERCIAL',
        await anonymizeConfiguredTable(
          qr,
          'subscriber_note',
          noteIds,
          CRM_RULES['subscriber_note'] ?? [],
          columns,
          keys,
          mode,
          undefined,
          updatedAtAdvanced,
        ),
      ),
    );

    // ADR-110 D8: la asignación de etiquetas manuales liga al titular con el catálogo del
    // ISP; no tiene texto propio, se borra (el catálogo queda).
    results.push(
      fieldResult(
        'subscriber_tag_assignments',
        'COMERCIAL',
        await this.eraseTagAssignments(qr, columns, scope.subscriberIds, mode),
      ),
    );

    // ADR-110 D13: los soportes documentales del titular (archivos importados) se retiran
    // del storage y su fila se borra; no guardan texto propio.
    results.push(
      fieldResult(
        'subscriber_documents',
        'EVIDENCIA_DOCUMENTAL',
        await this.eraseSubscriberDocuments(qr, columns, scope.subscriberIds, mode),
      ),
    );

    for (const [table, category] of [
      ['operational_responsibility_history', 'OPERACION_CAMPO'],
      ['status_changes', 'OPERACION_CAMPO'],
      ['sales_attributions', 'COMERCIAL'],
    ] as const) {
      results.push(
        await anonymizeNonNullTextRows(
          qr,
          table,
          category,
          columns,
          scope.expedienteIds.length > 0 ? ['expediente_id = ANY($1::uuid[])'] : [],
          scope.expedienteIds.length > 0 ? [scope.expedienteIds] : [],
          CRM_RULES[table] ?? [],
          keys,
          mode,
          updatedAtAdvanced,
        ),
      );
    }

    const taxProfileIds = await selectErasureIds(
      qr,
      'subscriber_tax_profiles',
      columns,
      scope.subscriberIds.length > 0 ? ['subscriber_id = ANY($1::uuid[])'] : [],
      scope.subscriberIds.length > 0 ? [scope.subscriberIds] : [],
    );
    results.push(
      await anonymizeNonNullTextRows(
        qr,
        'subscriber_tax_assignments',
        'FISCAL',
        columns,
        taxProfileIds.length > 0 ? ['profile_id = ANY($1::uuid[])'] : [],
        taxProfileIds.length > 0 ? [taxProfileIds] : [],
        CRM_RULES['subscriber_tax_assignments'] ?? [],
        keys,
        mode,
        updatedAtAdvanced,
      ),
    );

    const contracts =
      scope.relatedIds?.contractIds ??
      (await this.idsForContracts(qr, columns, scope.subscriberIds));
    const generationIds = await selectErasureIds(
      qr,
      'contract_document_generations',
      columns,
      contracts.length > 0 ? ['contract_id = ANY($1::uuid[])'] : [],
      contracts.length > 0 ? [contracts] : [],
    );
    results.push(
      fieldResult(
        'contract_document_generations',
        'COMERCIAL',
        await anonymizeConfiguredTable(
          qr,
          'contract_document_generations',
          generationIds,
          CRM_RULES['contract_document_generations'] ?? [],
          columns,
          keys,
          mode,
          undefined,
          updatedAtAdvanced,
        ),
      ),
    );
    const signatureIds = await selectErasureIds(
      qr,
      'contract_signatures',
      columns,
      contracts.length > 0 ? ['contract_id = ANY($1::uuid[])'] : [],
      contracts.length > 0 ? [contracts] : [],
    );
    results.push(
      fieldResult(
        'contract_signatures',
        'COMERCIAL',
        await anonymizeConfiguredTable(
          qr,
          'contract_signatures',
          signatureIds,
          CRM_RULES['contract_signatures'] ?? [],
          columns,
          keys,
          mode,
          undefined,
          updatedAtAdvanced,
        ),
      ),
    );
    // SEC-1: `contracts.anonymized_at` también ordena el borrado físico de los objetos del
    // contrato en medios (PDF sin firmar, imagen de firma y PDF firmado, cifrados bajo
    // `{schema}/contracts/{id}/`). Lo hace el barrido del worker (ContractMediaSweepProcessor)
    // después del commit: borrar aquí, dentro de la transacción, perdería evidencia si la
    // supresión revierte. Ver ADR-109 §4 (nota de retención).
    let contractMarkerChanges = 0;
    let contractMarkerResidual = 0;
    if (contracts.length > 0 && columnOf(columns, 'contracts', 'anonymized_at')) {
      const unmarked = (await qr.query(
        'SELECT id FROM contracts WHERE id = ANY($1::uuid[]) AND anonymized_at IS NULL FOR UPDATE',
        [contracts],
      )) as Array<{ id: string }>;
      if (mode === 'apply' && unmarked.length > 0) {
        const updatedAt = columnOf(columns, 'contracts', 'updated_at')
          ? ", updated_at = GREATEST(date_trunc('milliseconds', clock_timestamp()), date_trunc('milliseconds', updated_at) + interval '1 millisecond')"
          : '';
        const updated = normalizeErasureRows<{ id: string }>(
          await qr.query(
            `UPDATE contracts SET anonymized_at = now()${updatedAt} WHERE id = ANY($1::uuid[]) AND anonymized_at IS NULL RETURNING id`,
            [contracts],
          ),
        );
        contractMarkerChanges = updated.length;
        if (updatedAt) for (const row of updated) updatedAtAdvanced.add(`contracts:${row.id}`);
        const remaining = (await qr.query(
          'SELECT id FROM contracts WHERE id = ANY($1::uuid[]) AND anonymized_at IS NULL',
          [contracts],
        )) as Array<{ id: string }>;
        contractMarkerResidual = remaining.length;
      } else contractMarkerResidual = unmarked.length;
    }
    for (const [category, rules] of [
      ['UBICACION', CONTRACT_LOCATION_RULES],
      ['FISCAL', CONTRACT_FISCAL_RULES],
      ['COMERCIAL', CONTRACT_COMMERCIAL_RULES],
    ] as const) {
      const result = await anonymizeConfiguredTable(
        qr,
        'contracts',
        contracts,
        rules,
        columns,
        keys,
        mode,
        undefined,
        updatedAtAdvanced,
      );
      if (category === 'UBICACION') {
        result.changed = Math.max(result.changed, contractMarkerChanges);
        result.residual += contractMarkerResidual;
      }
      results.push(fieldResult('contracts', category, result));
    }
    const contractColumns = ['vat_snapshot', 'plan_snapshot_json'].filter((column) =>
      columnOf(columns, 'contracts', column),
    );
    results.push(
      fieldResult(
        'contracts',
        'COMERCIAL',
        await redactSnapshots(qr, 'contracts', contracts, contractColumns, mode, updatedAtAdvanced),
      ),
    );
    for (const backup of [
      'crm_contract_alias_backup_168',
      'crm_contract_price_backup_175',
    ] as const) {
      results.push(
        fieldResult(
          backup,
          'COMERCIAL',
          await this.eraseContractBackup(qr, columns, contracts, mode, backup),
        ),
      );
    }

    const quotes = await this.idsForQuotes(qr, columns, scope.subscriberIds, scope.expedienteIds);
    results.push(
      fieldResult(
        'quotes',
        'COMERCIAL',
        await redactSnapshots(
          qr,
          'quotes',
          quotes,
          columnOf(columns, 'quotes', 'plan_snapshot_json') ? ['plan_snapshot_json'] : [],
          mode,
          updatedAtAdvanced,
        ),
      ),
    );
    return results;
  }

  private async eraseTagAssignments(
    qr: QueryRunner,
    columns: Map<string, TenantColumn>,
    subscriberIds: string[],
    mode: 'dry-run' | 'apply',
  ): Promise<{ selected: number; changed: number; residual: number }> {
    if (
      subscriberIds.length === 0 ||
      !tableExists(columns, 'subscriber_tag_assignments') ||
      !columnOf(columns, 'subscriber_tag_assignments', 'subscriber_id')
    ) {
      return { selected: 0, changed: 0, residual: 0 };
    }
    const selected = normalizeErasureRows<{ tag_id: string }>(
      await qr.query(
        `SELECT tag_id::text AS tag_id
           FROM subscriber_tag_assignments
          WHERE subscriber_id = ANY($1::uuid[])
          FOR UPDATE`,
        [subscriberIds],
      ),
    );
    if (mode === 'dry-run') {
      return { selected: selected.length, changed: 0, residual: selected.length };
    }
    const deleted = normalizeErasureRows<{ tag_id: string }>(
      await qr.query(
        `DELETE FROM subscriber_tag_assignments
          WHERE subscriber_id = ANY($1::uuid[])
          RETURNING tag_id::text AS tag_id`,
        [subscriberIds],
      ),
    );
    const residual = normalizeErasureRows<{ tag_id: string }>(
      await qr.query(
        `SELECT tag_id::text AS tag_id
           FROM subscriber_tag_assignments
          WHERE subscriber_id = ANY($1::uuid[])`,
        [subscriberIds],
      ),
    );
    return { selected: selected.length, changed: deleted.length, residual: residual.length };
  }

  /**
   * Borra las filas de `subscriber_documents` del titular y devuelve las claves de sus
   * archivos; no borra los archivos: eso es el último acto de quien confirma la transacción.
   */
  private async eraseSubscriberDocuments(
    qr: QueryRunner,
    columns: Map<string, TenantColumn>,
    subscriberIds: string[],
    mode: 'dry-run' | 'apply',
  ): Promise<{ selected: number; changed: number; residual: number; fileKeys?: string[] }> {
    if (
      subscriberIds.length === 0 ||
      !tableExists(columns, 'subscriber_documents') ||
      !columnOf(columns, 'subscriber_documents', 'storage_key')
    ) {
      return { selected: 0, changed: 0, residual: 0 };
    }
    const selected = normalizeErasureRows<{ storage_key: string }>(
      await qr.query(
        `SELECT storage_key FROM subscriber_documents
          WHERE subscriber_id = ANY($1::uuid[])
          FOR UPDATE`,
        [subscriberIds],
      ),
    );
    if (mode === 'dry-run' || selected.length === 0) {
      return { selected: selected.length, changed: 0, residual: selected.length };
    }
    if (!this.storage) {
      throw new Error('La supresión requiere storage para retirar los soportes del titular.');
    }
    const deleted = normalizeErasureRows<{ storage_key: string }>(
      await qr.query(
        `DELETE FROM subscriber_documents
          WHERE subscriber_id = ANY($1::uuid[])
          RETURNING storage_key`,
        [subscriberIds],
      ),
    );
    // H6: solo se borran objetos del schema en curso; una clave ajena aborta la supresión.
    const schemaRows = (await qr.query(`SELECT current_schema() AS schema`)) as Array<{
      schema: string;
    }>;
    const schema = schemaRows[0]?.schema ?? '';
    const fileKeys = deleted.map((row) => row.storage_key);
    if (!schema || fileKeys.some((key) => !key.startsWith(`${schema}/`))) {
      throw new Error('Clave de soporte fuera del schema del tenant.');
    }
    const residual = normalizeErasureRows<{ storage_key: string }>(
      await qr.query(
        `SELECT storage_key FROM subscriber_documents WHERE subscriber_id = ANY($1::uuid[])`,
        [subscriberIds],
      ),
    );
    return {
      selected: selected.length,
      changed: deleted.length,
      residual: residual.length,
      fileKeys,
    };
  }

  private async eraseContractBackup(
    qr: QueryRunner,
    columns: Map<string, TenantColumn>,
    contractIds: string[],
    mode: 'dry-run' | 'apply',
    table: 'crm_contract_alias_backup_168' | 'crm_contract_price_backup_175',
  ): Promise<{ selected: number; changed: number; residual: number }> {
    if (
      contractIds.length === 0 ||
      !tableExists(columns, table) ||
      !columnOf(columns, table, 'contract_id')
    ) {
      return { selected: 0, changed: 0, residual: 0 };
    }

    const selected = normalizeErasureRows<{ contract_id: string }>(
      await qr.query(
        `SELECT contract_id::text AS contract_id
           FROM ${table}
          WHERE contract_id = ANY($1::uuid[])
          FOR UPDATE`,
        [contractIds],
      ),
    );
    if (mode === 'dry-run') {
      return { selected: selected.length, changed: 0, residual: selected.length };
    }

    const deleted = normalizeErasureRows<{ contract_id: string }>(
      await qr.query(
        `DELETE FROM ${table}
          WHERE contract_id = ANY($1::uuid[])
          RETURNING contract_id::text AS contract_id`,
        [contractIds],
      ),
    );
    const residual = normalizeErasureRows<{ contract_id: string }>(
      await qr.query(
        `SELECT contract_id::text AS contract_id
           FROM ${table}
          WHERE contract_id = ANY($1::uuid[])`,
        [contractIds],
      ),
    );
    return { selected: selected.length, changed: deleted.length, residual: residual.length };
  }

  private async childIds(
    qr: QueryRunner,
    columns: Map<string, TenantColumn>,
    table: (typeof CHILD_TABLES)[number],
    expedienteIds: string[],
  ): Promise<string[]> {
    if (
      expedienteIds.length === 0 ||
      !tableExists(columns, table) ||
      !columnOf(columns, table, 'expediente_id')
    ) {
      return [];
    }
    const rows = (await qr.query(
      `SELECT id::text FROM "${table}" WHERE expediente_id = ANY($1::uuid[]) FOR UPDATE`,
      [expedienteIds],
    )) as Array<{ id: string }>;
    return rows.map((row) => row.id);
  }

  private async idsForContracts(
    qr: QueryRunner,
    columns: Map<string, TenantColumn>,
    subscriberIds: string[],
  ): Promise<string[]> {
    if (
      subscriberIds.length === 0 ||
      !tableExists(columns, 'contracts') ||
      !columnOf(columns, 'contracts', 'subscriber_id')
    ) {
      return [];
    }
    const rows = (await qr.query(
      `SELECT id::text FROM contracts WHERE subscriber_id = ANY($1::uuid[]) FOR UPDATE`,
      [subscriberIds],
    )) as Array<{ id: string }>;
    return rows.map((row) => row.id);
  }

  private async idsForQuotes(
    qr: QueryRunner,
    columns: Map<string, TenantColumn>,
    subscriberIds: string[],
    expedienteIds: string[],
  ): Promise<string[]> {
    if (!tableExists(columns, 'quotes')) return [];
    const predicates: string[] = [];
    const parameters: unknown[] = [];
    if (subscriberIds.length > 0 && columnOf(columns, 'quotes', 'subscriber_id')) {
      parameters.push(subscriberIds);
      predicates.push(`subscriber_id = ANY($${parameters.length}::uuid[])`);
    }
    if (expedienteIds.length > 0 && columnOf(columns, 'quotes', 'expediente_id')) {
      parameters.push(expedienteIds);
      predicates.push(`expediente_id = ANY($${parameters.length}::uuid[])`);
    }
    if (predicates.length === 0) return [];
    const rows = (await qr.query(
      `SELECT id::text FROM quotes WHERE ${predicates.join(' OR ')} FOR UPDATE`,
      parameters,
    )) as Array<{ id: string }>;
    return [...new Set(rows.map((row) => row.id))];
  }
}
