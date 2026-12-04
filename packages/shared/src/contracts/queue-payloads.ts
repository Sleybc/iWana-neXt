/**
 * Contratos de payload de las colas BullMQ, compartidos entre API (productor)
 * y Worker (consumidor).
 *
 * Por qué viven aquí: `ProvisioningJobPayload` estaba **declarado dos veces**,
 * una en cada app, como interfaces estructurales independientes. TypeScript no
 * relaciona ambas, así que añadir un campo en el productor y olvidarlo en el
 * consumidor compila sin error y el job llega con `undefined` en tiempo de
 * ejecución. Un contrato entre procesos necesita una sola declaración.
 *
 * Recordatorio de la restricción que hace esto necesario: `AsyncLocalStorage`
 * **no** propaga a los jobs de BullMQ. Todo lo que el worker necesite debe
 * viajar explícito en el payload — y nada que sea secreto debe hacerlo, porque
 * el payload queda en Redis (la cola de provisioning usa `removeOnFail: false`,
 * de modo que un job fallido conserva su contenido indefinidamente).
 */

// Lo que viaja en la cola `users-bulk-create` es `SignedUsersBulkCreateJob` (payload + firma
// HMAC, ADR-120 SEC-1); `UsersBulkCreateJobPayload` es solo su contenido ya verificado.
export type {
  SignedUsersBulkCreateJob,
  UsersBulkCreateJobPayload,
  UsersBulkCreateJobUserItem,
} from './users-bulk-create.contract';

export type { PrivacyRetentionExpiryTenantJob } from './retention-expiry.contract';
export { PrivacyRetentionExpiryTenantJobSchema } from './retention-expiry.contract';

export type {
  MigrationPromoteJob,
  MigrationPurgeTenantJob,
  MigrationSimulateJob,
} from './migration/migration-import.contract';
export {
  MigrationPromoteJobSchema,
  MigrationPurgeTenantJobSchema,
  MigrationSimulateJobSchema,
} from './migration/migration-import.contract';

/** Payload del job de provisioning de un tenant nuevo. */
export interface ProvisioningJobPayload {
  tenantId: string;
  schemaName: string;
  tenantSlug: string;
  // Sin email del administrador (sec-eng C-2, 2026-11-22): es dato personal y un fallido
  // retenido lo dejaría en Redis. El worker lo lee de `public.tenants.admin_email`; las
  // empresas anteriores a ese campo usan `LEGACY_SEED_ADMIN_EMAIL`.
}

/**
 * Email con el que el seed creaba el ADMIN de **todas** las empresas anteriores al campo
 * `tenants.admin_email`. Lo usan el API (reintento) y el worker (alta) como respaldo.
 */
export const LEGACY_SEED_ADMIN_EMAIL = 'admin@iwana.co';

/** Payload del job diario repetible de generación de facturación por tenant (HLD §4, AGENTS.md). */
export interface BillingGenerationJobPayload {
  tenantId: string;
  schemaName: string;
  localDate: string;
}
