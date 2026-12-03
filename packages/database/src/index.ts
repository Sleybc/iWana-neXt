/**
 * @iwana/db — Capa de acceso a datos con TypeORM.
 *
 * Sprint 1 — MOD01: entidades, DataSource, TenantContext y migracion publica.
 *
 * Referencias:
 * - HLD-MOD01-ARQUITECTURA-v1.0 Seccion 3 (Modelo de Datos)
 * - ADR-017 (Multi-tenant schema isolation)
 * - ADR-018 (TypeORM como ORM principal)
 */

// Entidades TypeORM
export * from './entities';

// Credenciales migrator (SEC-04) — CLI / DDL; no usar en runtime TypeORM
export {
  resolveMigrationDbCredentials,
  resolvePurgeDbCredentials,
  MissingPurgeCredentialsError,
} from './db-credentials';
export type { DbCredentials } from './db-credentials';

// Diagnóstico TypeORM sin consultas, parámetros ni excepciones crudas (D11).
export { SafeTypeOrmLogger } from './safe-typeorm.logger';
export type { SafeTypeOrmLogSink } from './safe-typeorm.logger';
export { summarizeErrorForLog } from './summarize-error-for-log';
export { LISTED_SUBSCRIBER_SCOPE_SQL, countUsageSubscribers } from './crm/listed-subscribers';
export {
  effectiveAccessProfileSql,
  permissionSuspendedSql,
} from './access/effective-access-profile.sql';
export {
  readFieldServiceTicketContext,
  type FieldServiceTicketContext,
} from './assurance/field-service-ticket-context';
// Auditoría de transiciones de estado de empresa hechas por el sistema (F2-D2).
export {
  INSERT_TENANT_STATUS_TRANSITION_AUDIT_SQL,
  TENANT_AUDIT_ENTITY,
  TENANT_PROVISIONING_AUDIT_ACTOR,
  buildTenantStatusTransitionAudit,
  insertTenantStatusTransitionAudit,
} from './tenant-status-audit';
export type { TenantStatusTransitionAudit } from './tenant-status-audit';

// Grants post-DDL de provisioning (SEC-04) — schema tenant → rol app
export {
  assertPgRoleName,
  buildTenantSchemaAppGrantsSql,
  grantTenantSchemaAppPrivileges,
  resolveAppDbRole,
} from './tenant-schema-app-grants';
export type {
  GrantTenantSchemaAppPrivilegesOptions,
  SqlQueryable,
} from './tenant-schema-app-grants';

// DataSource y utilidades de schema routing
export {
  AppDataSource,
  dataSourceOptions,
  isValidSchemaName,
  runInTenantSchema,
} from './data-source';
export {
  applyTenantMigrationsInOrder,
  runTenantMigrations,
  TENANT_MIGRATIONS,
} from './migrations/tenant/runner';
export type { TenantMigrationResult } from './migrations/tenant/runner';
export {
  PAGINATION_INDEX_NAMES,
  verifyPaginationIndexes,
} from './migrations/tenant/089_pagination_ordering_indexes';
export { BACKFILL_TAX_RULE_APPLICATIONS_SQL } from './migrations/tenant/114_backfill_tax_rule_applications';
export { ExecutionOrderOriginIdentity1350000000000 } from './migrations/tenant/135_execution_order_origin_identity';
export { ExecutionOrderAnnulmentFlag1360000000000 } from './migrations/tenant/136_execution_order_annulment_flag';
export {
  DESTRUCTIVE_DOWN_ENV_VAR,
  MIGRATIONS_REQUIRING_DESTRUCTIVE_FLAG,
  planTenantRevert,
  revertTenantMigrations,
} from './migrations/tenant/revert';
export type {
  TenantRevertOptions,
  TenantRevertPlan,
  TenantRevertStep,
} from './migrations/tenant/revert';

// Contexto de tenant por request (AsyncLocalStorage)
export {
  TenantContext,
  TenantContextMissingError,
  isTenantContextMissingError,
} from './tenant-context';
export type { TenantContextPayload } from './tenant-context';

// HMAC PII (SEC-P1) — fuente de verdad compartida para migraciones, worker y scripts ESM
export {
  hmacDocumentNumber,
  hmacEmail,
  hmacPhone,
  hmacPiiValue,
  loadPiiHashKeyFromEnv,
} from './migrations/shared/pii-hmac.util';
