import { AssuranceTitularErasureParticipant } from '../modules/assurance/privacy/assurance-titular-erasure.participant';
import { NetworkTitularErasureParticipant } from '../modules/network/privacy/network-titular-erasure.participant';
import { SupplierProfileReadAdapter } from '../modules/inventory/privacy/supplier-profile-read.adapter';
import { BillingTitularErasureParticipant } from '../modules/billing/privacy/billing-titular-erasure.participant';
/**
 * Anonimización asistida de un titular, limitada al alcance aprobado en ADR-094.
 * Dry-run por defecto; nunca imprime valores personales, ciphertext ni HMAC.
 */
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppDataSource, isValidSchemaName, runInTenantSchema, TenantContext } from '@iwana/db';
import type { StoragePort } from '@iwana/storage';
import type { DataSource, QueryRunner } from 'typeorm';
import type { DocumentTypeParty } from '@iwana/shared';
import {
  isTitularNumberReconciled,
  type TitularDocument,
} from '../modules/privacy/ports/personal-data-erasure.port';
import { PqrRetentionReadAdapter } from '../modules/assurance/privacy/pqr-retention-read.adapter';
import { BillingStandingReadAdapter } from '../modules/billing/privacy/billing-standing-read.adapter';
import { CrmContractStandingReadAdapter } from '../modules/crm/privacy-adapters/crm-contract-standing-read.adapter';
import { TitularPartyReadAdapter } from '../modules/parties/privacy/titular-party-read.adapter';
import { hasPqrConservationDuty } from '../modules/privacy/requests/pqr-retention';
import { ConservationDutyService } from '../modules/privacy/retention/conservation-duty.service';
import { bogotaCivilDate } from '../modules/privacy/ports/privacy-tenant-query';
import {
  decryptAes256Gcm,
  encryptAes256Gcm,
  loadPiiAesGcmKeyPair,
} from '../common/crypto/aes-gcm.util';
import { hmacPii, resolvePiiHashKey } from '../common/crypto/pii-hash-key.util';
import { CrmPersonalDataErasureAdapter } from '../modules/crm/privacy-adapters/crm-personal-data-erasure.adapter';
import { MigrationTitularErasureParticipant } from '../modules/migration/privacy/migration-titular-erasure.participant';
import { InventoryTitularErasureParticipant } from '../modules/inventory/privacy/inventory-titular-erasure.participant';
import { CrmTitularErasureParticipant } from '../modules/crm/privacy-adapters/titular-erasure/crm-titular-erasure.participant';
import { MediaTitularErasureParticipant } from '../modules/media/privacy/media-titular-erasure.participant';
import { PartyTitularErasureParticipant } from '../modules/parties/privacy/party-titular-erasure.participant';
import { UserAccountErasureParticipant } from '../modules/users/privacy/user-account-erasure.participant';
import { WfmTitularErasureParticipant } from '../modules/wfm/privacy/wfm-titular-erasure.participant';
import { ExecutionOrderTitularErasureParticipant } from '../modules/tasks/privacy/execution-order-titular-erasure.participant';
import { OperationalTaskTitularErasureParticipant } from '../modules/tasks/privacy/operational-task-titular-erasure.participant';
import type {
  TitularErasureScope,
  TitularErasureTableResult,
} from '../modules/crm/privacy-adapters/titular-erasure/titular-erasure.types';

export type AnonymizeTitularMode = 'dry-run' | 'apply';

export interface AnonymizeTitularFlags {
  tenant: string | null;
  requestId: string | null;
  expedienteIds: string[];
  confirmUnmatched: boolean;
  mode: AnonymizeTitularMode;
  help: boolean;
  verifyOnly: boolean;
  /** Añade a `--verify-only` las solicitudes afectadas; por defecto solo hay conteos. */
  withRequestIds?: boolean;
}

export interface AnonymizeTitularKeys {
  hashKey: Buffer;
  activeEncryptionKey: Buffer;
  previousEncryptionKey: Buffer | readonly Buffer[] | null;
}

export interface AnonymizeTitularReport {
  mode: AnonymizeTitularMode;
  labels: {
    privacyMediaAssets: 'conservada (prueba de autorización)';
  };
  totals: {
    potentialLeads: number;
    expedienteRecords: number;
    contactAttempts: number;
    consentRecords: number;
    coverageChecks: number;
    parties: number;
    partyContacts: number;
    subscribers: number;
    users: number;
    privacyMediaAssets: number;
    stratumMediaAssets: number;
    unmatchedExpedientes: number;
    /** Suscriptores sin ficha que no se sabe si son del titular, revisados con --confirm-unmatched. */
    reviewedUnlinkedSubscribers: number;
    visitRequests?: number;
    scheduleEvents?: number;
    executionOrders?: number;
  };
  changed: {
    expedienteRecords: number;
    contactAttempts: number;
    consentRecords: number;
    coverageChecks: number;
    parties: number;
    partyContacts: number;
    subscribers: number;
    users: number;
    privacyMediaAssets: number;
    stratumMediaAssets: number;
    visitRequests?: number;
    scheduleEvents?: number;
    executionOrders?: number;
  };
  verification: {
    residualFields: number | null;
    activeMediaAssets: number;
  };
  applied: boolean;
}

interface TenantColumn {
  table_name: string;
  column_name: string;
  is_nullable: 'YES' | 'NO';
  data_type: string;
  udt_name: string;
}

interface RequestRow {
  id: string;
  party_id: string | null;
  requester_kind: string;
  requester_document_type: DocumentTypeParty | null;
  requester_document_hmac: string | null;
}

interface ExpedienteRow {
  id: string;
  document_number_hmac: string | null;
}

interface SubscriberRow {
  id: string;
  user_id: string | null;
}

interface UserRow {
  id: string;
  deleted_at: Date | string | null;
}

interface FieldRule {
  column: string;
  kind: 'null' | 'marker' | 'false' | 'empty-json' | 'encrypted-marker' | 'legacy-hash';
  marker?: string;
  /** A non-null legacy column can receive a fixed marker instead of aborting. */
  notNullFallback?: 'marker' | 'encrypted-marker' | 'empty-json' | 'legacy-hash';
}

type ExpectedValue =
  | { kind: 'null' }
  | { kind: 'value'; value: string | boolean | null }
  | { kind: 'json-empty' }
  | { kind: 'encrypted-marker'; marker: string }
  | { kind: 'legacy-hash'; marker: string };

interface PlannedField {
  column: string;
  expected: ExpectedValue;
}

const ANONYMIZED = 'ANONIMIZADO';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const TENANT_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/iu;

const PERSONAL_RULES: Record<string, FieldRule[]> = {
  expediente_records: [
    { column: 'full_name', kind: 'marker' },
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
    { column: 'next_contact_at', kind: 'null' },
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
  party: [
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
  ],
  party_contact: [
    { column: 'value', kind: 'null', notNullFallback: 'marker' },
    { column: 'value_encrypted', kind: 'null' },
    { column: 'value_hmac', kind: 'null' },
    { column: 'metadata', kind: 'null' },
    { column: 'is_primary', kind: 'false' },
    { column: 'verified_at', kind: 'null' },
  ],
  subscribers: [
    { column: 'document_type', kind: 'null' },
    { column: 'document_number_encrypted', kind: 'null' },
    { column: 'document_number_hmac', kind: 'null' },
    { column: 'document_number_hash', kind: 'legacy-hash', marker: 'subscriber-document' },
    { column: 'email_hmac', kind: 'null' },
    { column: 'email_hash', kind: 'legacy-hash', marker: 'subscriber-email' },
    { column: 'phone_hmac', kind: 'null' },
    { column: 'phone_hash', kind: 'legacy-hash', marker: 'subscriber-phone' },
    { column: 'first_name', kind: 'null' },
    { column: 'last_name', kind: 'null' },
    { column: 'stratum', kind: 'null' },
    { column: 'birth_date', kind: 'null' },
    { column: 'nit', kind: 'null' },
    { column: 'nit_verification_digit', kind: 'null' },
    { column: 'business_name', kind: 'null' },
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
  users: [
    { column: 'first_name', kind: 'null' },
    { column: 'last_name', kind: 'null' },
    { column: 'phone', kind: 'null' },
    { column: 'job_title', kind: 'null' },
    { column: 'document_type', kind: 'null' },
    { column: 'document_number', kind: 'null' },
    { column: 'avatar_url', kind: 'null' },
    { column: 'email_hash', kind: 'legacy-hash', marker: 'user-email' },
  ],
};

const CONSERVATION_DUTY_MESSAGE =
  'La solicitud requiere una decisión de no procedencia por deber de conservación.';
const EXPEDIENTE_CHILD_TABLES = ['contact_attempts', 'consent_records', 'coverage_checks'] as const;

/** Error de alcance/configuración con texto redactado y apto para stdout/stderr. */
class AnonymizeTitularCliError extends Error {}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

/** TypeORM/Postgres devuelve los UPDATE/DELETE con RETURNING como [filas, rowCount]. */
function updateReturningRows<T extends Record<string, unknown>>(result: unknown): T[] {
  if (!Array.isArray(result)) return [];
  if (result.length === 2 && Array.isArray(result[0]) && typeof result[1] === 'number') {
    return result[0] as T[];
  }
  return result as T[];
}

function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

function requiredOptionValue(argv: string[], index: number, name: string): string {
  const value = argv[index + 1];
  if (!value || value.startsWith('--'))
    throw new AnonymizeTitularCliError(`${name} requiere un valor.`);
  return value;
}

/** Parser estricto de flags. Los expedientes pueden repetirse; el resto no. */
export function parseAnonymizeTitularArgs(argv: string[]): AnonymizeTitularFlags {
  const flags: AnonymizeTitularFlags = {
    tenant: null,
    requestId: null,
    expedienteIds: [],
    confirmUnmatched: false,
    mode: 'dry-run',
    help: false,
    verifyOnly: false,
  };
  const seen = new Set<string>();
  let modeSeen = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === '--help' || arg === '-h') {
      flags.help = true;
      continue;
    }
    if (arg === '--confirm-unmatched') {
      if (flags.confirmUnmatched)
        throw new AnonymizeTitularCliError('--confirm-unmatched no se puede repetir.');
      flags.confirmUnmatched = true;
      continue;
    }
    if (arg === '--with-request-ids') {
      if (flags.withRequestIds)
        throw new AnonymizeTitularCliError('--with-request-ids no se puede repetir.');
      flags.withRequestIds = true;
      continue;
    }
    if (arg === '--verify-only') {
      if (flags.verifyOnly || modeSeen) {
        throw new AnonymizeTitularCliError('Usa --verify-only sin --dry-run ni --apply.');
      }
      flags.verifyOnly = true;
      continue;
    }
    if (arg === '--dry-run' || arg === '--apply') {
      if (flags.verifyOnly) {
        throw new AnonymizeTitularCliError('Usa --verify-only sin --dry-run ni --apply.');
      }
      if (modeSeen) throw new AnonymizeTitularCliError('Usa solo uno de --dry-run o --apply.');
      modeSeen = true;
      flags.mode = arg === '--apply' ? 'apply' : 'dry-run';
      continue;
    }

    const equalsIndex = arg.indexOf('=');
    const name = equalsIndex >= 0 ? arg.slice(0, equalsIndex) : arg;
    const inlineValue = equalsIndex >= 0 ? arg.slice(equalsIndex + 1) : null;
    if (name !== '--tenant' && name !== '--request' && name !== '--expediente') {
      throw new AnonymizeTitularCliError('Argumento desconocido; revisa --help.');
    }
    const value = (inlineValue ?? requiredOptionValue(argv, index, name)).trim();
    if (!value || value.startsWith('--'))
      throw new AnonymizeTitularCliError(`${name} requiere un valor.`);
    if (inlineValue === null) index += 1;

    if (name === '--expediente') {
      if (!isUuid(value))
        throw new AnonymizeTitularCliError('--expediente requiere un UUID válido.');
      if (!flags.expedienteIds.includes(value.toLowerCase())) {
        flags.expedienteIds.push(value.toLowerCase());
      }
      continue;
    }
    if (seen.has(name)) throw new AnonymizeTitularCliError(`${name} no se puede repetir.`);
    seen.add(name);
    if (name === '--request') {
      if (!isUuid(value)) throw new AnonymizeTitularCliError('--request requiere un UUID válido.');
      flags.requestId = value.toLowerCase();
    } else {
      if (!UUID_PATTERN.test(value) && !TENANT_SLUG_PATTERN.test(value)) {
        throw new AnonymizeTitularCliError('--tenant requiere UUID o slug válido.');
      }
      flags.tenant = value.toLowerCase();
    }
  }

  if (
    flags.verifyOnly &&
    (flags.requestId || flags.expedienteIds.length || flags.confirmUnmatched)
  ) {
    throw new AnonymizeTitularCliError(
      '--verify-only requiere solo --tenant; no acepta solicitud ni expedientes.',
    );
  }
  if (flags.withRequestIds && !flags.verifyOnly) {
    throw new AnonymizeTitularCliError('--with-request-ids solo se usa con --verify-only.');
  }

  return flags;
}

function buildReport(mode: AnonymizeTitularMode): AnonymizeTitularReport {
  return {
    mode,
    labels: {
      privacyMediaAssets: 'conservada (prueba de autorización)',
    },
    totals: {
      potentialLeads: 0,
      expedienteRecords: 0,
      contactAttempts: 0,
      consentRecords: 0,
      coverageChecks: 0,
      parties: 0,
      partyContacts: 0,
      subscribers: 0,
      users: 0,
      privacyMediaAssets: 0,
      stratumMediaAssets: 0,
      unmatchedExpedientes: 0,
      reviewedUnlinkedSubscribers: 0,
    },
    changed: {
      expedienteRecords: 0,
      contactAttempts: 0,
      consentRecords: 0,
      coverageChecks: 0,
      parties: 0,
      partyContacts: 0,
      subscribers: 0,
      users: 0,
      privacyMediaAssets: 0,
      stratumMediaAssets: 0,
    },
    verification: { residualFields: null, activeMediaAssets: 0 },
    applied: false,
  };
}

async function tenantColumns(queryRunner: QueryRunner): Promise<Map<string, TenantColumn>> {
  const rows = (await queryRunner.query(`
    SELECT table_name, column_name, is_nullable, data_type, udt_name
      FROM information_schema.columns
     WHERE table_schema = current_schema()
  `)) as TenantColumn[];
  return new Map(rows.map((row) => [`${row.table_name}.${row.column_name}`, row]));
}

function columnOf(columns: Map<string, TenantColumn>, table: string, column: string) {
  return columns.get(`${table}.${column}`);
}

function tableExists(columns: Map<string, TenantColumn>, table: string): boolean {
  return [...columns.keys()].some((key) => key.startsWith(`${table}.`));
}

async function countRows(
  queryRunner: QueryRunner,
  table: string,
  whereSql: string,
  parameters: unknown[],
): Promise<number> {
  const rows = (await queryRunner.query(
    `SELECT COUNT(*)::int AS count FROM ${quoteIdentifier(table)} WHERE ${whereSql}`,
    parameters,
  )) as Array<{ count: number }>;
  return rows[0]?.count ?? 0;
}

function getExpectedValue(rule: FieldRule, column: TenantColumn): ExpectedValue {
  if (rule.kind === 'null') {
    if (column.is_nullable === 'YES') return { kind: 'null' };
    if (rule.notNullFallback === 'marker') {
      return { kind: 'value', value: ANONYMIZED };
    }
    if (rule.notNullFallback === 'encrypted-marker') {
      return { kind: 'encrypted-marker', marker: ANONYMIZED };
    }
    if (rule.notNullFallback === 'empty-json' || column.data_type === 'jsonb') {
      return { kind: 'json-empty' };
    }
    if (rule.notNullFallback === 'legacy-hash') {
      return { kind: 'legacy-hash', marker: rule.marker ?? ANONYMIZED };
    }
    if (column.data_type === 'text' || column.data_type === 'character varying') {
      return { kind: 'value', value: ANONYMIZED };
    }
    throw new AnonymizeTitularCliError(
      `La columna ${column.table_name}.${column.column_name} no admite NULL.`,
    );
  }
  if (rule.kind === 'marker') return { kind: 'value', value: ANONYMIZED };
  if (rule.kind === 'false') return { kind: 'value', value: false };
  if (rule.kind === 'empty-json') return { kind: 'json-empty' };
  if (rule.kind === 'encrypted-marker') {
    return { kind: 'encrypted-marker', marker: rule.marker ?? ANONYMIZED };
  }
  if (column.is_nullable === 'YES') return { kind: 'null' };
  return { kind: 'legacy-hash', marker: rule.marker ?? ANONYMIZED };
}

function sqlValue(expected: ExpectedValue, id: string, keys: AnonymizeTitularKeys): unknown {
  if (expected.kind === 'null') return null;
  if (expected.kind === 'value') return expected.value;
  if (expected.kind === 'json-empty') return '{}';
  if (expected.kind === 'encrypted-marker') {
    return encryptAes256Gcm(expected.marker, keys.activeEncryptionKey);
  }
  return createHash('sha256').update(`${expected.marker}:${id}`, 'utf8').digest('hex');
}

function equalExpected(
  current: unknown,
  expected: ExpectedValue,
  id: string,
  keys: AnonymizeTitularKeys,
): boolean {
  if (expected.kind === 'null') return current === null;
  if (expected.kind === 'value') return current === expected.value;
  if (expected.kind === 'json-empty') {
    if (current === null) return false;
    try {
      const value = typeof current === 'string' ? JSON.parse(current) : current;
      return typeof value === 'object' && value !== null && Object.keys(value).length === 0;
    } catch {
      return false;
    }
  }
  if (expected.kind === 'legacy-hash') {
    return (
      current === createHash('sha256').update(`${expected.marker}:${id}`, 'utf8').digest('hex')
    );
  }
  if (typeof current !== 'string' || current.length === 0) return false;
  try {
    const clear = decryptAes256Gcm(current, keys.activeEncryptionKey, keys.previousEncryptionKey);
    return clear === expected.marker;
  } catch {
    return false;
  }
}

async function updateFixedFields(
  queryRunner: QueryRunner,
  table: string,
  ids: string[],
  fields: PlannedField[],
  columns: Map<string, TenantColumn>,
  keys: AnonymizeTitularKeys,
): Promise<string[]> {
  if (ids.length === 0 || fields.length === 0) return [];
  const values: unknown[] = [];
  const assignments: string[] = [];
  const dirtyConditions: string[] = [];
  for (const field of fields) {
    const parameter = values.length + 1;
    if (field.expected.kind === 'json-empty') {
      values.push('{}');
      assignments.push(`${quoteIdentifier(field.column)} = $${parameter}::jsonb`);
      dirtyConditions.push(
        `${quoteIdentifier(field.column)} IS DISTINCT FROM $${parameter}::jsonb`,
      );
    } else {
      values.push(sqlValue(field.expected, '', keys));
      assignments.push(`${quoteIdentifier(field.column)} = $${parameter}`);
      dirtyConditions.push(`${quoteIdentifier(field.column)} IS DISTINCT FROM $${parameter}`);
    }
  }
  const idsParameter = values.length + 1;
  values.push(ids);
  const updatedAt = columnOf(columns, table, 'updated_at');
  const result: unknown = await queryRunner.query(
    `UPDATE ${quoteIdentifier(table)}
        SET ${assignments.join(', ')}${updatedAt ? ", \"updated_at\" = GREATEST(date_trunc('milliseconds', clock_timestamp()), date_trunc('milliseconds', \"updated_at\") + interval '1 millisecond')" : ''}
      WHERE "id" = ANY($${idsParameter}::uuid[])
        AND (${dirtyConditions.join(' OR ')})
      RETURNING "id"`,
    values,
  );
  const rows = updateReturningRows<{ id: string }>(result);
  return rows.map((row) => String(row.id));
}

function planTableFields(
  table: string,
  ids: string[],
  columns: Map<string, TenantColumn>,
): PlannedField[] {
  const tableRules = PERSONAL_RULES[table] ?? [];
  const planned: PlannedField[] = [];
  for (const rule of tableRules) {
    const column = columnOf(columns, table, rule.column);
    if (!column) continue;
    planned.push({ column: rule.column, expected: getExpectedValue(rule, column) });
  }
  if (table === 'party') {
    const documentColumn = columnOf(columns, table, 'document_number');
    if (documentColumn && ids.length > 0) {
      planned.push({
        column: 'document_number',
        expected: { kind: 'encrypted-marker', marker: `${ANONYMIZED}:` },
      });
    }
  }
  return planned;
}

async function readRowsForFields(
  queryRunner: QueryRunner,
  table: string,
  ids: string[],
  fields: PlannedField[],
): Promise<Array<Record<string, unknown>>> {
  if (ids.length === 0 || fields.length === 0) return [];
  const selectedColumns = [...new Set(['id', ...fields.map((field) => field.column)])];
  return (await queryRunner.query(
    `SELECT ${selectedColumns.map(quoteIdentifier).join(', ')}
       FROM ${quoteIdentifier(table)}
      WHERE "id" = ANY($1::uuid[])
      FOR UPDATE`,
    [ids],
  )) as Array<Record<string, unknown>>;
}

function expectedForRow(field: PlannedField, id: string): ExpectedValue {
  if (field.column === 'document_number' && field.expected.kind === 'encrypted-marker') {
    return { kind: 'encrypted-marker', marker: `${ANONYMIZED}:${id}` };
  }
  if (field.expected.kind === 'legacy-hash') {
    return { kind: 'legacy-hash', marker: field.expected.marker };
  }
  return field.expected;
}

async function anonymizeTable(
  queryRunner: QueryRunner,
  table: string,
  ids: string[],
  columns: Map<string, TenantColumn>,
  keys: AnonymizeTitularKeys,
  mode: AnonymizeTitularMode,
): Promise<{ selected: number; changed: number; residual: number }> {
  if (ids.length === 0 || !tableExists(columns, table)) {
    return { selected: 0, changed: 0, residual: 0 };
  }
  const fields = planTableFields(table, ids, columns);
  const currentRows = await readRowsForFields(queryRunner, table, ids, fields);
  const perRowFields = fields.filter(
    (field) => field.expected.kind === 'encrypted-marker' || field.expected.kind === 'legacy-hash',
  );
  const fixedFields = fields.filter((field) => !perRowFields.includes(field));
  const changedIds = new Set<string>();
  let residual = 0;

  if (mode === 'apply') {
    for (const id of await updateFixedFields(queryRunner, table, ids, fixedFields, columns, keys)) {
      changedIds.add(id);
    }
  }

  for (const row of currentRows) {
    const id = String(row['id']);
    for (const field of fields) {
      const expected = expectedForRow(field, id);
      const current = row[field.column];
      if (!equalExpected(current, expected, id, keys)) {
        residual += 1;
        if (
          mode === 'apply' &&
          (expected.kind === 'encrypted-marker' || expected.kind === 'legacy-hash')
        ) {
          const nextValue = sqlValue(expected, id, keys);
          const updateResult: unknown = await queryRunner.query(
            `UPDATE ${quoteIdentifier(table)}
                SET ${quoteIdentifier(field.column)} = $2${columnOf(columns, table, 'updated_at') ? ", \"updated_at\" = GREATEST(date_trunc('milliseconds', clock_timestamp()), date_trunc('milliseconds', \"updated_at\") + interval '1 millisecond')" : ''}
              WHERE "id" = $1 AND ${quoteIdentifier(field.column)} IS DISTINCT FROM $2
              RETURNING "id"`,
            [id, nextValue],
          );
          const updates = updateReturningRows<{ id: string }>(updateResult);
          for (const update of updates) changedIds.add(String(update.id));
        }
      }
    }
  }

  if (mode === 'apply') {
    const rows = await readRowsForFields(queryRunner, table, ids, fields);
    residual = 0;
    for (const row of rows) {
      const id = String(row['id']);
      for (const field of fields) {
        if (!equalExpected(row[field.column], expectedForRow(field, id), id, keys)) residual += 1;
      }
    }
  }
  return { selected: currentRows.length, changed: changedIds.size, residual };
}

async function selectChildIds(
  queryRunner: QueryRunner,
  columns: Map<string, TenantColumn>,
  table: (typeof EXPEDIENTE_CHILD_TABLES)[number],
  expedienteIds: string[],
): Promise<string[]> {
  if (expedienteIds.length === 0 || !tableExists(columns, table)) return [];
  if (!columnOf(columns, table, 'expediente_id')) return [];
  const rows = (await queryRunner.query(
    `SELECT id::text FROM ${quoteIdentifier(table)}
      WHERE expediente_id = ANY($1::uuid[]) FOR UPDATE`,
    [expedienteIds],
  )) as Array<{ id: string }>;
  return rows.map((row) => row.id);
}

async function safeUpdateMedia(
  queryRunner: QueryRunner,
  ids: string[],
  tenantSchema: string,
  usage: 'stratum_evidence',
  mode: AnonymizeTitularMode,
): Promise<{ selected: number; changed: number; active: number }> {
  if (ids.length === 0) return { selected: 0, changed: 0, active: 0 };
  const table = (await queryRunner.query(
    `SELECT to_regclass('public.media_assets') IS NOT NULL AS present`,
  )) as Array<{ present: boolean }>;
  if (table[0]?.present !== true)
    throw new AnonymizeTitularCliError(
      'La tabla Media no está disponible para verificar la evidencia.',
    );
  const selectedRows = (await queryRunner.query(
    `SELECT id FROM public.media_assets
      WHERE id = ANY($1::uuid[]) AND tenant_schema = $2 AND usage = $3
      FOR UPDATE`,
    [ids, tenantSchema, usage],
  )) as Array<{ id: string }>;
  if (selectedRows.length !== new Set(ids).size) {
    throw new AnonymizeTitularCliError('No se pudo verificar toda la evidencia Media del alcance.');
  }
  let changed = 0;
  if (mode === 'apply') {
    const updateResult: unknown = await queryRunner.query(
      `UPDATE public.media_assets
          SET deleted_at = COALESCE(deleted_at, CURRENT_TIMESTAMP)
        WHERE id = ANY($1::uuid[]) AND tenant_schema = $2 AND usage = $3 AND deleted_at IS NULL
        RETURNING id`,
      [selectedRows.map((row) => row.id), tenantSchema, usage],
    );
    const updated = updateReturningRows<{ id: string }>(updateResult);
    changed = updated.length;
  }
  const activeRows = (await queryRunner.query(
    `SELECT COUNT(*)::int AS count FROM public.media_assets
      WHERE id = ANY($1::uuid[]) AND tenant_schema = $2 AND usage = $3 AND deleted_at IS NULL`,
    [selectedRows.map((row) => row.id), tenantSchema, usage],
  )) as Array<{ count: number }>;
  return {
    selected: selectedRows.length,
    changed,
    active: activeRows[0]?.count ?? 0,
  };
}

async function stratumEvidenceMediaIds(
  queryRunner: QueryRunner,
  columns: Map<string, TenantColumn>,
  subscriberIds: string[],
): Promise<string[]> {
  const stratumCandidates: string[] = [];
  if (
    subscriberIds.length > 0 &&
    tableExists(columns, 'contracts') &&
    columnOf(columns, 'contracts', 'stratum_evidence_media_id') &&
    columnOf(columns, 'contracts', 'subscriber_id')
  ) {
    const rows = (await queryRunner.query(
      `SELECT stratum_evidence_media_id::text AS id
         FROM contracts
        WHERE subscriber_id = ANY($1::uuid[]) AND stratum_evidence_media_id IS NOT NULL
        FOR SHARE`,
      [subscriberIds],
    )) as Array<{ id: string }>;
    stratumCandidates.push(...rows.map((row) => row.id));
  }
  const uniqueStratumCandidates = [...new Set(stratumCandidates)];
  let stratumSafe = uniqueStratumCandidates;
  if (uniqueStratumCandidates.length > 0) {
    const otherRows = (await queryRunner.query(
      `SELECT stratum_evidence_media_id::text AS id
         FROM contracts
        WHERE stratum_evidence_media_id = ANY($1::uuid[])
          AND subscriber_id <> ALL($2::uuid[])
        FOR SHARE`,
      [uniqueStratumCandidates, subscriberIds],
    )) as Array<{ id: string }>;
    const shared = new Set(otherRows.map((row) => row.id));
    stratumSafe = stratumSafe.filter((id) => !shared.has(id));
  }
  return stratumSafe;
}

async function updateUniqueUserFields(
  queryRunner: QueryRunner,
  users: UserRow[],
  columns: Map<string, TenantColumn>,
  keys: AnonymizeTitularKeys,
  mode: AnonymizeTitularMode,
): Promise<{ selected: number; changed: number; residual: number }> {
  if (users.length === 0) return { selected: 0, changed: 0, residual: 0 };
  const emailColumn = columnOf(columns, 'users', 'email');
  const emailHmacColumn = columnOf(columns, 'users', 'email_hmac');
  if (!emailColumn || !emailHmacColumn) {
    throw new AnonymizeTitularCliError(
      'El tenant no tiene las columnas únicas de correo requeridas para users.',
    );
  }
  const personalFields = planTableFields(
    'users',
    users.map((user) => user.id),
    columns,
  );
  const fields: PlannedField[] = [
    ...personalFields,
    { column: 'email', expected: { kind: 'value', value: '' } },
    { column: 'email_hmac', expected: { kind: 'value', value: '' } },
  ];
  const changedUserIds = new Set<string>();
  let residual = 0;
  for (const user of users) {
    const email = `anon+${user.id}@anon.invalid`;
    const emailHmac = hmacPii(email, keys.hashKey);
    const currentRows = (await queryRunner.query(
      `SELECT ${['id', ...fields.map((field) => field.column)].map(quoteIdentifier).join(', ')}
         FROM users WHERE id = $1 FOR UPDATE`,
      [user.id],
    )) as Array<Record<string, unknown>>;
    const current = currentRows[0];
    if (!current) continue;
    const plannedValues = new Map<string, unknown>();
    for (const field of fields) {
      const expected =
        field.column === 'email'
          ? ({ kind: 'value', value: email } as ExpectedValue)
          : field.column === 'email_hmac'
            ? ({ kind: 'value', value: emailHmac } as ExpectedValue)
            : expectedForRow(field, user.id);
      plannedValues.set(field.column, sqlValue(expected, user.id, keys));
      if (!equalExpected(current[field.column], expected, user.id, keys)) residual += 1;
    }
    if (mode === 'apply') {
      const dirtyFields = fields.filter((field) => {
        const expected =
          field.column === 'email'
            ? ({ kind: 'value', value: email } as ExpectedValue)
            : field.column === 'email_hmac'
              ? ({ kind: 'value', value: emailHmac } as ExpectedValue)
              : expectedForRow(field, user.id);
        return !equalExpected(current[field.column], expected, user.id, keys);
      });
      if (dirtyFields.length > 0) {
        const values: unknown[] = [user.id];
        const assignments: string[] = [];
        for (const field of dirtyFields) {
          values.push(plannedValues.get(field.column));
          assignments.push(`${quoteIdentifier(field.column)} = $${values.length}`);
        }
        if (columnOf(columns, 'users', 'updated_at')) {
          assignments.push(
            "\"updated_at\" = GREATEST(date_trunc('milliseconds', clock_timestamp()), date_trunc('milliseconds', \"updated_at\") + interval '1 millisecond')",
          );
        }
        const updateResult: unknown = await queryRunner.query(
          `UPDATE users SET ${assignments.join(', ')} WHERE id = $1 RETURNING id`,
          values,
        );
        const updated = updateReturningRows<{ id: string }>(updateResult);
        for (const updatedUser of updated) changedUserIds.add(String(updatedUser.id));
      }
    }
  }
  if (mode === 'apply') {
    residual = 0;
    for (const user of users) {
      const email = `anon+${user.id}@anon.invalid`;
      const emailHmac = hmacPii(email, keys.hashKey);
      const rows = (await queryRunner.query(
        `SELECT ${['id', ...fields.map((field) => field.column)].map(quoteIdentifier).join(', ')}
           FROM users WHERE id = $1`,
        [user.id],
      )) as Array<Record<string, unknown>>;
      const row = rows[0];
      if (!row) {
        residual += fields.length;
        continue;
      }
      for (const field of fields) {
        const expected =
          field.column === 'email'
            ? ({ kind: 'value', value: email } as ExpectedValue)
            : field.column === 'email_hmac'
              ? ({ kind: 'value', value: emailHmac } as ExpectedValue)
              : expectedForRow(field, user.id);
        if (!equalExpected(row[field.column], expected, user.id, keys)) residual += 1;
      }
    }
  }
  return { selected: users.length, changed: changedUserIds.size, residual };
}

async function findUserRows(
  queryRunner: QueryRunner,
  columns: Map<string, TenantColumn>,
  userIds: string[],
): Promise<UserRow[]> {
  if (userIds.length === 0) return [];
  if (!tableExists(columns, 'users') || !columnOf(columns, 'users', 'deleted_at')) {
    throw new AnonymizeTitularCliError('No se puede comprobar la baja de las cuentas enlazadas.');
  }
  const rows = (await queryRunner.query(
    `SELECT id::text, deleted_at FROM users WHERE id = ANY($1::uuid[]) FOR UPDATE`,
    [userIds],
  )) as UserRow[];
  if (rows.length !== userIds.length) {
    throw new AnonymizeTitularCliError('No se pudieron comprobar todas las cuentas enlazadas.');
  }
  const activeCount = rows.filter((row) => row.deleted_at === null).length;
  if (activeCount > 0) {
    throw new AnonymizeTitularCliError(
      `Hay ${activeCount} cuenta(s) enlazada(s) activa(s); no se aplicaron cambios.`,
    );
  }
  return rows;
}

async function countChildRows(
  queryRunner: QueryRunner,
  columns: Map<string, TenantColumn>,
  table: (typeof EXPEDIENTE_CHILD_TABLES)[number],
  expedienteIds: string[],
): Promise<number> {
  if (expedienteIds.length === 0 || !tableExists(columns, table)) return 0;
  if (!columnOf(columns, table, 'expediente_id')) return 0;
  return countRows(queryRunner, table, 'expediente_id = ANY($1::uuid[])', [expedienteIds]);
}

/** Expedientes que esta solicitud ya marcó: `--apply --request` los remedia sin `--expediente` (R2). */
async function findMarkedExpedienteIds(
  queryRunner: QueryRunner,
  columns: Map<string, TenantColumn>,
  requestId: string,
): Promise<string[]> {
  if (
    !tableExists(columns, 'expediente_records') ||
    !columnOf(columns, 'expediente_records', 'anonymized_request_id')
  ) {
    return [];
  }
  const rows = (await queryRunner.query(
    `SELECT id::text AS id FROM expediente_records
       WHERE anonymized_request_id = $1::uuid ORDER BY id::text FOR SHARE`,
    [requestId],
  )) as Array<{ id: string }>;
  return [...new Set(rows.map((row) => String(row.id).toLowerCase()))];
}

/** Suscriptores que esta solicitud ya marcó: mismo alcance de remediación (R2). */
async function findMarkedSubscriberRows(
  queryRunner: QueryRunner,
  columns: Map<string, TenantColumn>,
  requestId: string,
): Promise<SubscriberRow[]> {
  if (
    !tableExists(columns, 'subscribers') ||
    !columnOf(columns, 'subscribers', 'anonymized_request_id')
  ) {
    return [];
  }
  const userIdSelect = columnOf(columns, 'subscribers', 'user_id')
    ? 'user_id::text'
    : 'NULL::text AS user_id';
  const rows = (await queryRunner.query(
    `SELECT id::text, ${userIdSelect}
       FROM subscribers WHERE anonymized_request_id = $1::uuid ORDER BY id::text FOR SHARE`,
    [requestId],
  )) as SubscriberRow[];
  return rows;
}

type UnlinkedSubscriberReader = Pick<CrmTitularErasureParticipant, 'findUnlinkedSubscribers'>;

/**
 * Mismo deber que la API y el vencimiento: en las fichas del alcance, cada una con su documento, y en
 * las fichas y los suscriptores sin ficha que tengan alguno de `documents`. Estos solo cuentan para
 * esto: el CLI no los anonimiza.
 */
async function assertNoConservationDuty(
  { manager }: QueryRunner,
  scope: Array<[partyId: string | null, document: TitularDocument | null]>,
  documents: TitularDocument[],
  crm: UnlinkedSubscriberReader,
): Promise<void> {
  const targets = [...scope];
  for (const document of documents) {
    if (!document.hmac) continue;
    targets.push([null, document]);
    const matches = await new TitularPartyReadAdapter().findByDocument(
      document.type,
      document.hmac,
      { manager, lock: false },
    );
    // Sin tipo no se puede descartar ninguna.
    for (const { id, sameType } of matches)
      if (sameType || !document.type) targets.push([id, document]);
  }
  const duty = new ConservationDutyService(
    new CrmContractStandingReadAdapter(crm),
    new BillingStandingReadAdapter(),
    new PqrRetentionReadAdapter(),
  );
  try {
    for (const [partyId, document] of targets) {
      if (await duty.hasDuty(manager, partyId, document))
        throw new AnonymizeTitularCliError(CONSERVATION_DUTY_MESSAGE);
    }
  } catch (error) {
    // Un reloj sin conciliar trae un mensaje redactado; lo demás sigue sin exponerse.
    if (error instanceof HttpException) throw new AnonymizeTitularCliError(error.message);
    throw error;
  }
}

/** Sin deber que los conserve, los datos de un suscriptor sin ficha quedarían fuera del borrado. */
async function assertNoUnlinkedSubscribers(
  queryRunner: QueryRunner,
  documents: TitularDocument[],
  crm: UnlinkedSubscriberReader,
  confirmUnmatched: boolean,
): Promise<number> {
  const doubtful = new Set<string>();
  for (const document of documents) {
    const found = await crm.findUnlinkedSubscribers(queryRunner, document);
    const own = found.filter(({ proven }) => proven).length;
    if (own > 0) {
      throw new AnonymizeTitularCliError(
        `Hay ${own} suscriptor(es) sin ficha con el documento del titular: escala el caso a soporte técnico. No se aplicaron cambios.`,
      );
    }
    for (const { id } of found) doubtful.add(id);
  }
  if (doubtful.size > 0 && !confirmUnmatched) {
    throw new AnonymizeTitularCliError(
      `Hay ${doubtful.size} suscriptor(es) sin ficha que pueden ser del titular (mismo número con otro tipo de documento, NIT que solo difiere en el dígito de verificación o número que no se puede leer): comprueba de quién son, registra el motivo en el ticket y usa --confirm-unmatched. No se aplicaron cambios.`,
    );
  }
  return doubtful.size;
}

async function anonymizeTitularInTransaction(
  queryRunner: QueryRunner,
  tenantSchema: string,
  requestId: string,
  expedienteIds: string[],
  confirmUnmatched: boolean,
  mode: AnonymizeTitularMode,
  keys: AnonymizeTitularKeys,
): Promise<AnonymizeTitularReport> {
  const columns = await tenantColumns(queryRunner);
  if (
    !tableExists(columns, 'data_subject_requests') ||
    !tableExists(columns, 'expediente_records')
  ) {
    throw new AnonymizeTitularCliError(
      'El tenant no tiene las tablas necesarias para privacidad y expedientes.',
    );
  }
  if (mode === 'apply') {
    await queryRunner.query(`SELECT set_config('iwana.titular_erasure', 'on', true)`);
  }
  const request = (await queryRunner.query(
    `SELECT id::text, party_id::text, requester_kind, requester_document_type,
            requester_document_hmac
       FROM data_subject_requests WHERE id = $1::uuid FOR SHARE`,
    [requestId],
  )) as RequestRow[];
  if (!request[0]) throw new AnonymizeTitularCliError('No se encontró la solicitud indicada.');
  const requestRow = request[0];
  const partyId = requestRow.party_id;
  const config = new ConfigService(process.env);
  const partyParticipant = new PartyTitularErasureParticipant(config);
  // El documento de la solicitud es de quien la presenta: si no es el titular, vale el de su ficha.
  let titularDocument: TitularDocument = { type: null, hmac: null };
  if (requestRow.requester_kind === 'TITULAR') {
    titularDocument = {
      type: requestRow.requester_document_type,
      hmac: requestRow.requester_document_hmac,
    };
  }
  const partyDocument = partyId && (await partyParticipant.document(partyId, queryRunner));
  const partyAnonymized = Boolean(partyDocument && partyDocument.anonymized);
  // El de la ficha asignada aunque no concilie: confirmar no cambia de quién es.
  const ownDocument = partyDocument && !partyAnonymized ? partyDocument : titularDocument;
  // Una ficha ya anonimizada no tiene número: al remediar vale el de la solicitud.
  if (partyDocument && !partyAnonymized) {
    if (isTitularNumberReconciled(titularDocument, partyDocument)) {
      titularDocument = partyDocument;
    } else if (confirmUnmatched) {
      titularDocument = { type: null, hmac: null };
    } else {
      throw new AnonymizeTitularCliError(
        'El documento de la ficha falta o no es el de la solicitud; registra el motivo en el ticket y usa --confirm-unmatched. No se aplicaron cambios.',
      );
    }
  }

  let potentialLeads = 0;
  if (tableExists(columns, 'potential_leads')) {
    await queryRunner.query(`LOCK TABLE potential_leads IN SHARE MODE`);
    potentialLeads = await countRows(queryRunner, 'potential_leads', 'TRUE', []);
    if (potentialLeads > 0) {
      throw new AnonymizeTitularCliError(
        `potential_leads contiene ${potentialLeads} fila(s); no se aplicaron cambios.`,
      );
    }
  }

  const markedExpedienteIds = await findMarkedExpedienteIds(queryRunner, columns, requestId);
  const markedExpedienteSet = new Set(markedExpedienteIds);
  const effectiveExpedienteIds = [...new Set([...expedienteIds, ...markedExpedienteIds])].sort();

  const adapter = createErasureAdapter(config);
  await adapter.lockScope(
    {
      requestId,
      partyId,
      requesterDocumentHmac: titularDocument.hmac,
      expedienteIds: effectiveExpedienteIds,
    },
    { manager: queryRunner.manager },
  );

  let expedienteRows: ExpedienteRow[] = [];
  if (effectiveExpedienteIds.length > 0) {
    const hmacColumn = columnOf(columns, 'expediente_records', 'document_number_hmac');
    const hmacSelect = hmacColumn ? 'document_number_hmac' : 'NULL::text AS document_number_hmac';
    expedienteRows = (await queryRunner.query(
      `SELECT id::text, ${hmacSelect}
         FROM expediente_records WHERE id = ANY($1::uuid[]) FOR UPDATE`,
      [effectiveExpedienteIds],
    )) as ExpedienteRow[];
    if (expedienteRows.length !== effectiveExpedienteIds.length) {
      throw new AnonymizeTitularCliError(
        `No se encontraron ${effectiveExpedienteIds.length - expedienteRows.length} expediente(s) indicados; no se aplicaron cambios.`,
      );
    }
  }
  if (columnOf(columns, 'subscribers', 'expediente_id')) {
    // Lo ya marcado por esta solicitud es remediación: no se vuelve a decidir de quién es.
    const foreignExpedientes = await countRows(
      queryRunner,
      'subscribers',
      'expediente_id = ANY($1::uuid[]) AND (party_id = $2::uuid) IS NOT TRUE',
      [effectiveExpedienteIds.filter((id) => !markedExpedienteSet.has(id)), partyId],
    );
    if (foreignExpedientes > 0) {
      throw new AnonymizeTitularCliError(
        'Un expediente indicado está enlazado a un suscriptor que no es de la ficha de la solicitud; corrige el enlace o retíralo. No se aplicaron cambios.',
      );
    }
  }

  const crmParticipant = new CrmTitularErasureParticipant(config);
  const matching = titularDocument.hmac
    ? await crmParticipant.findExpedientesByDocument(
        queryRunner,
        titularDocument,
        partyId ? [partyId] : [],
      )
    : [];
  // Contra una ficha ya anonimizada no se puede probar que un expediente suelto sea suyo.
  const ownExpedientes = new Set(
    matching.filter(({ own, linked }) => own && (linked || !partyAnonymized)).map(({ id }) => id),
  );
  let unmatchedExpedientes = 0;
  for (const row of expedienteRows) {
    // Ya marcado por esta solicitud: es remediación, no un alcance nuevo sin HMAC.
    if (markedExpedienteSet.has(String(row.id).toLowerCase())) continue;
    if (ownExpedientes.has(row.id)) continue;
    if (!row.document_number_hmac && columnOf(columns, 'expediente_records', 'full_name')) {
      const priorAnonymization = await anonymizeTable(
        queryRunner,
        'expediente_records',
        [row.id],
        columns,
        keys,
        'dry-run',
      );
      if (priorAnonymization.selected === 1 && priorAnonymization.residual === 0) continue;
    }
    unmatchedExpedientes += 1;
  }

  if (partyId && !tableExists(columns, 'party'))
    throw new AnonymizeTitularCliError('El Party de la solicitud no está disponible.');
  // La ficha de la solicitud y las que esta ya marcó: no se buscan otras.
  const markedParty = columnOf(columns, 'party', 'anonymized_request_id')
    ? 'anonymized_request_id = $2::uuid'
    : '$2::uuid IS NULL';
  const partyRows = tableExists(columns, 'party')
    ? ((await queryRunner.query(
        `SELECT id::text, (${markedParty}) IS TRUE AS marked
           FROM party WHERE id = $1::uuid OR ${markedParty} ORDER BY id FOR UPDATE`,
        [partyId, requestId],
      )) as Array<{ id: string; marked: boolean }>)
    : [];
  const partyIds = partyRows.map((row) => row.id);
  if (partyId && !partyIds.includes(partyId))
    throw new AnonymizeTitularCliError('No se encontró el Party de la solicitud.');

  let subscriberRows: SubscriberRow[] = [];
  if (
    partyIds.length > 0 &&
    tableExists(columns, 'subscribers') &&
    columnOf(columns, 'subscribers', 'party_id')
  ) {
    const userIdSelect = columnOf(columns, 'subscribers', 'user_id')
      ? 'user_id::text'
      : 'NULL::text AS user_id';
    subscriberRows = (await queryRunner.query(
      `SELECT id::text, ${userIdSelect}
         FROM subscribers WHERE party_id = ANY($1::uuid[]) FOR UPDATE`,
      [partyIds],
    )) as SubscriberRow[];
  }
  const markedSubscriberRows = await findMarkedSubscriberRows(queryRunner, columns, requestId);
  for (const markedRow of markedSubscriberRows) {
    if (
      !subscriberRows.some(
        (row) => String(row.id).toLowerCase() === String(markedRow.id).toLowerCase(),
      )
    ) {
      subscriberRows.push(markedRow);
    }
  }
  subscriberRows.sort((left, right) =>
    String(left.id).toLowerCase().localeCompare(String(right.id).toLowerCase()),
  );
  const subscriberIds = subscriberRows.map((row) => row.id);
  const expedienteDocuments = await crmParticipant.findExpedienteDocuments(
    queryRunner,
    effectiveExpedienteIds,
    subscriberIds,
  );
  const foreignDocuments = expedienteDocuments.filter(
    ({ linked, type, hmac }) =>
      linked &&
      (hmac !== ownDocument.hmac || Boolean(type && ownDocument.type && type !== ownDocument.type)),
  ).length;
  if (foreignDocuments > 0) {
    throw new AnonymizeTitularCliError(
      `Hay ${foreignDocuments} expediente(s) enlazado(s) con otro documento: comprueba de quién son y corrige el enlace. No se aplicaron cambios.`,
    );
  }
  if (unmatchedExpedientes > 0 && !confirmUnmatched) {
    throw new AnonymizeTitularCliError(
      `${unmatchedExpedientes} expediente(s) sin coincidencia HMAC o de tipo de documento; registra el motivo en el ticket y usa --confirm-unmatched.`,
    );
  }
  // Todo lo anonimizó ya esta solicitud: quien tenga ahora ese número volvió como cliente.
  const remediation =
    effectiveExpedienteIds.length + partyRows.length + subscriberRows.length > 0 &&
    effectiveExpedienteIds.every((id) => markedExpedienteSet.has(id)) &&
    partyRows.every(({ marked }) => marked) &&
    subscriberRows.length === markedSubscriberRows.length;
  const scope = await adapter.resolveCliScope(
    {
      requestId,
      partyId,
      additionalPartyIds: partyIds.filter((id) => id !== partyId),
      requesterDocumentHmac: titularDocument.hmac,
      requesterDocumentType: titularDocument.type,
    },
    effectiveExpedienteIds,
    queryRunner,
    tenantSchema,
    keys,
  );
  // R2: un `--apply` con alcance vacío terminaba en exit 0 sin cambiar nada.
  // Falla cerrado solo en apply; dry-run y --verify-only no cambian.
  if (
    mode === 'apply' &&
    scope.expedienteIds.length === 0 &&
    scope.subscriberIds.length === 0 &&
    partyRows.length === 0 &&
    scope.userIds.length === 0
  ) {
    throw new AnonymizeTitularCliError(
      'El alcance de la solicitud está vacío; indica --expediente o revisa la solicitud. No se aplicaron cambios.',
    );
  }
  const userIds = scope.userIds;
  if (userIds.length > 0 && !tableExists(columns, 'users')) {
    throw new AnonymizeTitularCliError('No se puede comprobar la baja de las cuentas enlazadas.');
  }
  const users = await findUserRows(queryRunner, columns, userIds);
  const stratumMediaIds = await stratumEvidenceMediaIds(queryRunner, columns, subscriberIds);
  scope.relatedIds ??= {};
  const stratumMedia = await safeUpdateMedia(
    queryRunner,
    stratumMediaIds,
    tenantSchema,
    'stratum_evidence',
    'dry-run',
  );

  const report = buildReport(mode);
  report.totals.potentialLeads = potentialLeads;
  report.totals.expedienteRecords = expedienteRows.length;
  report.totals.contactAttempts = await countChildRows(
    queryRunner,
    columns,
    'contact_attempts',
    effectiveExpedienteIds,
  );
  report.totals.consentRecords = await countChildRows(
    queryRunner,
    columns,
    'consent_records',
    effectiveExpedienteIds,
  );
  report.totals.coverageChecks = await countChildRows(
    queryRunner,
    columns,
    'coverage_checks',
    effectiveExpedienteIds,
  );
  report.totals.parties = partyRows.length;
  report.totals.partyContacts =
    partyIds.length > 0 && tableExists(columns, 'party_contact')
      ? await countRows(queryRunner, 'party_contact', 'party_id = ANY($1::uuid[])', [partyIds])
      : 0;
  report.totals.subscribers = subscriberRows.length;
  report.totals.users = users.length;
  report.totals.stratumMediaAssets = stratumMedia.selected;
  report.totals.unmatchedExpedientes = unmatchedExpedientes;
  report.verification.activeMediaAssets = stratumMedia.active;

  const dutyDocument = remediation ? { type: null, hmac: null } : ownDocument;
  const unlinkedReader: UnlinkedSubscriberReader = {
    findUnlinkedSubscribers: (qr, document) =>
      crmParticipant.findUnlinkedSubscribers(qr, document, keys),
  };
  const dutyDocuments = [
    dutyDocument,
    // Sin tipo y con el número del titular, vale el tipo del titular.
    ...expedienteDocuments.map(({ type, hmac }) => ({
      type: type ?? (hmac === ownDocument.hmac ? ownDocument.type : null),
      hmac,
    })),
  ];
  await assertNoConservationDuty(
    queryRunner,
    partyIds.map((id) => [id, id === partyId ? dutyDocument : null]),
    dutyDocuments,
    unlinkedReader,
  );
  report.totals.reviewedUnlinkedSubscribers = await assertNoUnlinkedSubscribers(
    queryRunner,
    dutyDocuments,
    unlinkedReader,
    confirmUnmatched,
  );
  const missingExpedientes = await countRows(
    queryRunner,
    'expediente_records',
    `anonymized_at IS NULL AND id <> ALL($1::uuid[]) AND (id = ANY($2::uuid[]) OR id IN (
       SELECT expediente_id FROM subscribers WHERE id = ANY($3::uuid[])))`,
    [effectiveExpedienteIds, remediation ? [] : [...ownExpedientes], subscriberIds],
  );
  if (missingExpedientes > 0) {
    throw new AnonymizeTitularCliError(
      `Faltan ${missingExpedientes} expediente(s) del titular; indícalos con --expediente. No se aplicaron cambios.`,
    );
  }
  await crmParticipant.resolveScope(scope, queryRunner);
  // El alcance puede traer expedientes confirmados que el deber general no conoce.
  if (
    await hasPqrConservationDuty(
      new PqrRetentionReadAdapter(),
      {
        subscriberIds: scope.subscriberIds,
        contractIds: scope.relatedIds?.contractIds ?? [],
        expedienteIds: scope.expedienteIds,
      },
      queryRunner.manager,
      bogotaCivilDate(new Date()),
    )
  ) {
    throw new AnonymizeTitularCliError(CONSERVATION_DUTY_MESSAGE);
  }
  if (mode === 'dry-run' && !remediation) await adapter.assertNotSupplier(scope, queryRunner);
  const { results: participantResults, fileKeys } = await adapter.applyScope(
    scope,
    queryRunner,
    mode,
    remediation,
  );
  for (const result of participantResults) {
    if (result.selected > 0 && result.table === 'visit_requests') {
      report.totals.visitRequests = result.selected;
    }
    if (result.selected > 0 && result.table === 'schedule_events') {
      report.totals.scheduleEvents = result.selected;
    }
    if (result.selected > 0 && result.table === 'execution_orders') {
      report.totals.executionOrders = result.selected;
    }
  }
  if (mode === 'dry-run') return report;

  report.verification.activeMediaAssets = 0;
  let residualFields = 0;
  const changedKeys: Partial<Record<string, keyof AnonymizeTitularReport['changed']>> = {
    expediente_records: 'expedienteRecords',
    contact_attempts: 'contactAttempts',
    consent_records: 'consentRecords',
    coverage_checks: 'coverageChecks',
    party: 'parties',
    party_contact: 'partyContacts',
    subscribers: 'subscribers',
    users: 'users',
    'media_assets:privacy_evidence': 'privacyMediaAssets',
    'media_assets:stratum_evidence': 'stratumMediaAssets',
    visit_requests: 'visitRequests',
    schedule_events: 'scheduleEvents',
    execution_orders: 'executionOrders',
  };
  for (const result of participantResults) {
    const key = changedKeys[result.table];
    if (
      key &&
      (result.selected > 0 || !['visitRequests', 'scheduleEvents', 'executionOrders'].includes(key))
    ) {
      report.changed[key] = result.changed;
    }
    residualFields += result.residual;
    if (result.table.startsWith('media_assets:')) {
      report.verification.activeMediaAssets += result.residual;
    }
  }
  report.verification.residualFields = residualFields;
  report.applied = true;
  if (residualFields > 0 || report.verification.activeMediaAssets > 0) {
    throw new AnonymizeTitularCliError(
      'La verificación posterior encontró campos o evidencia sin anonimizar; se revirtió la transacción.',
    );
  }
  await adapter.removeFiles(fileKeys);
  return report;
}

/** Ejecuta dry-run o apply en una transacción con SET LOCAL search_path. */
export async function runWithCliTenant<T>(
  queryRunner: QueryRunner,
  schemaName: string,
  operation: () => Promise<T>,
): Promise<T> {
  const rows = (await queryRunner.query(
    'SELECT id::text AS id, slug FROM public.tenants WHERE schema_name = $1',
    [schemaName],
  )) as Array<{ id: string; slug: string }>;
  const tenant = rows[0];
  if (!tenant)
    throw new AnonymizeTitularCliError('Tenant no encontrado para el schema solicitado.');
  return TenantContext.run({ tenantId: tenant.id, tenantSlug: tenant.slug, schemaName }, operation);
}

export async function anonymizeTitularInTenantSchema(
  dataSource: DataSource,
  schemaName: string,
  requestId: string,
  expedienteIds: string[],
  confirmUnmatched: boolean,
  keys: AnonymizeTitularKeys,
  mode: AnonymizeTitularMode,
): Promise<AnonymizeTitularReport> {
  if (!isValidSchemaName(schemaName)) throw new AnonymizeTitularCliError('Schema tenant inválido.');
  if (!isUuid(requestId) || expedienteIds.some((id) => !isUuid(id))) {
    throw new AnonymizeTitularCliError('Solicitud o expediente con UUID inválido.');
  }
  return runInTenantSchema(dataSource, schemaName, (queryRunner) =>
    runWithCliTenant(queryRunner, schemaName, () =>
      anonymizeTitularInTransaction(
        queryRunner,
        schemaName,
        requestId,
        [...new Set(expedienteIds.map((id) => id.toLowerCase()))],
        confirmUnmatched,
        mode,
        keys,
      ),
    ),
  );
}

export interface AnonymizedTenantVerificationFinding {
  titularIds: string[];
  residualFields: number;
  tables: Array<{ table: string; residualFields: number }>;
}

export interface AnonymizedTenantVerificationReport {
  tenantSchema: string;
  titularesChecked: number;
  markedSubscribers: number;
  markedExpedientes: number;
  residualFields: number;
  findings: AnonymizedTenantVerificationFinding[];
}

/** Sin almacenamiento, un titular con archivos no se anonimiza: el CLI no lo conecta. */
export function createErasureAdapter(
  config: ConfigService,
  storage?: StoragePort,
): CrmPersonalDataErasureAdapter {
  return new CrmPersonalDataErasureAdapter(
    new CrmTitularErasureParticipant(config, storage),
    new PartyTitularErasureParticipant(config),
    new UserAccountErasureParticipant(config),
    new WfmTitularErasureParticipant(config),
    new ExecutionOrderTitularErasureParticipant(config),
    new OperationalTaskTitularErasureParticipant(config),
    new MediaTitularErasureParticipant(),
    new BillingTitularErasureParticipant(storage),
    new AssuranceTitularErasureParticipant(config),
    new NetworkTitularErasureParticipant(config),
    new SupplierProfileReadAdapter(),
    new MigrationTitularErasureParticipant(config),
    storage,
    new InventoryTitularErasureParticipant(config),
  );
}

async function verifyAnonymizedTenantInTransaction(
  queryRunner: QueryRunner,
  tenantSchema: string,
  keys: AnonymizeTitularKeys,
): Promise<AnonymizedTenantVerificationReport> {
  const columns = await tenantColumns(queryRunner);
  if (
    !tableExists(columns, 'subscribers') ||
    !columnOf(columns, 'subscribers', 'anonymized_at') ||
    !tableExists(columns, 'expediente_records') ||
    !columnOf(columns, 'expediente_records', 'anonymized_at')
  ) {
    throw new AnonymizeTitularCliError(
      'El tenant no tiene las marcas de anonimización requeridas.',
    );
  }

  const partyProjection = columnOf(columns, 'subscribers', 'party_id')
    ? 'party_id::text'
    : 'NULL::text AS party_id';
  const userProjection = columnOf(columns, 'subscribers', 'user_id')
    ? 'user_id::text'
    : 'NULL::text AS user_id';
  const expedienteProjection = columnOf(columns, 'subscribers', 'expediente_id')
    ? 'expediente_id::text'
    : 'NULL::text AS expediente_id';
  const requestProjection = columnOf(columns, 'subscribers', 'anonymized_request_id')
    ? 'anonymized_request_id::text'
    : 'NULL::text AS anonymized_request_id';
  const subscribers = (await queryRunner.query(
    `SELECT id::text, ${partyProjection}, ${userProjection}, ${expedienteProjection}, ${requestProjection}
       FROM subscribers WHERE anonymized_at IS NOT NULL ORDER BY id::text`,
  )) as Array<{
    id: string;
    party_id: string | null;
    user_id: string | null;
    expediente_id: string | null;
    anonymized_request_id: string | null;
  }>;
  const canResolveExpedienteParty =
    tableExists(columns, 'data_subject_requests') &&
    columnOf(columns, 'data_subject_requests', 'party_id') &&
    columnOf(columns, 'expediente_records', 'anonymized_request_id');
  const expedientes = (await queryRunner.query(
    canResolveExpedienteParty
      ? `SELECT expediente.id::text, request.party_id::text AS party_id,
                expediente.anonymized_request_id::text AS anonymized_request_id
           FROM expediente_records expediente
           LEFT JOIN data_subject_requests request
             ON request.id = expediente.anonymized_request_id
          WHERE expediente.anonymized_at IS NOT NULL ORDER BY expediente.id::text`
      : `SELECT id::text, NULL::text AS party_id, NULL::text AS anonymized_request_id FROM expediente_records
          WHERE anonymized_at IS NOT NULL ORDER BY id::text`,
  )) as Array<{ id: string; party_id: string | null; anonymized_request_id: string | null }>;

  const markedExpedienteIds = new Set(expedientes.map((row) => row.id));
  const parties = columnOf(columns, 'party', 'anonymized_at')
    ? ((await queryRunner.query(
        `SELECT id::text FROM party WHERE anonymized_at IS NOT NULL ORDER BY id::text`,
      )) as Array<{ id: string }>)
    : [];
  const groups = new Map<
    string,
    {
      partyId: string | null;
      subscriberIds: string[];
      userIds: string[];
      expedienteIds: string[];
      titularIds: string[];
    }
  >();
  for (const row of subscribers) {
    const key = row.party_id
      ? `party:${row.party_id}`
      : row.anonymized_request_id
        ? `request:${row.anonymized_request_id}`
        : `subscriber:${row.id}`;
    const group = groups.get(key) ?? {
      partyId: row.party_id,
      subscriberIds: [],
      userIds: [],
      expedienteIds: [],
      titularIds: [],
    };
    group.subscriberIds.push(row.id);
    group.titularIds.push(row.id);
    if (row.user_id) group.userIds.push(row.user_id);
    if (row.expediente_id && markedExpedienteIds.has(row.expediente_id)) {
      group.expedienteIds.push(row.expediente_id);
    }
    groups.set(key, group);
  }
  for (const row of expedientes) {
    const key = row.party_id
      ? `party:${row.party_id}`
      : row.anonymized_request_id
        ? `request:${row.anonymized_request_id}`
        : `expediente:${row.id}`;
    const group = groups.get(key) ?? {
      partyId: row.party_id,
      subscriberIds: [],
      userIds: [],
      expedienteIds: [],
      titularIds: [],
    };
    if (!group.expedienteIds.includes(row.id)) group.expedienteIds.push(row.id);
    group.titularIds.push(row.id);
    groups.set(key, group);
  }
  // Una ficha sin suscriptor ni expediente también puede tener residuos.
  for (const { id } of parties) {
    if (groups.has(`party:${id}`)) continue;
    groups.set(`party:${id}`, {
      partyId: id,
      subscriberIds: [],
      userIds: [],
      expedienteIds: [],
      titularIds: [id],
    });
  }
  const adapter = createErasureAdapter(new ConfigService(process.env));
  const findings: AnonymizedTenantVerificationFinding[] = [];
  const verifyScope = async (
    titularIds: string[],
    partyId: string | null,
    subscriberIds: string[],
    userIds: string[],
    expedienteIds: string[],
  ): Promise<void> => {
    const scope = await adapter.resolveCliScope(
      { requestId: randomUUID(), partyId, requesterDocumentHmac: null },
      expedienteIds,
      queryRunner,
      tenantSchema,
      keys,
    );
    scope.subscriberIds = subscriberIds;
    scope.userIds = [...new Set([...scope.userIds, ...userIds])];
    scope.cryptoKeys = keys;
    const { results } = await adapter.applyScope(scope, queryRunner, 'dry-run');
    const tables = results
      .filter((result) => result.residual > 0)
      .map((result) => ({ table: result.table, residualFields: result.residual }));
    const residualFields = tables.reduce((total, table) => total + table.residualFields, 0);
    if (residualFields > 0) findings.push({ titularIds, residualFields, tables });
  };

  for (const group of groups.values()) {
    await verifyScope(
      [...new Set(group.titularIds)],
      group.partyId,
      group.subscriberIds,
      group.userIds,
      group.expedienteIds,
    );
  }
  return {
    tenantSchema,
    titularesChecked: groups.size,
    markedSubscribers: subscribers.length,
    markedExpedientes: expedientes.length,
    residualFields: findings.reduce((total, finding) => total + finding.residualFields, 0),
    findings,
  };
}

class RolledBackResult<T> extends Error {
  constructor(readonly result: T) {
    super('rollback');
  }
}

/**
 * Lectura en una transacción que nunca confirma. `lock_timeout` evita retener a
 * los escritores del tenant si una fila está ocupada.
 */
export async function runRolledBackInTenantSchema<T>(
  dataSource: DataSource,
  schemaName: string,
  operation: (queryRunner: QueryRunner) => Promise<T>,
): Promise<T> {
  try {
    await runInTenantSchema(dataSource, schemaName, async (queryRunner) => {
      await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);
      throw new RolledBackResult(await operation(queryRunner));
    });
  } catch (error) {
    if (error instanceof RolledBackResult) return error.result as T;
    throw error;
  }
  throw new Error('La lectura terminó sin revertir.');
}

export interface AnonymizedTenantVerificationOutput {
  tenantSchema: string;
  titularesChecked: number;
  markedSubscribers: number;
  markedExpedientes: number;
  residualFields: number;
  findings: Array<Omit<AnonymizedTenantVerificationFinding, 'titularIds'>>;
  requestIds?: string[];
}

/** Lo que imprime `--verify-only`: conteos, sin ids de titulares. */
export function toVerificationOutput(
  report: AnonymizedTenantVerificationReport,
  requestIds?: string[],
): AnonymizedTenantVerificationOutput {
  return {
    tenantSchema: report.tenantSchema,
    titularesChecked: report.titularesChecked,
    markedSubscribers: report.markedSubscribers,
    markedExpedientes: report.markedExpedientes,
    residualFields: report.residualFields,
    findings: report.findings.map(({ residualFields, tables }) => ({ residualFields, tables })),
    ...(requestIds ? { requestIds } : {}),
  };
}

/** Solicitudes de supresión de los titulares con residuales, para remediar. */
export async function listFindingRequestIds(
  dataSource: DataSource,
  schemaName: string,
  report: AnonymizedTenantVerificationReport,
): Promise<string[]> {
  const titularIds = [...new Set(report.findings.flatMap((finding) => finding.titularIds))];
  if (titularIds.length === 0) return [];
  if (!isValidSchemaName(schemaName)) throw new AnonymizeTitularCliError('Schema tenant inválido.');
  const rows = await runRolledBackInTenantSchema(
    dataSource,
    schemaName,
    async (queryRunner) =>
      (await queryRunner.query(
        `SELECT anonymized_request_id::text AS id FROM subscribers
        WHERE id = ANY($1::uuid[]) AND anonymized_request_id IS NOT NULL
       UNION
       SELECT anonymized_request_id::text FROM expediente_records
        WHERE id = ANY($1::uuid[]) AND anonymized_request_id IS NOT NULL
       UNION
       SELECT anonymized_request_id::text FROM party
        WHERE id = ANY($1::uuid[]) AND anonymized_request_id IS NOT NULL`,
        [titularIds],
      )) as Array<{ id: string }>,
  );
  return rows.map((row) => row.id).sort();
}

export async function verifyAnonymizedTenant(
  dataSource: DataSource,
  schemaName: string,
  keys: AnonymizeTitularKeys,
): Promise<AnonymizedTenantVerificationReport> {
  if (!isValidSchemaName(schemaName)) throw new AnonymizeTitularCliError('Schema tenant inválido.');
  return runRolledBackInTenantSchema(dataSource, schemaName, (queryRunner) =>
    runWithCliTenant(queryRunner, schemaName, () =>
      verifyAnonymizedTenantInTransaction(queryRunner, schemaName, keys),
    ),
  );
}

export function ensureCliEnvLoaded(): void {
  const loadEnvFile = (process as NodeJS.Process & { loadEnvFile?: (path?: string) => void })
    .loadEnvFile;
  if (!loadEnvFile) return;
  const workspaceRoot = resolve(__dirname, '..', '..', '..', '..');
  for (const candidate of ['.env.development.local', '.env.development', '.env']) {
    try {
      loadEnvFile(resolve(workspaceRoot, candidate));
    } catch {
      // Los archivos locales pueden no existir en CI o producción.
    }
  }
}

function loadKeys(config: ConfigService): AnonymizeTitularKeys {
  const { activeKey, previousKey } = loadPiiAesGcmKeyPair(config);
  return {
    hashKey: resolvePiiHashKey(config),
    activeEncryptionKey: activeKey,
    previousEncryptionKey: previousKey,
  };
}

/** `anyStatus` es solo para `--verify-only`, de lectura: K2 cubre todo tenant registrado. */
export async function resolveTenantSchema(
  dataSource: DataSource,
  tenantRef: string,
  options: { anyStatus?: boolean } = {},
): Promise<{ schemaName: string }> {
  const uuid = isUuid(tenantRef);
  const rows = uuid
    ? await dataSource.query(
        `SELECT schema_name, status FROM public.tenants WHERE id = $1::uuid LIMIT 1`,
        [tenantRef],
      )
    : await dataSource.query(
        `SELECT schema_name, status FROM public.tenants WHERE slug = $1 LIMIT 1`,
        [tenantRef],
      );
  const tenant = (rows as Array<{ schema_name: string; status: string }>)[0];
  const statusAllowed = options.anyStatus === true || tenant?.status === 'ACTIVE';
  if (!tenant || !statusAllowed || !isValidSchemaName(tenant.schema_name)) {
    throw new AnonymizeTitularCliError('Tenant inexistente, inactivo o con schema inválido.');
  }
  return { schemaName: tenant.schema_name };
}

function printHelp(): void {
  process.stdout.write(
    `Anonimización asistida de titular (multi-tenant)\n\n` +
      `Uso: pnpm --filter @iwana/api exec node dist/cli/anonymize-titular.js --tenant <uuid|slug> --request <uuid> [--expediente <uuid> ...] [--confirm-unmatched] [--apply]\n` +
      `     pnpm --filter @iwana/api exec node dist/cli/anonymize-titular.js --tenant <uuid|slug> --verify-only\n\n` +
      `--dry-run              Predeterminado; informa conteos sin cambiar datos.\n` +
      `--apply                Anonimiza en una sola transacción y verifica el resultado.\n` +
      `--expediente           Puede repetirse. Si falta o no coincide el HMAC, requiere confirmación.\n` +
      `                         Sin --expediente, --apply reintenta lo ya marcado por la solicitud y aborta si el alcance queda vacío.\n` +
      `--confirm-unmatched    Exige que el motivo ya conste en el ticket.\n` +
      `--verify-only          Solo lectura, siempre revierte; informa conteos de residuales por tenant.\n` +
      `--with-request-ids     Con --verify-only: añade las solicitudes con residuales. No guardar la salida.\n`,
  );
}

/** Solo textos fijos: el mensaje de cualquier otro error podría llevar datos del titular. */
export function cliErrorMessage(error: unknown): string {
  if (error instanceof AnonymizeTitularCliError) return error.message;
  const response = error instanceof HttpException ? error.getResponse() : null;
  const code = response && typeof response === 'object' && 'code' in response && response.code;
  if (code === 'PRIVACY_ERASURE_CANDIDATES_CHANGED')
    return 'El alcance cambió mientras se ejecutaba: repite el dry-run, revísalo y vuelve a intentarlo. No se aplicaron cambios.';
  if (code === 'PRIVACY_ERASURE_SUPPLIER_PROFILE')
    return 'El titular es proveedor: tiene ese rol vigente en Terceros, un perfil de proveedor o compras registradas. Requiere resolución manual. No se aplicaron cambios.';
  if (code === 'PRIVACY_ERASURE_MOBILE_UNIT_OPEN')
    return 'Una unidad móvil de la persona tiene una baja, una diferencia o un relevo sin resolver. Resuélvelo en Inventario y vuelve a intentarlo. No se aplicaron cambios.';
  return 'La operación no se completó. No se exponen detalles sensibles; verifica la conexión y el alcance operativo.';
}

async function main(): Promise<void> {
  ensureCliEnvLoaded();
  const flags = parseAnonymizeTitularArgs(process.argv.slice(2));
  if (flags.help) return printHelp();
  if (!flags.tenant || (!flags.verifyOnly && !flags.requestId)) {
    throw new AnonymizeTitularCliError(
      flags.verifyOnly ? 'Debes indicar --tenant.' : 'Debes indicar --tenant y --request.',
    );
  }

  const config = new ConfigService(process.env);
  const keys = loadKeys(config);
  await AppDataSource.initialize();
  try {
    const tenant = await resolveTenantSchema(AppDataSource, flags.tenant, {
      anyStatus: flags.verifyOnly,
    });
    if (flags.verifyOnly) {
      const report = await verifyAnonymizedTenant(AppDataSource, tenant.schemaName, keys);
      const requestIds = flags.withRequestIds
        ? await listFindingRequestIds(AppDataSource, tenant.schemaName, report)
        : undefined;
      process.stdout.write(
        `${JSON.stringify(toVerificationOutput(report, requestIds), null, 2)}\n`,
      );
      return;
    }
    const report = await anonymizeTitularInTenantSchema(
      AppDataSource,
      tenant.schemaName,
      flags.requestId!,
      flags.expedienteIds,
      flags.confirmUnmatched,
      keys,
      flags.mode,
    );
    process.stdout.write(
      '[PRIVACY-ANONYMIZE] evidencia de autorización conservada (prueba de autorización); resultado sin identificadores personales\n',
    );
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } finally {
    await AppDataSource.destroy();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    process.stderr.write(`[PRIVACY-ANONYMIZE] ${cliErrorMessage(error)}\n`);
    process.exitCode = 1;
  });
}
