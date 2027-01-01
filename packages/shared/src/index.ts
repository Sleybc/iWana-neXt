/**
 * @iwana/shared — Enums, interfaces y DTOs compartidos entre apps y packages.
 * Sprint 0 — Scaffold. Tipos de negocio se agregan en Sprint 1.
 */

// Enums
export * from './enums/user-role.enum';
export * from './enums/user-status.enum';
export * from './enums/tenant-status.enum';
export * from './enums/audit-action.enum';
export * from './enums/audit-session-actions.enum';
export * from './enums/audit-history';
export * from './enums/audit-vocabulary';
export * from './enums/platform-role.enum';
export * from './enums/company-type.enum';
export * from './enums/document-type.enum';
export * from './enums/person-type.enum';
export * from './enums/customer-segment.enum';
export * from './enums/vat-treatment.enum';
export * from './enums/vat-responsibility.enum';
export * from './enums/tax-regime.enum';
export * from './enums/subscriber-status.enum';
export * from './enums/crm';
export * from './enums/commercial';
export * from './enums/assurance';
export * from './commercial';
export * from './enums/taxation';
export * from './enums/parties';
export * from './enums/wfm';
export * from './enums/organization';
export * from './enums/access-control';
export * from './enums/configuration';
export * from './enums/tasks';
export * from './enums/operations';
export * from './enums/inventory';
export * from './inventory';
export * from './taxation';
export * from './calendar';
export * from './schemas/privacy';

// Interfaces
export * from './interfaces/api-response.interface';
export * from './interfaces/assurance-field-service-request.interface';
export * from './interfaces/wfm-agenda-settings.interface';
export * from './interfaces/wfm-calendar-closures.interface';

// DTOs
export * from './dto/pagination.dto';
export * from './dto/tenant-status-summary.dto';
export * from './dto/tenant-status-counts.dto';
export * from './dto/platform-users-summary.dto';
export * from './dto/platform-user-directory.dto';
export * from './dto/platform-health-history.dto';
export * from './dto/tenant-usage.dto';
export * from './dto/public-health.dto';

// Constants
export * from './constants/platform-roles';
export * from './constants/queue-names';
export * from './constants/search-job-names';
export * from './constants/platform-users-search-section';
export * from './constants/users-bulk-job-names';
export * from './constants/profile-phone';
export * from './constants/user-field-constraints';
export * from './constants/inventory-consumption';
export * from './constants/inventory-source-retention';
export * from './constants/tenant-time-zones';
export * from './constants/company-zone-permissions';

// Contratos de payload entre procesos (API productor / Worker consumidor)
export * from './contracts/queue-payloads';
export * from './contracts/queue-retention';
export * from './contracts/users-bulk-create.contract';
export * from './contracts/company-contact-sync.contract';
export * from './contracts/retention-expiry.contract';
export * from './contracts/operations/execution-orders';
export * from './contracts/operations/execution-order-evidence';
export * from './contracts/operations/execution-orders-completion';
export * from './contracts/operations/execution-orders-list';
export * from './contracts/operations/execution-order-transitions';
export * from './contracts/operations/execution-order-template.contract';
export * from './contracts/operations/operational-tasks';
export * from './contracts/operations/tasks-list';
export * from './contracts/operations/tasks-detail';
export * from './contracts/operations/subscriber-upcoming-visits';
export * from './contracts/operations/reschedule-visit';
export * from './contracts/configuration/settings-priority.contract';
export * from './contracts/configuration/section-changed.contract';
export * from './contracts/inventory/executor-custody';
export * from './contracts/inventory';
export * from './contracts/network';
export * from './contracts/crm';
export * from './contracts/organization';
export * from './contracts/access-control';
export * from './contracts/billing';
export * from './contracts/migration';
export * from './contracts/assurance';
// N3 se exporta aquí: el barril de assurance tiene cambios de otra sesión sin commit.
export * from './contracts/assurance/assurance-dashboard-series.contract';
export * from './assurance/pqr-cun';
export * from './assurance/pqr-business-days';
export * from './contracts/dashboard-series.schema';
// Búsqueda global del portal (ADR-119), contrato congelado v2
export * from './contracts/search/portal-search.contract';

// Operations
export * from './operations/task-type-to-wfm-work-type';

// Nombres de persona e iniciales canónicas (contrato Avatar v1.0 §4)
export * from './utils/person-name';
export * from './utils/normalize-document-number';
export * from './utils/format-relative-time';
export * from './utils/internal-queue-signature';

// Schemas Zod (frontend)
export * from './schemas/auth.schema';
export * from './schemas/subscriber.schema';
export * from './schemas/lifecycle.schema';
export * from './schemas/list-meta.schema';
export * from './schemas/subscriber-note.schema';
export * from './schemas/subscriber-tag.schema';
export * from './schemas/contract.schema';
export * from './schemas/billing-cycle.schema';
export * from './schemas/tax-profile-snapshot';

// Versionado del sistema
export * from './release';
