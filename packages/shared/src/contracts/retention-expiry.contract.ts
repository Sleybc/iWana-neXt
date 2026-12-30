import { z } from 'zod';

/**
 * Job de vencimiento de retención por tenant (H-EXP Fase 1, ADR-105).
 *
 * Solo identificadores técnicos: AsyncLocalStorage no propaga a BullMQ y el
 * payload queda en Redis. Nunca schema, slug, titular, HMAC, fecha ni secretos:
 * el consumidor resuelve el schema desde `public.tenants` por ID y revalida
 * todos los deberes dentro de cada transacción.
 */
export const PrivacyRetentionExpiryTenantJobSchema = z
  .object({
    version: z.literal(1),
    tenantId: z.string().guid(),
    runId: z.string().guid(),
  })
  .strict();

export type PrivacyRetentionExpiryTenantJob = z.infer<typeof PrivacyRetentionExpiryTenantJobSchema>;

/** Motivos por los que un vencimiento queda en revisión (lista cerrada, la misma del registro). */
export const RETENTION_EXPIRY_REASONS = [
  'OPEN_CONTRACT',
  'CONTRACT_RETENTION',
  'FISCAL_RETENTION',
  'PQR_RETENTION',
  'PROSPECT_UNRECONCILED',
  'REQUEST_ACTIVE_HOLD',
  'REQUEST_CHANGED',
  'MARK_NOT_ACTIVE',
  'MISSING_REQUEST_CLOSURE',
  'MISSING_POLICY',
  'PORT_UNAVAILABLE',
  'UNRECONCILED_SCOPE',
  'ACTIVE_ACCOUNT',
  'SUPPLIER_LINKED',
  'TOO_MANY_CANDIDATES',
  'PARTICIPANT_ERROR',
  'RESIDUAL_MISMATCH',
  'CLASSIFICATION_INVALID',
  'SCHEMA_INCOMPATIBLE',
  'CONTRACT_UNRECONCILED',
  'FISCAL_UNRECONCILED',
] as const;

export type RetentionExpiryReason = (typeof RETENTION_EXPIRY_REASONS)[number];

export const RETENTION_CASE_TYPES = ['TITULAR', 'PROSPECT', 'REQUEST'] as const;
export const RETENTION_CASE_SECTIONS = ['pending', 'review'] as const;
export const RETENTION_CASE_STATUSES = ['PENDING', 'ATTENTION_REQUIRED', 'FAILED'] as const;
export const RETENTION_DECISION_REASONS = ['RETENTION_PERIOD_ENDED', 'DEFERRED_ERASURE'] as const;
export const RETENTION_DAILY_REVIEW_STATES = ['IDLE', 'RUNNING', 'FAILED', 'UNKNOWN'] as const;
export const RETENTION_CASE_ERROR_CODES = [
  'RETENTION_REASON_NOT_ALLOWED',
  'RETENTION_CASE_NOT_FOUND',
  'RETENTION_ALREADY_DONE',
  'RETENTION_DUTY_APPEARED',
  'RETENTION_NOT_DUE',
  'RETENTION_REVIEW_REQUIRED',
  'RETENTION_CASE_IN_USE',
  'RETENTION_REVIEW_RUNNING',
  'RETENTION_ATTEMPT_FAILED',
  'RETENTION_AUDIT_UNAVAILABLE',
] as const;

export type RetentionCaseType = (typeof RETENTION_CASE_TYPES)[number];
export type RetentionCaseSection = (typeof RETENTION_CASE_SECTIONS)[number];
export type RetentionCaseStatus = (typeof RETENTION_CASE_STATUSES)[number];
export type RetentionDecisionReason = (typeof RETENTION_DECISION_REASONS)[number];
export type RetentionDailyReviewState = (typeof RETENTION_DAILY_REVIEW_STATES)[number];
export type RetentionCaseErrorCode = (typeof RETENTION_CASE_ERROR_CODES)[number];

export const listRetentionCasesQuerySchema = z
  .object({
    section: z.enum(RETENTION_CASE_SECTIONS).default('pending'),
    type: z.enum(RETENTION_CASE_TYPES).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const anonymizeRetentionCaseSchema = z
  .object({ reason: z.enum(RETENTION_DECISION_REASONS), confirm: z.literal(true) })
  .strict();

export const retentionCaseSchema = z
  .object({
    id: z.string().guid(),
    type: z.enum(RETENTION_CASE_TYPES),
    targetId: z.string().guid(),
    requestId: z.string().guid().nullable(),
    subscriberId: z.string().guid().nullable(),
    eligibleOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
    listedAt: z.string().datetime(),
    status: z.enum(RETENTION_CASE_STATUSES),
    reviewReason: z.enum(RETENTION_EXPIRY_REASONS).nullable(),
    transferUnclassified: z.boolean(),
  })
  .strict();

export const retentionCaseListSchema = z
  .object({
    items: z.array(retentionCaseSchema),
    page: z.number().int(),
    limit: z.number().int(),
    total: z.number().int(),
    counts: z
      .object({
        pending: z.number().int(),
        review: z.number().int(),
        unclassifiedTransfers: z.number().int(),
      })
      .strict(),
    dailyReview: z
      .object({
        state: z.enum(RETENTION_DAILY_REVIEW_STATES),
        lastRunAt: z.string().datetime().nullable(),
      })
      .strict(),
  })
  .strict();

export const retentionCaseResultSchema = z
  .object({
    id: z.string().guid(),
    status: z.literal('COMPLETE'),
    transferClassificationPending: z.boolean(),
  })
  .strict();

export type ListRetentionCasesQuery = z.infer<typeof listRetentionCasesQuerySchema>;
export type AnonymizeRetentionCase = z.infer<typeof anonymizeRetentionCaseSchema>;
export type RetentionCase = z.infer<typeof retentionCaseSchema>;
export type RetentionCaseList = z.infer<typeof retentionCaseListSchema>;
export type RetentionCaseResult = z.infer<typeof retentionCaseResultSchema>;
