// apps/portal/src/lib/api-client.ts

import {
  PORTAL_SEARCH_PATH,
  PortalSearchResponseSchema,
  TicketListSearchSchema,
  UpdateOperatorContractProfileSchema,
  type ContractDocumentGeneration,
  type ExecutionOrderContract,
  type ContractSignatureRequest,
  type ContractSignatureResponse,
  type OperatorContractProfile,
  type OperatorContractRequiredField,
  type PortalSearchGroupType,
  type PortalSearchResult,
  type SignedContractDocument,
  type UpdateOperatorContractProfileInput,
  type AccessProfileExpected,
  type ExpectedBusinessHour,
  type TenantProfileExpected,
  type TenantSettingsExpected,
  type PurchaseRequestSummary,
  type StockCountSummary,
  type StockIssueSummary,
  type CreateMobileUnitInput,
  type MobileUnitCandidatesResponse,
  type MobileUnitDetail,
  type MobileUnitListResponse,
  type UpdateMobileUnitInput,
  type EndMobileUnitAbsenceInput,
  type MobileUnitListStatus,
  type MobileUnitReasonInput,
  type MobileUnitRespondersPreview,
  type MyUnit,
  type MyUnitConfirmation,
  type OpenMobileUnitAbsenceInput,
  type OpenMobileUnitHandoverInput,
  type ReportMyUnitDifferenceInput,
  type ResolveMobileUnitDifferenceInput,
  type UpdateMobileUnitAbsenceInput,
  type WriteOffResponders,
  type WriteOffSide,
} from '@iwana/shared';
import type {
  ExpedienteListSortField,
  ExpedienteListSortOrder,
  ExpedienteListView,
  TicketCommentAttachment,
  TicketCommentAttachmentsField,
  TicketListAttachmentCountField,
  TicketListItemExtension,
  ListTicketsOrder,
  AssuranceWorkQueue,
  AssuranceWorkQueueCounts,
  TicketDetailExtension,
  ExecutionOrderLookupResponse,
  LinkExecutionOrderBody,
  LinkExecutionOrderResponse,
  SubscriberFiscalMissingField,
  SubscriberUpcomingVisitsResponse,
  CompanyContactSyncResult,
} from '@iwana/shared';

import {
  AcquisitionChannel,
  AccessPermissionAvailability,
  AccessPermissionCatalogVersion,
  AccessPermissionKey,
  BusinessHoursWeekday,
  ConsentChannel,
  AttributionRole,
  CatalogItemType,
  ChargeType,
  CompatibilityRuleType,
  InstallationRule,
  CreateSubscriberPayload,
  CustomerSegment,
  DiscountType,
  DocumentType,
  EvaluationSource,
  PersonType,
  PromotionScope,
  ProductCategory,
  OrganizationSiteAssignmentType,
  OrganizationSiteCapability,
  OrganizationSiteResponsibility,
  OrganizationSiteType,
  SettingsSectionKey,
  SettingsSectionStatus,
  type SettingsPriorityResponse,
  ScheduleEventStatus,
  SlaBreachStatus,
  SubscriberStatus,
  TaxType,
  VatConcept,
  NetworkType,
  TechnicalConfidence,
  TechnicalViabilityResult,
  TechnicianAvailabilityType,
  TechnologyOption,
  VisitRequestStatus,
  TicketFieldDecision,
  TicketPriority,
  TicketQueue,
  TicketRequesterType,
  TicketSource,
  TicketStatus,
  TicketSubjectType,
  TicketTimelineEventType,
  TicketType,
  TaskExecutionMode,
  ExecutionOrderItemAction,
  ExecutionOrderResult,
  ExecutionOrderStatus,
  GoodsReceiptStatus,
  InventoryBarcodeType,
  InventoryDisposition,
  InventoryItemCategory,
  InventoryCategoryStatus,
  InventoryItemKind,
  InventoryItemStatus,
  InventoryResponsibleType,
  InventoryTrackingMode,
  PartyStatus,
  PurchaseOrderStatus,
  PurchaseRequestAwardCoverage,
  PurchaseRequestFulfillmentStatus,
  PurchaseRequestLineSourceKind,
  PurchaseRequestLineStatus,
  PurchaseRequestPriority,
  PurchaseRequestStatus,
  PurchaseRequestType,
  DocumentTypeParty,
  PartyContactType,
  PartyType,
  AssetLifecycleEventType,
  SerializedAssetStatus,
  SupplierProfileStatus,
  StockAdjustmentReason,
  StockBalanceCondition,
  StockCountStatus,
  StockIssueStatus,
  StockIssueType,
  StockLocationStatus,
  StockLocationType,
  StockMovementOrigin,
  TaskOriginContext,
  TaskPriority,
  TaskRecipientType,
  TaskResponsibleType,
  TaskStatus,
  TaskTimelineEventType,
  TaskType,
  TransitionStatusPayload,
  UpdateSubscriberPayload,
  VatTreatment,
  WfmWorkType,
  WorkOrderPriority,
  WorkOrderSourceContext,
  WorkOrderStatus,
  WriteOffReason,
  WriteOffStatus,
  UserRole,
  type ListMeta,
  type ListResponse,
  type SearchSubscribersInput,
  type Subscriber360Quote,
  type Subscriber360Response,
  type SubscriberRecord,
  type MigrationBatchReport,
  type MigrationBatchSummary,
  type MigrationMapping,
  type MigrationMappingCreate,
  type MigrationMappingKind,
  type MigrationMappingUpdate,
  type MigrationPendingValue,
  type MigrationPromoteAccepted,
  type MigrationPurgePostpone,
  type MigrationReconciliationReport,
  type MigrationRevertResult,
  type MigrationAuthorsRefreshResult,
  type MigrationSourceConnection,
  type MigrationSourceConnectionUpsert,
  type MigrationUispUser,
  type MigrationUispUsersFetchAccepted,
  type MigrationUispUsersListMeta,
  type MigrationUispUsersNames,
  type MigrationUispUsersNamesResult,
  type MigrationUispUsersInviteResult,
  type MigrationUispUsersReopenResult,
  type MigrationUispUsersResolve,
  type MigrationUispUsersResolveResult,
  type SubscriberDocument,
  type CreateSubscriberTag,
  type SubscriberTag,
  type SubscriberTagChip,
  type UpdateSubscriberTag,
  type SubscriberListItem,
  type SubscriberLookupItem,
  type SubscriberQueueCounts,
  type StockIssuePickableItem,
  type StockIssueLineSerialRef,
  type ExecutorCustodyResponse as ExecutorCustodyResponseContract,
  type SubscriberEquipmentQuery,
  type SubscriberEquipmentResponse,
  type UsersBulkCreateAcceptedResponse,
  type UsersBulkCreateJobUserItem,
  type UsersBulkJobResultResponse,
  type UsersBulkJobStatusResponse,
  type StartExecutionOrderCommand,
  type RegisterItemUsageCommand,
  type ReverseItemUsageCommand,
  type CloseExecutionOrderCommand,
  type RegisterEvidenceCommand,
  type AssignExecutionOrderCommand,
  type BlockExecutionOrderCommand,
  type UnblockExecutionOrderCommand,
  type UnblockSupervisedExecutionOrderCommand,
  type ExtendExecutionOrderRetentionCommand,
  type ExecutionOrderCommandReceipt,
  type FollowUpReceipt,
  type EvidenceAssetReceipt,
  type ExecutionOrderTemplateVersion,
  type ExecutionOrderTemplateInUse,
  type PublishExecutionOrderTemplateInput,
  type PublishExecutionOrderTemplateResult,
  type ExecutionOrderDetail,
  type ExecutionOrderActivity,
  type ExecutionOrderItemUsage,
  type ExecutionOrderEvidence,
  type Page,
} from '@iwana/shared';
import type {
  CreateSubscriberNote,
  LifecycleHistoryResponse,
  SubscriberNote,
  SubscriberNoteListResponse,
  LifecyclePreviewRequest,
  LifecyclePreviewResponse,
  LifecycleReactivateCommand,
  LifecycleSuspendCommand,
  LifecycleTerminateCommand,
} from '@iwana/shared';
import type {
  AssistedCreateIpv4NetworkBody,
  CertifyProvisioningBody,
  CatalogMetaDto,
  CorrectRouterInterfaceIpv4AddressBody,
  CorrectRouterInterfaceIpv4AddressResponseDto,
  ConvertLegacyLanBody,
  CreateIpv4NetworkBody,
  CreateRouterBody,
  CreateRouterInterfaceBody,
  CreateRouterInterfaceConversionResponseDto,
  CreateRouterInterfaceIpv4AddressBody,
  Ipv4NetworkExtendedDto,
  NetworkSettingsDto,
  PlanProfileDto,
  ProvisioningInboxQueue,
  ProvisioningInboxRowDto,
  ProvisioningMetaDto,
  ProvisioningOrderContextDto,
  RegularizeProvisioningBody,
  ReleaseProvisioningBody,
  ReserveProvisioningBody,
  RouterDetailDto,
  RouterInterfaceDto,
  RouterInterfaceIpv4AddressDto,
  RouterListDto,
  RouterSiteOptionDto,
  RouterDto,
  ServiceProvisioningDto,
  TechnicianProvisioningViewDto,
  UpdateIpv4NetworkBody,
  UpdateRouterInterfaceBody,
  UpdateRouterInterfaceIpv4AddressBody,
  UpdateRouterBody,
  PutPlanProfileBody,
  PatchNetworkSettingsBody,
  CustodySummaryResponse,
  InventoryStockIndicators,
  StockBreakdownResponse,
  StockLevel,
  StockOverviewResponse,
  StockOverviewSortField,
} from '@iwana/shared';
import {
  createDataSubjectRequestSchema,
  createLegalTextSchema,
  assignRequestTitularSchema,
  createPrivacyIncidentSchema,
  createDataAuthorizationSchema,
  dataAuthorizationViewSchema,
  dataSubjectRequestDetailSchema,
  retentionPolicySchema,
  anonymizeRetentionCaseSchema,
  retentionCaseListSchema,
  retentionCaseResultSchema,
  type AnonymizeRetentionCase,
  type ListRetentionCasesQuery,
  type RetentionCaseList,
  type RetentionCaseResult,
  type CreateSlaPolicyInput,
  type RetentionPolicy,
  type SlaPolicy,
  type UpdateSlaPolicyInput,
  dataSubjectRequestSummarySchema,
  erasurePreviewSchema,
  legalTextSchema,
  purposeSettingSchema,
  updatePurposeSettingsSchema,
  privacyEvidenceResponseSchema,
  privacyIncidentSchema,
  privacyInventorySchema,
  partyPrivacyMarkSchema,
  authorizationProofSchema,
  type AuthorizationProof,
  type CreateDataAuthorization,
  type CreateDataSubjectRequest,
  type CreateLegalText,
  type AssignRequestTitular,
  type CreatePrivacyIncident,
  type DataAuthorizationView,
  type DataSubjectRequestDetail,
  type ErasurePreview,
  type LegalText,
  type LegalTextType,
  type PrivacyEvidenceResponse,
  type PrivacyIncident,
  type PrivacyInventory,
  type PrivacyMark,
  type PartyPrivacyMark,
  type RequestKind,
  type RequestLegalBasis,
  type RequestStatus,
  type RequestTaskKind,
  type ResponseChannel,
  type RequestSummary,
  type ResolveDataSubjectRequest,
  type VerifyIdentityRequest,
} from '@iwana/shared';
import type {
  CatalogItemTaxFields,
  CreateCatalogItemTaxFields,
  CreatePlanCatalogTaxFields,
  ContractCreateInput,
  ContractResponse,
  ContractFromExpedienteCreateInput,
  ContractServicePointUpdateInput,
  ContractUpdateInput,
  ContractPlanChangeInput,
  ActivateContractInput,
  BillingCycleOption,
  CutoffAgendaItem,
  CutoffAgendaResponse,
  PlanCatalogTaxFields,
  SubscriberTaxProfileSnapshot as SharedSubscriberTaxProfileSnapshot,
  UpdateCatalogItemTaxFields,
  UpdatePlanCatalogTaxFields,
  TaxAssignmentSnapshot as SharedTaxAssignmentSnapshot,
  AssetReviewResponse,
  FinishRepairRequest,
  FinishTestingRequest,
  RefurbishMaterialRequest,
} from '@iwana/shared';
import type {
  BillingPolicy,
  BillingAccountStatement,
  BillingContractPolicyResponse,
  BillingContractPolicyUpdate,
  BillingCourtesyResponse,
  BillingDocumentResponse,
  BillingSubscriberDocumentsSummary,
  BillingFirstChargeResult,
  BillingGenerationSummary,
  BillingPaymentResponse,
  BillingPeriodPaymentState,
  BillingWithholdingOptionsResponse,
  BillingEmailLogEntry,
  BillingEmailLogResponse,
  BillingStatementLedger,
  BillingStatementLedgerQuery,
  SendStatementEmailCommand,
  UnlinkAllocationCommand,
  AllocateCreditCommand,
  GenerateDocumentsCommand,
  GenerateFirstChargeCommand,
  GrantCourtesyCommand,
  IssueDocumentsCommand,
  RegisterPaymentCommand,
  VoidCourtesyCommand,
  VoidDocumentCommand,
  VoidPaymentCommand,
  BillingPolicyPreview,
  BillingPolicyPreviewRequest,
  BillingPolicyUpdate,
  RescheduleVisitHistoryResponse,
  RescheduleVisitRequest,
} from '@iwana/shared';
import { persistTenantSlug, resolveTenantSlug } from './tenant-resolution';
import { PICKER_SOFT_CAP } from './picker-soft-cap';
import {
  EMPTY_LIST_META,
  normalizeListMeta,
  collectListPages,
  emptyPageListMeta,
} from './list-meta';

export type { ListMeta, ListResponse };
export type { Subscriber360Quote, Subscriber360Response, SubscriberRecord };
export type { BillingCycleOption, CutoffAgendaItem, CutoffAgendaResponse };
export { EMPTY_LIST_META, normalizeListMeta, collectListPages, emptyPageListMeta };

/** Contrato HTTP uniforme E-4 lookup (`GET …/search`). FE mapea a `{ items, total }`. */
export interface PickerSearchItemDto {
  id: string;
  label: string;
  sublabel?: string | null;
}

export interface PickerSearchResponse {
  data: PickerSearchItemDto[];
  total: number;
}

export function mapPickerSearchResponse(response: PickerSearchResponse): {
  items: PickerSearchItemDto[];
  total: number;
} {
  return { items: response.data, total: response.total };
}

/**
 * Cliente HTTP para @iwana/portal - Portal de Suscriptores.
 * Requiere header X-Tenant-Slug para identificar el tenant.
 */

function resolveApiBase(): string {
  // C-4 (ADR-081): variable por aplicación. Vacía ⇒ same-origin `/api/v1`
  // (el rewrite de Next.js proxea al API; los mocks E2E interceptan sin CORS).
  const configuredApiBase = process.env.NEXT_PUBLIC_PORTAL_API_URL?.trim();

  if (configuredApiBase) {
    return configuredApiBase.replace(/\/$/, '');
  }

  return '/api/v1';
}
interface PendingTenantMfaLogin {
  email: string;
  password: string;
  tenantSlug: string;
}

let pendingTenantMfaLogin: PendingTenantMfaLogin | null = null;
let refreshAccessTokenPromise: Promise<string> | null = null;
let terminalSessionError: ApiError | null = null;

/**
 * Evento de ventana congelado (contrato con el frente C): se emite cuando la
 * renovación reactiva del token falla de forma definitiva y el estado terminal
 * queda fijado. La UI lo consume para notificar la expiración sin esperar a que
 * falle la siguiente petición.
 */
export const SESSION_EXPIRED_EVENT = 'iwana:session-expired';

/**
 * Coordinación de la renovación ENTRE pestañas (ADR-081): el lock de Web Locks
 * serializa la rotación a nivel de navegador y el canal difunde el resultado.
 * Sin soporte de ambas APIs (jsdom, navegadores antiguos) se degrada al
 * single-flight por pestaña sin romper nada.
 */
const AUTH_REFRESH_LOCK_NAME = 'iwana-portal-auth-refresh';
const AUTH_BROADCAST_CHANNEL_NAME = 'iwana-portal-auth';
/** Ventana en la que una renovación anunciada por otra pestaña se reutiliza sin segunda llamada. */
const CROSS_TAB_RENEWAL_WINDOW_MS = 5_000;
/** Antelación de la renovación proactiva respecto a `exp` del access token. */
const PROACTIVE_REFRESH_MARGIN_MS = 90_000;

type AuthBroadcastMessage =
  | { type: 'access-renewed'; accessToken: string }
  /** Otra pestaña inició o cerró sesión: `identity` es `tenantId:userId`, o null al cerrar. */
  | { type: 'identity-changed'; identity: string | null };

const sessionIdentityListeners = new Set<(identity: string | null) => void>();

let authBroadcastChannel: BroadcastChannel | null = null;
/** Epoch ms de la última renovación conocida (propia o anunciada por otra pestaña). */
let lastCrossTabRenewalAt = 0;
let proactiveRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let proactiveRefreshListenersAttached = false;

/**
 * Access token de sesión en estado del cliente, en memoria. Se pierde al
 * recargar — aceptado por diseño (ADR-081, decisión 6). El transporte de sesión
 * es la cookie httpOnly emitida por el API.
 */
let inMemoryAccessToken: string | null = null;

/**
 * Token de alcance limitado `mfa-setup` en memoria (ADR-081, decisión 6):
 * nunca en almacenamiento persistente. Se pierde al recargar — aceptado por
 * diseño; el flujo de primer ingreso lo reemite.
 * Solo existe durante el flujo de MFA setup. Se limpia al activar MFA.
 * HLD-MOD02-ARQUITECTURA-v1.0 §6.3 (DA-MOD02-01)
 */
let inMemoryMfaSetupToken: string | null = null;

/** Token de alcance limitado `password-change`, solo en memoria (ADR-117 D2). */
let inMemoryPasswordChangeToken: string | null = null;

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
    public readonly missingRequirements?: unknown[],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** 429 y 5xx son pasajeros: la sesión puede seguir viva y vale la pena reintentar. */
function isTransientStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/** Sin respuesta, 429 o 5xx: la sesión puede seguir abierta. Otro rechazo no mejora al reintentar. */
function isTransientFailure(error: unknown): boolean {
  return !(error instanceof ApiError) || isTransientStatus(error.status);
}

function readStoredAccessToken(): string {
  return inMemoryAccessToken ?? '';
}

/**
 * Decodifica el payload de un JWT sin verificar la firma (solo cliente).
 * Retorna null si el token es inv?lido o est? expirado.
 */
function decodeJwtPayload(token: string): { exp?: number } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const encodedPayload = parts[1];
    if (!encodedPayload) return null;
    const base64 = encodedPayload.replace(/-/g, '+').replace(/_/g, '/');
    // Los JWT omiten el padding base64; se normaliza antes de decodificar.
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as {
      exp?: number;
    };
    return payload;
  } catch {
    return null;
  }
}

/**
 * Verifica si el access token almacenado tiene payload v?lido y no est? expirado.
 * Usa un margen de 30 segundos para anticipar expiraci?n inminente.
 */
export function isStoredTokenValid(): boolean {
  const token = readStoredAccessToken();
  if (!token) return false;
  const payload = decodeJwtPayload(token);
  if (!payload?.exp) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  return payload.exp > nowSec + 30;
}

export function persistAccessToken(token: string, options?: { keepTerminalLock?: boolean }): void {
  // Con `keepTerminalLock` (recuperación en sitio) la pantalla anterior sigue sin poder pedir nada
  // hasta que la UI compruebe quién inició sesión y llame a `clearTerminalSessionError`.
  if (token && !options?.keepTerminalLock) {
    terminalSessionError = null;
  }

  inMemoryAccessToken = token || null;
  // B2: cada token no vacío (login, refresh reactivo o adopción por broadcast)
  // reprograma la renovación proactiva; con token vacío la cancela (logout,
  // fallo de renovación).
  scheduleProactiveRefresh();
}

/**
 * B3 (contrato congelado con el frente C): reinicia el estado terminal de
 * sesión para la UI de re-login. Tras un login exitoso `persistAccessToken` ya
 * limpia este estado con el token no vacío; esta exportación cubre el reset
 * explícito. Deja el cliente en condiciones de volver a hacer peticiones.
 */
export function clearTerminalSessionError(): void {
  terminalSessionError = null;
}

/** Lee el token de alcance limitado para MFA setup desde el estado en memoria. */
function readMfaSetupToken(): string {
  return inMemoryMfaSetupToken ?? '';
}

/** Persiste el token limitado de MFA setup en memoria (nunca en storage). */
function persistMfaSetupToken(token: string): void {
  inMemoryMfaSetupToken = token || null;
}

/** Elimina el token limitado de MFA setup del estado en memoria. */
function clearMfaSetupTokenFromMemory(): void {
  inMemoryMfaSetupToken = null;
}

interface ApiEnvelope<T> {
  data: T;
}

export interface JwtProfile {
  sub: string;
  email: string;
  role: string;
  tenantId: string | null;
  schemaName: string | null;
  jti: string;
  type: 'platform' | 'tenant';
  /** Indica si el usuario debe cambiar su contrasena en el siguiente ingreso */
  passwordResetRequired?: boolean;
  iat?: number;
  exp?: number;
}

export interface AuditLogEntry {
  id: string;
  tenantId: string;
  userId: string | null;
  actor?: AuditActorInfo | null;
  action: string;
  entityType: string;
  entityId: string;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  ipAddress?: string | null;
  userAgent: string | null;
  requestId: string | null;
  createdAt: string;
}

export interface AuditActorInfo {
  id: string | null;
  type: 'tenant' | 'platform' | 'system' | 'unknown';
  displayName: string;
  role?: string;
  status?: string;
  isDeleted?: boolean;
}

export interface AuditLogQueryParams {
  cursor?: string;
  limit?: number;
  entityType?: string;
  entityId?: string;
  userId?: string;
  action?: string;
  fromDate?: string;
  toDate?: string;
  /** Excluye las consultas a datos personales (LIST_ACCESS, RECORD_ACCESS). */
  excludeAccessEvents?: boolean;
}

export interface AuditLogListResponse {
  data: AuditLogEntry[];
  nextCursor: string | null;
  total: number;
}

export function setPendingTenantMfaLogin(payload: PendingTenantMfaLogin): void {
  pendingTenantMfaLogin = payload;
}

export function getPendingTenantMfaLogin(): PendingTenantMfaLogin | null {
  return pendingTenantMfaLogin;
}

export function clearPendingTenantMfaLogin(): void {
  pendingTenantMfaLogin = null;
}

interface RequestOptions extends RequestInit {
  skipAuth?: boolean;
  skipRefreshRetry?: boolean;
  /** Lectura de identidad justo tras el login: sale aunque la pantalla siga bloqueada. */
  identityProbe?: boolean;
  returnFullResponse?: boolean;
  /** `response`: el llamador lee el cuerpo y las cabeceras (descargas con nombre de archivo). */
  responseType?: 'blob' | 'response';
}

function getTenantSlug(tenantSlugOverride?: string): string {
  const resolution = resolveTenantSlug(tenantSlugOverride);
  if (resolution.slug) {
    return resolution.slug;
  }

  throw new ApiError(
    400,
    'TENANT_SLUG_REQUIRED',
    'Falta la empresa. Ingresa el identificador de la empresa en el inicio de sesión o usa la configuración global definida por tu equipo.',
  );
}

type RefreshSource = 'reactive' | 'proactive';

interface RefreshOptions {
  /** Origen del disparo: un 401 real (reactivo) o el temporizador proactivo. */
  source?: RefreshSource;
}

/** B3 (contrato congelado con el frente C): avisa a la app de la expiración terminal. */
function notifySessionExpired(): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  } catch {
    // La notificación es best-effort; no enmascara el error de sesión original.
  }
}

function getAuthBroadcastChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') {
    return null;
  }

  if (!authBroadcastChannel) {
    try {
      authBroadcastChannel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL_NAME);
      authBroadcastChannel.onmessage = handleAuthBroadcastMessage;
    } catch {
      // Origen opaco o canal no disponible: la coordinación cross-tab queda
      // degradada sin afectar al flujo de renovación local.
      authBroadcastChannel = null;
    }
  }

  return authBroadcastChannel;
}

/** Adopta la renovación anunciada por otra pestaña (B1): token + ventana de reutilización. */
function handleAuthBroadcastMessage(event: MessageEvent): void {
  const message = event.data as AuthBroadcastMessage | null;
  if (message?.type === 'identity-changed') {
    if (typeof message.identity === 'string' || message.identity === null) {
      const { identity } = message;
      sessionIdentityListeners.forEach((listener) => listener(identity));
    }
    return;
  }
  if (!message || message.type !== 'access-renewed' || !message.accessToken) {
    return;
  }

  lastCrossTabRenewalAt = Date.now();
  // persistAccessToken reprograma además la renovación proactiva local (B2). Con la pantalla
  // bloqueada (recuperación en sitio) la renovación ajena no la libera: puede ser de otra persona.
  persistAccessToken(message.accessToken, { keepTerminalLock: terminalSessionError !== null });
}

/** Difunde la renovación al resto de pestañas. Best-effort: nunca lanza. */
function broadcastAccessRenewed(accessToken: string): void {
  const channel = getAuthBroadcastChannel();
  if (!channel) {
    return;
  }

  try {
    const message: AuthBroadcastMessage = { type: 'access-renewed', accessToken };
    channel.postMessage(message);
  } catch {
    // postMessage sobre un canal cerrado lanza; la difusión no es crítica.
  }
}

/** Avisa al resto de pestañas de la persona y empresa de la sesión (null al cerrarla). */
export function broadcastSessionIdentity(identity: string | null): void {
  const channel = getAuthBroadcastChannel();
  if (!channel) {
    return;
  }

  try {
    const message: AuthBroadcastMessage = { type: 'identity-changed', identity };
    channel.postMessage(message);
  } catch {
    // Best-effort, como la difusión de la renovación.
  }
}

/** Escucha los cambios de sesión anunciados por otras pestañas. */
export function subscribeSessionIdentity(listener: (identity: string | null) => void): () => void {
  getAuthBroadcastChannel();
  sessionIdentityListeners.add(listener);
  return () => {
    sessionIdentityListeners.delete(listener);
  };
}

/**
 * Rotación del refresh token serializada ENTRE pestañas con Web Locks (B1).
 * Sin el lock, dos pestañas rotando en carrera hacen que la perdedora presente
 * un refresh token ya rotado; el backend lo interpreta como reuse attack y
 * revoca toda la familia de sesión. Sin `navigator.locks` se degrada al
 * single-flight por pestaña (comportamiento previo).
 */
async function requestRefreshAcrossTabs(
  tenantSlug: string,
  source: RefreshSource,
): Promise<string> {
  if (typeof navigator === 'undefined' || !navigator.locks) {
    return performRefreshRequest(tenantSlug, source);
  }

  return navigator.locks.request(AUTH_REFRESH_LOCK_NAME, async () => {
    // Dentro del lock se re-verifica: otra pestaña pudo renovar hace instantes y
    // anunciarlo por BroadcastChannel. Reutilizar ese token evita una segunda
    // rotación innecesaria de la familia.
    const adoptedToken = readStoredAccessToken();
    if (adoptedToken && Date.now() - lastCrossTabRenewalAt < CROSS_TAB_RENEWAL_WINDOW_MS) {
      return adoptedToken;
    }

    return performRefreshRequest(tenantSlug, source);
  });
}

async function performRefreshRequest(tenantSlug: string, source: RefreshSource): Promise<string> {
  const res = await fetch(`${resolveApiBase()}/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Tenant-Slug': tenantSlug,
      // C-2 (ADR-081): el refresh se autentica por la cookie httpOnly de
      // refresh; todo método mutante cookie-autenticado exige la cabecera CSRF.
      'X-Requested-With': 'XMLHttpRequest',
    },
    credentials: 'include',
    signal: AbortSignal.timeout(12_000),
  });

  if (!res.ok) {
    // Ante un fallo pasajero ni se sale ni se borra el token. Cualquier otro rechazo (401, 403 de
    // empresa suspendida, 404) da la sesión por terminada.
    if (isTransientStatus(res.status)) {
      throw new ApiError(
        res.status,
        'SESSION_REFRESH_FAILED',
        'No pudimos renovar la sesión. Intenta de nuevo en un momento.',
      );
    }
    persistAccessToken('');
    const error = new ApiError(401, 'SESSION_EXPIRED', 'La sesión expiró. Inicia sesión de nuevo.');

    // Solo el fallo reactivo (tras un 401 real) fija el estado terminal y
    // notifica a la app (B3). El fallo proactivo se tolera en silencio (B2): la
    // expiración la decide el siguiente 401 real con su flujo reactivo.
    if (source === 'reactive') {
      terminalSessionError = error;
      notifySessionExpired();
    }

    throw error;
  }

  const body = (await res.json()) as ApiEnvelope<{ accessToken: string }>;
  persistAccessToken(body.data.accessToken);
  lastCrossTabRenewalAt = Date.now();
  broadcastAccessRenewed(body.data.accessToken);
  return body.data.accessToken;
}

async function refreshAccessToken(tenantSlug: string, options?: RefreshOptions): Promise<string> {
  if (terminalSessionError) {
    throw terminalSessionError;
  }

  if (refreshAccessTokenPromise) {
    return refreshAccessTokenPromise;
  }

  // Compromiso aceptado del single-flight: si un disparo proactivo inició la
  // promesa compartida y falla, el waitter reactivo recibe un fallo sin estado
  // terminal; el siguiente 401 repetirá la renovación con origen reactivo.
  refreshAccessTokenPromise = requestRefreshAcrossTabs(tenantSlug, options?.source ?? 'reactive');

  try {
    return await refreshAccessTokenPromise;
  } finally {
    refreshAccessTokenPromise = null;
  }
}

function cancelProactiveRefreshTimer(): void {
  if (proactiveRefreshTimer !== null) {
    clearTimeout(proactiveRefreshTimer);
    proactiveRefreshTimer = null;
  }
}

function handleProactiveVisibilityChange(): void {
  if (document.visibilityState === 'visible') {
    refreshIfExpiringSoon();
  }
}

function handleProactiveWindowFocus(): void {
  refreshIfExpiringSoon();
}

function ensureProactiveRefreshListeners(): void {
  if (proactiveRefreshListenersAttached) {
    return;
  }

  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return;
  }

  proactiveRefreshListenersAttached = true;
  // Los timers de pestaña en segundo plano se throttlean: al recuperar
  // visibilidad se verifica la vigencia y se renueva de inmediato si toca.
  document.addEventListener('visibilitychange', handleProactiveVisibilityChange);
  window.addEventListener('focus', handleProactiveWindowFocus);
}

function removeProactiveRefreshListeners(): void {
  if (!proactiveRefreshListenersAttached) {
    return;
  }

  proactiveRefreshListenersAttached = false;
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleProactiveVisibilityChange);
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('focus', handleProactiveWindowFocus);
  }
}

/**
 * Reprograma la renovación proactiva (B2) con cada token no vacío: login,
 * refresh reactivo o adopción por broadcast. Un token sin `exp` parseable no
 * agenda nada; el flujo reactivo sobre 401 sigue siendo la red de seguridad.
 */
function scheduleProactiveRefresh(): void {
  cancelProactiveRefreshTimer();

  if (typeof window === 'undefined') {
    return;
  }

  const token = readStoredAccessToken();
  if (!token) {
    return;
  }

  const exp = decodeJwtPayload(token)?.exp;
  if (!exp) {
    return;
  }

  ensureProactiveRefreshListeners();

  const delayMs = Math.max(exp * 1000 - PROACTIVE_REFRESH_MARGIN_MS - Date.now(), 0);
  proactiveRefreshTimer = setTimeout(() => {
    proactiveRefreshTimer = null;
    void runProactiveRefresh();
  }, delayMs);
}

/** Tras recuperar visibilidad/foco: renueva ya si el token vence dentro del margen. */
function refreshIfExpiringSoon(): void {
  const token = readStoredAccessToken();
  if (!token) {
    return;
  }

  const exp = decodeJwtPayload(token)?.exp;
  if (!exp || exp * 1000 - Date.now() >= PROACTIVE_REFRESH_MARGIN_MS) {
    return;
  }

  void runProactiveRefresh();
}

/**
 * Disparo proactivo (B2): tolerante al fallo. Un fallo aquí NO fija el estado
 * terminal ni expira la sesión; el siguiente 401 real activará el flujo
 * reactivo, único autorizado para marcar la sesión como terminada (B3).
 */
async function runProactiveRefresh(): Promise<void> {
  try {
    await refreshAccessToken(getTenantSlug(), { source: 'proactive' });
  } catch {
    // Fallo tolerado: si la sesión realmente expiró, el flujo reactivo lo
    // confirmará con el siguiente 401 y entonces sí notificará a la app.
  }
}

async function request<T>(
  path: string,
  options?: RequestOptions,
  tenantSlugOverride?: string,
): Promise<T> {
  const resolvedTenantSlug = getTenantSlug(tenantSlugOverride);

  if (
    terminalSessionError &&
    !options?.skipAuth &&
    !options?.skipRefreshRetry &&
    !options?.identityProbe
  ) {
    throw terminalSessionError;
  }

  const headers = new Headers(options?.headers);
  const isFormDataBody = typeof FormData !== 'undefined' && options?.body instanceof FormData;

  if (!headers.has('Content-Type') && options?.body !== undefined && !isFormDataBody) {
    headers.set('Content-Type', 'application/json');
  }

  headers.set('X-Tenant-Slug', resolvedTenantSlug);

  // C-2 (ADR-081): los métodos mutantes autenticados por cookie requieren una
  // cabecera personalizada que el navegador no adjunta cross-origin sin
  // preflight. GET/HEAD/OPTIONS y rutas públicas (skipAuth) quedan exentos.
  const method = (options?.method ?? 'GET').toUpperCase();
  const isMutatingMethod =
    method === 'POST' || method === 'PATCH' || method === 'PUT' || method === 'DELETE';
  if (isMutatingMethod && !options?.skipAuth && !headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }

  const apiBase = resolveApiBase();

  // Timeout duro: en E2E, `route.continue()` hacia un API caído deja el fetch
  // colgado y AuthProvider nunca sale de «Validando sesión...». 12s cubre
  // latencia local sin alargar el timeout de Playwright (30s).
  const res = await fetch(`${apiBase}${path}`, {
    ...options,
    headers,
    credentials: 'include',
    signal: options?.signal ?? AbortSignal.timeout(12_000),
  });

  if (res.status === 401 && !options?.skipAuth && !options?.skipRefreshRetry) {
    try {
      await refreshAccessToken(resolvedTenantSlug);
      const retryHeaders = new Headers(headers);
      // La cookie httpOnly renovada es la credencial canónica. No reutilizar un
      // Bearer en memoria: puede ser el token vencido que provocó el 401.
      retryHeaders.delete('Authorization');
      const retryOptions: RequestOptions = {
        ...options,
        headers: retryHeaders,
        skipRefreshRetry: true,
      };

      if (options?.returnFullResponse !== undefined) {
        retryOptions.returnFullResponse = options.returnFullResponse;
      }

      return request<T>(path, retryOptions, resolvedTenantSlug);
    } catch (refreshError) {
      // Si no se puede refrescar, re-lanzamos para que el llamador reciba un error claro.
      throw refreshError;
    }
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    throw new ApiError(
      res.status,
      typeof body['code'] === 'string' ? body['code'] : 'UNKNOWN',
      typeof body['message'] === 'string' ? body['message'] : 'Error del servidor',
      body['details'] ?? body,
      Array.isArray(body['missingRequirements']) ? body['missingRequirements'] : undefined,
    );
  }

  if (options?.responseType === 'response') return res as T;

  if (res.status === 204 || res.headers.get('content-length') === '0') {
    return undefined as T;
  }

  if (options?.responseType === 'blob') return (await res.blob()) as T;

  const body = (await res.json()) as ApiEnvelope<T> | T;
  if (options?.returnFullResponse) {
    return body as T;
  }

  // Algunos endpoints responden sin `{ data }` (p. ej. los conteos de colas). Leer `data` de un
  // cuerpo que no lo trae devolvía `undefined` y dejaba la pantalla cargando para siempre; como el
  // cliente de la web de plataforma, ese cuerpo se devuelve tal cual (auditoría 2026-11-14).
  if (body !== null && typeof body === 'object' && !Array.isArray(body) && 'data' in body) {
    return (body as ApiEnvelope<T>).data;
  }
  return body as T;
}

/**
 * Descarga binaria por la misma vía de sesión que el resto del cliente: respeta el bloqueo
 * terminal, renueva ante un 401 y reintenta. El nombre sale de `Content-Disposition`.
 */
async function requestFile(
  path: string,
  fallbackFilename: string,
  tenantSlug?: string,
): Promise<{ blob: Blob; filename: string; headers?: Headers }> {
  const res = await request<Response>(
    path,
    // Sin el tope de 12 s de `request`: un ZIP grande puede tardar más, como antes.
    { responseType: 'response', signal: new AbortController().signal },
    tenantSlug,
  );
  const blob = await res.blob();
  const filenameMatch = (res.headers.get('Content-Disposition') ?? '').match(/filename="([^"]+)"/);
  return { blob, filename: filenameMatch?.[1] ?? fallbackFilename, headers: res.headers };
}

export interface NetworkCatalogListParams {
  page?: number;
  limit?: number;
  q?: string;
  status?: 'ACTIVE' | 'INACTIVE';
  routerId?: string;
  interfaceId?: string;
}

function buildNetworkCatalogQuery(params?: NetworkCatalogListParams): string {
  const searchParams = new URLSearchParams();
  if (params?.page !== undefined) searchParams.set('page', String(params.page));
  if (params?.limit !== undefined) searchParams.set('limit', String(params.limit));
  if (params?.q) searchParams.set('q', params.q);
  if (params?.status) searchParams.set('status', params.status);
  if (params?.routerId) searchParams.set('routerId', params.routerId);
  if (params?.interfaceId) searchParams.set('interfaceId', params.interfaceId);
  const query = searchParams.toString();
  return query ? `?${query}` : '';
}

/** Catálogo de routers y redes IPv4 de MOD13 (HLD v1.1 §4.4 y §6.2). */
export const networkApi = {
  listRouterSiteOptions: (
    params?: Pick<NetworkCatalogListParams, 'page' | 'limit'>,
    tenantSlug?: string,
  ) =>
    request<ListResponse<RouterSiteOptionDto>>(
      `/network/router-site-options${buildNetworkCatalogQuery(params)}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  listRouters: (
    params?: Pick<NetworkCatalogListParams, 'page' | 'limit' | 'q' | 'status'>,
    tenantSlug?: string,
  ) =>
    request<ListResponse<RouterListDto>>(
      `/network/routers${buildNetworkCatalogQuery(params)}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  getRouter: (id: string, tenantSlug?: string) =>
    request<RouterDetailDto>(
      `/network/routers/${encodeURIComponent(id)}`,
      {
        returnFullResponse: true,
      },
      tenantSlug,
    ),

  listRouterInterfaces: (
    routerId: string,
    params?: Pick<NetworkCatalogListParams, 'page' | 'limit'>,
    tenantSlug?: string,
  ) =>
    request<ListResponse<RouterInterfaceDto>>(
      `/network/routers/${encodeURIComponent(routerId)}/interfaces${buildNetworkCatalogQuery(params)}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  createRouterInterface: (routerId: string, body: CreateRouterInterfaceBody, tenantSlug?: string) =>
    request<RouterInterfaceDto | CreateRouterInterfaceConversionResponseDto>(
      `/network/routers/${encodeURIComponent(routerId)}/interfaces`,
      { method: 'POST', body: JSON.stringify(body), returnFullResponse: true },
      tenantSlug,
    ),

  convertLegacyLanInterface: (routerId: string, body: ConvertLegacyLanBody, tenantSlug?: string) =>
    request<CreateRouterInterfaceConversionResponseDto>(
      `/network/routers/${encodeURIComponent(routerId)}/interfaces`,
      { method: 'POST', body: JSON.stringify(body), returnFullResponse: true },
      tenantSlug,
    ),

  updateRouterInterface: (
    routerId: string,
    interfaceId: string,
    body: UpdateRouterInterfaceBody,
    tenantSlug?: string,
  ) =>
    request<RouterInterfaceDto>(
      `/network/routers/${encodeURIComponent(routerId)}/interfaces/${encodeURIComponent(interfaceId)}`,
      { method: 'PATCH', body: JSON.stringify(body), returnFullResponse: true },
      tenantSlug,
    ),

  setRouterInterfaceStatus: (
    routerId: string,
    interfaceId: string,
    version: number,
    status: 'ACTIVE' | 'INACTIVE',
    tenantSlug?: string,
  ) =>
    request<RouterInterfaceDto>(
      `/network/routers/${encodeURIComponent(routerId)}/interfaces/${encodeURIComponent(interfaceId)}/${status === 'ACTIVE' ? 'activate' : 'deactivate'}`,
      { method: 'POST', body: JSON.stringify({ version }), returnFullResponse: true },
      tenantSlug,
    ),

  listRouterInterfaceAddresses: (
    routerId: string,
    interfaceId: string,
    params?: Pick<NetworkCatalogListParams, 'page' | 'limit'>,
    tenantSlug?: string,
  ) =>
    request<ListResponse<RouterInterfaceIpv4AddressDto>>(
      `/network/routers/${encodeURIComponent(routerId)}/interfaces/${encodeURIComponent(interfaceId)}/ipv4-addresses${buildNetworkCatalogQuery(params)}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  createRouterInterfaceAddress: (
    routerId: string,
    interfaceId: string,
    body: CreateRouterInterfaceIpv4AddressBody,
    tenantSlug?: string,
  ) =>
    request<RouterInterfaceIpv4AddressDto>(
      `/network/routers/${encodeURIComponent(routerId)}/interfaces/${encodeURIComponent(interfaceId)}/ipv4-addresses`,
      { method: 'POST', body: JSON.stringify(body), returnFullResponse: true },
      tenantSlug,
    ),

  updateRouterInterfaceAddress: (
    routerId: string,
    interfaceId: string,
    addressId: string,
    body: UpdateRouterInterfaceIpv4AddressBody,
    tenantSlug?: string,
  ) =>
    request<RouterInterfaceIpv4AddressDto>(
      `/network/routers/${encodeURIComponent(routerId)}/interfaces/${encodeURIComponent(interfaceId)}/ipv4-addresses/${encodeURIComponent(addressId)}`,
      { method: 'PATCH', body: JSON.stringify(body), returnFullResponse: true },
      tenantSlug,
    ),

  correctRouterInterfaceAddress: (
    routerId: string,
    interfaceId: string,
    addressId: string,
    body: CorrectRouterInterfaceIpv4AddressBody,
    tenantSlug?: string,
  ) =>
    request<CorrectRouterInterfaceIpv4AddressResponseDto>(
      `/network/routers/${encodeURIComponent(routerId)}/interfaces/${encodeURIComponent(interfaceId)}/ipv4-addresses/${encodeURIComponent(addressId)}/correct`,
      { method: 'POST', body: JSON.stringify(body), returnFullResponse: true },
      tenantSlug,
    ),

  getCatalogMeta: (tenantSlug?: string) =>
    request<CatalogMetaDto>('/network/catalog-meta', { returnFullResponse: true }, tenantSlug),

  createRouter: (body: CreateRouterBody, tenantSlug?: string) =>
    request<RouterDto>(
      '/network/routers',
      { method: 'POST', body: JSON.stringify(body), returnFullResponse: true },
      tenantSlug,
    ),

  updateRouter: (id: string, body: UpdateRouterBody, tenantSlug?: string) =>
    request<RouterDto>(
      `/network/routers/${id}`,
      { method: 'PATCH', body: JSON.stringify(body), returnFullResponse: true },
      tenantSlug,
    ),

  setRouterStatus: (
    id: string,
    version: number,
    status: 'ACTIVE' | 'INACTIVE',
    tenantSlug?: string,
  ) =>
    request<RouterDto>(
      `/network/routers/${id}/${status === 'ACTIVE' ? 'activate' : 'deactivate'}`,
      { method: 'POST', body: JSON.stringify({ version }), returnFullResponse: true },
      tenantSlug,
    ),

  listIpv4Networks: (params?: NetworkCatalogListParams, tenantSlug?: string) =>
    request<ListResponse<Ipv4NetworkExtendedDto>>(
      `/network/ipv4-networks${buildNetworkCatalogQuery(params)}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  createIpv4Network: (body: CreateIpv4NetworkBody, tenantSlug?: string) =>
    request<Ipv4NetworkExtendedDto>(
      '/network/ipv4-networks',
      { method: 'POST', body: JSON.stringify(body), returnFullResponse: true },
      tenantSlug,
    ),

  createAssistedIpv4Network: (
    routerId: string,
    body: AssistedCreateIpv4NetworkBody,
    tenantSlug?: string,
  ) =>
    request<Ipv4NetworkExtendedDto>(
      `/network/routers/${encodeURIComponent(routerId)}/ipv4-networks`,
      { method: 'POST', body: JSON.stringify(body), returnFullResponse: true },
      tenantSlug,
    ),

  updateIpv4Network: (id: string, body: UpdateIpv4NetworkBody, tenantSlug?: string) =>
    request<Ipv4NetworkExtendedDto>(
      `/network/ipv4-networks/${id}`,
      { method: 'PATCH', body: JSON.stringify(body), returnFullResponse: true },
      tenantSlug,
    ),

  setIpv4NetworkStatus: (
    id: string,
    version: number,
    status: 'ACTIVE' | 'INACTIVE',
    tenantSlug?: string,
  ) =>
    request<Ipv4NetworkExtendedDto>(
      `/network/ipv4-networks/${id}/${status === 'ACTIVE' ? 'activate' : 'deactivate'}`,
      { method: 'POST', body: JSON.stringify({ version }), returnFullResponse: true },
      tenantSlug,
    ),

  listPlanProfiles: (tenantSlug?: string) =>
    request<PlanProfileDto[]>('/network/plan-profiles', { returnFullResponse: true }, tenantSlug),

  savePlanProfile: (planId: string, body: PutPlanProfileBody, tenantSlug?: string) =>
    request<PlanProfileDto>(
      `/network/plan-profiles/${planId}`,
      { method: 'PUT', body: JSON.stringify(body), returnFullResponse: true },
      tenantSlug,
    ),

  getSettings: (tenantSlug?: string) =>
    request<NetworkSettingsDto>('/network/settings', { returnFullResponse: true }, tenantSlug),

  updateSettings: (body: PatchNetworkSettingsBody, tenantSlug?: string) =>
    request<NetworkSettingsDto>(
      '/network/settings',
      { method: 'PATCH', body: JSON.stringify(body), returnFullResponse: true },
      tenantSlug,
    ),

  getProvisioningContext: (
    executionOrderId: string,
    tenantSlug?: string,
  ): Promise<ProvisioningOrderContextDto | TechnicianProvisioningViewDto> =>
    request<ProvisioningOrderContextDto | TechnicianProvisioningViewDto>(
      `/network/provisioning/orders/${executionOrderId}/context`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  getProvisioningMeta: (tenantSlug?: string) =>
    request<ProvisioningMetaDto>(
      '/network/provisioning/meta',
      { returnFullResponse: true },
      tenantSlug,
    ),

  reserveProvisioning: (body: ReserveProvisioningBody, tenantSlug?: string) =>
    request<ServiceProvisioningDto>(
      '/network/provisioning/reserve',
      { method: 'POST', body: JSON.stringify(body), returnFullResponse: true },
      tenantSlug,
    ),

  certifyProvisioning: (id: string, body: CertifyProvisioningBody, tenantSlug?: string) =>
    request<ServiceProvisioningDto>(
      `/network/provisioning/${id}/certify`,
      { method: 'POST', body: JSON.stringify(body), returnFullResponse: true },
      tenantSlug,
    ),

  releaseProvisioning: (id: string, body: ReleaseProvisioningBody, tenantSlug?: string) =>
    request<ServiceProvisioningDto>(
      `/network/provisioning/${id}/release`,
      { method: 'POST', body: JSON.stringify(body), returnFullResponse: true },
      tenantSlug,
    ),

  regularizeProvisioning: (body: RegularizeProvisioningBody, tenantSlug?: string) =>
    request<ServiceProvisioningDto>(
      '/network/provisioning/regularize',
      { method: 'POST', body: JSON.stringify(body), returnFullResponse: true },
      tenantSlug,
    ),

  listProvisioningInbox: (
    params: { queue: ProvisioningInboxQueue; page?: number; limit?: number },
    tenantSlug?: string,
  ) => {
    const searchParams = new URLSearchParams({ queue: params.queue });
    if (params.page !== undefined) searchParams.set('page', String(params.page));
    if (params.limit !== undefined) searchParams.set('limit', String(params.limit));
    return request<ListResponse<ProvisioningInboxRowDto>>(
      `/network/provisioning/inbox?${searchParams.toString()}`,
      { returnFullResponse: true },
      tenantSlug,
    );
  },

  listSubscriberProvisioning: (subscriberId: string, tenantSlug?: string) =>
    request<ServiceProvisioningDto[]>(
      `/network/provisioning/subscribers/${subscriberId}`,
      { returnFullResponse: true },
      tenantSlug,
    ),
};

export const authApi = {
  tenantLogin: async (
    email: string,
    password: string,
    tenantSlug?: string,
    totpCode?: string,
    options?: { keepTerminalLock?: boolean },
  ) => {
    inMemoryPasswordChangeToken = null;
    const resolvedTenantSlug = getTenantSlug(tenantSlug);
    const response = await request<{
      accessToken: string;
      mfaRequired?: boolean;
      mfaSetupRequired?: boolean;
      passwordResetRequired?: boolean;
    }>(
      '/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ email, password, ...(totpCode ? { totpCode } : {}) }),
        skipAuth: true,
        skipRefreshRetry: true,
      },
      resolvedTenantSlug,
    );

    // Persistimos el ultimo tenant valido para reutilizarlo en MFA y reingresos.
    persistTenantSlug(resolvedTenantSlug);

    if (response.passwordResetRequired && response.accessToken) {
      inMemoryPasswordChangeToken = response.accessToken;
      persistAccessToken('');
    } else if (response.mfaSetupRequired && response.accessToken) {
      // Token de alcance limitado: almacenar por separado, NO como token de sesion
      persistMfaSetupToken(response.accessToken);
      persistAccessToken('');
    } else if (response.accessToken && !response.mfaRequired) {
      persistAccessToken(response.accessToken, options);
    } else if (response.mfaRequired) {
      persistAccessToken('');
    }

    return response;
  },

  mfaVerify: async (code: string) => {
    const response = await request<{ accessToken: string }>('/auth/mfa/verify', {
      method: 'POST',
      body: JSON.stringify({ totpCode: code }),
    });

    if (response.accessToken) {
      persistAccessToken(response.accessToken);
    }

    return response;
  },

  forgotPassword: (email: string, tenantSlug?: string) =>
    request<{ message: string }>(
      '/auth/forgot-password',
      {
        method: 'POST',
        body: JSON.stringify({ email }),
        skipAuth: true,
        skipRefreshRetry: true,
      },
      tenantSlug,
    ),

  resetPassword: (token: string, newPassword: string, email?: string, tenantSlug?: string) =>
    request<{ message: string }>(
      '/auth/reset-password',
      {
        method: 'POST',
        body: JSON.stringify({ token, newPassword, ...(email ? { email } : {}) }),
        skipAuth: true,
        skipRefreshRetry: true,
      },
      tenantSlug,
    ),

  me: (tenantSlug?: string, options?: { identityProbe?: boolean }) =>
    request<JwtProfile>('/auth/me', options, tenantSlug),

  /**
   * Cambia la contrasena del usuario autenticado.
   * Invalida todos los refresh tokens al completar.
   */
  changePassword: (currentPassword: string, newPassword: string, tenantSlug?: string) =>
    request<{ message: string }>(
      '/auth/change-password',
      {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      },
      tenantSlug,
    ),

  /**
   * Cambio obligatorio de la contraseña temporal con el token limitado del ingreso
   * (ADR-117). No usa la sesión ni su renovación: todavía no existe.
   */
  changeTemporaryPassword: async (
    currentPassword: string,
    newPassword: string,
    tenantSlug?: string,
  ) => {
    if (!inMemoryPasswordChangeToken) {
      throw new ApiError(
        401,
        'PASSWORD_CHANGE_TOKEN_MISSING',
        'El tiempo para cambiar la contraseña terminó. Inicia sesión de nuevo.',
      );
    }

    const res = await fetch(`${resolveApiBase()}/auth/change-password`, {
      method: 'POST',
      headers: new Headers({
        'Content-Type': 'application/json',
        'X-Tenant-Slug': getTenantSlug(tenantSlug),
        Authorization: `Bearer ${inMemoryPasswordChangeToken}`,
        'X-Requested-With': 'XMLHttpRequest',
      }),
      body: JSON.stringify({ currentPassword, newPassword }),
      credentials: 'include',
    });

    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      throw new ApiError(
        res.status,
        typeof body['code'] === 'string' ? body['code'] : 'UNKNOWN',
        typeof body['message'] === 'string'
          ? body['message']
          : 'No fue posible cambiar la contraseña.',
      );
    }
    inMemoryPasswordChangeToken = null;
  },

  logout: async (tenantSlug?: string) => {
    try {
      await request<{ message: string }>('/auth/logout', { method: 'POST' }, tenantSlug);
    } catch (error) {
      // Un fallo pasajero deja la sesión abierta: se avisa y se conserva lo necesario para
      // reintentar (token, empresa y renovación proactiva).
      if (isTransientFailure(error)) throw error;
      // Rechazado (401, 403 de empresa suspendida, 404): la cookie puede seguir viva. Se cierra con
      // la de renovación; `skipAuth` salta el estado terminal y la renovación, y omite la cabecera
      // CSRF. La empresa se conserva hasta aquí porque de ella sale `X-Tenant-Slug`.
      try {
        await request<void>(
          '/auth/session/close',
          { method: 'POST', skipAuth: true, headers: { 'X-Requested-With': 'XMLHttpRequest' } },
          tenantSlug,
        );
      } catch (closeError) {
        // Si la rechazan, reintentar no sirve: se limpia lo local y se va al ingreso.
        if (isTransientFailure(closeError)) throw closeError;
      }
    }
    persistAccessToken('');
    // B2: el logout cancela la renovación proactiva y sus listeners.
    removeProactiveRefreshListeners();
    persistTenantSlug('');
    clearPendingTenantMfaLogin();
    clearMfaSetupTokenFromMemory();
    inMemoryPasswordChangeToken = null;
  },

  /**
   * Verifica el email del usuario con el token recibido por correo.
   */
  verifyEmail: (token: string, tenantSlug?: string) =>
    request<{ message: string }>(
      '/auth/email/verify',
      {
        method: 'POST',
        body: JSON.stringify({ token }),
        skipAuth: true,
        skipRefreshRetry: true,
      },
      tenantSlug,
    ),

  /**
   * Reenv?a el correo de verificacion de email.
   */
  resendVerification: (email: string, tenantSlug?: string) =>
    request<{ message: string }>(
      '/auth/email/resend-verification',
      {
        method: 'POST',
        body: JSON.stringify({ email }),
        skipAuth: true,
        skipRefreshRetry: true,
      },
      tenantSlug,
    ),

  /**
   * Inicia el setup de MFA: genera el QR code y el secret TOTP.
   * Requiere el token de alcance limitado (scope='mfa-setup') en memoria
   * (ADR-081, decision 6): nunca en almacenamiento persistente.
   * Para cuentas a las que se les exige MFA y no lo tienen configurado.
   * HLD-MOD02-ARQUITECTURA-v1.0 ?3.1 (Paso 4)
   */
  mfaSetup: async (tenantSlug?: string) => {
    const mfaSetupToken = readMfaSetupToken();
    if (!mfaSetupToken) {
      throw new ApiError(
        401,
        'MFA_SETUP_TOKEN_MISSING',
        'La configuración de dos pasos venció. Inicia sesión de nuevo.',
      );
    }

    const resolvedTenantSlug = getTenantSlug(tenantSlug);
    const headers = new Headers({
      'Content-Type': 'application/json',
      'X-Tenant-Slug': resolvedTenantSlug,
      Authorization: `Bearer ${mfaSetupToken}`,
      // C-2 (ADR-081): método mutante con credencial en la petición; la cabecera
      // CSRF mantiene el contrato uniforme del guard del backend.
      'X-Requested-With': 'XMLHttpRequest',
    });

    const apiBase = resolveApiBase();

    const res = await fetch(`${apiBase}/auth/mfa/setup`, {
      method: 'POST',
      headers,
      credentials: 'include',
    });

    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as Record<string, string>;
      throw new ApiError(
        res.status,
        body['code'] ?? 'UNKNOWN',
        body['message'] ?? 'Error al iniciar la configuración de dos pasos',
      );
    }

    const body = (await res.json()) as { data: { qrCodeBase64: string; otpauthUri: string } };
    return body.data;
  },

  /**
   * Verifica el primer codigo TOTP para activar MFA.
   * Usa el token de alcance limitado almacenado durante el flujo de setup.
   * Tras activacion exitosa, el frontend debe llamar clearMfaSetupToken().
   * HLD-MOD02-ARQUITECTURA-v1.0 ?3.1 (Paso 4)
   */
  mfaVerifySetup: async (totpCode: string, tenantSlug?: string) => {
    const mfaSetupToken = readMfaSetupToken();
    if (!mfaSetupToken) {
      throw new ApiError(
        401,
        'MFA_SETUP_TOKEN_MISSING',
        'La configuración de dos pasos venció. Inicia sesión de nuevo.',
      );
    }

    const resolvedTenantSlug = getTenantSlug(tenantSlug);
    const headers = new Headers({
      'Content-Type': 'application/json',
      'X-Tenant-Slug': resolvedTenantSlug,
      Authorization: `Bearer ${mfaSetupToken}`,
      // C-2 (ADR-081): método mutante con credencial en la petición; la cabecera
      // CSRF mantiene el contrato uniforme del guard del backend.
      'X-Requested-With': 'XMLHttpRequest',
    });

    const apiBase = resolveApiBase();

    const res = await fetch(`${apiBase}/auth/mfa/verify`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ totpCode }),
      credentials: 'include',
    });

    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as Record<string, string>;
      throw new ApiError(
        res.status,
        body['code'] ?? 'UNKNOWN',
        body['message'] ?? 'Error al verificar el código',
      );
    }

    const body = (await res.json()) as { data: { mfaEnabled: boolean } };
    return body.data;
  },

  /**
   * Elimina el token de alcance limitado de MFA setup del estado en memoria.
   * Llamar despues de activar MFA exitosamente para no dejar token residual.
   */
  clearMfaSetupToken: clearMfaSetupTokenFromMemory,
};

function buildAuditLogSearchParams(params?: AuditLogQueryParams): string {
  const searchParams = new URLSearchParams();
  if (params?.limit !== undefined) {
    searchParams.set('limit', String(params.limit));
  }
  if (params?.cursor) {
    searchParams.set('cursor', params.cursor);
  }
  if (params?.entityType) {
    searchParams.set('entityType', params.entityType);
  }
  if (params?.entityId) {
    searchParams.set('entityId', params.entityId);
  }
  if (params?.userId) {
    searchParams.set('userId', params.userId);
  }
  if (params?.action) {
    searchParams.set('action', params.action);
  }
  if (params?.fromDate) {
    searchParams.set('fromDate', params.fromDate);
  }
  if (params?.toDate) {
    searchParams.set('toDate', params.toDate);
  }
  if (params?.excludeAccessEvents) {
    searchParams.set('excludeAccessEvents', 'true');
  }

  return searchParams.toString();
}

export const auditApi = {
  /** `fromDate` y `toDate` en `AAAA-MM-DD`: días completos de Colombia, ambos incluidos. */
  exportCsv: async (
    params: Omit<AuditLogQueryParams, 'limit' | 'cursor'>,
    tenantSlug?: string,
  ): Promise<{ blob: Blob; filename: string; truncated: boolean }> => {
    const { blob, filename, headers } = await requestFile(
      `/audit-logs/export?${buildAuditLogSearchParams(params)}`,
      'historial.csv',
      tenantSlug,
    );
    return { blob, filename, truncated: headers?.get('X-Export-Truncated') === 'true' };
  },

  list: (params?: AuditLogQueryParams, tenantSlug?: string) => {
    const query = buildAuditLogSearchParams(params);
    return request<AuditLogEntry[]>(
      `/audit-logs${query ? `?${query}` : ''}`,
      undefined,
      tenantSlug,
    );
  },

  listPage: (params?: AuditLogQueryParams, tenantSlug?: string) => {
    const query = buildAuditLogSearchParams(params);
    return request<AuditLogListResponse>(
      `/audit-logs${query ? `?${query}` : ''}`,
      { returnFullResponse: true },
      tenantSlug,
    );
  },
};

// ?????????????????????????????????????????????????????????????????????????????
// CONTRATOS SELF-SERVICE DEL TENANT AUTENTICADO
// Endpoints exclusivos del portal empresarial ? nunca usar tenants/:id desde portal.
// HLD-MOD02-DASHBOARD-EMPRESA-v1.0 ?3.2
// ?????????????????????????????????????????????????????????????????????????????

/** Estado del tenant ? alineado con TenantStatus del backend */
export type TenantStatus =
  | 'ACTIVE'
  | 'SUSPENDED'
  | 'INACTIVE'
  | 'MARKED_FOR_DELETION'
  | 'PROVISIONING'
  | 'PROVISIONING_FAILED';

/** Datos base del tenant autenticado para el dashboard empresarial */
export interface TenantSelf {
  id: string;
  name: string;
  slug: string;
  status: TenantStatus;
  contactEmail: string;
  legalName: string | null;
  nit: string | null;
  nitDv: string | null;
  city: string | null;
  department: string | null;
  countryCode: string | null;
  phone: string | null;
  website: string | null;
  createdAt: string;
  logoLightUrl: string | null;
  logoLightAssetId: string | null;
  logoDarkUrl: string | null;
  logoDarkAssetId: string | null;
  sealLightUrl: string | null;
  sealLightAssetId: string | null;
  sealDarkUrl: string | null;
  sealDarkAssetId: string | null;
  faviconLightUrl: string | null;
  faviconLightAssetId: string | null;
  faviconDarkUrl: string | null;
  faviconDarkAssetId: string | null;
  loginBackgroundLightUrl: string | null;
  loginBackgroundLightAssetId: string | null;
  loginBackgroundDarkUrl: string | null;
  loginBackgroundDarkAssetId: string | null;
  showTenantName: boolean;
  brandingProductName: string | null;
  brandingSurfaceName: string | null;
  brandingMetadataTitle: string | null;
  brandingMetadataDescription: string | null;
}

export interface TenantPublicBranding {
  displayName: string;
  productName: string;
  surfaceName: string;
  metadataTitle: string;
  metadataDescription: string;
  showTenantName: boolean;
  logoLightUrl: string | null;
  logoDarkUrl: string | null;
  sealLightUrl: string | null;
  sealDarkUrl: string | null;
  faviconLightUrl: string | null;
  faviconDarkUrl: string | null;
  loginBackgroundLightUrl: string | null;
  loginBackgroundDarkUrl: string | null;
}

export type BrandingUsage = 'logo' | 'seal' | 'favicon' | 'login_background';
export type BrandingThemeVariant = 'light' | 'dark';

export interface MediaAsset {
  id: string;
  usage: BrandingUsage | 'general';
  themeVariant: BrandingThemeVariant | null;
  mimeType: string;
  sizeBytes: number;
  publicUrl: string | null;
  createdAt: string;
}

export interface UpdateTenantSelfProfileDto {
  /** Valor cargado de cada campo enviado (edición simultánea). */
  expected?: TenantProfileExpected;
  contactEmail?: string;
  legalName?: string | null;
  nit?: string | null;
  nitDv?: string | null;
  city?: string | null;
  department?: string | null;
  countryCode?: string | null;
  phone?: string | null;
  website?: string | null;
}

export interface UpdateTenantSelfBrandingDto {
  logoLightUrl?: string | null;
  logoLightAssetId?: string | null;
  logoDarkUrl?: string | null;
  logoDarkAssetId?: string | null;
  sealLightUrl?: string | null;
  sealLightAssetId?: string | null;
  sealDarkUrl?: string | null;
  sealDarkAssetId?: string | null;
  faviconLightUrl?: string | null;
  faviconLightAssetId?: string | null;
  faviconDarkUrl?: string | null;
  faviconDarkAssetId?: string | null;
  loginBackgroundLightUrl?: string | null;
  loginBackgroundLightAssetId?: string | null;
  loginBackgroundDarkUrl?: string | null;
  loginBackgroundDarkAssetId?: string | null;
  showTenantName?: boolean;
  brandingProductName?: string | null;
  brandingSurfaceName?: string | null;
  brandingMetadataTitle?: string | null;
  brandingMetadataDescription?: string | null;
}

export interface UploadTenantBrandingAssetDto {
  usage: BrandingUsage;
  themeVariant: BrandingThemeVariant;
  file: File;
}

/** Configuraci?n operativa del tenant autenticado */
export interface TenantSelfSettings {
  timezone: string;
  currency: string;
  language: string;
  country: string;
  fiberInstallationThresholdMeters: number;
  /** IO del CUN asignado por la SIC; null si la empresa no lo ha configurado. */
  pqrOperatorCode: string | null;
  features: {
    billing: boolean;
    mfa_required_all: boolean;
  };
}

export type PlanInstallationRule = InstallationRule;

export interface PlanCatalogItem extends PlanCatalogTaxFields {
  id: string;
  name: string;
  technology: string;
  installationRule: PlanInstallationRule;
  downloadSpeedMbps: number;
  uploadSpeedMbps: number;
  /** Precio vigente en COP; `null` si no hay fila `is_current` (no usar 0 como sentinel). */
  basePrice: number | null;
  installationFee: number;
  /** IVA del cargo de instalación (spec MOD14 2026-11-12 R1); null = 19 % por defecto. */
  installationVatTreatment?: VatTreatment | null;
  installationVatLegalBasis?: string | null;
  currentPrice?: string | null;
  description?: string | null;
  retentionApplicable?: boolean;
  taxClassificationId?: string | null;
  /**
   * Contratos activos que tienen el plan (ola 3). `null` si la lectura falló en el servidor;
   * ausente si la respuesta no lo trae. Nunca se pinta como 0.
   */
  activeContractsCount?: number | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Reexport del contrato canónico H8 (`@iwana/shared`); legacy + campos aditivos. */
import type {
  CommercialDashboardSummary,
  WfmAgendaSettings,
  WfmCalendarClosuresResponse,
} from '@iwana/shared';
export type {
  CommercialAttentionDestinoTab,
  CommercialAttentionEntityType,
  CommercialAttentionItem,
  CommercialAttentionReason,
  CommercialDashboardSummary,
  CommercialRecentChange,
  CommercialRecentChangeAction,
  CommercialRecentChangeDestinoTab,
  CommercialRecentChangeEntityType,
} from '@iwana/shared';

export interface CreatePlanCatalogItemDto extends CreatePlanCatalogTaxFields {
  name: string;
  technology: string;
  installationRule?: PlanInstallationRule;
  downloadSpeedMbps: number;
  uploadSpeedMbps: number;
  basePrice: number;
  installationFee?: number;
  /** IVA del cargo de instalación (spec MOD14 2026-11-12 R1). */
  installationVatTreatment?: VatTreatment;
  installationVatLegalBasis?: string | null;
  validFrom?: string;
  validTo?: string;
  isActive?: boolean;
}

export interface UpdatePlanCatalogItemDto extends UpdatePlanCatalogTaxFields {
  name?: string;
  technology?: string;
  installationRule?: PlanInstallationRule;
  downloadSpeedMbps?: number;
  uploadSpeedMbps?: number;
  /** IVA del cargo de instalación (spec MOD14 2026-11-12 R1). */
  installationVatTreatment?: VatTreatment;
  installationVatLegalBasis?: string | null;
  validFrom?: string;
  validTo?: string;
  isActive?: boolean;
}

// Additional Products types
export interface AdditionalProduct extends CatalogItemTaxFields {
  id: string;
  name: string;
  category: ProductCategory;
  isLoan: boolean;
  requiresInventory: boolean;
  isActive: boolean;
  description?: string | null;
  currentPrice: string | null;
  /** Precio vigente en COP; `null` si no hay precio current. */
  basePrice: number | null;
  /** Cargo de instalación guardado: no se edita en pantalla, pero viaja al fijar el precio. */
  installationFee: number;
  vatTreatment?: VatTreatment | null;
  vatLegalBasis?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdditionalService extends CatalogItemTaxFields {
  id: string;
  name: string;
  chargeType: ChargeType;
  isActive: boolean;
  description?: string | null;
  currentPrice: string | null;
  /** Precio vigente en COP; `null` si no hay precio current. */
  basePrice: number | null;
  installationFee: number;
  vatTreatment?: VatTreatment | null;
  vatLegalBasis?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CommercialBundle {
  id: string;
  tenantId: string;
  name: string;
  description: string | null;
  discountType: DiscountType;
  discountValue: string;
  validFrom: string;
  validTo: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  /** Conteo de ítems del listado (GET /commercial/bundles). */
  itemCount?: number;
}

export interface CommercialBundleItemDetail {
  itemId: string;
  isRequired: boolean;
  sortOrder: number;
  item: {
    id: string;
    type: CatalogItemType;
    name: string;
    isActive: boolean;
  } | null;
}

export interface CommercialBundleDetail extends CommercialBundle {
  items: CommercialBundleItemDetail[];
}

export interface BundlePriceResult {
  bundleId: string;
  segment: CustomerSegment;
  subtotal: string;
  discount: string;
  total: string;
  breakdown: Array<{
    itemId: string;
    name: string;
    price: string;
  }>;
}

export interface CreateBundleDto {
  name: string;
  description?: string;
  discountType: Extract<DiscountType, DiscountType.PERCENTAGE | DiscountType.FIXED_AMOUNT>;
  discountValue: string;
  validFrom: string;
  validTo?: string;
  itemIds: string[];
  optionalItemIds?: string[];
}

export interface UpdateBundleDto {
  name?: string;
  description?: string;
  discountType?: Extract<DiscountType, DiscountType.PERCENTAGE | DiscountType.FIXED_AMOUNT>;
  discountValue?: string;
  validFrom?: string;
  /** `null` deja el combo sin vencimiento; omitido conserva la fecha. */
  validTo?: string | null;
  isActive?: boolean;
}

export interface CommercialPromotion {
  id: string;
  tenantId: string;
  name: string;
  code: string;
  description: string | null;
  discountType: DiscountType;
  discountValue: string;
  appliesTo: PromotionScope;
  targetItemId: string | null;
  targetBundleId: string | null;
  targetSegments: CustomerSegment[] | null;
  maxUses: number | null;
  currentUses: number;
  validFrom: string;
  validTo: string;
  isActive: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePromotionDto {
  name: string;
  code: string;
  description?: string;
  discountType: DiscountType;
  discountValue: string;
  appliesTo: PromotionScope;
  targetItemId?: string;
  targetBundleId?: string;
  targetSegments?: CustomerSegment[];
  maxUses?: number;
  validFrom: string;
  validTo: string;
}

export interface UpdatePromotionDto {
  name?: string;
  description?: string;
  isActive?: boolean;
  validTo?: string;
}

/** Fila del historial de precios de un ítem (GET /commercial/catalog/:id/prices). */
export interface CommercialPriceHistoryEntry {
  id: string;
  itemId: string;
  customerSegment: CustomerSegment;
  /** Importes en COP como los entrega la API (`numeric` serializado). */
  basePrice: string;
  installationFee: string;
  validFrom: string;
  validTo: string | null;
  isCurrent: boolean;
}

// ?? Compatibilidad ????????????????????????????????????????????????????????????

export interface CompatibilityRule {
  id: string;
  tenantId: string;
  ruleType: 'REQUIRES' | 'EXCLUDES' | 'REPLACES';
  sourceItemId: string;
  targetItemId: string;
  isActive: boolean;
  effectiveFrom: string | null;
  note: string | null;
  updatedAt: string;
  createdAt: string;
  sourceItem?: { id: string; name: string } | null;
  targetItem?: { id: string; name: string } | null;
}

export interface CreateCompatibilityRuleDto {
  ruleType: 'REPLACES';
  sourceItemId: string;
  targetItemId: string;
  effectiveFrom?: string;
  note?: string;
}

export interface UpdateCompatibilityRuleDto {
  note?: string;
  effectiveFrom?: string;
  isActive?: boolean;
}

// ?? Tributarias legacy (tipos de compatibilidad) ??????????????????????????????

export interface TaxClassification {
  id: string;
  tenantId: string;
  name: string;
  code: string;
  description: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface TaxRule {
  id: string;
  tenantId: string;
  taxClassificationId: string | null;
  customerSegment: string | null;
  taxType: string;
  ratePercentage: string;
  stratumFrom: number | null;
  stratumTo: number | null;
  priority: number;
  isActive: boolean;
  createdAt: string;
}

// ?? Cat?logo tributario MOD07 ????????????????????????????????????????????
export interface TaxDefinition {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  category: 'VAT' | 'WITHHOLDING' | 'STAMP' | 'MUNICIPAL' | 'OTHER';
  jurisdictionLevel: 'NATIONAL' | 'DEPARTMENT' | 'MUNICIPAL';
  municipalityCode: string | null;
  baseRate: string | null;
  treatment: 'STANDARD' | 'EXEMPT' | 'EXCLUDED' | 'FIXED';
  context: 'SALES' | 'PURCHASE' | 'BOTH';
  origin: 'SYSTEM' | 'CUSTOM';
  isActive: boolean;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateTaxDefinitionDto {
  code: string;
  name: string;
  category: 'VAT' | 'WITHHOLDING' | 'STAMP' | 'MUNICIPAL' | 'OTHER';
  jurisdictionLevel: 'NATIONAL' | 'DEPARTMENT' | 'MUNICIPAL';
  municipalityCode?: string;
  baseRate?: number;
  treatment: 'STANDARD' | 'EXEMPT' | 'EXCLUDED' | 'FIXED';
  context: 'SALES' | 'PURCHASE' | 'BOTH';
  notes?: string;
}

export interface UpdateTaxDefinitionDto {
  name?: string;
  baseRate?: number;
  treatment?: 'STANDARD' | 'EXEMPT' | 'EXCLUDED' | 'FIXED';
  context?: 'SALES' | 'PURCHASE' | 'BOTH';
  isActive?: boolean;
  notes?: string;
}

// ?? Aplicaciones tributarias (tabla puente) ??????????????????????????????
export interface TaxRuleApplication {
  id: string;
  tenantId: string;
  taxRuleId: string;
  taxDefinitionId: string;
  treatment: 'STANDARD' | 'EXEMPT' | 'EXCLUDED' | 'FIXED';
  rateOverride: string | null;
  priority: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateTaxRuleApplicationDto {
  taxRuleId: string;
  taxDefinitionId: string;
  treatment: 'STANDARD' | 'EXEMPT' | 'EXCLUDED' | 'FIXED';
  rateOverride?: number | null;
  priority?: number;
}

export interface UpdateTaxRuleApplicationDto {
  treatment?: 'STANDARD' | 'EXEMPT' | 'EXCLUDED' | 'FIXED';
  rateOverride?: number | null;
  priority?: number;
  isActive?: boolean;
}

// ?? Simulador tributario ?????????????????????????????????????????????????
export interface TaxApplicationSnapshot {
  taxDefinitionId: string;
  treatment: 'STANDARD' | 'EXEMPT' | 'EXCLUDED' | 'FIXED';
  effectiveRate: number | null;
  ruleId: string;
  priorityMatched: number;
}

export interface SimulateTaxDto {
  personType: 'NATURAL' | 'JURIDICA';
  segment: 'RESIDENTIAL' | 'SOHO' | 'PYME' | 'CORPORATE';
  stratum?: number;
  municipalityCode?: string;
}

/** Resultado del endpoint POST /taxation/tax/simulate. */
export interface SimulateTaxResult {
  applications: TaxApplicationSnapshot[];
  winnerRuleId: string | null;
  reason: string;
}

export interface CreateAdditionalProductDto extends CreateCatalogItemTaxFields {
  /** IVA del ítem (spec MOD14 2026-11-12 R1). */
  vatTreatment?: VatTreatment;
  vatLegalBasis?: string | null;
  name: string;
  description?: string | undefined;
  category: AdditionalProduct['category'];
  isLoan?: boolean;
  requiresInventory?: boolean;
  isActive?: boolean;
  basePrice?: number;
}

export interface UpdateAdditionalProductDto extends UpdateCatalogItemTaxFields {
  /** IVA del ítem (spec MOD14 2026-11-12 R1). */
  vatTreatment?: VatTreatment;
  vatLegalBasis?: string | null;
  name?: string;
  description?: string | undefined;
  category?: AdditionalProduct['category'];
  isLoan?: boolean;
  requiresInventory?: boolean;
  isActive?: boolean;
}

export interface CreateAdditionalServiceDto extends CreateCatalogItemTaxFields {
  /** IVA del ítem (spec MOD14 2026-11-12 R1). */
  vatTreatment?: VatTreatment;
  vatLegalBasis?: string | null;
  name: string;
  description?: string | undefined;
  chargeType: ChargeType;
  basePrice?: number;
  installationFee?: number;
  isActive?: boolean;
}

export interface UpdateAdditionalServiceDto extends UpdateCatalogItemTaxFields {
  /** IVA del ítem (spec MOD14 2026-11-12 R1). */
  vatTreatment?: VatTreatment;
  vatLegalBasis?: string | null;
  name?: string;
  description?: string | undefined;
  chargeType?: ChargeType;
  isActive?: boolean;
}

function mapCommercialBundle(bundle: CommercialBundle): CommercialBundle {
  return {
    ...bundle,
    discountValue: bundle.discountValue ?? '0.00',
    validFrom: bundle.validFrom ?? new Date(0).toISOString(),
    validTo: bundle.validTo ?? null,
    createdAt: bundle.createdAt ?? new Date(0).toISOString(),
    updatedAt: bundle.updatedAt ?? new Date(0).toISOString(),
    itemCount: bundle.itemCount ?? 0,
  };
}

function mapCommercialPromotion(promotion: CommercialPromotion): CommercialPromotion {
  return {
    ...promotion,
    code: promotion.code ?? '',
    discountValue: promotion.discountValue ?? '0.00',
    validFrom: promotion.validFrom ?? new Date(0).toISOString(),
    validTo: promotion.validTo ?? new Date(0).toISOString(),
    createdAt: promotion.createdAt ?? new Date(0).toISOString(),
    updatedAt: promotion.updatedAt ?? new Date(0).toISOString(),
  };
}

/** Tamaño de página por defecto (ADR-064 / Ola 2a). */
export const COMMERCIAL_LIST_PAGE_SIZE = 20;
/**
 * Soft-cap pickers/combobox comerciales (ADR-064 excepción permanente).
 * @see PICKER_SOFT_CAP — no drenar universo; una sola página acotada.
 */
export const COMMERCIAL_PICKER_LIMIT = PICKER_SOFT_CAP;

/** Modelo comercial de producto en listado (`model=SALE|LOAN`). */
export type CommercialCatalogProductModel = 'SALE' | 'LOAN';

/** Filtro de ofertas en riesgo (bundles / promociones). */
export type CommercialOfferStatusParam = 'expiring';

/** Estado de las ofertas listadas (`status` en la API): sin él, solo las activas. */
export type CommercialOfferStateParam = 'active' | 'inactive' | 'all';

/** Orden servidor catálogo — alineado a `ProductSortMode` / `CatalogQueryDto.sort`. */
export type CommercialCatalogSort = 'CATEGORY_NAME' | 'ACTIVE_NAME' | 'RECENTLY_UPDATED';

/**
 * Params de listado comercial (ADR-064).
 * Catálogo: `name`, `isActive`, `missingPrice`, `category`, `model`, `charge`, `sort`.
 * Ofertas: `offerStatus=expiring`.
 */
export interface CommercialListParams {
  /** Página 1-based (modo page). Excluyente con `cursor`. */
  page?: number;
  cursor?: string;
  limit?: number;
  /** Filtro ILIKE por nombre (catálogo). */
  name?: string;
  isActive?: boolean;
  /** Solo ítems activos sin precio vigente RESIDENTIAL. */
  missingPrice?: boolean;
  /** Solo catálogo legado sin concepto de cobro asociado. */
  missingVatConcept?: boolean;
  /** Categoría de producto (`product_details.category`). */
  category?: ProductCategory;
  /** SALE (`is_loan=false`) | LOAN (`is_loan=true`). */
  model?: CommercialCatalogProductModel;
  /** Tipo de cargo de servicio (`service_details.charge_type`). */
  charge?: ChargeType;
  /** Bundles/promos: vigencia en ventana (y usos en promos). */
  offerStatus?: CommercialOfferStatusParam;
  /** Bundles/promos: activas, inactivas o todas (`status`). */
  offerState?: CommercialOfferStateParam;
  /**
   * Orden servidor + cursor keyset (productos).
   * Sin valor: name ASC (planes/servicios). Productos FE siempre envían sort.
   */
  sort?: CommercialCatalogSort;
  /** Orden por columna (planes, ADR-065). Requiere `sortDir`. */
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
}

/**
 * Alias de compatibilidad Ola 3 → contrato ADR-065.
 * @deprecated Preferir `ListMeta` de `@iwana/shared`.
 */
export type CommercialListMeta = ListMeta;

export type CommercialPaginatedList<T> = ListResponse<T>;

/** Params de listado de definiciones tributarias (ADR-064). */
export interface ListTaxDefinitionsParams {
  cursor?: string;
  limit?: number;
  isActive?: boolean;
  category?: string;
  context?: string;
  origin?: string;
}

interface CommercialCatalogListResponse<T> {
  data: T[];
  meta: ListMeta;
}

/**
 * Normaliza listados comerciales (envelope plano o H-11 anidado).
 * Conserva el unwrap H-11; la forma de `meta` se unifica a `ListMeta`.
 */
function normalizeCommercialPaginatedResponse<T>(body: unknown): CommercialPaginatedList<T> {
  const empty: CommercialPaginatedList<T> = {
    data: [],
    meta: EMPTY_LIST_META,
  };
  if (!body || typeof body !== 'object') {
    return empty;
  }

  const root = body as Record<string, unknown>;
  const nested = root['data'];

  // H-11: { data: { data: T[], meta } }
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    const inner = nested as Record<string, unknown>;
    if (Array.isArray(inner['data'])) {
      const rows = inner['data'] as T[];
      return {
        data: rows,
        meta: normalizeListMeta(inner['meta'] as Partial<ListMeta> | undefined, {
          dataLength: rows.length,
        }),
      };
    }
  }

  // Plano: { data: T[], meta }
  if (Array.isArray(nested)) {
    const rows = nested as T[];
    return {
      data: rows,
      meta: normalizeListMeta(root['meta'] as Partial<ListMeta> | undefined, {
        dataLength: rows.length,
      }),
    };
  }

  return empty;
}

/**
 * Detalle de catálogo: acepta ítem plano o residual H-11 `{ data: item }`
 * tras un unwrap incompleto. Exige `name` legible.
 */
function unwrapCommercialCatalogItem(payload: unknown): CommercialCatalogItemPayload {
  if (!payload || typeof payload !== 'object') {
    throw new ApiError(500, 'INVALID_CATALOG_ITEM', 'Ítem de catálogo inválido');
  }

  const root = payload as Record<string, unknown>;
  if (typeof root['name'] === 'string' && root['name'].trim()) {
    return payload as CommercialCatalogItemPayload;
  }

  const nested = root['data'];
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    const inner = nested as Record<string, unknown>;
    if (typeof inner['name'] === 'string' && inner['name'].trim()) {
      return nested as CommercialCatalogItemPayload;
    }
  }

  throw new ApiError(500, 'INVALID_CATALOG_ITEM', 'Ítem de catálogo sin nombre');
}

function buildCommercialListQuery(
  params?: CommercialListParams,
  extra?: Record<string, string | undefined>,
): string {
  const searchParams = new URLSearchParams();
  if (params?.page !== undefined) {
    searchParams.set('page', String(params.page));
  }
  if (params?.cursor) {
    searchParams.set('cursor', params.cursor);
  }
  // Siempre enviar limit (ADR-064): evita listados unbounded si el caller omite el param.
  searchParams.set('limit', String(params?.limit ?? COMMERCIAL_LIST_PAGE_SIZE));
  if (params?.name) {
    searchParams.set('name', params.name);
  }
  if (params?.isActive !== undefined) {
    searchParams.set('isActive', String(params.isActive));
  }
  if (params?.missingPrice === true) {
    searchParams.set('missingPrice', 'true');
  }
  if (params?.missingVatConcept === true) {
    searchParams.set('missingVatConcept', 'true');
  }
  if (params?.category) {
    searchParams.set('category', params.category);
  }
  if (params?.model) {
    searchParams.set('model', params.model);
  }
  if (params?.charge) {
    searchParams.set('charge', params.charge);
  }
  if (params?.offerStatus) {
    searchParams.set('offerStatus', params.offerStatus);
  }
  if (params?.offerState) {
    searchParams.set('status', params.offerState);
  }
  if (params?.sort) {
    searchParams.set('sort', params.sort);
  }
  if (params?.sortBy) {
    searchParams.set('sortBy', params.sortBy);
  }
  if (params?.sortDir) {
    searchParams.set('sortDir', params.sortDir);
  }
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (value !== undefined && value !== '') {
        searchParams.set(key, value);
      }
    }
  }
  const query = searchParams.toString();
  return query ? `?${query}` : '';
}

interface CommercialCatalogItemPayload {
  id: string;
  type: CatalogItemType;
  name: string;
  description: string | null;
  taxClassificationId: string | null;
  retentionApplicable: boolean;
  vatConcept?: VatConcept | null;
  networkType?: NetworkType;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
  downloadSpeedMbps?: number;
  uploadSpeedMbps?: number;
  technology?: string;
  installationRule?: InstallationRule;
  currentPrice?: string | null;
  installationFee?: string | null;
  category?: ProductCategory;
  chargeType?: ChargeType;
  isLoan?: boolean;
  requiresInventory?: boolean;
  vatTreatment?: VatTreatment | null;
  vatLegalBasis?: string | null;
  installationVatTreatment?: VatTreatment | null;
  installationVatLegalBasis?: string | null;
  activeContractsCount?: number | null;
}

function mapCurrentPriceAmount(currentPrice: string | null | undefined): number | null {
  if (currentPrice == null) {
    return null;
  }

  return Number(currentPrice);
}

function mapCommercialPlan(item: CommercialCatalogItemPayload): PlanCatalogItem {
  return {
    id: item.id,
    name: item.name,
    technology: item.technology ?? 'N/A',
    installationRule: item.installationRule ?? InstallationRule.ALWAYS,
    downloadSpeedMbps: item.downloadSpeedMbps ?? 0,
    uploadSpeedMbps: item.uploadSpeedMbps ?? 0,
    basePrice: mapCurrentPriceAmount(item.currentPrice),
    installationFee: Number(item.installationFee ?? 0),
    installationVatTreatment: item.installationVatTreatment ?? null,
    installationVatLegalBasis: item.installationVatLegalBasis ?? null,
    currentPrice: item.currentPrice ?? null,
    description: item.description,
    retentionApplicable: item.retentionApplicable,
    taxClassificationId: item.taxClassificationId,
    ...(item.activeContractsCount !== undefined && {
      activeContractsCount: item.activeContractsCount,
    }),
    isActive: item.isActive,
    createdAt: item.createdAt ?? new Date(0).toISOString(),
    updatedAt: item.updatedAt ?? new Date(0).toISOString(),
    vatConcept: item.vatConcept ?? null,
    networkType: item.networkType ?? NetworkType.FIXED,
  };
}

function mapCommercialProduct(item: CommercialCatalogItemPayload): AdditionalProduct {
  return {
    id: item.id,
    name: item.name,
    category: item.category ?? ProductCategory.CONNECTIVITY,
    isLoan: item.isLoan ?? false,
    requiresInventory: item.requiresInventory ?? false,
    isActive: item.isActive,
    description: item.description,
    currentPrice: item.currentPrice ?? null,
    basePrice: mapCurrentPriceAmount(item.currentPrice),
    installationFee: Number(item.installationFee ?? 0),
    vatTreatment: item.vatTreatment ?? null,
    vatLegalBasis: item.vatLegalBasis ?? null,
    createdAt: item.createdAt ?? new Date(0).toISOString(),
    updatedAt: item.updatedAt ?? new Date(0).toISOString(),
    vatConcept: item.vatConcept ?? null,
  };
}

function mapCommercialService(item: CommercialCatalogItemPayload): AdditionalService {
  return {
    id: item.id,
    name: item.name,
    chargeType: item.chargeType ?? ChargeType.ONE_TIME,
    isActive: item.isActive,
    description: item.description,
    currentPrice: item.currentPrice ?? null,
    basePrice: mapCurrentPriceAmount(item.currentPrice),
    installationFee: Number(item.installationFee ?? 0),
    vatTreatment: item.vatTreatment ?? null,
    vatLegalBasis: item.vatLegalBasis ?? null,
    createdAt: item.createdAt ?? new Date(0).toISOString(),
    updatedAt: item.updatedAt ?? new Date(0).toISOString(),
    vatConcept: item.vatConcept ?? null,
  };
}

async function setCommercialCatalogPrice(
  itemId: string,
  dto: { basePrice: number; installationFee: number },
  tenantSlug?: string,
): Promise<void> {
  await request(
    `/commercial/catalog/${itemId}/prices`,
    {
      method: 'POST',
      body: JSON.stringify({
        customerSegment: CustomerSegment.RESIDENTIAL,
        basePrice: dto.basePrice.toFixed(2),
        installationFee: dto.installationFee.toFixed(2),
      }),
    },
    tenantSlug,
  );
}

/** Activa o desactiva un ítem de catálogo (plan, producto o servicio) sin borrarlo. */
async function setCommercialCatalogActive(
  itemId: string,
  isActive: boolean,
  tenantSlug?: string,
): Promise<void> {
  await request(
    `/commercial/catalog/${itemId}`,
    { method: 'PATCH', body: JSON.stringify({ isActive }) },
    tenantSlug,
  );
}

export interface UpdateTenantSelfSettingsDto {
  /** Obligatorio si se envía algo distinto de `features` (edición simultánea). */
  expected?: TenantSettingsExpected;
  timezone?: string;
  currency?: string;
  language?: string;
  country?: string;
  pqrOperatorCode?: string;
  features?: {
    mfa_required_all?: boolean;
  };
}

export interface CoverageNodeConfig {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CoverageZoneConfig {
  id: string;
  name: string;
  centerLatitude: number;
  centerLongitude: number;
  radiusKm: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CoverageAdminConfig {
  nodes: CoverageNodeConfig[];
  zones: CoverageZoneConfig[];
}

export interface CoverageCheckResponse {
  available: boolean;
  reason: string;
  matches: Array<{
    id: string;
    name: string;
    type: 'NODE' | 'ZONE';
    available: boolean;
  }>;
}

export interface CreateCommercialNodeDto {
  name: string;
  latitude: number;
  longitude: number;
  isActive?: boolean;
}

export interface UpdateCommercialNodeDto {
  name?: string;
  latitude?: number;
  longitude?: number;
  isActive?: boolean;
}

export interface CreateCoverageZoneDto {
  name: string;
  centerLatitude: number;
  centerLongitude: number;
  radiusKm: number;
  isActive?: boolean;
}

export interface UpdateCoverageZoneDto {
  name?: string;
  centerLatitude?: number;
  centerLongitude?: number;
  radiusKm?: number;
  isActive?: boolean;
}

/** Alerta de onboarding del dashboard del tenant */
export interface DashboardAlert {
  id: string;
  severity: 'info' | 'warning' | 'error';
  title: string;
  description: string;
  href?: string;
}

/**
 * Subconjunto del tenant en GET /tenants/me/summary (A-3 · e4f93324).
 * 13 campos — sin marca ni nitDv. No duplicar TenantSelf aquí.
 */
export interface DashboardSummaryTenant {
  id: string;
  name: string;
  slug: string;
  status: TenantStatus;
  contactEmail: string;
  legalName: string | null;
  nit: string | null;
  city: string | null;
  department: string | null;
  countryCode: string | null;
  phone: string | null;
  website: string | null;
  createdAt: string;
}

/**
 * Métricas del resumen de empresa.
 * `null` = fallo de fuente. MFA con 0 usuarios ACTIVE → ratio 1 (vacua).
 */
export interface DashboardMetrics {
  configuredUsers: number | null;
  mfaCoverage: number | null;
  pendingAlerts: number;
  auditEventsLast7d: number | null;
}

/** Respuesta completa del summary del dashboard empresarial */
export interface DashboardSummary {
  tenant: DashboardSummaryTenant;
  settings: TenantSelfSettings;
  metrics: DashboardMetrics;
  alerts: DashboardAlert[];
}

/**
 * API de tenant self-service para el portal empresarial.
 *
 * IMPORTANTE: estos m?todos consumen contratos propios del tenant autenticado.
 * Nunca usan /tenants/:id ? ese contrato es de administraci?n de plataforma.
 */
export const tenantSelfApi = {
  /** Retorna los datos base del tenant autenticado. */
  getMe: (tenantSlug?: string) => request<TenantSelf>('/tenants/me', undefined, tenantSlug),

  /** Alias sem?ntico para la lectura del perfil empresarial del tenant autenticado. */
  getProfile: (tenantSlug?: string) => request<TenantSelf>('/tenants/me', undefined, tenantSlug),

  /** Actualiza el perfil empresarial self-service del tenant autenticado (solo ADMIN). */
  updateMeProfile: (dto: UpdateTenantSelfProfileDto, tenantSlug?: string) =>
    request<TenantSelf>(
      '/tenants/me/profile',
      { method: 'PATCH', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  /** Actualiza el branding self-service del tenant autenticado (solo ADMIN). */
  updateBranding: (dto: UpdateTenantSelfBrandingDto, tenantSlug?: string) =>
    request<TenantSelf>(
      '/tenants/me/branding',
      { method: 'PATCH', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  uploadBrandingAsset: (dto: UploadTenantBrandingAssetDto, tenantSlug?: string) => {
    const formData = new FormData();
    formData.append('usage', dto.usage);
    formData.append('themeVariant', dto.themeVariant);
    formData.append('file', dto.file);

    return request<MediaAsset>(
      '/tenants/me/branding/assets',
      { method: 'POST', body: formData },
      tenantSlug,
    );
  },

  getPublicBranding: (slug: string) =>
    request<TenantPublicBranding>(
      `/tenants/public-branding?slug=${encodeURIComponent(slug)}`,
      { skipAuth: true, skipRefreshRetry: true },
      slug,
    ),

  /** Retorna la configuraci?n operativa del tenant autenticado. */
  getMeSettings: (tenantSlug?: string) =>
    request<TenantSelfSettings>('/tenants/me/settings', undefined, tenantSlug),

  /** Alias sem?ntico para la configuraci?n operativa self-service. */
  getSettings: (tenantSlug?: string) =>
    request<TenantSelfSettings>('/tenants/me/settings', undefined, tenantSlug),

  /** Actualiza la configuraci?n operativa del tenant autenticado (solo ADMIN). */
  updateMeSettings: (dto: UpdateTenantSelfSettingsDto, tenantSlug?: string) =>
    request<TenantSelfSettings>(
      '/tenants/me/settings',
      { method: 'PATCH', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  /** Alias sem?ntico para la mutaci?n de settings self-service. */
  updateSettings: (dto: UpdateTenantSelfSettingsDto, tenantSlug?: string) =>
    request<TenantSelfSettings>(
      '/tenants/me/settings',
      { method: 'PATCH', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  getCoverage: (tenantSlug?: string) =>
    request<CoverageAdminConfig>('/tenants/me/coverage', undefined, tenantSlug),

  checkCoverage: (
    params: {
      address: string;
      latitude?: number;
      longitude?: number;
    },
    tenantSlug?: string,
  ) => {
    const search = new URLSearchParams({ address: params.address });
    if (params.latitude !== undefined) search.set('latitude', String(params.latitude));
    if (params.longitude !== undefined) search.set('longitude', String(params.longitude));
    return request<CoverageCheckResponse>(
      `/tenants/me/coverage/check?${search.toString()}`,
      undefined,
      tenantSlug,
    );
  },

  createCoverageNode: (dto: CreateCommercialNodeDto, tenantSlug?: string) =>
    request<CoverageAdminConfig>(
      '/tenants/me/coverage/nodes',
      { method: 'POST', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  updateCoverageNode: (nodeId: string, dto: UpdateCommercialNodeDto, tenantSlug?: string) =>
    request<CoverageAdminConfig>(
      `/tenants/me/coverage/nodes/${nodeId}`,
      { method: 'PATCH', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  deleteCoverageNode: (nodeId: string, tenantSlug?: string) =>
    request<CoverageAdminConfig>(
      `/tenants/me/coverage/nodes/${nodeId}`,
      { method: 'DELETE' },
      tenantSlug,
    ),

  createCoverageZone: (dto: CreateCoverageZoneDto, tenantSlug?: string) =>
    request<CoverageAdminConfig>(
      '/tenants/me/coverage/zones',
      { method: 'POST', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  updateCoverageZone: (zoneId: string, dto: UpdateCoverageZoneDto, tenantSlug?: string) =>
    request<CoverageAdminConfig>(
      `/tenants/me/coverage/zones/${zoneId}`,
      { method: 'PATCH', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  deleteCoverageZone: (zoneId: string, tenantSlug?: string) =>
    request<CoverageAdminConfig>(
      `/tenants/me/coverage/zones/${zoneId}`,
      { method: 'DELETE' },
      tenantSlug,
    ),
};

/**
 * API del bounded context Comercial para el tenant autenticado.
 * Expone exclusivamente cat?logo comercial; no mezclar con self-service del tenant.
 */
export const commercialApi = {
  /** Retorna KPIs agregados del módulo comercial. */
  getDashboardSummary: (tenantSlug?: string) =>
    request<CommercialDashboardSummary>(
      '/commercial/dashboard/summary',
      { returnFullResponse: true },
      tenantSlug,
    ),

  /** Lista el catálogo de planes del tenant autenticado (cursor + total). */
  getPlans: async (
    params?: CommercialListParams,
    tenantSlug?: string,
  ): Promise<CommercialPaginatedList<PlanCatalogItem>> => {
    const raw = await request<unknown>(
      `/commercial/catalog${buildCommercialListQuery(params, { type: 'PLAN' })}`,
      { returnFullResponse: true },
      tenantSlug,
    );
    const response = normalizeCommercialPaginatedResponse<CommercialCatalogItemPayload>(raw);

    return {
      data: response.data.map(mapCommercialPlan),
      meta: response.meta,
    };
  },

  /** Crea un plan en el catálogo del tenant autenticado. */
  createPlan: async (dto: CreatePlanCatalogItemDto, tenantSlug?: string) => {
    const item = await request<CommercialCatalogItemPayload>(
      '/commercial/catalog/plans',
      {
        method: 'POST',
        body: JSON.stringify({
          name: dto.name,
          technology: dto.technology,
          installationRule: dto.installationRule,
          downloadSpeedMbps: dto.downloadSpeedMbps,
          uploadSpeedMbps: dto.uploadSpeedMbps,
          vatConcept: dto.vatConcept,
          ...(dto.networkType ? { networkType: dto.networkType } : {}),
          ...(dto.installationVatTreatment !== undefined && {
            installationVatTreatment: dto.installationVatTreatment,
            installationVatLegalBasis: dto.installationVatLegalBasis ?? null,
          }),
          retentionApplicable: false,
        }),
      },
      tenantSlug,
    );

    await request(
      `/commercial/catalog/${item.id}/prices`,
      {
        method: 'POST',
        body: JSON.stringify({
          customerSegment: CustomerSegment.RESIDENTIAL,
          basePrice: dto.basePrice.toFixed(2),
          installationFee: (dto.installationFee ?? 0).toFixed(2),
        }),
      },
      tenantSlug,
    );
  },

  /** Actualiza un plan del cat?logo del tenant autenticado. */
  updatePlan: async (planId: string, dto: UpdatePlanCatalogItemDto, tenantSlug?: string) => {
    // Construir solo los campos que aplican al PATCH (basePrice e installationFee
    // se gestionan con un POST separado a /prices).
    const patchBody = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.technology !== undefined && { technology: dto.technology }),
      ...(dto.installationRule !== undefined && { installationRule: dto.installationRule }),
      ...(dto.downloadSpeedMbps !== undefined && {
        downloadSpeedMbps: dto.downloadSpeedMbps,
      }),
      ...(dto.uploadSpeedMbps !== undefined && { uploadSpeedMbps: dto.uploadSpeedMbps }),
      ...(dto.vatConcept !== undefined && { vatConcept: dto.vatConcept }),
      ...(dto.networkType !== undefined && { networkType: dto.networkType }),
      ...(dto.installationVatTreatment !== undefined && {
        installationVatTreatment: dto.installationVatTreatment,
        installationVatLegalBasis: dto.installationVatLegalBasis ?? null,
      }),
      ...(dto.isActive !== undefined && { isActive: dto.isActive }),
    };

    // Solo enviar PATCH si hay al menos un campo de cat?logo que cambiar; evita 500 por body vac?o.
    if (Object.keys(patchBody).length > 0) {
      await request(
        `/commercial/catalog/${planId}`,
        { method: 'PATCH', body: JSON.stringify(patchBody) },
        tenantSlug,
      );
    }
  },

  /** Activa o desactiva un plan (reversible; los contratos activos siguen facturando igual). */
  setPlanActive: (planId: string, isActive: boolean, tenantSlug?: string) =>
    setCommercialCatalogActive(planId, isActive, tenantSlug),

  /**
   * Fija el precio vigente del plan (segmento residencial) sin tocar el resto del plan. Un precio
   * idéntico al vigente responde 409 y el error sube: el diálogo lo dice en el campo.
   */
  setPlanPrice: (
    planId: string,
    dto: { basePrice: number; installationFee: number },
    tenantSlug?: string,
  ) => setCommercialCatalogPrice(planId, dto, tenantSlug),

  /** Historial de precios de un ítem; exige `commercial.prices.read` (sin la clave no se pide). */
  getPriceHistory: (itemId: string, tenantSlug?: string) =>
    request<CommercialPriceHistoryEntry[]>(
      `/commercial/catalog/${itemId}/prices`,
      undefined,
      tenantSlug,
    ),

  /** Lista productos adicionales (cursor + total). */
  getAdditionalProducts: async (
    params?: CommercialListParams,
    tenantSlug?: string,
  ): Promise<CommercialPaginatedList<AdditionalProduct>> => {
    const raw = await request<unknown>(
      `/commercial/catalog${buildCommercialListQuery(params, { type: 'PRODUCT' })}`,
      { returnFullResponse: true },
      tenantSlug,
    );
    const response = normalizeCommercialPaginatedResponse<CommercialCatalogItemPayload>(raw);

    return {
      data: response.data.map(mapCommercialProduct),
      meta: response.meta,
    };
  },

  /** Crea un producto adicional en el catálogo del tenant autenticado. */
  createAdditionalProduct: async (dto: CreateAdditionalProductDto, tenantSlug?: string) => {
    const item = await request<CommercialCatalogItemPayload>(
      '/commercial/catalog/products',
      {
        method: 'POST',
        body: JSON.stringify({
          name: dto.name,
          description: dto.description,
          category: dto.category,
          isLoan: dto.isLoan ?? false,
          requiresInventory: dto.requiresInventory ?? false,
          vatConcept: dto.vatConcept,
          ...(dto.vatTreatment !== undefined && {
            vatTreatment: dto.vatTreatment,
            vatLegalBasis: dto.vatLegalBasis ?? null,
          }),
          retentionApplicable: false,
        }),
      },
      tenantSlug,
    );

    if (dto.basePrice !== undefined) {
      // Producto nuevo: no hay cargo guardado que conservar.
      await setCommercialCatalogPrice(
        item.id,
        { basePrice: dto.basePrice, installationFee: 0 },
        tenantSlug,
      );
    }
  },

  /** Actualiza un producto adicional del catálogo del tenant autenticado. */
  updateAdditionalProduct: async (
    productId: string,
    dto: UpdateAdditionalProductDto,
    tenantSlug?: string,
  ) => {
    const patchBody = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.category !== undefined && { category: dto.category }),
      ...(dto.isLoan !== undefined && { isLoan: dto.isLoan }),
      ...(dto.requiresInventory !== undefined && {
        requiresInventory: dto.requiresInventory,
      }),
      ...(dto.vatConcept !== undefined && { vatConcept: dto.vatConcept }),
      ...(dto.vatTreatment !== undefined && {
        vatTreatment: dto.vatTreatment,
        vatLegalBasis: dto.vatLegalBasis ?? null,
      }),
      ...(dto.isActive !== undefined && { isActive: dto.isActive }),
    };

    // Sin campos de estructura (solo precio) no hay PATCH: evita un body vacío.
    if (Object.keys(patchBody).length > 0) {
      await request(
        `/commercial/catalog/${productId}`,
        { method: 'PATCH', body: JSON.stringify(patchBody) },
        tenantSlug,
      );
    }
  },

  /** Activa o desactiva un producto adicional (reversible). */
  setAdditionalProductActive: (productId: string, isActive: boolean, tenantSlug?: string) =>
    setCommercialCatalogActive(productId, isActive, tenantSlug),

  /** Fija el precio vigente de un producto adicional; un precio idéntico responde 409. */
  setAdditionalProductPrice: (
    productId: string,
    dto: { basePrice: number; installationFee: number },
    tenantSlug?: string,
  ) => setCommercialCatalogPrice(productId, dto, tenantSlug),

  /** Lista servicios adicionales (cursor + total). */
  getAdditionalServices: async (
    params?: CommercialListParams,
    tenantSlug?: string,
  ): Promise<CommercialPaginatedList<AdditionalService>> => {
    const raw = await request<unknown>(
      `/commercial/catalog${buildCommercialListQuery(params, { type: 'SERVICE' })}`,
      { returnFullResponse: true },
      tenantSlug,
    );
    const response = normalizeCommercialPaginatedResponse<CommercialCatalogItemPayload>(raw);

    return {
      data: response.data.map(mapCommercialService),
      meta: response.meta,
    };
  },

  /** Crea un servicio adicional en el catálogo del tenant autenticado. */
  createAdditionalService: async (dto: CreateAdditionalServiceDto, tenantSlug?: string) => {
    const item = await request<CommercialCatalogItemPayload>(
      '/commercial/catalog/services',
      {
        method: 'POST',
        body: JSON.stringify({
          name: dto.name,
          description: dto.description,
          chargeType: dto.chargeType,
          vatConcept: dto.vatConcept,
          ...(dto.vatTreatment !== undefined && {
            vatTreatment: dto.vatTreatment,
            vatLegalBasis: dto.vatLegalBasis ?? null,
          }),
          retentionApplicable: false,
        }),
      },
      tenantSlug,
    );

    if (dto.basePrice !== undefined) {
      await setCommercialCatalogPrice(
        item.id,
        {
          basePrice: dto.basePrice,
          installationFee: dto.installationFee ?? 0,
        },
        tenantSlug,
      );
    }
  },

  /** Actualiza un servicio adicional del catálogo del tenant autenticado. */
  updateAdditionalService: async (
    serviceId: string,
    dto: UpdateAdditionalServiceDto,
    tenantSlug?: string,
  ) => {
    const patchBody = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.chargeType !== undefined && { chargeType: dto.chargeType }),
      ...(dto.vatConcept !== undefined && { vatConcept: dto.vatConcept }),
      ...(dto.vatTreatment !== undefined && {
        vatTreatment: dto.vatTreatment,
        vatLegalBasis: dto.vatLegalBasis ?? null,
      }),
      ...(dto.isActive !== undefined && { isActive: dto.isActive }),
    };

    // Sin campos de estructura (solo precio) no hay PATCH: evita un body vacío.
    if (Object.keys(patchBody).length > 0) {
      await request(
        `/commercial/catalog/${serviceId}`,
        { method: 'PATCH', body: JSON.stringify(patchBody) },
        tenantSlug,
      );
    }
  },

  /** Activa o desactiva un servicio adicional (reversible). */
  setAdditionalServiceActive: (serviceId: string, isActive: boolean, tenantSlug?: string) =>
    setCommercialCatalogActive(serviceId, isActive, tenantSlug),

  /** Fija el precio vigente de un servicio adicional; un precio idéntico responde 409. */
  setAdditionalServicePrice: (
    serviceId: string,
    dto: { basePrice: number; installationFee: number },
    tenantSlug?: string,
  ) => setCommercialCatalogPrice(serviceId, dto, tenantSlug),

  /** Tarifa vigente del plan para el segmento comercial revisado. */
  getPlanPrice: (planId: string, segment: CustomerSegment, tenantSlug?: string) =>
    request<{ basePrice: string | number }>(
      `/commercial/catalog/${planId}/price?${new URLSearchParams({ segment }).toString()}`,
      undefined,
      tenantSlug,
    ),

  /** Lookup typeahead E-4 — planes activos por defecto. */
  searchPlansForPicker: (
    params: { q: string; isActive?: boolean; limit?: number },
    options?: Pick<RequestOptions, 'signal'>,
    tenantSlug?: string,
  ) => {
    const searchParams = new URLSearchParams();
    searchParams.set('q', params.q);
    if (params.isActive !== undefined) searchParams.set('isActive', String(params.isActive));
    if (params.limit !== undefined) searchParams.set('limit', String(params.limit));

    return request<PickerSearchResponse>(
      `/commercial/plans/search?${searchParams.toString()}`,
      {
        returnFullResponse: true,
        ...(options?.signal ? { signal: options.signal } : {}),
      },
      tenantSlug,
    );
  },

  /** Lookup typeahead E-4 — productos adicionales. */
  searchAdditionalProductsForPicker: (
    params: { q: string; isActive?: boolean; limit?: number },
    options?: Pick<RequestOptions, 'signal'>,
    tenantSlug?: string,
  ) => {
    const searchParams = new URLSearchParams();
    searchParams.set('q', params.q);
    if (params.isActive !== undefined) searchParams.set('isActive', String(params.isActive));
    if (params.limit !== undefined) searchParams.set('limit', String(params.limit));

    return request<PickerSearchResponse>(
      `/commercial/additional-products/search?${searchParams.toString()}`,
      {
        returnFullResponse: true,
        ...(options?.signal ? { signal: options.signal } : {}),
      },
      tenantSlug,
    );
  },

  /** Lookup typeahead E-4 — servicios adicionales. */
  searchAdditionalServicesForPicker: (
    params: { q: string; isActive?: boolean; limit?: number },
    options?: Pick<RequestOptions, 'signal'>,
    tenantSlug?: string,
  ) => {
    const searchParams = new URLSearchParams();
    searchParams.set('q', params.q);
    if (params.isActive !== undefined) searchParams.set('isActive', String(params.isActive));
    if (params.limit !== undefined) searchParams.set('limit', String(params.limit));

    return request<PickerSearchResponse>(
      `/commercial/additional-services/search?${searchParams.toString()}`,
      {
        returnFullResponse: true,
        ...(options?.signal ? { signal: options.signal } : {}),
      },
      tenantSlug,
    );
  },

  /** Detalle de ítem de catálogo por ID (snapshot de plan / resolución de nombre). */
  getCatalogItemById: async (itemId: string, tenantSlug?: string) => {
    const raw = await request<unknown>(`/commercial/catalog/${itemId}`, undefined, tenantSlug);
    return unwrapCommercialCatalogItem(raw);
  },

  getPlanById: async (planId: string, tenantSlug?: string): Promise<PlanCatalogItem> => {
    const raw = await request<unknown>(`/commercial/catalog/${planId}`, undefined, tenantSlug);
    return mapCommercialPlan(unwrapCommercialCatalogItem(raw));
  },

  /** Relee el plan con su `activeContractsCount` vigente, antes de un aviso o de «Desactivar». */
  getPlan: (planId: string, tenantSlug?: string): Promise<PlanCatalogItem> =>
    commercialApi.getPlanById(planId, tenantSlug),

  /** Lista bundles del tenant (cursor + total). */
  getBundles: async (
    params?: CommercialListParams,
    tenantSlug?: string,
  ): Promise<CommercialPaginatedList<CommercialBundle>> => {
    const response = await request<CommercialCatalogListResponse<CommercialBundle>>(
      `/commercial/bundles${buildCommercialListQuery(params)}`,
      { returnFullResponse: true },
      tenantSlug,
    );

    return {
      data: response.data.map(mapCommercialBundle),
      meta: response.meta,
    };
  },

  /** Retorna el detalle de un bundle con sus ítems. */
  getBundleDetail: (bundleId: string, tenantSlug?: string) =>
    request<CommercialBundleDetail>(`/commercial/bundles/${bundleId}`, undefined, tenantSlug),

  /** Crea un bundle. */
  createBundle: (dto: CreateBundleDto, tenantSlug?: string) =>
    request<CommercialBundle>(
      '/commercial/bundles',
      { method: 'POST', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  /** Actualiza un bundle (PATCH). */
  updateBundle: (bundleId: string, dto: UpdateBundleDto, tenantSlug?: string) =>
    request<CommercialBundle>(
      `/commercial/bundles/${bundleId}`,
      { method: 'PATCH', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  /** Desactiva (`false`) o activa (`true`) un combo; no le escribe fecha de fin. */
  setBundleActive: (bundleId: string, isActive: boolean, tenantSlug?: string) =>
    request<CommercialBundle>(
      `/commercial/bundles/${bundleId}`,
      { method: 'PATCH', body: JSON.stringify({ isActive }) },
      tenantSlug,
    ),

  /** Calcula precio dinámico de un bundle por segmento para previsualización de oferta. */
  getBundlePrice: (
    bundleId: string,
    options?: {
      segment?: CustomerSegment;
      optionalItemIds?: string[];
    },
    tenantSlug?: string,
  ) => {
    const query = new URLSearchParams({
      segment: options?.segment ?? CustomerSegment.RESIDENTIAL,
    });

    options?.optionalItemIds?.forEach((itemId) => {
      query.append('optionalItemIds', itemId);
    });

    return request<BundlePriceResult>(
      `/commercial/bundles/${bundleId}/price?${query.toString()}`,
      undefined,
      tenantSlug,
    );
  },

  /** Lista promociones del tenant (cursor + total). */
  getPromotions: async (
    params?: CommercialListParams,
    tenantSlug?: string,
  ): Promise<CommercialPaginatedList<CommercialPromotion>> => {
    const response = await request<CommercialCatalogListResponse<CommercialPromotion>>(
      `/commercial/promotions${buildCommercialListQuery(params)}`,
      { returnFullResponse: true },
      tenantSlug,
    );

    return {
      data: response.data.map(mapCommercialPromotion),
      meta: response.meta,
    };
  },

  /** Crea una promoción. */
  createPromotion: (dto: CreatePromotionDto, tenantSlug?: string) =>
    request<CommercialPromotion>(
      '/commercial/promotions',
      {
        method: 'POST',
        body: JSON.stringify({
          ...dto,
          code: dto.code.toUpperCase(),
        }),
      },
      tenantSlug,
    ),

  /** Actualiza una promoción (PATCH). */
  updatePromotion: (promotionId: string, dto: UpdatePromotionDto, tenantSlug?: string) =>
    request<CommercialPromotion>(
      `/commercial/promotions/${promotionId}`,
      { method: 'PATCH', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  /** Desactiva (`false`) o activa (`true`) una promoción. */
  setPromotionActive: (promotionId: string, isActive: boolean, tenantSlug?: string) =>
    request<CommercialPromotion>(
      `/commercial/promotions/${promotionId}`,
      { method: 'PATCH', body: JSON.stringify({ isActive }) },
      tenantSlug,
    ),

  // —— Compatibilidad ————————————————————————————————————————————————

  /** Lista reglas de compatibilidad del tenant (cursor + total). */
  getCompatibilityRules: async (
    params?: CommercialListParams,
    tenantSlug?: string,
  ): Promise<CommercialPaginatedList<CompatibilityRule>> => {
    const response = await request<CommercialCatalogListResponse<CompatibilityRule>>(
      `/commercial/compatibility-rules${buildCommercialListQuery(params)}`,
      { returnFullResponse: true },
      tenantSlug,
    );
    return { data: response.data, meta: response.meta };
  },

  /** Crea regla de compatibilidad. Solo REPLACES está en scope del diseño inicial. */
  createCompatibilityRule: (dto: CreateCompatibilityRuleDto, tenantSlug?: string) =>
    request<CompatibilityRule>(
      '/commercial/compatibility-rules',
      { method: 'POST', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  /** Actualiza nota, vigencia o estado activo de una regla de compatibilidad. */
  updateCompatibilityRule: (id: string, dto: UpdateCompatibilityRuleDto, tenantSlug?: string) =>
    request<CompatibilityRule>(
      `/commercial/compatibility-rules/${id}`,
      { method: 'PATCH', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  /** Desactiva una regla de compatibilidad. */
  deactivateCompatibilityRule: (id: string, tenantSlug?: string) =>
    request<void>(`/commercial/compatibility-rules/${id}`, { method: 'DELETE' }, tenantSlug),

  // —— Tributarias (listado para TaxApplicationRulesManager) ——

  /** Lista reglas tributarias del tenant (cursor + total). */
  getTaxRules: async (
    params?: CommercialListParams,
    tenantSlug?: string,
  ): Promise<CommercialPaginatedList<TaxRule>> => {
    const response = await request<CommercialCatalogListResponse<TaxRule>>(
      `/taxation/tax-rules${buildCommercialListQuery(params)}`,
      { returnFullResponse: true },
      tenantSlug,
    );
    return { data: response.data, meta: response.meta };
  },

  /** Crea una regla tributaria del tenant (sin clasificaci?n legacy obligatoria). */
  createTaxRule: (
    dto: {
      taxType: string;
      ratePercentage: string;
      customerSegment?: string;
      stratumFrom?: number;
      stratumTo?: number;
      priority?: number;
      municipalityCode?: string;
      validFrom?: string;
      validTo?: string;
      taxClassificationId?: string;
    },
    tenantSlug?: string,
  ) =>
    request<TaxRule>(
      '/taxation/tax-rules',
      { method: 'POST', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  // ?? Cat?logo MOD07 ???????????????????????????????????????????????????????

  /**
   * Lista definiciones tributarias del catálogo MOD07 (cursor + total, ADR-064).
   * Pickers: usar `limit: COMMERCIAL_PICKER_LIMIT`.
   */
  listTaxDefinitions: async (
    params?: ListTaxDefinitionsParams,
    tenantSlug?: string,
  ): Promise<CommercialPaginatedList<TaxDefinition>> => {
    const searchParams = new URLSearchParams();
    if (params?.cursor) {
      searchParams.set('cursor', params.cursor);
    }
    if (params?.limit !== undefined) {
      searchParams.set('limit', String(params.limit));
    }
    if (params?.isActive !== undefined) {
      searchParams.set('isActive', String(params.isActive));
    }
    if (params?.category) {
      searchParams.set('category', params.category);
    }
    if (params?.context) {
      searchParams.set('context', params.context);
    }
    if (params?.origin) {
      searchParams.set('origin', params.origin);
    }
    const qs = searchParams.toString();
    const response = await request<CommercialCatalogListResponse<TaxDefinition>>(
      `/taxation/definitions${qs ? `?${qs}` : ''}`,
      { returnFullResponse: true },
      tenantSlug,
    );
    return {
      data: response.data ?? [],
      meta: normalizeListMeta(response.meta, {
        dataLength: response.data?.length ?? 0,
      }),
    };
  },

  /** Crea definici?n tributaria en el cat?logo MOD07. */
  createTaxDefinition: (dto: CreateTaxDefinitionDto, tenantSlug?: string) =>
    request<TaxDefinition>(
      '/taxation/definitions',
      { method: 'POST', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  /** Actualiza definici?n tributaria. Presets SYSTEM son inmutables (403 del backend). */
  updateTaxDefinition: (id: string, dto: UpdateTaxDefinitionDto, tenantSlug?: string) =>
    request<TaxDefinition>(
      `/taxation/definitions/${id}`,
      { method: 'PATCH', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  /** Elimina (soft-delete) definici?n tributaria. Presets SYSTEM son inmutables (403 del backend). */
  deleteTaxDefinition: (id: string, tenantSlug?: string) =>
    request<void>(`/taxation/definitions/${id}`, { method: 'DELETE' }, tenantSlug),

  // ?? Aplicaciones tributarias ?????????????????????????????????????????????

  /** Lista aplicaciones tributarias (cursor + total). */
  listTaxRuleApplications: async (
    params?: CommercialListParams,
    tenantSlug?: string,
  ): Promise<CommercialPaginatedList<TaxRuleApplication>> => {
    const response = await request<CommercialCatalogListResponse<TaxRuleApplication>>(
      `/taxation/tax-rule-applications${buildCommercialListQuery(params)}`,
      { returnFullResponse: true },
      tenantSlug,
    );
    return { data: response.data, meta: response.meta };
  },

  /** Crea aplicaci?n tributaria (vincula regla con definici?n del cat?logo). */
  createTaxRuleApplication: (dto: CreateTaxRuleApplicationDto, tenantSlug?: string) =>
    request<TaxRuleApplication>(
      '/taxation/tax-rule-applications',
      { method: 'POST', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  /** Actualiza aplicaci?n tributaria (tratamiento, tasa override, prioridad). */
  updateTaxRuleApplication: (id: string, dto: UpdateTaxRuleApplicationDto, tenantSlug?: string) =>
    request<TaxRuleApplication>(
      `/taxation/tax-rule-applications/${id}`,
      { method: 'PATCH', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  /** Elimina aplicaci?n tributaria. */
  deleteTaxRuleApplication: (id: string, tenantSlug?: string) =>
    request<void>(`/taxation/tax-rule-applications/${id}`, { method: 'DELETE' }, tenantSlug),

  // ?? Simulador ????????????????????????????????????????????????????????????

  /** Simula los impuestos que aplican a un cliente dado segmento, estrato y municipio. */
  simulateTax: (dto: SimulateTaxDto, tenantSlug?: string) =>
    request<SimulateTaxResult>(
      '/taxation/tax/simulate',
      { method: 'POST', body: JSON.stringify(dto) },
      tenantSlug,
    ),
};

/**
 * API del dashboard empresarial del portal.
 * GET /tenants/me/summary — guard ADMIN; el home hace fan-out por rol
 * a los demás contratos de HLD §4.2 (no es fachada agregadora).
 */
export const dashboardApi = {
  /** Resumen de empresa (tenant 13 campos + settings + métricas + alertas). */
  getSummary: (tenantSlug?: string) =>
    request<DashboardSummary>('/tenants/me/summary', undefined, tenantSlug),
};

// ?????????????????????????????????????????????????????????????????????????????
// MOD10 / SERVICE ASSURANCE / MESA DE AYUDA
// ?????????????????????????????????????????????????????????????????????????????

export interface AssuranceTicket {
  id: string;
  tenantId: string;
  ticketNumber: string;
  type: TicketType;
  status: TicketStatus;
  priority: TicketPriority;
  source: TicketSource;
  subject: string;
  description: string | null;
  requesterType: TicketRequesterType;
  requesterRefId: string | null;
  subjectType: TicketSubjectType | null;
  subjectRefId: string | null;
  assignedUserId: string | null;
  queueName: TicketQueue | null;
  slaPolicyId: string | null;
  slaFirstResponseAt: string | null;
  slaResolveByAt: string | null;
  firstRespondedAt: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  slaBreachStatus: SlaBreachStatus;
  fieldDecision: TicketFieldDecision;
  workOrderId: string | null;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
  /**
   * CUN de la PQR (16 dígitos; spec MOD10 2026-11-29 §3.1). Null fuera de PQR o con el código de
   * operador pendiente. La API siempre lo envía; opcional solo por los fixtures previos.
   */
  pqrCun?: string | null;
  /**
   * Fecha de presentación de la PQR (spec MOD10 2026-11-29 §3.2); el plazo legal corre desde aquí.
   * Null fuera de PQR. La API siempre lo envía; opcional solo por los fixtures previos.
   */
  pqrReceivedAt?: string | null;
  /** Solo en el listado (`GET /tickets`): adjuntos visibles para quien consulta. */
  attachmentCount?: TicketListAttachmentCountField['attachmentCount'];
  /** Solo en el listado, paso 2 (spec MOD05 Soporte §16 B-1, B-2). */
  assignedUserDisplayName?: TicketListItemExtension['assignedUserDisplayName'];
  activeVisit?: TicketListItemExtension['activeVisit'];
  executionOrder?: TicketListItemExtension['executionOrder'];
  /** Solo en el listado (bandeja paso 2 §3 L): nulo sin permiso CRM o con titular bloqueado o suprimido. */
  requesterDisplayName?: TicketListItemExtension['requesterDisplayName'];
  /** Solo en el listado (spec 2026-11-20 §3 F): comentarios que puede ver quien consulta. */
  commentCount?: TicketListItemExtension['commentCount'];
  /** Solo en el listado: extracto del primer comentario visible, solo si la descripción está vacía. */
  firstCommentExcerpt?: TicketListItemExtension['firstCommentExcerpt'];
  /** Solo en el detalle (`GET /tickets/:id`), paso 2 (spec MOD10 §5, D4 = orden de ejecución). */
  requester?: TicketDetailExtension['requester'];
  relatedTo?: TicketDetailExtension['relatedTo'];
  executionOrderCount?: TicketDetailExtension['executionOrderCount'];
  allowedTransitions?: TicketDetailExtension['allowedTransitions'];
}

export interface AssuranceTicketComment extends TicketCommentAttachmentsField {
  id: string;
  ticketId: string;
  tenantId: string;
  body: string;
  isInternal: boolean;
  /** `null` solo en comentarios del cliente importados de UISP. */
  authorUserId: string | null;
  authorKind: 'STAFF' | 'CUSTOMER';
  createdAt: string;
}

export type AssuranceTicketAttachment = TicketCommentAttachment;

export type AssuranceTicketAttachmentDisposition = 'inline' | 'attachment';

/** Enlace firmado de corta duración (5 min): se pide en el momento de abrir y no se guarda. */
export interface AssuranceTicketAttachmentLink {
  url: string;
  expiresAt: string;
  filename: string;
  contentType: TicketCommentAttachment['contentType'];
}

/** Comentario nuevo con o sin archivos: con archivos viaja en multipart (spec MOD09 adjuntos §2.2). */
export interface AssuranceCommentSubmission extends AddAssuranceCommentDto {
  files: readonly File[];
}

/** Hasta 110 MB por comentario: el tope de 12 s de `request` cortaría la subida. */
const TICKET_ATTACHMENTS_UPLOAD_TIMEOUT_MS = 10 * 60_000;

export interface AssuranceTimelineEvent {
  id: string;
  ticketId: string;
  tenantId: string;
  eventType: TicketTimelineEventType;
  payload: Record<string, unknown>;
  actorUserId: string | null;
  occurredAt: string;
}

export type AssuranceSlaPolicy = SlaPolicy;

export interface AssuranceDashboardSummary {
  openCount: number;
  assignedCount: number;
  inProgressCount: number;
  atRiskCount: number;
  breachedCount: number;
  resolvedTodayCount: number;
  /** Reparto de `breachedCount` entre casos activos y terminales. */
  breachedBreakdown: { active: number; finished: number };
  /** Reparto de `atRiskCount` según el plazo en riesgo. */
  dueSoonBreakdown: { firstResponse: number; resolution: number };
  /** Últimos 7 días (YYYY-MM-DD), del más antiguo a hoy. */
  resolvedByDay: Array<{ date: string; count: number }>;
  fieldServicePendingCount: number;
  byPriority: Record<string, number>;
  byType: Record<string, number>;
  /** Casos activos por área; el API ya lo calcula (spec MOD10 bandeja H8). */
  byQueue: Record<string, number>;
  /** Conteo por cola de trabajo, relativo a quien consulta (spec MOD10 bandeja §3 J, CA-10). */
  byWorkQueue: AssuranceWorkQueueCounts;
}

export interface CreateAssuranceTicketDto {
  type: TicketType;
  priority?: TicketPriority | undefined;
  source?: TicketSource | undefined;
  subject: string;
  description?: string | null | undefined;
  requesterType: TicketRequesterType;
  requesterRefId?: string | null | undefined;
  subjectType?: TicketSubjectType | null | undefined;
  subjectRefId?: string | null | undefined;
  assignedUserId?: string | null | undefined;
  queueName?: TicketQueue | null | undefined;
  fieldDecision?: TicketFieldDecision | undefined;
  slaPolicyId?: string | null | undefined;
  /** Solo PQR: fecha de presentación en ISO con offset; sin ella vale la creación. */
  pqrReceivedAt?: string | undefined;
  /** Obligatoria si se envía `pqrReceivedAt`; va al historial. */
  pqrReceivedAtReason?: string | undefined;
}

/** Corrección de la fecha de presentación de una PQR (clave `assurance.tickets.pqr_received_at.correct`, por defecto solo administrador; spec §3.2.2). */
export interface CorrectPqrReceivedAtDto {
  receivedAt: string;
  reason: string;
}

export interface UpdateAssuranceTicketDto {
  subject?: string | undefined;
  description?: string | null | undefined;
  priority?: TicketPriority | undefined;
  source?: TicketSource | undefined;
  requesterRefId?: string | null | undefined;
  subjectType?: TicketSubjectType | null | undefined;
  subjectRefId?: string | null | undefined;
  assignedUserId?: string | null | undefined;
  queueName?: TicketQueue | null | undefined;
  fieldDecision?: TicketFieldDecision | undefined;
}

export interface TransitionAssuranceTicketDto {
  status: TicketStatus;
  notes?: string | null | undefined;
}

export interface AddAssuranceCommentDto {
  body: string;
  isInternal: boolean;
}

export interface AssignAssuranceTicketDto {
  assignedUserId?: string | null | undefined;
  queueName?: TicketQueue | null | undefined;
  /** Nota opcional de la (re)asignación (MOD10 asignación visible, CA-6). */
  note?: string | null | undefined;
}

export interface RequestAssuranceFieldServiceDto {
  notes?: string | null | undefined;
}

export interface LinkAssuranceWorkOrderDto {
  workOrderId: string;
  notes?: string | null | undefined;
}

export interface ListAssuranceTicketsParams {
  status?: TicketStatus | undefined;
  type?: TicketType | undefined;
  priority?: TicketPriority | undefined;
  slaBreachStatus?: SlaBreachStatus | undefined;
  queueName?: TicketQueue | undefined;
  requesterRefId?: string | undefined;
  subscriberId?: string | undefined;
  assignedUserId?: string | undefined;
  /** Cola de trabajo del servidor (bandeja §3 J). */
  workQueue?: AssuranceWorkQueue | undefined;
  /** Búsqueda por número, asunto o cliente (§3 K); 2–100 caracteres tras recortar o se omite. */
  search?: string | undefined;
  page?: number | undefined;
  limit?: number | undefined;
  sortBy?: string | undefined;
  sortDir?: 'asc' | 'desc' | undefined;
  /** Orden del servidor (§16 B-3). Con `order` no se envían `sortBy` ni `sortDir` (el API responde 400 si llega `sortBy`). */
  order?: ListTicketsOrder | undefined;
}

/** Dual-emit Ola 1: `total`/`page`/`limit` planos + `meta` ADR-065. */
export type ListAssuranceTicketsResponse = ListResponse<AssuranceTicket> & {
  /** @deprecated Usar meta.total — conservado para consumidores legacy. */
  total: number;
  /** @deprecated Usar meta.page */
  page?: number;
  /** @deprecated Usar meta.limit */
  limit?: number;
};

export interface FindOrCreateInstallationTicketDto {
  expedienteId: string;
  expedienteFullName: string;
}

export interface FindOrCreateInstallationTicketResponse {
  ticket: AssuranceTicket;
  created: boolean;
}

export interface LinkExpedienteInstallationRefsDto {
  ticketId: string;
  workOrderId: string;
  lastRescheduleReason?: string | null;
  lastRescheduleNotes?: string | null;
}

function addAssuranceComment(id: string, dto: AddAssuranceCommentDto, tenantSlug?: string) {
  return request<AssuranceTicketComment>(
    `/assurance/tickets/${id}/comments`,
    { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
    tenantSlug,
  );
}

function addAssuranceCommentWithAttachments(
  id: string,
  dto: AddAssuranceCommentDto,
  files: readonly File[],
  tenantSlug?: string,
) {
  const body = new FormData();
  body.append('body', dto.body);
  body.append('isInternal', String(dto.isInternal));
  for (const file of files) body.append('files', file);
  return request<AssuranceTicketComment>(
    `/assurance/tickets/${id}/comments/with-attachments`,
    {
      method: 'POST',
      body,
      returnFullResponse: true,
      signal: AbortSignal.timeout(TICKET_ATTACHMENTS_UPLOAD_TIMEOUT_MS),
    },
    tenantSlug,
  );
}

export const assuranceApi = {
  tickets: {
    list: async (
      params?: ListAssuranceTicketsParams,
      tenantSlug?: string,
    ): Promise<ListAssuranceTicketsResponse> => {
      const searchParams = new URLSearchParams();
      if (params?.status) searchParams.set('status', params.status);
      if (params?.type) searchParams.set('type', params.type);
      if (params?.priority) searchParams.set('priority', params.priority);
      if (params?.slaBreachStatus) searchParams.set('slaBreachStatus', params.slaBreachStatus);
      if (params?.queueName) searchParams.set('queueName', params.queueName);
      if (params?.requesterRefId) searchParams.set('requesterRefId', params.requesterRefId);
      if (params?.subscriberId) searchParams.set('subscriberId', params.subscriberId);
      if (params?.assignedUserId) searchParams.set('assignedUserId', params.assignedUserId);
      if (params?.workQueue) searchParams.set('workQueue', params.workQueue);
      const search =
        params?.search !== undefined ? TicketListSearchSchema.safeParse(params.search) : null;
      if (search?.success) searchParams.set('search', search.data);
      if (params?.page) searchParams.set('page', String(params.page));
      if (params?.limit) searchParams.set('limit', String(params.limit));
      if (params?.order) {
        searchParams.set('order', params.order);
      } else {
        if (params?.sortBy) searchParams.set('sortBy', params.sortBy);
        if (params?.sortDir) searchParams.set('sortDir', params.sortDir);
      }

      const query = searchParams.toString();
      const response = await request<{
        data: AssuranceTicket[];
        total?: number;
        page?: number;
        limit?: number;
        meta?: Partial<ListMeta>;
      }>(`/assurance/tickets${query ? `?${query}` : ''}`, { returnFullResponse: true }, tenantSlug);

      const meta = normalizeListMeta(
        {
          ...response.meta,
          ...(response.page != null ? { page: response.page } : {}),
          ...(response.limit != null ? { limit: response.limit } : {}),
          ...(response.total != null ? { total: response.total } : {}),
        },
        {
          dataLength: response.data.length,
          ...(params?.limit !== undefined ? { limit: params.limit } : {}),
        },
      );
      const total = response.total ?? meta.total;

      return {
        data: response.data,
        meta: { ...meta, total },
        total,
        page: meta.page ?? response.page ?? params?.page ?? 1,
        limit: meta.limit,
      };
    },

    get: (id: string, tenantSlug?: string) =>
      request<AssuranceTicket>(
        `/assurance/tickets/${id}`,
        { returnFullResponse: true },
        tenantSlug,
      ),

    create: (dto: CreateAssuranceTicketDto, tenantSlug?: string) =>
      request<AssuranceTicket>(
        '/assurance/tickets',
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    update: (id: string, dto: UpdateAssuranceTicketDto, tenantSlug?: string) =>
      request<AssuranceTicket>(
        `/assurance/tickets/${id}`,
        { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    correctPqrReceivedAt: (id: string, dto: CorrectPqrReceivedAtDto, tenantSlug?: string) =>
      request<AssuranceTicket>(
        `/assurance/tickets/${id}/pqr-received-at`,
        { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    transitionStatus: (id: string, dto: TransitionAssuranceTicketDto, tenantSlug?: string) =>
      request<AssuranceTicket>(
        `/assurance/tickets/${id}/status`,
        { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    addComment: addAssuranceComment,

    addCommentWithAttachments: addAssuranceCommentWithAttachments,

    /** Sin archivos usa el endpoint JSON de siempre; con archivos, el multipart. */
    submitComment: (id: string, submission: AssuranceCommentSubmission, tenantSlug?: string) => {
      const { files, ...dto } = submission;
      return files.length > 0
        ? addAssuranceCommentWithAttachments(id, dto, files, tenantSlug)
        : addAssuranceComment(id, dto, tenantSlug);
    },

    listComments: (id: string, tenantSlug?: string) =>
      request<AssuranceTicketComment[]>(
        `/assurance/tickets/${id}/comments`,
        { returnFullResponse: true },
        tenantSlug,
      ),

    listAttachments: (id: string, tenantSlug?: string) =>
      request<AssuranceTicketAttachment[]>(
        `/assurance/tickets/${id}/attachments`,
        { returnFullResponse: true },
        tenantSlug,
      ),

    getAttachmentLink: (
      id: string,
      attachmentId: string,
      disposition: AssuranceTicketAttachmentDisposition,
      tenantSlug?: string,
    ) =>
      request<AssuranceTicketAttachmentLink>(
        `/assurance/tickets/${id}/attachments/${encodeURIComponent(attachmentId)}/link?disposition=${disposition}`,
        { returnFullResponse: true },
        tenantSlug,
      ),

    assign: (id: string, dto: AssignAssuranceTicketDto, tenantSlug?: string) =>
      request<AssuranceTicket>(
        `/assurance/tickets/${id}/assign`,
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    listTimeline: (id: string, tenantSlug?: string) =>
      request<AssuranceTimelineEvent[]>(
        `/assurance/tickets/${id}/timeline`,
        { returnFullResponse: true },
        tenantSlug,
      ),

    requestFieldService: (id: string, dto: RequestAssuranceFieldServiceDto, tenantSlug?: string) =>
      request<AssuranceTicket>(
        `/assurance/tickets/${id}/request-field-service`,
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    linkWorkOrder: (id: string, dto: LinkAssuranceWorkOrderDto, tenantSlug?: string) =>
      request<AssuranceTicket>(
        `/assurance/tickets/${id}/link-work-order`,
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    /** Busca la orden de ejecución por número exacto (spec MOD10 §3 L); 404 si no existe. */
    lookupExecutionOrder: (number: string, ticketId?: string, tenantSlug?: string) => {
      const params = new URLSearchParams({ number });
      if (ticketId) params.set('ticketId', ticketId);
      return request<ExecutionOrderLookupResponse>(
        `/assurance/execution-orders/lookup?${params.toString()}`,
        { returnFullResponse: true },
        tenantSlug,
      );
    },

    /** Vincula una orden de ejecución al ticket (D4); idempotente si ya es de este ticket. */
    linkExecutionOrder: (id: string, dto: LinkExecutionOrderBody, tenantSlug?: string) =>
      request<LinkExecutionOrderResponse>(
        `/assurance/tickets/${encodeURIComponent(id)}/link-execution-order`,
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    findOrCreateInstallation: (dto: FindOrCreateInstallationTicketDto, tenantSlug?: string) =>
      request<FindOrCreateInstallationTicketResponse>(
        '/assurance/tickets/find-or-create-installation',
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),
  },

  dashboard: {
    getSummary: (tenantSlug?: string) =>
      request<AssuranceDashboardSummary>(
        '/assurance/dashboard/summary',
        { returnFullResponse: true },
        tenantSlug,
      ),
  },

  slaPolicies: {
    list: (tenantSlug?: string) =>
      request<AssuranceSlaPolicy[]>(
        '/assurance/sla-policies',
        { returnFullResponse: true },
        tenantSlug,
      ),

    create: (dto: CreateSlaPolicyInput, tenantSlug?: string) =>
      request<AssuranceSlaPolicy>(
        '/assurance/sla-policies',
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    update: (id: string, dto: UpdateSlaPolicyInput, tenantSlug?: string) =>
      request<AssuranceSlaPolicy>(
        `/assurance/sla-policies/${id}`,
        { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),
  },
};

// ?????????????????????????????????????????????????????????????????????????????
// WFM / PROGRAMACION OPERATIVA DEL TENANT
// ?????????????????????????????????????????????????????????????????????????????

export interface WfmScheduleEvent {
  id: string;
  tenantId: string;
  workOrderId: string | null;
  executionOrderId?: string | null;
  type: WfmWorkType;
  status: ScheduleEventStatus;
  title: string;
  description: string | null;
  scheduledStartAt: string;
  scheduledEndAt: string;
  assignedUserId: string;
  assignedTeamId: string | null;
  address: string | null;
  municipality: string | null;
  sector: string | null;
  latitude: string | null;
  longitude: string | null;
  expedienteId: string | null;
  subscriberId: string | null;
  organizationSiteId: string | null;
  ticketId: string | null;
  contractId: string | null;
  createdBy: string;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  /** ADR-077 — causa reportada en campo. */
  nonRealizationCauseId?: string | null;
  /** ADR-077 — causa confirmada/reclasificada por coordinador. */
  reviewedCauseId?: string | null;
  /** ADR-077 — evidencia adjunta al intento. */
  evidenceSubmitted?: boolean | null;
}

export interface CreateWfmEmbeddedWorkOrderDto {
  type?: WfmWorkType | undefined;
  priority?: WorkOrderPriority | undefined;
  sourceContext?: WorkOrderSourceContext | undefined;
  sourceRef?: string | null | undefined;
  summary: string;
  notes?: string | null | undefined;
}

export interface CreateWfmScheduleEventDto {
  type: WfmWorkType;
  title: string;
  description?: string | null | undefined;
  scheduledStartAt: string;
  scheduledEndAt: string;
  assignedUserId: string;
  address?: string | null | undefined;
  municipality?: string | null | undefined;
  sector?: string | null | undefined;
  latitude?: number | null | undefined;
  longitude?: number | null | undefined;
  expedienteId?: string | null | undefined;
  subscriberId?: string | null | undefined;
  ticketId?: string | null | undefined;
  contractId?: string | null | undefined;
  workOrder?: CreateWfmEmbeddedWorkOrderDto | undefined;
}

export interface UpdateWfmScheduleEventDto {
  title?: string | undefined;
  description?: string | null | undefined;
  scheduledStartAt?: string | undefined;
  scheduledEndAt?: string | undefined;
  assignedUserId?: string | undefined;
  address?: string | null | undefined;
  municipality?: string | null | undefined;
  sector?: string | null | undefined;
  latitude?: number | null | undefined;
  longitude?: number | null | undefined;
  expedienteId?: string | null | undefined;
  subscriberId?: string | null | undefined;
  ticketId?: string | null | undefined;
  contractId?: string | null | undefined;
}

export interface TransitionWfmScheduleEventDto {
  status: ScheduleEventStatus;
}

/** Cuerpo de «Reagendar visita»: el contrato congelado de `@iwana/shared`. */
export type RescheduleWfmEventDto = RescheduleVisitRequest;

export interface MoveWfmEventToPendingDto {
  reason?: string | null | undefined;
  /** ADR-077 — discrimina reprogramación de intento fallido. La API lo exige. */
  intent: 'REPROGRAM' | 'FAILED_ATTEMPT';
  /** ADR-077 — motivo del fallo. */
  failureReason?: string | null | undefined;
  /** ADR-077 — clave de la causa de no realización. */
  failureCause?: string | null | undefined;
  /** ADR-077 — referencia a la causa del catálogo. */
  nonRealizationCauseId?: string | null | undefined;
  /** ADR-077 — si se adjuntó evidencia del intento. */
  evidenceSubmitted?: boolean | null | undefined;
}

export interface ListWfmScheduleEventsParams {
  from?: string | undefined;
  to?: string | undefined;
  assignedUserId?: string | undefined;
  expedienteId?: string | undefined;
  subscriberId?: string | undefined;
  type?: WfmWorkType | undefined;
  status?: ScheduleEventStatus | undefined;
  /** Solo visitas atrasadas (mismo criterio que la cifra del tablero). */
  overdue?: true | undefined;
  municipality?: string | undefined;
  sector?: string | undefined;
  /** ADR-065 Ola 7 — offset 1-based. */
  page?: number | undefined;
  limit?: number | undefined;
}

export type ListWfmScheduleEventsResponse = ListResponse<WfmScheduleEvent>;
export type ListWfmWorkOrdersResponse = ListResponse<WfmWorkOrder>;
export type ListWfmTechnicianAvailabilityResponse = ListResponse<WfmTechnicianAvailability>;
export type ListOperationalEventualitiesResponse = ListResponse<OperationalEventuality>;

export interface WfmScheduleRecommendationRequestDto {
  workType: WfmWorkType;
  durationMinutes: number;
  windowStartAt: string;
  windowEndAt: string;
  candidateUserIds: string[];
  municipality?: string | null | undefined;
  sector?: string | null | undefined;
  latitude?: number | null | undefined;
  longitude?: number | null | undefined;
  maxResults?: number | undefined;
}

export interface WfmScheduleRecommendationScoreBreakdown {
  distance: number;
  municipality: number;
  sector: number;
  routeContinuity: number;
  load: number;
  earliest: number;
}

export interface WfmScheduleRecommendation {
  technicianId: string;
  scheduledStartAt: string;
  scheduledEndAt: string;
  score: number;
  labels: string[];
  scoreBreakdown: WfmScheduleRecommendationScoreBreakdown;
  distanceKm: number | null;
  nearestEventId: string | null;
  totalScheduledMinutes: number;
  eventCount: number;
}

/** ADR-077 — taxonomía de causa de no realización. */
export interface NonRealizationCause {
  id: string;
  code: string;
  label: string;
  category: 'CUSTOMER' | 'OPERATIONAL' | 'FORCE_MAJEURE';
  requiresEvidence: boolean;
}

/**
 * ADR-077 D4 — decisión explícita al agotar 3 intentos imputables al cliente.
 * Obligatorio en schedule cuando retryCount >= 3; sin él la API responde 400 accionable.
 */
export type VisitAttemptDecision = 'FORCE_RESCHEDULE' | 'CLOSE_CASE';

/**
 * Destino operativo tras la revisión E2 (vista visitas sin realizar).
 * RESCHEDULE deja la solicitud en REQUIRES_RESCHEDULE; CLOSE_CASE cierra el caso.
 */
export type ReviewNonRealizationDecision = 'RESCHEDULE' | 'CLOSE_CASE';

/** ADR-077 — revisión de causa por el coordinador. */
export interface ReviewNonRealizationCauseDto {
  nonRealizationCauseId: string;
  /** Notas del coordinador (persistidas en el evento). */
  notes?: string | null;
  /** Destino tras confirmar/reclasificar causa (E2). Ausente = solo reclasificar. */
  decision?: ReviewNonRealizationDecision | null;
}

/** ADR-077 — intento fallido registrado en el evento. */
export interface EventNonRealizationAttempt {
  eventId: string;
  scheduledStartAt: string;
  scheduledEndAt: string;
  technicianId: string;
  technicianName: string;
  causeLabel: string | null;
  reviewedCauseLabel: string | null;
  causeReportedAt: string | null;
  evidenceSubmitted: boolean;
}

export interface WfmVisitRequest {
  id: string;
  tenantId: string;
  status: VisitRequestStatus;
  originContext: WorkOrderSourceContext;
  originRef: string | null;
  originLabel: string | null;
  customerDisplayName?: string | null;
  workType: WfmWorkType;
  priority: WorkOrderPriority;
  /** `null` cuando el actor no tiene la identidad del suscriptor (ADR-120 D2, SECD2-01). */
  title: string | null;
  description: string | null;
  requestedWindowStartAt: string | null;
  requestedWindowEndAt: string | null;
  slaDueAt: string | null;
  address: string | null;
  municipality: string | null;
  sector: string | null;
  latitude: number | null;
  longitude: number | null;
  organizationSiteId?: string | null;
  expedienteId: string | null;
  subscriberId: string | null;
  ticketId: string | null;
  contractId: string | null;
  scheduleEventId: string | null;
  workOrderId: string | null;
  executionOrderId?: string | null;
  requestedByUserId: string;
  scheduledByUserId: string | null;
  scheduledAt: string | null;
  cancelledAt: string | null;
  cancelledByUserId: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  rejectReason?: string | undefined;
  /** ADR-077 — contador de intentos fallidos imputables al cliente. */
  retryCount?: number | null;
  /** ADR-077 — código de la causa reportada en campo. */
  failureCause?: string | null;
  /** ADR-077 — clave de la causa del catálogo asociada al último evento fallido. */
  nonRealizationCauseId?: string | null;
  /** ADR-077 — etiqueta visible de la causa de no realización. */
  lastNonRealizationCauseLabel?: string | null;
  /** ADR-076 — indica que esta visita es adicional (forzada) sobre trabajo activo. */
  isAdditional?: boolean | null;
  /** ADR-076 — motivo de la visita adicional. */
  additionalReason?: string | null;
}

export interface ListWfmVisitRequestsParams {
  status?: VisitRequestStatus | undefined;
  originContext?: WorkOrderSourceContext | undefined;
  workType?: WfmWorkType | undefined;
  priority?: WorkOrderPriority | undefined;
  municipality?: string | undefined;
  sector?: string | undefined;
  /** ADR-076 — pre-buscar por unidad de origen antes de POST create. */
  originRef?: string | undefined;
  /** Filtro por expediente CRM (columna dedicada; complementa originRef). */
  expedienteId?: string | undefined;
  subscriberId?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  page?: number | undefined;
  limit?: number | undefined;
  /**
   * Scope del listado (contrato congelado): `actionable` devuelve solo estados
   * programables y excluye VRs con trabajo ya agendado activo. `open`: las abiertas que
   * cuenta `pendingInbox.totalOpen`. Default `all`.
   */
  scope?: 'all' | 'actionable' | 'open' | undefined;
}

export interface ListWfmVisitRequestsResponse {
  items: WfmVisitRequest[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface WfmVisitRequestFilterOption {
  value: string;
  label: string;
  count: number;
  municipality?: string | undefined;
}

export interface WfmVisitRequestFilterOptionsResponse {
  municipalities: WfmVisitRequestFilterOption[];
  sectors: WfmVisitRequestFilterOption[];
}

export interface WfmVisitRequestFilterOptionsParams {
  municipality?: string | undefined;
  includeScheduled?: boolean | undefined;
}

export interface CreateWfmVisitRequestDto {
  originContext: WorkOrderSourceContext;
  originRef?: string | null | undefined;
  originLabel?: string | null | undefined;
  workType: WfmWorkType;
  priority?: WorkOrderPriority | undefined;
  title: string;
  description?: string | null | undefined;
  requestedWindowStartAt?: string | null | undefined;
  requestedWindowEndAt?: string | null | undefined;
  slaDueAt?: string | null | undefined;
  address?: string | null | undefined;
  municipality?: string | null | undefined;
  sector?: string | null | undefined;
  latitude?: number | null | undefined;
  longitude?: number | null | undefined;
  organizationSiteId?: string | null | undefined;
  expedienteId?: string | null | undefined;
  subscriberId?: string | null | undefined;
  ticketId?: string | null | undefined;
  contractId?: string | null | undefined;
  /** ADR-076 — visita adicional sobre trabajo activo. */
  isAdditional?: boolean | null | undefined;
  /** ADR-076 — motivo de la visita adicional. */
  additionalReason?: string | null | undefined;
}

export interface UpdateWfmVisitRequestContextDto {
  description?: string | null | undefined;
  requestedWindowStartAt?: string | null | undefined;
  requestedWindowEndAt?: string | null | undefined;
  slaDueAt?: string | null | undefined;
  address?: string | null | undefined;
  municipality?: string | null | undefined;
  sector?: string | null | undefined;
  latitude?: number | null | undefined;
  longitude?: number | null | undefined;
  organizationSiteId?: string | null | undefined;
  expedienteId?: string | null | undefined;
  subscriberId?: string | null | undefined;
  ticketId?: string | null | undefined;
  contractId?: string | null | undefined;
}

export interface RecommendWfmVisitRequestDto {
  durationMinutes: number;
  candidateUserIds: string[];
  windowStartAt?: string | undefined;
  windowEndAt?: string | undefined;
  searchHorizonDays?: number | undefined;
  organizationSiteId?: string | null | undefined;
  municipality?: string | null | undefined;
  sector?: string | null | undefined;
  latitude?: number | null | undefined;
  longitude?: number | null | undefined;
  maxResults?: number | undefined;
}

export interface ScheduleWfmVisitRequestDto {
  assignedUserId: string;
  scheduledStartAt: string;
  scheduledEndAt: string;
  organizationSiteId?: string | null | undefined;
  createWorkOrder?: boolean | undefined;
  workOrderSummary?: string | undefined;
  workOrderNotes?: string | null | undefined;
  /** ADR-076 — visita adicional sobre trabajo activo. */
  isAdditional?: boolean | null | undefined;
  /** ADR-076 — motivo de la visita adicional. */
  additionalReason?: string | null | undefined;
  /**
   * ADR-077 (propuesto) D4 — override al límite de 3 intentos.
   * FORCE_RESCHEDULE agenda; CLOSE_CASE cierra sin agendar y exige `closeReason`.
   */
  attemptDecision?: VisitAttemptDecision | null | undefined;
  /** Motivo obligatorio cuando attemptDecision es CLOSE_CASE (spec E5). */
  closeReason?: string | null | undefined;
}

export interface WfmBusinessHoursDay {
  weekday: BusinessHoursWeekday;
  startTime: string | null;
  endTime: string | null;
  isEnabled: boolean;
}

export interface WfmHolidayBlackout {
  id: string;
  tenantId: string;
  organizationSiteId: string | null;
  blackoutDate: string;
  isRecurring: boolean;
  name: string;
  description: string | null;
  isEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateWfmHolidayBlackoutDto {
  organizationSiteId?: string | null | undefined;
  blackoutDate: string;
  isRecurring?: boolean | undefined;
  name: string;
  description?: string | null | undefined;
  isEnabled?: boolean | undefined;
}

export interface UpdateWfmHolidayBlackoutDto {
  organizationSiteId?: string | null | undefined;
  blackoutDate?: string | undefined;
  isRecurring?: boolean | undefined;
  name?: string | undefined;
  description?: string | null | undefined;
  isEnabled?: boolean | undefined;
}

function mapOrganizationHoursDayToWfm(
  day: OrganizationCompanyBusinessHoursDay | OrganizationSiteBusinessHourSnapshot,
): WfmBusinessHoursDay {
  return {
    weekday: day.weekday,
    startTime: day.opensAt,
    endTime: day.closesAt,
    isEnabled: day.isOpen,
  };
}

function mapWfmHoursDayToOrganization(
  day: WfmBusinessHoursDay,
): OrganizationCompanyBusinessHoursDay {
  return {
    weekday: day.weekday,
    isOpen: day.isEnabled,
    opensAt: day.isEnabled ? day.startTime : null,
    closesAt: day.isEnabled ? day.endTime : null,
  };
}

function mapOrganizationExceptionToWfmBlackout(
  exception: OrganizationBusinessHoursExceptionSnapshot,
): WfmHolidayBlackout {
  return {
    id: exception.id,
    tenantId: '',
    organizationSiteId: exception.organizationSiteId,
    blackoutDate: exception.exceptionDate,
    isRecurring: exception.isRecurring,
    name: exception.name,
    description: exception.description,
    isEnabled: !exception.isOpen,
    createdAt: exception.createdAt,
    updatedAt: exception.createdAt,
  };
}

export type OperationalEventualityType =
  | 'extra_availability'
  | 'operational_block'
  | 'early_entry'
  | 'extended_shift'
  | 'emergency_response';

export type OperationalEventualityStatus = 'pending' | 'confirmed' | 'cancelled';

export interface OperationalEventuality {
  id: string;
  tenantId: string;
  userId: string;
  organizationSiteId: string | null;
  type: OperationalEventualityType;
  status: OperationalEventualityStatus;
  startsAt: string;
  endsAt: string;
  reason: string | null;
  origin: string | null;
  requiresHrReview: boolean;
  createdById: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateOperationalEventualityDto {
  userId: string;
  organizationSiteId?: string | null;
  type: OperationalEventualityType;
  startsAt: string;
  endsAt: string;
  reason?: string | null;
  origin?: string | null;
  requiresHrReview?: boolean;
}

export interface UpdateOperationalEventualityStatusDto {
  status: OperationalEventualityStatus;
}

export type WfmOperatingWindowSource =
  | 'HOLIDAY_BLACKOUT'
  | 'SITE_HOURS'
  | 'COMPANY_HOURS'
  | 'MISSING_CONFIGURATION';

export interface WfmOperatingWindowResult {
  status: 'OPEN' | 'CLOSED';
  source: WfmOperatingWindowSource;
  startTime: string | null;
  endTime: string | null;
  reason: string | null;
}

export interface ResolveWfmOperatingWindowDto {
  dateLocal: string;
  organizationSiteId?: string | null | undefined;
  technicianId?: string | null | undefined;
}

export interface CancelWfmVisitRequestDto {
  cancelReason: string;
}

export interface RejectWfmVisitRequestDto {
  rejectReason: string;
}

export interface WfmWorkOrder {
  id: string;
  tenantId: string;
  code: string;
  type: WfmWorkType;
  status: WorkOrderStatus;
  priority: WorkOrderPriority;
  assignedUserId: string;
  scheduledEventId: string | null;
  sourceContext: WorkOrderSourceContext;
  sourceRef: string | null;
  summary: string;
  notes: string | null;
  createdBy: string;
  closedBy: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface TransitionWfmWorkOrderDto {
  status: WorkOrderStatus;
}

export type WfmTechnicianLoadRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';
export type WfmDashboardAlertSeverity = 'critical' | 'warning' | 'info';
export type WfmDashboardAlertType =
  | 'OVERDUE_EVENT'
  | 'DRAFT_STARTING_SOON'
  | 'HIGH_TECHNICIAN_LOAD';

export interface WfmDashboardTechnicianLoad {
  assignedUserId: string;
  todayCount: number;
  overdueCount: number;
  totalScheduledMinutes: number;
  utilizationPercent: number;
  riskLevel: WfmTechnicianLoadRiskLevel;
}

export interface WfmDashboardAlert {
  id: string;
  type: WfmDashboardAlertType;
  severity: WfmDashboardAlertSeverity;
  title: string;
  description: string;
  eventId: string | null;
  assignedUserId: string | null;
  scheduledStartAt: string | null;
}

export interface WfmPendingInboxSummary {
  totalOpen: number;
  readyToScheduleCount: number;
  needsContextCount: number;
  overdueSlaCount: number;
  highPriorityOpenCount: number;
}

export interface WfmDashboardSummary {
  todayCount: number;
  overdueCount: number;
  upcomingCount: number;
  /** Reparto de `todayCount` por avance. */
  todayBreakdown: { notStarted: number; enRoute: number; inProgress: number };
  /** Reparto de `overdueCount` según cuándo terminó la franja. */
  overdueBreakdown: { today: number; previousDays: number };
  /** Visitas activas por día, de mañana a hoy+7. */
  upcomingByDay: { date: string; count: number }[];
  activeCount: number;
  enRouteCount: number;
  atRiskCount: number;
  /** `null` cuando la bandeja no se pudo leer. */
  pendingInbox: WfmPendingInboxSummary | null;
  alerts: WfmDashboardAlert[];
  technicianLoad: WfmDashboardTechnicianLoad[];
}

export interface WfmTechnicianAvailability {
  id: string;
  tenantId: string;
  userId: string;
  type: TechnicianAvailabilityType;
  startsAt: string;
  endsAt: string;
  reason: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ListWfmTechnicianAvailabilityParams {
  userId?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  type?: TechnicianAvailabilityType | undefined;
  page?: number | undefined;
  limit?: number | undefined;
}

export interface ListOperationalEventualitiesParams {
  userId?: string | undefined;
  organizationSiteId?: string | undefined;
  page?: number | undefined;
  limit?: number | undefined;
}

export interface ListWfmWorkOrdersParams {
  page?: number | undefined;
  limit?: number | undefined;
}

export interface CreateWfmTechnicianAvailabilityDto {
  userId: string;
  type: TechnicianAvailabilityType;
  startsAt: string;
  endsAt: string;
  reason?: string | null | undefined;
}

export const wfmApi = {
  /** Zona en que la Agenda pinta, filtra y guarda (BZ1, riesgo 39); el cuerpo no trae envoltorio. */
  agendaSettings: (tenantSlug?: string) =>
    request<WfmAgendaSettings>('/wfm/agenda-settings', { returnFullResponse: true }, tenantSlug),

  operatingWindow: {
    resolve: (dto: ResolveWfmOperatingWindowDto, tenantSlug?: string) =>
      request<WfmOperatingWindowResult>(
        '/wfm/operating-window/resolve',
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),
  },

  /** Cierres y festivos de la empresa en el rango visible (máx. 62 días): una lectura por rango, no por día. */
  calendarClosures: {
    list: (
      params: { from: string; to: string; organizationSiteId?: string | null | undefined },
      tenantSlug?: string,
    ) => {
      const searchParams = new URLSearchParams({ from: params.from, to: params.to });
      if (params.organizationSiteId) {
        searchParams.set('organizationSiteId', params.organizationSiteId);
      }
      return request<WfmCalendarClosuresResponse>(
        `/wfm/calendar-closures?${searchParams.toString()}`,
        { returnFullResponse: true },
        tenantSlug,
      );
    },
  },

  dispatchSites: {
    list: (tenantSlug?: string) =>
      request<WfmDispatchSite[]>('/wfm/dispatch-sites', { returnFullResponse: true }, tenantSlug),

    getBusinessHours: (siteId: string, tenantSlug?: string) =>
      request<OrganizationSiteDetail>(
        `/organization/sites/${siteId}`,
        { returnFullResponse: true },
        tenantSlug,
      ).then((site) => site.businessHoursResolved.map((day) => mapOrganizationHoursDayToWfm(day))),

    updateBusinessHours: (
      siteId: string,
      dto: { days: WfmBusinessHoursDay[] },
      tenantSlug?: string,
    ) =>
      request<OrganizationSiteDetail>(
        `/organization/sites/${siteId}/business-hours`,
        {
          method: 'PUT',
          body: JSON.stringify({
            businessHours: dto.days.map((day) => mapWfmHoursDayToOrganization(day)),
          }),
          returnFullResponse: true,
        },
        tenantSlug,
      ).then((site) => site.businessHoursResolved.map((day) => mapOrganizationHoursDayToWfm(day))),
  },

  businessHours: {
    getCompany: (tenantSlug?: string) =>
      request<OrganizationCompanyBusinessHoursDay[]>(
        '/organization/business-hours/company',
        { returnFullResponse: true },
        tenantSlug,
      ).then((days) => days.map((day) => mapOrganizationHoursDayToWfm(day))),

    updateCompany: (dto: { days: WfmBusinessHoursDay[] }, tenantSlug?: string) =>
      request<OrganizationCompanyBusinessHoursDay[]>(
        '/organization/business-hours/company',
        {
          method: 'PUT',
          body: JSON.stringify({
            businessHours: dto.days.map((day) => mapWfmHoursDayToOrganization(day)),
          }),
          returnFullResponse: true,
        },
        tenantSlug,
      ).then((days) => days.map((day) => mapOrganizationHoursDayToWfm(day))),
  },

  holidayBlackouts: {
    list: (tenantSlug?: string) =>
      request<OrganizationBusinessHoursExceptionSnapshot[]>(
        '/organization/business-hours/exceptions',
        { returnFullResponse: true },
        tenantSlug,
      ).then((exceptions) =>
        exceptions
          .filter((exception) => !exception.isOpen)
          .map((exception) => mapOrganizationExceptionToWfmBlackout(exception)),
      ),

    create: (dto: CreateWfmHolidayBlackoutDto, tenantSlug?: string) =>
      request<OrganizationBusinessHoursExceptionSnapshot>(
        '/organization/business-hours/exceptions',
        {
          method: 'POST',
          body: JSON.stringify({
            organizationSiteId: dto.organizationSiteId,
            exceptionDate: dto.blackoutDate,
            isRecurring: dto.isRecurring,
            isOpen: !(dto.isEnabled ?? true),
            opensAt: null,
            closesAt: null,
            name: dto.name,
            description: dto.description,
          }),
          returnFullResponse: true,
        },
        tenantSlug,
      ).then((exception) => mapOrganizationExceptionToWfmBlackout(exception)),

    update: (id: string, dto: UpdateWfmHolidayBlackoutDto, tenantSlug?: string) =>
      request<OrganizationBusinessHoursExceptionSnapshot>(
        `/organization/business-hours/exceptions/${id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            organizationSiteId: dto.organizationSiteId,
            exceptionDate: dto.blackoutDate,
            isRecurring: dto.isRecurring,
            isOpen: dto.isEnabled === undefined ? undefined : !dto.isEnabled,
            opensAt: null,
            closesAt: null,
            name: dto.name,
            description: dto.description,
          }),
          returnFullResponse: true,
        },
        tenantSlug,
      ).then((exception) => mapOrganizationExceptionToWfmBlackout(exception)),

    remove: (id: string, tenantSlug?: string) =>
      request<void>(
        `/organization/business-hours/exceptions/${id}`,
        { method: 'DELETE' },
        tenantSlug,
      ),
  },

  eligibleAssignees: {
    list: (tenantSlug?: string) =>
      request<EligibleAssignee[]>(
        '/wfm/eligible-assignees',
        { returnFullResponse: true },
        tenantSlug,
      ),
  },

  /** Franja «Próximas visitas» de la pestaña Soporte (contrato v1.0, spec 2026-11-20 bloque I). */
  subscriberUpcomingVisits: (subscriberId: string, tenantSlug?: string) =>
    request<SubscriberUpcomingVisitsResponse>(
      `/wfm/subscribers/${encodeURIComponent(subscriberId)}/upcoming-visits`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  visitRequests: {
    list: (params?: ListWfmVisitRequestsParams, tenantSlug?: string) => {
      const searchParams = new URLSearchParams();
      if (params?.status) searchParams.set('status', params.status);
      if (params?.originContext) searchParams.set('originContext', params.originContext);
      if (params?.workType) searchParams.set('workType', params.workType);
      if (params?.priority) searchParams.set('priority', params.priority);
      if (params?.municipality) searchParams.set('municipality', params.municipality);
      if (params?.sector) searchParams.set('sector', params.sector);
      if (params?.originRef) searchParams.set('originRef', params.originRef);
      if (params?.expedienteId) searchParams.set('expedienteId', params.expedienteId);
      if (params?.subscriberId) searchParams.set('subscriberId', params.subscriberId);
      if (params?.from) searchParams.set('from', params.from);
      if (params?.to) searchParams.set('to', params.to);
      if (params?.page !== undefined) searchParams.set('page', String(params.page));
      if (params?.limit !== undefined) searchParams.set('limit', String(params.limit));
      if (params?.scope) searchParams.set('scope', params.scope);

      const query = searchParams.toString();
      return request<ListWfmVisitRequestsResponse>(
        `/wfm/visit-requests${query ? `?${query}` : ''}`,
        { returnFullResponse: true },
        tenantSlug,
      );
    },

    filterOptions: (params?: WfmVisitRequestFilterOptionsParams, tenantSlug?: string) => {
      const searchParams = new URLSearchParams();
      if (params?.municipality) searchParams.set('municipality', params.municipality);
      if (params?.includeScheduled !== undefined) {
        searchParams.set('includeScheduled', String(params.includeScheduled));
      }

      const query = searchParams.toString();
      return request<WfmVisitRequestFilterOptionsResponse>(
        `/wfm/visit-requests/filter-options${query ? `?${query}` : ''}`,
        { returnFullResponse: true },
        tenantSlug,
      );
    },

    get: (id: string, tenantSlug?: string) =>
      request<WfmVisitRequest>(
        `/wfm/visit-requests/${id}`,
        { returnFullResponse: true },
        tenantSlug,
      ),

    create: (dto: CreateWfmVisitRequestDto, tenantSlug?: string) =>
      request<WfmVisitRequest>(
        '/wfm/visit-requests',
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    updateContext: (id: string, dto: UpdateWfmVisitRequestContextDto, tenantSlug?: string) =>
      request<WfmVisitRequest>(
        `/wfm/visit-requests/${id}/context`,
        { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    recommend: (id: string, dto: RecommendWfmVisitRequestDto, tenantSlug?: string) =>
      request<WfmScheduleRecommendation[]>(
        `/wfm/visit-requests/${id}/schedule-recommendations`,
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    schedule: (id: string, dto: ScheduleWfmVisitRequestDto, tenantSlug?: string) =>
      request<WfmVisitRequest>(
        `/wfm/visit-requests/${id}/schedule`,
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    cancel: (id: string, dto: CancelWfmVisitRequestDto, tenantSlug?: string) =>
      request<WfmVisitRequest>(
        `/wfm/visit-requests/${id}/cancel`,
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    reject: (id: string, dto: RejectWfmVisitRequestDto, tenantSlug?: string) =>
      request<WfmVisitRequest>(
        `/wfm/visit-requests/${id}/reject`,
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),
  },

  events: {
    list: (params?: ListWfmScheduleEventsParams, tenantSlug?: string) => {
      const searchParams = new URLSearchParams();
      if (params?.from) searchParams.set('from', params.from);
      if (params?.to) searchParams.set('to', params.to);
      if (params?.assignedUserId) searchParams.set('assignedUserId', params.assignedUserId);
      if (params?.expedienteId) searchParams.set('expedienteId', params.expedienteId);
      if (params?.subscriberId) searchParams.set('subscriberId', params.subscriberId);
      if (params?.type) searchParams.set('type', params.type);
      if (params?.status) searchParams.set('status', params.status);
      if (params?.overdue) searchParams.set('overdue', 'true');
      if (params?.municipality) searchParams.set('municipality', params.municipality);
      if (params?.sector) searchParams.set('sector', params.sector);
      if (params?.page != null) searchParams.set('page', String(params.page));
      if (params?.limit != null) searchParams.set('limit', String(params.limit));

      const query = searchParams.toString();
      return request<ListWfmScheduleEventsResponse>(
        `/wfm/events${query ? `?${query}` : ''}`,
        { returnFullResponse: true },
        tenantSlug,
      );
    },

    get: (id: string, tenantSlug?: string) =>
      request<WfmScheduleEvent>(`/wfm/events/${id}`, { returnFullResponse: true }, tenantSlug),

    create: (dto: CreateWfmScheduleEventDto, tenantSlug?: string) =>
      request<WfmScheduleEvent>(
        '/wfm/events',
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    update: (id: string, dto: UpdateWfmScheduleEventDto, tenantSlug?: string) =>
      request<WfmScheduleEvent>(
        `/wfm/events/${id}`,
        { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    transitionStatus: (id: string, dto: TransitionWfmScheduleEventDto, tenantSlug?: string) =>
      request<WfmScheduleEvent>(
        `/wfm/events/${id}/status`,
        { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    // Sin `returnFullResponse`: `request` entrega el cuerpo con o sin sobre `{ data }`, y un rechazo
    // llega como `ApiError` con el `code` y los `details` del cuerpo (los textos salen del `code`).
    reschedule: (id: string, dto: RescheduleWfmEventDto, tenantSlug?: string) =>
      request<WfmScheduleEvent>(
        `/wfm/events/${id}/reschedule`,
        { method: 'POST', body: JSON.stringify(dto) },
        tenantSlug,
      ),

    /** Historial de reagendamientos de la visita, del más reciente al más antiguo. */
    reschedules: (id: string, tenantSlug?: string) =>
      request<RescheduleVisitHistoryResponse>(
        `/wfm/events/${id}/reschedules`,
        undefined,
        tenantSlug,
      ),

    moveToPending: (id: string, dto: MoveWfmEventToPendingDto, tenantSlug?: string) =>
      request<WfmVisitRequest>(
        `/wfm/events/${id}/move-to-pending`,
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    /** ADR-077 — revisión de causa por el coordinador. */
    reviewCause: (id: string, dto: ReviewNonRealizationCauseDto, tenantSlug?: string) =>
      request<WfmScheduleEvent>(
        `/wfm/events/${id}/review-cause`,
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    /** ADR-077 — historial de intentos de un evento. */
    getAttempts: (id: string, tenantSlug?: string) =>
      request<EventNonRealizationAttempt[]>(
        `/wfm/events/${id}/attempts`,
        { returnFullResponse: true },
        tenantSlug,
      ),

    remove: (id: string, tenantSlug?: string) =>
      request<void>(`/wfm/events/${id}`, { method: 'DELETE' }, tenantSlug),
  },

  /** ADR-077 — taxonomía de causas de no realización. */
  nonRealizationCauses: {
    list: (tenantSlug?: string) =>
      request<NonRealizationCause[]>(
        '/wfm/non-realization-causes',
        { returnFullResponse: true },
        tenantSlug,
      ),
  },

  recommendations: {
    create: (dto: WfmScheduleRecommendationRequestDto, tenantSlug?: string) =>
      request<WfmScheduleRecommendation[]>(
        '/wfm/schedule-recommendations',
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),
  },

  workOrders: {
    list: (params?: ListWfmWorkOrdersParams, tenantSlug?: string) => {
      const searchParams = new URLSearchParams();
      if (params?.page != null) searchParams.set('page', String(params.page));
      if (params?.limit != null) searchParams.set('limit', String(params.limit));
      const query = searchParams.toString();
      return request<ListWfmWorkOrdersResponse>(
        `/wfm/work-orders${query ? `?${query}` : ''}`,
        { returnFullResponse: true },
        tenantSlug,
      );
    },

    get: (id: string, tenantSlug?: string) =>
      request<WfmWorkOrder>(`/wfm/work-orders/${id}`, { returnFullResponse: true }, tenantSlug),

    transitionStatus: (id: string, dto: TransitionWfmWorkOrderDto, tenantSlug?: string) =>
      request<WfmWorkOrder>(
        `/wfm/work-orders/${id}/status`,
        { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),
  },

  dashboard: {
    getSummary: (tenantSlug?: string) =>
      request<WfmDashboardSummary>(
        '/wfm/dashboard/summary',
        { returnFullResponse: true },
        tenantSlug,
      ),
  },

  technicians: {
    listAvailability: (params?: ListWfmTechnicianAvailabilityParams, tenantSlug?: string) => {
      const searchParams = new URLSearchParams();
      if (params?.userId) searchParams.set('userId', params.userId);
      if (params?.from) searchParams.set('from', params.from);
      if (params?.to) searchParams.set('to', params.to);
      if (params?.type) searchParams.set('type', params.type);
      if (params?.page != null) searchParams.set('page', String(params.page));
      if (params?.limit != null) searchParams.set('limit', String(params.limit));

      const query = searchParams.toString();
      return request<ListWfmTechnicianAvailabilityResponse>(
        `/wfm/technicians/availability${query ? `?${query}` : ''}`,
        { returnFullResponse: true },
        tenantSlug,
      );
    },

    createAvailability: (dto: CreateWfmTechnicianAvailabilityDto, tenantSlug?: string) =>
      request<WfmTechnicianAvailability>(
        '/wfm/technicians/availability',
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),
  },

  operationalEventualities: {
    list: (params?: ListOperationalEventualitiesParams, tenantSlug?: string) => {
      const searchParams = new URLSearchParams();
      if (params?.userId) searchParams.set('userId', params.userId);
      if (params?.organizationSiteId)
        searchParams.set('organizationSiteId', params.organizationSiteId);
      if (params?.page != null) searchParams.set('page', String(params.page));
      if (params?.limit != null) searchParams.set('limit', String(params.limit));
      const query = searchParams.toString();
      return request<ListOperationalEventualitiesResponse>(
        `/wfm/operational-eventualities${query ? `?${query}` : ''}`,
        { returnFullResponse: true },
        tenantSlug,
      );
    },

    create: (dto: CreateOperationalEventualityDto, tenantSlug?: string) =>
      request<OperationalEventuality>(
        '/wfm/operational-eventualities',
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    updateStatus: (id: string, dto: UpdateOperationalEventualityStatusDto, tenantSlug?: string) =>
      request<OperationalEventuality>(
        `/wfm/operational-eventualities/${id}/status`,
        { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),

    delete: (id: string, tenantSlug?: string) =>
      request<void>(
        `/wfm/operational-eventualities/${id}`,
        { method: 'DELETE', returnFullResponse: true },
        tenantSlug,
      ),
  },
};

// ?????????????????????????????????????????????????????????????????????????????
// GESTION DE USUARIOS INTERNOS DEL TENANT
// ?????????????????????????????????????????????????????????????????????????????

export interface InternalUser {
  id: string;
  email: string;
  status: string;
  tenantId: string;
  isOperationalResource: boolean;
  /**
   * Campos de seguridad: el API los envía solo con `users.security.read` (ADR-120 ola 7, D-3).
   * `undefined` significa «la respuesta no trae el dato», no «no» ni `null`.
   */
  role?: string | undefined;
  mfaEnabled?: boolean | undefined;
  mfaRequired?: boolean | undefined;
  emailVerified?: boolean | undefined;
  passwordResetRequired?: boolean | undefined;
  lastLoginAt?: string | null | undefined;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  jobTitle: string | null;
  documentType: string | null;
  documentNumber: string | null;
  avatarUrl: string | null;
  /**
   * ¿Es el administrador principal designado de la empresa? (ADR-063)
   *
   * Solo llega en las rutas de lectura. `undefined` significa «la respuesta no
   * trae el dato», no «no lo es»: la UI no debe interpretarlo como `false`.
   */
  isPrincipalAdmin?: boolean | undefined;
}

/**
 * Responsable elegible de `GET /wfm/eligible-assignees`: el correo sale solo con `users.read`
 * (ADR-120 D2, B-14). `undefined` significa «la respuesta no trae el dato».
 */
export type EligibleAssignee = Omit<InternalUser, 'email'> & { email?: string | undefined };

export interface GlobalSearchOptions {
  /** Reintento de un grupo: acota la búsqueda a esos tipos (ADR-119 §2.1). Sin él se piden todos los que el rol lee. */
  groups?: ReadonlyArray<PortalSearchGroupType>;
  signal?: AbortSignal;
}

/**
 * Usuario exportado: sus datos más los nombres de sus roles de empresa. Sin `tenantId` ni
 * `deletedAt`, y los roles de empresa solo llegan con `users.security.read` (D-3).
 */
export interface InternalUserExportRow extends Omit<InternalUser, 'tenantId' | 'deletedAt'> {
  companyRoles?: string[] | undefined;
}

export interface UsersExportResponse {
  data: InternalUserExportRow[];
  meta: { total: number; exported: number; truncated: boolean; maxRows: number };
}

export interface ListUsersParams {
  cursor?: string;
  limit?: number;
  /** ADR-065: página 1-based (modo randomAccess). */
  page?: number;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  status?: string;
  role?: string;
  /** Texto libre para filtrar por nombre, apellido o email */
  search?: string;
}

/**
 * Alias de compatibilidad Ola 3 → contrato ADR-065.
 * @deprecated Preferir `ListMeta` de `@iwana/shared`.
 */
export type UsersPaginationMeta = ListMeta;

export type ListUsersResponse = ListResponse<InternalUser>;

export interface CreateInternalUserDto {
  email: string;
  role: string;
  password?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  jobTitle?: string;
  documentType?: string;
  documentNumber?: string;
  avatarUrl?: string;
  mfaRequired?: boolean;
  isOperationalResource?: boolean;
}

/**
 * Fila de `POST /users/bulk`: suma el estado inicial y los roles de empresa ya
 * resueltos a id (spec 2026-11-28 §3.1). El alta individual no los admite.
 */
export interface BulkCreateInternalUserDto extends CreateInternalUserDto {
  status?: NonNullable<UsersBulkCreateJobUserItem['status']>;
  accessProfileIds?: string[];
}

/** @deprecated Preferir tipos de `@iwana/shared` (contrato async Ola C). */
export type BulkCreateUsersApiResponse = UsersBulkJobResultResponse;

export type {
  UsersBulkCreateAcceptedResponse,
  UsersBulkJobResultResponse,
  UsersBulkJobStatusResponse,
};

export interface OrganizationSiteSummary {
  id: string;
  name: string;
  code: string;
  siteType: OrganizationSiteType;
  address: string | null;
  municipality: string | null;
  department: string | null;
  capabilities: OrganizationSiteCapability[];
  isActive: boolean;
}

export interface WfmDispatchSite extends OrganizationSiteSummary {}

export interface OrganizationSiteBusinessHourSnapshot {
  weekday: BusinessHoursWeekday;
  isOpen: boolean;
  opensAt: string | null;
  closesAt: string | null;
}

export interface OrganizationSiteAssignmentSnapshot {
  userId: string;
  assignmentType: OrganizationSiteAssignmentType;
  validFrom: string;
  validTo: string | null;
  isActive: boolean;
}

export interface OrganizationSiteResponsibilitySnapshot {
  userId: string;
  responsibility: OrganizationSiteResponsibility;
  validFrom: string;
  validTo: string | null;
}

export interface OrganizationCompanyBusinessHoursDay {
  weekday: BusinessHoursWeekday;
  isOpen: boolean;
  opensAt: string | null;
  closesAt: string | null;
}

export interface OrganizationBusinessHoursExceptionSnapshot {
  id: string;
  organizationSiteId: string | null;
  exceptionDate: string;
  isRecurring: boolean;
  isOpen: boolean;
  opensAt: string | null;
  closesAt: string | null;
  name: string;
  description: string | null;
  createdAt: string;
}

export type OrganizationHoursSiteDetail = Pick<
  OrganizationSiteDetail,
  'id' | 'name' | 'isActive' | 'businessHoursMode' | 'businessHours'
>;

export interface OrganizationSiteDetail extends OrganizationSiteSummary {
  siteType: OrganizationSiteType;
  address: string | null;
  municipality: string | null;
  department: string | null;
  country: string;
  latitude: number | null;
  longitude: number | null;
  contactName: string | null;
  contactPhone: string | null;
  isPrimary: boolean;
  businessHoursMode: 'BASE' | 'OVERRIDE';
  businessHours: OrganizationSiteBusinessHourSnapshot[];
  businessHoursResolved: OrganizationSiteBusinessHourSnapshot[];
  assignments: OrganizationSiteAssignmentSnapshot[];
  responsibilities: OrganizationSiteResponsibilitySnapshot[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateOrganizationSiteDto {
  name: string;
  code?: string;
  siteType: OrganizationSiteType;
  capabilities?: OrganizationSiteCapability[];
  address?: string | null;
  municipality?: string | null;
  department?: string | null;
  country?: string;
  latitude: number | null;
  longitude: number | null;
  contactName: string;
  contactPhone: string;
  isPrimary?: boolean;
  isActive?: boolean;
}

export interface UpdateOrganizationSiteDto extends Partial<CreateOrganizationSiteDto> {
  expectedUpdatedAt: string;
}

export interface ReplaceSiteBusinessHoursDto {
  businessHours: OrganizationSiteBusinessHourSnapshot[];
  expectedBusinessHours: ExpectedBusinessHour[];
}

export interface ReplaceSiteAssignmentsDto {
  assignments: OrganizationSiteAssignmentSnapshot[];
}

export interface ReplaceSiteResponsibilitiesDto {
  responsibilities: OrganizationSiteResponsibilitySnapshot[];
}

export interface AccessPermissionCatalogEntry {
  id: string;
  tenantId: string;
  permissionKey: AccessPermissionKey;
  moduleKey: string;
  action: string;
  description: string;
  catalogVersion: AccessPermissionCatalogVersion;
  availability: AccessPermissionAvailability;
  /** Expone o escribe datos personales: un rol de empresa que lo incluya exige finalidad. */
  personalData: boolean;
  purpose: string | null;
  isSystem: boolean;
  isActive: boolean;
}

export interface AccessPermissionsCatalog {
  version: AccessPermissionCatalogVersion;
  permissions: AccessPermissionCatalogEntry[];
  compatibilityMatrix: Record<UserRole, AccessPermissionKey[]>;
}

export interface AccessProfileView {
  id: string;
  name: string;
  description: string | null;
  /** Categoría informativa: no limita a quién se asigna el rol de empresa. */
  baseRoleConstraint: UserRole | null;
  /** Finalidad escrita por el administrador; obligatoria si hay claves con datos personales. */
  purpose: string | null;
  /** Solo lectura (contrato v1.1): categoría cuya plantilla «Acceso estándar» es este rol; `null` si no lo es. */
  standardTemplateRole: UserRole | null;
  scopeSiteId: string | null;
  isSystem: boolean;
  isActive: boolean;
  permissions: AccessPermissionKey[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateAccessProfileDto {
  name: string;
  description?: string | null;
  baseRoleConstraint?: UserRole | null;
  purpose?: string | null;
  scopeSiteId?: string | null;
  permissionKeys?: AccessPermissionKey[];
}

export interface UpdateAccessProfileDto extends Partial<
  Omit<CreateAccessProfileDto, 'permissionKeys'>
> {
  isActive?: boolean;
  /** Edición simultánea: lo cargado de cada campo enviado. */
  expected: AccessProfileExpected;
}

export interface ReplaceProfilePermissionsDto {
  permissionKeys: AccessPermissionKey[];
  expectedPermissionKeys: AccessPermissionKey[];
}

export interface ReplaceUserProfilesDto {
  profileIds: string[];
}

export interface UserProfilesAssignment {
  userId: string;
  role: UserRole;
  profileIds: string[];
}

export interface EffectivePermissionSource {
  profileId: string;
  profileName: string;
  permissions: AccessPermissionKey[];
}

export interface EffectivePermissionsSummary {
  userId: string;
  /** SEC7-01: el API omite `role` y `profileSources` sin `users.security.read`. */
  role?: UserRole;
  effectivePermissions: AccessPermissionKey[];
  recoveryPermissions: AccessPermissionKey[];
  profileSources?: EffectivePermissionSource[];
}

export interface UpdateInternalUserDto {
  status?: string | undefined;
  role?: string | undefined;
  firstName?: string | undefined;
  lastName?: string | undefined;
  phone?: string | undefined;
  jobTitle?: string | undefined;
  documentType?: string | undefined;
  documentNumber?: string | undefined;
  avatarUrl?: string | undefined;
  mfaRequired?: boolean | undefined;
  isOperationalResource?: boolean | undefined;
}

/** Lista cerrada de `PATCH /users/:id/profile`: cualquier otro campo responde 403. */
export type UpdateUserProfileDataDto = Pick<
  UpdateInternalUserDto,
  'firstName' | 'lastName' | 'phone' | 'jobTitle' | 'documentType' | 'documentNumber' | 'avatarUrl'
>;

export interface SettingsSection {
  key: SettingsSectionKey;
  label: string;
  description: string;
  ownerModule: string;
  status: SettingsSectionStatus;
  route: string | null;
  requiredPermissions: AccessPermissionKey[];
}

/** Read-model agregado de prioridad del hub de configuración (MOD00). */
export const configurationApi = {
  settingsSections: {
    list: (tenantSlug?: string) =>
      request<SettingsSection[]>('/configuration/settings-sections', undefined, tenantSlug),
  },
  settingsPriority: {
    get: () => request<SettingsPriorityResponse>('/configuration/settings-priority'),
  },
};

export interface OperatorContractProfileResponse {
  data: OperatorContractProfile;
  meta: { missingFields: OperatorContractRequiredField[] };
}

export const organizationApi = {
  list: (params?: { page?: number; limit?: number }, tenantSlug?: string) => {
    const searchParams = new URLSearchParams();
    if (params?.page != null) searchParams.set('page', String(params.page));
    if (params?.limit != null) searchParams.set('limit', String(params.limit));
    const query = searchParams.toString();
    return request<ListResponse<OrganizationSiteSummary>>(
      `/organization/sites${query ? `?${query}` : ''}`,
      { returnFullResponse: true },
      tenantSlug,
    );
  },

  /** Sedes para elegir el horario con solo `organization.hours.manage` (F-23): id, nombre y estado. */
  listHoursSites: (params?: { page?: number; limit?: number }, tenantSlug?: string) => {
    const searchParams = new URLSearchParams();
    if (params?.page != null) searchParams.set('page', String(params.page));
    if (params?.limit != null) searchParams.set('limit', String(params.limit));
    const query = searchParams.toString();
    return request<ListResponse<Pick<OrganizationSiteSummary, 'id' | 'name' | 'isActive'>>>(
      `/organization/business-hours/sites${query ? `?${query}` : ''}`,
      { returnFullResponse: true },
      tenantSlug,
    );
  },

  /** Detalle del horario de una sede con solo `organization.hours.manage` (F-23). */
  getHoursSite: (id: string, tenantSlug?: string) =>
    request<OrganizationHoursSiteDetail>(
      `/organization/business-hours/sites/${id}`,
      undefined,
      tenantSlug,
    ),

  get: (id: string, tenantSlug?: string) =>
    request<OrganizationSiteDetail>(`/organization/sites/${id}`, undefined, tenantSlug),

  delete: (id: string, tenantSlug?: string) =>
    request<void>(`/organization/sites/${id}`, { method: 'DELETE' }, tenantSlug),

  create: (dto: CreateOrganizationSiteDto, tenantSlug?: string) =>
    request<OrganizationSiteDetail>(
      '/organization/sites',
      { method: 'POST', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  update: (id: string, dto: UpdateOrganizationSiteDto, tenantSlug?: string) =>
    request<OrganizationSiteDetail>(
      `/organization/sites/${id}`,
      { method: 'PATCH', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  /** Datos del operador para el contrato (CA-11). GET con organization.sites.read. */
  getContractProfile: (tenantSlug?: string) =>
    request<OperatorContractProfileResponse>(
      '/organization/contract-profile',
      { returnFullResponse: true },
      tenantSlug,
    ),

  /** Solo ADMIN con organization.sites.manage. El cuerpo se valida con el esquema compartido. */
  updateContractProfile: (dto: UpdateOperatorContractProfileInput, tenantSlug?: string) =>
    request<OperatorContractProfileResponse>(
      '/organization/contract-profile',
      {
        method: 'PUT',
        body: JSON.stringify(UpdateOperatorContractProfileSchema.parse(dto)),
        returnFullResponse: true,
      },
      tenantSlug,
    ),
  replaceBusinessHours: (id: string, dto: ReplaceSiteBusinessHoursDto, tenantSlug?: string) =>
    request<OrganizationSiteDetail>(
      `/organization/sites/${id}/business-hours`,
      { method: 'PUT', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  replaceAssignments: (id: string, dto: ReplaceSiteAssignmentsDto, tenantSlug?: string) =>
    request<OrganizationSiteDetail>(
      `/organization/sites/${id}/assignments`,
      { method: 'PUT', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  replaceResponsibilities: (id: string, dto: ReplaceSiteResponsibilitiesDto, tenantSlug?: string) =>
    request<OrganizationSiteDetail>(
      `/organization/sites/${id}/responsibilities`,
      { method: 'PUT', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  clearSiteOverride: (siteId: string, tenantSlug?: string) =>
    request<OrganizationSiteDetail>(
      `/organization/sites/${siteId}/business-hours`,
      { method: 'DELETE' },
      tenantSlug,
    ),

  getCompanyHours: (tenantSlug?: string) =>
    request<OrganizationCompanyBusinessHoursDay[]>(
      '/organization/business-hours/company',
      undefined,
      tenantSlug,
    ),

  replaceCompanyHours: (
    dto: {
      businessHours: OrganizationCompanyBusinessHoursDay[];
      expectedBusinessHours: ExpectedBusinessHour[];
    },
    tenantSlug?: string,
  ) =>
    request<OrganizationCompanyBusinessHoursDay[]>(
      '/organization/business-hours/company',
      { method: 'PUT', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  getExceptions: (siteId?: string, tenantSlug?: string) =>
    request<OrganizationBusinessHoursExceptionSnapshot[]>(
      `/organization/business-hours/exceptions${siteId ? `?siteId=${siteId}` : ''}`,
      undefined,
      tenantSlug,
    ),

  createException: (
    dto: {
      exceptionDate: string;
      name: string;
      isOpen: boolean;
      isRecurring?: boolean;
      opensAt?: string | null;
      closesAt?: string | null;
      organizationSiteId?: string | null;
      description?: string | null;
    },
    tenantSlug?: string,
  ) =>
    request<OrganizationBusinessHoursExceptionSnapshot>(
      '/organization/business-hours/exceptions',
      { method: 'POST', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  updateException: (
    id: string,
    dto: {
      organizationSiteId?: string | null;
      exceptionDate?: string;
      name?: string;
      isOpen?: boolean;
      isRecurring?: boolean;
      opensAt?: string | null;
      closesAt?: string | null;
      description?: string | null;
    },
    tenantSlug?: string,
  ) =>
    request<OrganizationBusinessHoursExceptionSnapshot>(
      `/organization/business-hours/exceptions/${id}`,
      { method: 'PATCH', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  deleteException: (id: string, tenantSlug?: string) =>
    request<{ message: string }>(
      `/organization/business-hours/exceptions/${id}`,
      { method: 'DELETE' },
      tenantSlug,
    ),
};

export const accessControlApi = {
  listPermissions: (tenantSlug?: string) =>
    request<AccessPermissionsCatalog>('/access-control/permissions', undefined, tenantSlug),

  listProfiles: (tenantSlug?: string) =>
    request<AccessProfileView[]>('/access-control/profiles', undefined, tenantSlug),

  createProfile: (dto: CreateAccessProfileDto, tenantSlug?: string) =>
    request<AccessProfileView>(
      '/access-control/profiles',
      { method: 'POST', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  updateProfile: (id: string, dto: UpdateAccessProfileDto, tenantSlug?: string) =>
    request<AccessProfileView>(
      `/access-control/profiles/${id}`,
      { method: 'PATCH', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  deleteProfile: (id: string, tenantSlug?: string) =>
    request<void>(`/access-control/profiles/${id}`, { method: 'DELETE' }, tenantSlug),

  replaceProfilePermissions: (id: string, dto: ReplaceProfilePermissionsDto, tenantSlug?: string) =>
    request<AccessProfileView>(
      `/access-control/profiles/${id}/permissions`,
      { method: 'PUT', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  replaceUserProfiles: (userId: string, dto: ReplaceUserProfilesDto, tenantSlug?: string) =>
    request<UserProfilesAssignment>(
      `/access-control/users/${userId}/profiles`,
      { method: 'PUT', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  getMyEffectivePermissions: (tenantSlug?: string) =>
    request<EffectivePermissionsSummary>(
      '/access-control/me/effective-permissions',
      undefined,
      tenantSlug,
    ),

  getEffectivePermissions: (userId: string, tenantSlug?: string) =>
    request<EffectivePermissionsSummary>(
      `/access-control/users/${userId}/effective-permissions`,
      undefined,
      tenantSlug,
    ),
};

export const usersApi = {
  list: (params?: ListUsersParams, tenantSlug?: string) => {
    const searchParams = new URLSearchParams();
    if (params?.cursor) searchParams.set('cursor', params.cursor);
    if (params?.limit !== undefined) searchParams.set('limit', String(params.limit));
    if (params?.page !== undefined) searchParams.set('page', String(params.page));
    if (params?.sortBy) searchParams.set('sortBy', params.sortBy);
    if (params?.sortDir) searchParams.set('sortDir', params.sortDir);
    if (params?.status) searchParams.set('status', params.status);
    if (params?.role) searchParams.set('role', params.role);
    if (params?.search) searchParams.set('search', params.search);

    const query = searchParams.toString();
    return request<{
      data?: InternalUser[];
      meta?: Partial<ListMeta> | null;
    } | null>(`/users${query ? `?${query}` : ''}`, undefined, tenantSlug).then((response) => {
      const data = Array.isArray(response?.data) ? response.data : [];
      const meta = normalizeListMeta(response?.meta, {
        dataLength: data.length,
        ...(params?.limit !== undefined ? { limit: params.limit } : {}),
      });

      return { data, meta } satisfies ListUsersResponse;
    });
  },

  /**
   * Usuarios de los filtros aplicados (estado, rol, búsqueda) con todos sus
   * datos y roles de empresa, sin paginar. La API acota el lote y deja auditoría.
   */
  exportAll: (
    params?: Pick<ListUsersParams, 'status' | 'role' | 'search'>,
    tenantSlug?: string,
  ) => {
    const searchParams = new URLSearchParams();
    if (params?.status) searchParams.set('status', params.status);
    if (params?.role) searchParams.set('role', params.role);
    if (params?.search) searchParams.set('search', params.search);
    const query = searchParams.toString();
    return request<UsersExportResponse>(
      `/users/export${query ? `?${query}` : ''}`,
      { cache: 'no-store', signal: AbortSignal.timeout(60_000) },
      tenantSlug,
    );
  },

  getById: (id: string, tenantSlug?: string) =>
    request<InternalUser>(`/users/${id}`, undefined, tenantSlug),

  create: (dto: CreateInternalUserDto, idempotencyKey: string, tenantSlug?: string) =>
    request<InternalUser & { temporaryPassword?: string }>(
      '/users',
      {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(dto),
      },
      tenantSlug,
    ),

  /**
   * Encola importación masiva (H-06 / Ola C). Respuesta 202 sin secretos.
   * Credenciales solo vía `claimBulkJobResult`.
   */
  bulkCreate: (users: BulkCreateInternalUserDto[], idempotencyKey: string, tenantSlug?: string) =>
    request<UsersBulkCreateAcceptedResponse>(
      '/users/bulk',
      {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ users }),
        // Body crudo sin envelope { data } (mismo precedente H-11).
        returnFullResponse: true,
      },
      tenantSlug,
    ),

  getBulkJobStatus: (jobId: string, tenantSlug?: string) =>
    request<UsersBulkJobStatusResponse>(
      `/users/bulk/jobs/${encodeURIComponent(jobId)}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  claimBulkJobResult: (jobId: string, tenantSlug?: string) =>
    request<UsersBulkJobResultResponse>(
      `/users/bulk/jobs/${encodeURIComponent(jobId)}/result`,
      { method: 'POST', returnFullResponse: true },
      tenantSlug,
    ),

  update: (id: string, dto: UpdateInternalUserDto, idempotencyKey: string, tenantSlug?: string) =>
    request<InternalUser>(
      `/users/${id}`,
      {
        method: 'PATCH',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(dto),
      },
      tenantSlug,
    ),

  /** Datos de la persona con `users.data.manage` (ADR-120 ola 7, D-2): nunca campos de gobierno. */
  updateProfile: (
    id: string,
    dto: UpdateUserProfileDataDto,
    idempotencyKey: string,
    tenantSlug?: string,
  ) =>
    request<InternalUser>(
      `/users/${id}/profile`,
      {
        method: 'PATCH',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(dto),
      },
      tenantSlug,
    ),

  remove: (id: string, tenantSlug?: string) =>
    request<void>(`/users/${id}`, { method: 'DELETE' }, tenantSlug),

  resetPassword: (
    id: string,
    options?: {
      password?: string | undefined;
      idempotencyKey?: string | undefined;
      tenantSlug?: string | undefined;
    },
  ) => {
    const password = options?.password;
    const idempotencyKey = options?.idempotencyKey;
    const tenantSlug = options?.tenantSlug;
    const headers: Record<string, string> = {};
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

    const body = password !== undefined ? JSON.stringify({ password }) : '{}';

    return request<{ temporaryPassword: string }>(
      `/users/${id}/password`,
      { method: 'PATCH', headers, body },
      tenantSlug,
    );
  },

  /**
   * Cambia el email de login de un usuario.
   * Self-service: requiere actor === id y, en flujo propio, currentPassword.
   * Ruta: PATCH /users/:id/login-email
   */
  changeEmail: (
    id: string,
    dto: { email: string; currentPassword?: string; syncCompanyContactEmail?: boolean },
    tenantSlug?: string,
  ) =>
    request<InternalUser & LoginEmailChangeOutcome>(
      `/users/${id}/login-email`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(dto),
      },
      tenantSlug,
    ),

  /**
   * Lookup typeahead E-4 para pickers (`SearchablePicker`).
   * Respuesta `{ data: { id, label, sublabel }[], total }` — sin ListMeta.
   */
  searchForPicker: (
    params: { q: string; status?: string; limit?: number },
    options?: Pick<RequestOptions, 'signal'>,
    tenantSlug?: string,
  ) => {
    const searchParams = new URLSearchParams();
    searchParams.set('q', params.q);
    if (params.status) searchParams.set('status', params.status);
    if (params.limit !== undefined) searchParams.set('limit', String(params.limit));

    return request<PickerSearchResponse>(
      `/users/search?${searchParams.toString()}`,
      {
        returnFullResponse: true,
        ...(options?.signal ? { signal: options.signal } : {}),
      },
      tenantSlug,
    );
  },

  /**
   * Cambia el email de login de otro usuario (acción administrativa).
   * Requiere Idempotency-Key. Ruta: PATCH /users/:id/login-email/admin
   */
  changeLoginEmailAsAdmin: (
    id: string,
    dto: { email: string; syncCompanyContactEmail?: boolean },
    idempotencyKey: string,
    tenantSlug?: string,
  ) =>
    request<InternalUser>(
      `/users/${encodeURIComponent(id)}/login-email/admin`,
      {
        method: 'PATCH',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(dto),
      },
      tenantSlug,
    ),
};

const GLOBAL_SEARCH_TIMEOUT_MS = 12_000;

/** Suma el tiempo máximo a la cancelación del llamador: pasar `signal` no debe quitarlo. */
function withGlobalSearchTimeout(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(GLOBAL_SEARCH_TIMEOUT_MS);

  if (!signal) {
    return timeout;
  }

  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([signal, timeout]);
  }

  const combined = new AbortController();
  const abort = () => combined.abort();
  for (const source of [signal, timeout]) {
    if (source.aborted) {
      combined.abort();
    } else {
      source.addEventListener('abort', abort, { once: true });
    }
  }
  return combined.signal;
}

/**
 * Búsqueda global del portal (ADR-119): un solo `POST` por consulta, con el término en el cuerpo y
 * nunca en la URL. La respuesta se valida con el contrato v2 de `@iwana/shared`: un campo fuera de
 * contrato (p. ej. un correo) la rechaza entera. El 401 y el 403 llegan como `ApiError`; el 429 con
 * `code: 'PORTAL_SEARCH_RATE_LIMITED'` trae en `details` la ventana y la espera.
 */
export const globalSearchApi = {
  search: async (
    query: string,
    limit: number,
    options: GlobalSearchOptions = {},
    tenantSlug?: string,
  ): Promise<PortalSearchResult> => {
    const body = {
      q: query.trim(),
      limit,
      ...(options.groups ? { groups: [...options.groups] } : {}),
    };
    const response = await request<unknown>(
      `/${PORTAL_SEARCH_PATH}`,
      {
        method: 'POST',
        body: JSON.stringify(body),
        signal: withGlobalSearchTimeout(options.signal),
        returnFullResponse: true,
      },
      tenantSlug,
    );
    const parsed = PortalSearchResponseSchema.safeParse(response);

    if (!parsed.success) {
      throw new ApiError(
        502,
        'PORTAL_SEARCH_INVALID_RESPONSE',
        'La respuesta de la búsqueda no cumple el contrato.',
      );
    }

    return parsed.data.data;
  },
};

// ?????????????????????????????????????????????????????????????????????????????
// PERFIL DEL USUARIO AUTENTICADO
// Contratos para /users/:id consumidos por el portal empresarial.
// ?????????????????????????????????????????????????????????????????????????????

/** Campos de perfil retornados por GET /users/:id */
export interface UserProfile {
  id: string;
  email: string;
  role: string;
  status: string;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  jobTitle: string | null;
  documentType?: DocumentType | null;
  documentNumber?: string | null;
  avatarUrl: string | null;
  mfaEnabled: boolean;
  emailVerified: boolean;
  createdAt: string;
}

/**
 * Campos actualizables por el usuario autenticado.
 * Semántica (informe §3.3): `undefined` = no tocar · `null` = borrar.
 * `''` no es un valor válido y el cliente nunca lo envía.
 */
export interface UpdateProfileDto {
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  jobTitle?: string | null;
  documentType?: DocumentType | null;
  documentNumber?: string | null;
}

/**
 * Marca de tipo para el slug de tenant (P-01).
 * Alcance acotado a `userApi` por decisión T2: el resto de firmas conserva
 * `string` para no propagar el cambio a las ~20 funciones del api-client.
 */
export type TenantSlug = string & { readonly __brand: 'TenantSlug' };

/** Campo que añade `PATCH /users/:id/login-email` a la respuesta; no forma parte del usuario. */
export interface LoginEmailChangeOutcome {
  companyContactSync: CompanyContactSyncResult;
}

export interface ChangeLoginEmailDto {
  email: string;
  currentPassword: string;
  syncCompanyContactEmail?: boolean;
}

/**
 * API de perfil del usuario autenticado.
 * Usa GET /users/me y PATCH /users/me — accesibles para todo rol tenant
 * (TECHNICIAN, SUPPORT, etc.) sin requerir ADMIN+USERS_READ.
 * HLD-MOD01 §4: /users/:id es solo ADMIN; /users/me es self-service.
 */
export const userApi = {
  /** Obtiene el perfil del usuario autenticado (JWT sub) — sin param userId */
  getMe: (tenantSlug?: TenantSlug, options?: { identityProbe?: boolean }) =>
    request<UserProfile>('/users/me', options, tenantSlug),

  /** Actualiza los datos personales del usuario autenticado */
  updateMe: (dto: UpdateProfileDto, tenantSlug?: TenantSlug) =>
    request<UserProfile>(
      '/users/me',
      {
        method: 'PATCH',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(dto),
      },
      tenantSlug,
    ),

  /** Actualiza el email de acceso del usuario autenticado */
  changeLoginEmail: (userId: string, dto: ChangeLoginEmailDto, tenantSlug?: TenantSlug) =>
    request<UserProfile & LoginEmailChangeOutcome>(
      `/users/${userId}/login-email`,
      {
        method: 'PATCH',
        body: JSON.stringify(dto),
      },
      tenantSlug,
    ),
};

export type ExpedienteStatus =
  | 'NUEVO_POTENCIAL'
  | 'PRECALIFICADO'
  | 'VALIDANDO_COBERTURA'
  | 'EN_COTIZACION'
  | 'LISTO_PARA_INSTALACION'
  | 'INSTALACION_AGENDADA'
  | 'CLIENTE_ACTIVO'
  | 'DESCARTADO';

export type { ExpedienteListView };

/** Lo que impide hoy activar al suscriptor; lo calcula la API, la pantalla no. */
export interface ExpedienteActivationRequirements {
  fiscalMissing: SubscriberFiscalMissingField[];
  contactMissing: boolean;
}

export interface ExpedienteSubscriberSummary {
  id: string;
  status: 'LEAD' | 'PROSPECT' | 'ACTIVE' | 'SUSPENDED' | 'CANCELLED';
  fullName: string;
  /** Solo con el suscriptor en prospecto; `null` u omitido en otro estado o con una API anterior. */
  activationRequirements?: ExpedienteActivationRequirements | null;
}

/**
 * Proyección segura para abrir el detalle sin cargar la información operativa
 * completa. Los campos de ubicación, contacto y formulario solo pertenecen al
 * detalle legacy bajo demanda.
 */
export interface ExpedienteDetailSummary {
  id: string;
  status: ExpedienteStatus;
  privacyRestricted: boolean;
  privacyMarks?: PrivacyMark[];
  anonymizedAt: string | null;
  anonymizedRequestId: string | null;
  previousStatus: ExpedienteStatus | null;
  statusChangedAt: string;
  feasibility: TechnicalViabilityResult | null;
  createdAt: string;
  updatedAt: string;
  fullName: string;
  documentType: string | null;
  personType: string | null;
  dataConsentRevoked: boolean;
  hasLocation: boolean;
  source: string;
  acquisitionChannel: AcquisitionChannel;
  interestedPlanId: string | null;
  additionalProductIds: string[];
  additionalServiceIds: string[];
}

export interface ExpedienteDetailAttributionSummary {
  id: string;
  expedienteId: string;
  attributionRole: string;
  actorRole: string;
  actorName: string;
  acquisitionChannel: AcquisitionChannel;
  attributedAt: string;
  revokedAt: string | null;
}

export interface ExpedienteConversionFailure {
  eventName: string;
  errorCode: string;
  attempts: number;
  lastFailedAt: string;
  /** `true` si la causa vive en el suscriptor (datos fiscales o contacto) y se resuelve en su ficha. */
  causeInSubscriber?: boolean;
}

export interface ExpedienteDetailBootstrap {
  expediente: ExpedienteDetailSummary;
  completeness: CompletenessResult;
  pipelineRecommendation: PipelineRecommendation | null;
  operationalMetadata: ExpedienteOperationalMetadata;
  currentAttribution: ExpedienteDetailAttributionSummary | null;
  responsibility: ResponsibilitySnapshot | null;
  subscriberSummary: ExpedienteSubscriberSummary | null;
  conversionFailure: ExpedienteConversionFailure | null;
  /** `true` si el usuario puede pasar la oportunidad a «Cliente activo» a mano (R3). */
  canCloseByException?: boolean;
  /** Motivo por el que el sistema devolvió la oportunidad a «Listo para instalación» por su visita. */
  installationVisitNotice?: { reason: string; occurredAt: string } | null;
  /** Último contacto y próximo programado; `null` con datos bloqueados. */
  contactSummary: ExpedienteContactSummary | null;
}

export interface ExpedienteContactSummary {
  lastContact: { attemptedAt: string; channel: string; result: string } | null;
  /** Siempre `null` en «Descartado» y «Cliente activo». */
  nextContactAt: string | null;
}

export interface ExpedienteRecord {
  id: string;
  tenantId: string;
  status: ExpedienteStatus;
  privacyRestricted: boolean;
  anonymizedAt: string | null;
  anonymizedRequestId: string | null;
  previousStatus: ExpedienteStatus | null;
  assignedTo?: string | null;
  dataConsentRevoked?: boolean;
  statusChangedAt: string;
  discardReason: string | null;
  fullName: string;
  documentType: string | null;
  documentNumber?: string | null;
  /** true sin `crm.subscribers.document.read`: el documento llega enmascarado y no se envía. */
  documentNumberRestricted?: boolean;
  personType?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  primaryContactName?: string | null;
  primaryContactRole?: string | null;
  companyName?: string | null;
  phonePrimaryEncrypted: string | null;
  phonePrimary?: string | null;
  phoneSecondaryEncrypted?: string | null;
  emailPrimaryEncrypted: string | null;
  emailPrimary?: string | null;
  emailSecondary?: string | null;
  altContactName?: string | null;
  altContactPhoneEncrypted?: string | null;
  altContactPhone?: string | null;
  contactPreference?: string | null;
  bestContactTime?: string | null;
  address: string | null;
  municipality: string | null;
  department: string | null;
  postalCode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  stratum?: number | null;
  neighborhood?: string | null;
  coordinatesSource?: string | null;
  coordinatesConfidence?: string | null;
  accessReferences?: string | null;
  zoneType?: string | null;
  source: string;
  acquisitionChannel: AcquisitionChannel;
  customerSegment: CustomerSegment | null;
  sourceDetail?: string | null;
  interestedPlanId: string | null;
  additionalProductIds?: string[] | null;
  additionalServiceIds?: string[] | null;
  campaign?: string | null;
  casePriority?: string | null;
  estimatedBudget?: number | null;
  commercialNotes?: string | null;
  coverageResult?: string | null;
  availableTechnology?: TechnologyOption | null;
  estimatedDistanceM?: number | null;
  feasibility?: TechnicalViabilityResult | null;
  candidateTechnologies?: TechnologyOption[] | null;
  technicalConfidence?: TechnicalConfidence | null;
  evaluationSource?: EvaluationSource | null;
  technicalObservations?: string | null;
  estimatedEquipment?: string | null;
  identityVerified?: string | null;
  legalComplianceStatus?: string | null;
  documentSupports?: Record<string, unknown> | null;
  paymentMethod?: string | null;
  billingCycle?: string | null;
  fiscalName?: string | null;
  fiscalDocument?: string | null;
  fiscalAddress?: string | null;
  rutReference?: string | null;
  availabilityWindow?: string | null;
  specialAccessNotes?: string | null;
  requiredMaterials?: string | null;
  completenessCommercial: number | null;
  completenessLegal: number | null;
  completenessTechnical: number | null;
  completenessOperational: number | null;
  completenessOverall?: number | null;
  pipelineProgress?: number | null;
  subscriberSummary?: ExpedienteSubscriberSummary | null;
  createdAt: string;
  updatedAt: string;
  privacyMarks?: PrivacyMark[];
}

export type DocumentReviewStatus = 'PENDING' | 'UPLOADED' | 'OBSERVED' | 'APPROVED' | 'REJECTED';

export interface ExpedienteDocumentVersion {
  id: string;
  /** Null sin `crm.subscribers.document.read` (ADR-120 B-17). */
  fileName: string | null;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  uploadedBy: string;
  status: DocumentReviewStatus;
  note: string | null;
  downloadUrl: string;
}

export interface ExpedienteDocumentItem {
  key: string;
  label: string;
  hint: string;
  versions: ExpedienteDocumentVersion[];
  /** Soporte de identidad sin `crm.subscribers.document.read`: `versions` llega vacío (B-17). */
  restricted?: true;
  requiredPermission?: string;
}

export interface ExpedienteDocumentSummary {
  requiredCount: number;
  uploadedCount: number;
  approvedCount: number;
  blockStatus: 'PENDIENTE' | 'EN_REVISION' | 'OBSERVADO' | 'COMPLETO';
}

export interface ExpedienteDocumentSupportResponse {
  personType: string | null;
  items: ExpedienteDocumentItem[];
  summary: ExpedienteDocumentSummary;
}

export interface ListSubscribersParams {
  status?: SubscriberStatus;
  personType?: PersonType;
  customerSegment?: CustomerSegment;
  stratum?: number;
  contactPending?: boolean;
  fiscalIncomplete?: boolean;
  pendingActivation?: boolean;
  withoutLiveServices?: boolean;
  /** ADR-110 D8 — etiqueta manual del catálogo (uuid). */
  tagId?: string;
  search?: string;
  page?: number;
  limit?: number;
  /** ADR-065 — orden declarado por el servidor (`sortableFields`). */
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
}

/**
 * Envelope ADR-065 + dual-emit `total` plano (Ola 1) para no romper pickers E-4
 * (`TaskCoreFields` / typeahead) que aún leen `response.total`.
 */
export type ListSubscribersResponse = ListResponse<SubscriberListItem> & {
  /** @deprecated Preferir `meta.total`. Conservado por dual-emit / E-4. */
  total: number;
  /** Solo con búsqueda libre, `crm.subscribers.lookup` y un término con forma de identificador. */
  identifierMatches?: SubscriberLookupItem[];
};

// ?? Contratos / Servicios contratados ????????????????????????????????????????

export type Contract = ContractResponse;
export type ContractStatus = ContractResponse['status'];

export type CreateContractPayload = Omit<ContractCreateInput, 'subscriberId'>;

export type CreateContractFromExpedientePayload = ContractFromExpedienteCreateInput;

// ?? Perfil tributario por suscriptor (Taxation MVP por cliente) ???????????????

/** Estado de una asignaci?n tributaria individual. */
export type TaxAssignmentStatus = 'SUGGESTED' | 'CONFIRMED' | 'MANUAL_ADJUSTMENT';

/** Origen de la tasa efectiva: del cat?logo o ingresada manualmente. */
export type TaxAssignmentRateSource = 'CATALOG' | 'MANUAL';

/** Tratamiento tributario efectivo de la asignaci?n. */
export type TaxTreatmentPortal = 'STANDARD' | 'EXEMPT' | 'EXCLUDED' | 'FIXED';

/** Snapshot de una asignaci?n tributaria individual. */
export type TaxAssignmentSnapshot = SharedTaxAssignmentSnapshot;

/** Snapshot del perfil tributario completo del suscriptor. */
export type SubscriberTaxProfileSnapshot = SharedSubscriberTaxProfileSnapshot;

/** Payload para crear o actualizar una asignaci?n tributaria. */
export interface UpsertTaxAssignmentPayload {
  taxDefinitionId: string;
  effectiveRate?: number | null;
  rateSource?: TaxAssignmentRateSource;
  treatment?: TaxTreatmentPortal | null;
  status?: TaxAssignmentStatus;
  reason?: string | null;
}

/** Payload bulk para guardar lista de asignaciones. */
export interface SaveTaxAssignmentsPayload {
  assignments: UpsertTaxAssignmentPayload[];
}

export interface CreateExpedienteDto {
  fullName: string;
  customerSegment: CustomerSegment;
  acquisitionChannel: AcquisitionChannel;
  sourceDetail?: string;
  source?: string;
}

export interface SalesAttributionRecord {
  id: string;
  tenantId: string;
  expedienteId: string;
  attributionRole: AttributionRole;
  actorId: string;
  actorRole: string;
  actorName: string;
  acquisitionChannel: AcquisitionChannel;
  notes: string | null;
  attributedAt: string;
  attributedBy: string;
  revokedAt: string | null;
  revokedBy: string | null;
  revokedReason: string | null;
  createdAt: string;
}

export interface CreateAttributionDto {
  actorId: string;
  actorRole?: string;
  acquisitionChannel: AcquisitionChannel;
  notes?: string;
  reattributionReason?: string;
}

export interface ResponsibilityActor {
  userId: string | null;
  name: string | null;
  role: string | null;
}

export interface ResponsibilitySnapshot {
  currentResponsibleUserId: string | null;
  currentResponsibleAssignedAt: string | null;
  currentResponsible: ResponsibilityActor;
  expedienteId: string;
}

export interface OperationalHistoryItem {
  id: string;
  previousResponsible: ResponsibilityActor | null;
  newResponsible: ResponsibilityActor;
  changedByActor: ResponsibilityActor;
  changedAt: string;
  notes: string | null;
}

export interface TransitionStatusDto {
  targetStatus: ExpedienteStatus;
  reason?: string;
}

export interface CreateContactAttemptDto {
  channel: string;
  result: string;
  durationMinutes?: number | undefined;
  notes?: string | undefined;
  /** ISO 8601 con zona. Ausente conserva lo que haya; `null` lo quita. */
  nextContactAt?: string | null | undefined;
}

export interface CreateConsentDto {
  consentType: string;
  status: string;
  channel: ConsentChannel;
  legalTextVersion?: string;
  evidenceRef?: string | undefined;
}

export interface CreateCoverageCheckDto {
  latitude?: number | undefined;
  longitude?: number | undefined;
  addressUsed: string;
  result: string;
  technologyAvailable?: string | undefined;
  distanceM?: number | undefined;
  snapshotJson?: Record<string, unknown> | undefined;
}

export interface CompletenessResult {
  commercial: number;
  legal: number;
  technical: number;
  operational: number;
  overall: number;
  sectionCompleteness?: SectionCompletenessItem[];
  installationReadiness?: InstallationReadinessSummary;
  missingRequirements?: CompletenessMissingRequirement[];
}

export interface CompletenessMissingRequirement {
  sectionKey: string;
  sectionLabel: string;
  fieldKey: string;
  fieldLabel: string;
}

export interface SectionCompletenessItem {
  key: string;
  label: string;
  percentage: number;
  completedFields: number;
  totalFields: number;
  missingFields: CompletenessMissingRequirement[];
}

export interface InstallationReadinessSummary {
  status: 'NOT_READY' | 'READY_WITH_PENDING' | 'READY_COMPLETE';
  canTransition: boolean;
  title: string;
  message: string;
  /** Lo único que impide pasar a «Listo para instalación»; vacía equivale a `canTransition`. */
  blockingRequirements: CompletenessMissingRequirement[];
}

export interface TransitionWarning {
  title: string;
  message: string;
  missingRequirements: CompletenessMissingRequirement[];
}

export interface PipelineRecommendation {
  currentStatus: string;
  /** null si ya est? en el estado ?ptimo recomendado */
  suggestedStatus: string | null;
  recommendationReason: string | null;
  blockingRequirements: CompletenessMissingRequirement[];
  informationalRequirements: CompletenessMissingRequirement[];
}

export interface ExpedienteTimelineChange {
  id: string;
  fromStatus: string;
  toStatus: string;
  changedAt: string;
  reason: string | null;
  actor: {
    userId: string | null;
    name: string | null;
  };
}

export interface ExpedienteActivityItem {
  id: string;
  type: 'CREATED' | 'SECTION_UPDATED' | 'STATUS_CHANGED' | 'CONTACT_ATTEMPT';
  occurredAt: string;
  actor: {
    userId: string | null;
    name: string | null;
  };
  sectionLabel: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
}

export const EXPEDIENTE_TIMELINE_FILTERS = [
  'all',
  'contact',
  'asignaciones',
  'pipeline',
  'system',
] as const;

export type ExpedienteTimelineFilter = (typeof EXPEDIENTE_TIMELINE_FILTERS)[number];

export interface ExpedienteTimelineActor {
  userId: string | null;
  name: string | null;
  role: string | null;
}

export interface ExpedienteContactTimelineEvent {
  kind: 'contact';
  id: string;
  attemptedAt: string;
  channel: string;
  result: string;
  durationMinutes: number | null;
  notes: string | null;
  actor: ExpedienteTimelineActor;
}

export interface ExpedienteResponsibilityTimelineEvent {
  kind: 'responsibility';
  id: string;
  changedAt: string;
  previousResponsible: ExpedienteTimelineActor | null;
  newResponsible: ExpedienteTimelineActor;
  actor: ExpedienteTimelineActor;
  notes: string | null;
}

export interface ExpedienteAttributionTimelineEvent {
  kind: 'attribution';
  id: string;
  attributedAt: string;
  revokedAt: string | null;
  revokedReason: string | null;
  actorName: string;
  actorRole: string;
  acquisitionChannel: string;
  attributedBy: ExpedienteTimelineActor;
}

export interface ExpedientePipelineTimelineEvent {
  kind: 'pipeline';
  id: string;
  changedAt: string;
  fromStatus: string;
  toStatus: string;
  reason: string | null;
  actor: ExpedienteTimelineActor;
}

export interface ExpedienteSystemTimelineEvent {
  kind: 'system';
  id: string;
  occurredAt: string;
  type: 'CREATED' | 'SECTION_UPDATED';
  sectionLabel: string | null;
  /** Secciones de la línea agrupada, sin repetir, la más reciente primero. */
  sectionLabels?: string[];
  reason: string | null;
  actor: ExpedienteTimelineActor;
}

export interface ExpedienteAttributionRevokedTimelineEvent {
  kind: 'attribution_revoked';
  id: string;
  revokedAt: string;
  reason: string | null;
  actorName: string;
  acquisitionChannel: string;
  revokedBy: ExpedienteTimelineActor;
}

export interface ExpedienteConsentTimelineEvent {
  kind: 'consent';
  id: string;
  occurredAt: string;
  type: 'REGISTERED' | 'REVOKED';
  consentType: string;
  /** `null` cuando no se conoce el estado con el que se registró. */
  status: string | null;
  actor: ExpedienteTimelineActor;
}

export interface ExpedienteVisitTimelineEvent {
  kind: 'visit';
  id: string;
  occurredAt: string;
  type: 'SCHEDULED' | 'RESCHEDULED' | 'CANCELLED' | 'EXECUTED' | 'NOT_PERFORMED';
  scheduledStartAt: string | null;
  causeLabel: string | null;
  actor: ExpedienteTimelineActor;
}

export type ExpedienteTimelineEvent =
  | ExpedienteContactTimelineEvent
  | ExpedienteResponsibilityTimelineEvent
  | ExpedienteAttributionTimelineEvent
  | ExpedientePipelineTimelineEvent
  | ExpedienteSystemTimelineEvent
  | ExpedienteAttributionRevokedTimelineEvent
  | ExpedienteConsentTimelineEvent
  | ExpedienteVisitTimelineEvent;

export interface ExpedienteTimelineMetadata {
  createdBy: ExpedienteTimelineActor;
  lastEditedBy: ExpedienteTimelineActor;
  lastActivityAt: string | null;
}

export interface ExpedienteTimelinePageResponse {
  data: {
    events: ExpedienteTimelineEvent[];
    metadata: ExpedienteTimelineMetadata;
  };
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    truncated: boolean;
    hasMore: boolean;
  };
}

export interface ContactAttemptRecord {
  id: string;
  attemptedAt: string;
  channel: string;
  result: string;
  durationMinutes: number | null;
  notes: string | null;
  advisorId: string;
  actorName?: string | null;
}

export interface ConsentRecordItem {
  id: string;
  consentType: string;
  status: string;
  channel: string;
  obtainedAt: string;
  ipAddress?: string | null;
  legalTextVersion: string;
  evidenceRef: string | null;
}

export interface CoverageCheckRecord {
  id: string;
  checkedAt: string;
  latitude: number | null;
  longitude: number | null;
  addressUsed: string | null;
  result: string;
  technologyAvailable: string | null;
  distanceM: number | null;
  snapshotJson: Record<string, unknown>;
  checkedBy: string;
}

export interface ExpedienteOperationalMetadata {
  createdBy: {
    userId: string | null;
    name: string | null;
  };
  lastEditedBy: {
    userId: string | null;
    name: string | null;
  };
  lastActivityAt: string | null;
}

function buildDocumentSupportQuery(personType?: string | null): string {
  return personType ? `?personType=${encodeURIComponent(personType)}` : '';
}

export const crmApi = {
  listExpedientes: (
    filters?: {
      status?: ExpedienteStatus;
      view?: ExpedienteListView;
      municipality?: string;
      search?: string;
      assignedTo?: string;
      documentNumber?: string;
      includeCompleted?: boolean;
      page?: number;
      limit?: number;
      sortBy?: ExpedienteListSortField;
      sortOrder?: ExpedienteListSortOrder;
    },
    tenantSlug?: string,
    options?: Pick<RequestOptions, 'signal'>,
  ) => {
    const searchParams = new URLSearchParams();

    if (filters?.status) searchParams.set('status', filters.status);
    if (filters?.view) searchParams.set('view', filters.view);
    if (filters?.municipality) searchParams.set('municipality', filters.municipality);
    if (filters?.search) searchParams.set('search', filters.search);
    if (filters?.assignedTo) searchParams.set('assignedTo', filters.assignedTo);
    if (filters?.documentNumber) searchParams.set('documentNumber', filters.documentNumber);
    if (filters?.includeCompleted) searchParams.set('includeCompleted', 'true');
    if (filters?.page) searchParams.set('page', String(filters.page));
    if (filters?.limit) searchParams.set('limit', String(filters.limit));
    if (filters?.sortBy) searchParams.set('sortBy', filters.sortBy);
    if (filters?.sortOrder) searchParams.set('sortOrder', filters.sortOrder);

    const query = searchParams.toString();

    return request<ListResponse<ExpedienteRecord> & { total: number }>(
      `/crm/expedientes${query ? `?${query}` : ''}`,
      {
        returnFullResponse: true,
        ...(options?.signal ? { signal: options.signal } : {}),
      },
      tenantSlug,
    );
  },

  getExpediente: (id: string, tenantSlug?: string) =>
    request<{
      data: ExpedienteRecord;
      completeness: CompletenessResult;
      sectionCompleteness: SectionCompletenessItem[];
      installationReadiness: InstallationReadinessSummary;
      missingRequirements: CompletenessMissingRequirement[];
      pipelineRecommendation: PipelineRecommendation;
    }>(`/crm/expedientes/${id}`, { returnFullResponse: true }, tenantSlug),

  getExpedienteBootstrap: async (id: string, tenantSlug?: string) => {
    const response = await request<{ data: ExpedienteDetailBootstrap }>(
      `/crm/expedientes/${id}/bootstrap`,
      { returnFullResponse: true },
      tenantSlug,
    );

    return {
      ...response,
      data: {
        ...response.data,
        expediente: {
          ...response.data.expediente,
          additionalProductIds: response.data.expediente.additionalProductIds ?? [],
          additionalServiceIds: response.data.expediente.additionalServiceIds ?? [],
        },
      },
    };
  },

  createExpediente: (dto: CreateExpedienteDto, tenantSlug?: string) =>
    request<ExpedienteRecord>(
      '/crm/expedientes',
      { method: 'POST', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  updateExpedienteSection: (
    id: string,
    section: string,
    data: Record<string, unknown>,
    tenantSlug?: string,
  ) =>
    request<{ data: ExpedienteRecord }>(
      `/crm/expedientes/${id}/sections/${section}`,
      { method: 'PATCH', body: JSON.stringify({ data }) },
      tenantSlug,
    ),

  transitionExpedienteStatus: (id: string, dto: TransitionStatusDto, tenantSlug?: string) =>
    request<{
      data: ExpedienteRecord;
      completeness: CompletenessResult;
      sectionCompleteness: SectionCompletenessItem[];
      installationReadiness: InstallationReadinessSummary;
      missingRequirements: CompletenessMissingRequirement[];
      pipelineRecommendation: PipelineRecommendation;
      transitionWarning: TransitionWarning | null;
    }>(
      `/crm/expedientes/${id}/status`,
      { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  linkInstallationOperationalRefs: (
    id: string,
    dto: LinkExpedienteInstallationRefsDto,
    tenantSlug?: string,
  ) =>
    request<{ data: ExpedienteRecord }>(
      `/crm/expedientes/${id}/installation-operational-refs`,
      { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  reactivateExpediente: (id: string, tenantSlug?: string) =>
    request<{ data: ExpedienteRecord }>(
      `/crm/expedientes/${id}/reactivate`,
      { method: 'POST' },
      tenantSlug,
    ),

  retryExpedienteConversion: (
    id: string,
    tenantSlug?: string,
  ): Promise<{ retried: boolean; resolved: boolean; eventName: string | null }> =>
    request<{ retried: boolean; resolved: boolean; eventName: string | null }>(
      `/crm/expedientes/${id}/retry-conversion`,
      { method: 'POST' },
      tenantSlug,
    ),

  getExpedienteTimeline: (id: string, tenantSlug?: string) =>
    request<{
      data: {
        changes: ExpedienteTimelineChange[];
        activities: ExpedienteActivityItem[];
        metadata: ExpedienteOperationalMetadata;
      };
    }>(`/crm/expedientes/${id}/timeline`, { returnFullResponse: true }, tenantSlug),

  getExpedienteTimelinePage: (
    id: string,
    params?: {
      page?: number;
      limit?: number;
      filter?: ExpedienteTimelineFilter;
    },
    tenantSlug?: string,
  ) => {
    const searchParams = new URLSearchParams();
    if (params?.page) searchParams.set('page', String(params.page));
    if (params?.limit) searchParams.set('limit', String(params.limit));
    if (params?.filter) searchParams.set('filter', params.filter);
    const query = searchParams.toString();

    return request<ExpedienteTimelinePageResponse>(
      `/crm/expedientes/${id}/timeline${query ? `?${query}` : ''}`,
      { returnFullResponse: true },
      tenantSlug,
    );
  },

  getPipelineSummary: (tenantSlug?: string) =>
    request<{ data: Record<string, number>; total: number }>(
      '/crm/pipeline/summary',
      { returnFullResponse: true },
      tenantSlug,
    ),

  createContactAttempt: (id: string, dto: CreateContactAttemptDto, tenantSlug?: string) =>
    request<{ data: ContactAttemptRecord }>(
      `/crm/expedientes/${id}/contact-attempts`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  updateNextContact: (id: string, nextContactAt: string | null, tenantSlug?: string) =>
    request<{ data: { nextContactAt: string | null } }>(
      `/crm/expedientes/${id}/next-contact`,
      { method: 'PATCH', body: JSON.stringify({ nextContactAt }), returnFullResponse: true },
      tenantSlug,
    ),

  createConsent: (id: string, dto: CreateConsentDto, tenantSlug?: string) =>
    request<{ data: ConsentRecordItem }>(
      `/crm/expedientes/${id}/consents`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  listConsents: (id: string, tenantSlug?: string) =>
    request<{ data: ConsentRecordItem[] }>(
      `/crm/expedientes/${id}/consents`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  revokeConsent: (id: string, consentId: string, reason: string, tenantSlug?: string) =>
    request<{ data: ConsentRecordItem }>(
      `/crm/expedientes/${id}/consents/${consentId}/revoke`,
      { method: 'PATCH', body: JSON.stringify({ reason }), returnFullResponse: true },
      tenantSlug,
    ),

  createCoverageCheck: (id: string, dto: CreateCoverageCheckDto, tenantSlug?: string) =>
    request<{ data: CoverageCheckRecord }>(
      `/crm/expedientes/${id}/coverage-checks`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  listCoverageChecks: (id: string, tenantSlug?: string) =>
    request<{ data: CoverageCheckRecord[] }>(
      `/crm/expedientes/${id}/coverage-checks`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  createAttribution: (id: string, dto: CreateAttributionDto, tenantSlug?: string) =>
    request<{ data: SalesAttributionRecord }>(
      `/crm/expedientes/${id}/attribution`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  getAttribution: (id: string, tenantSlug?: string) =>
    request<{ data: SalesAttributionRecord | null }>(
      `/crm/expedientes/${id}/attribution`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  revokeAttribution: (id: string, reason: string, tenantSlug?: string) =>
    request<{ data: SalesAttributionRecord }>(
      `/crm/expedientes/${id}/attribution`,
      { method: 'DELETE', body: JSON.stringify({ reason }), returnFullResponse: true },
      tenantSlug,
    ),

  getAttributionHistory: (id: string, tenantSlug?: string) =>
    request<{ data: SalesAttributionRecord[] }>(
      `/crm/expedientes/${id}/attribution/history`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  getResponsibility: (id: string, tenantSlug?: string) =>
    request<{ data: ResponsibilitySnapshot }>(
      `/crm/expedientes/${id}/responsibility`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  updateResponsibility: (
    id: string,
    dto: { responsibleUserId: string; notes?: string },
    tenantSlug?: string,
  ) =>
    request<{ data: ResponsibilitySnapshot }>(
      `/crm/expedientes/${id}/responsibility`,
      { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  getResponsibilityHistory: (
    id: string,
    params?: { page?: number; limit?: number },
    tenantSlug?: string,
  ) => {
    const searchParams = new URLSearchParams();
    if (params?.page) searchParams.set('page', String(params.page));
    if (params?.limit) searchParams.set('limit', String(params.limit));
    const query = searchParams.toString();
    return request<{ data: OperationalHistoryItem[]; total: number }>(
      `/crm/expedientes/${id}/responsibility/history${query ? `?${query}` : ''}`,
      { returnFullResponse: true },
      tenantSlug,
    );
  },

  getDocumentSupports: (id: string, tenantSlug?: string, personType?: string | null) => {
    const query = buildDocumentSupportQuery(personType);
    return request<{ data: ExpedienteDocumentSupportResponse }>(
      `/crm/expedientes/${id}/document-supports${query}`,
      { returnFullResponse: true },
      tenantSlug,
    );
  },

  /** Contratos firmados del suscriptor para la pestaña Documentos (bloque G; CA-9). */
  getSignedContracts: (subscriberId: string) =>
    request<{ data: { items: SignedContractDocument[] } }>(
      `/crm/subscribers/${encodeURIComponent(subscriberId)}/signed-contracts`,
      { returnFullResponse: true },
    ),

  /** PDF del contrato firmado; la API verifica la huella y exige el permiso del documento. */
  signedContractPdf: (contractId: string) =>
    request<Blob>(`/crm/contracts/${encodeURIComponent(contractId)}/signed-document`, {
      responseType: 'blob',
    }),

  uploadDocumentSupport: (
    id: string,
    documentKey: string,
    file: File,
    tenantSlug?: string,
    personType?: string | null,
  ) => {
    const body = new FormData();
    body.append('file', file);
    const query = buildDocumentSupportQuery(personType);

    return request<{ data: ExpedienteDocumentSupportResponse }>(
      `/crm/expedientes/${id}/document-supports/${documentKey}/upload${query}`,
      { method: 'POST', body, returnFullResponse: true },
      tenantSlug,
    );
  },

  updateDocumentSupportStatus: (
    id: string,
    documentKey: string,
    versionId: string,
    dto: { status: DocumentReviewStatus; note?: string | null },
    tenantSlug?: string,
    personType?: string | null,
  ) => {
    const query = buildDocumentSupportQuery(personType);

    return request<{ data: ExpedienteDocumentSupportResponse }>(
      `/crm/expedientes/${id}/document-supports/${documentKey}/${versionId}/status${query}`,
      { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    );
  },

  deleteDocumentSupport: (
    id: string,
    documentKey: string,
    versionId: string,
    tenantSlug?: string,
    personType?: string | null,
  ) => {
    const query = buildDocumentSupportQuery(personType);

    return request<{ data: ExpedienteDocumentSupportResponse }>(
      `/crm/expedientes/${id}/document-supports/${documentKey}/${versionId}${query}`,
      { method: 'DELETE', returnFullResponse: true },
      tenantSlug,
    );
  },
};

/** `?page=&limit=` solo con los valores presentes. */
function pageQuery(params?: { page?: number; limit?: number }): string {
  const search = new URLSearchParams();
  if (params?.page !== undefined) search.set('page', String(params.page));
  if (params?.limit !== undefined) search.set('limit', String(params.limit));
  const query = search.toString();
  return query ? `?${query}` : '';
}

/** Tiempo de espera de la subida de un lote: hasta 200 MB en total (ADR-110 D1). */
const MIGRATION_UPLOAD_TIMEOUT_MS = 10 * 60_000;

/** Importación por lotes desde UISP (ADR-110; claves migration.* por sección, ADR-120 ola 2). */
export const migrationApi = {
  createBatch: (files: File[], tenantSlug?: string) => {
    const body = new FormData();
    for (const file of files) body.append('files', file);
    return request<MigrationBatchSummary>(
      '/migration/batches',
      { method: 'POST', body, signal: AbortSignal.timeout(MIGRATION_UPLOAD_TIMEOUT_MS) },
      tenantSlug,
    );
  },

  listBatches: (
    params?: { page?: number; limit?: number; purgeWithinDays?: number },
    tenantSlug?: string,
  ) => {
    const search = new URLSearchParams(pageQuery(params));
    if (params?.purgeWithinDays !== undefined) {
      search.set('purgeWithinDays', String(params.purgeWithinDays));
    }
    const query = search.toString();
    return request<ListResponse<MigrationBatchSummary>>(
      `/migration/batches${query ? `?${query}` : ''}`,
      { returnFullResponse: true },
      tenantSlug,
    );
  },

  /** Borra ya los archivos de un lote promovido o conciliado (spec §3.4). */
  purgeFiles: (batchId: string, tenantSlug?: string) =>
    request<MigrationBatchSummary>(
      `/migration/batches/${encodeURIComponent(batchId)}/purge-files`,
      { method: 'POST' },
      tenantSlug,
    ),

  postponePurge: (batchId: string, payload: MigrationPurgePostpone, tenantSlug?: string) =>
    request<MigrationBatchSummary>(
      `/migration/batches/${encodeURIComponent(batchId)}/postpone-purge`,
      { method: 'POST', body: JSON.stringify(payload) },
      tenantSlug,
    ),

  getBatch: (batchId: string, tenantSlug?: string) =>
    request<MigrationBatchReport>(
      `/migration/batches/${encodeURIComponent(batchId)}`,
      undefined,
      tenantSlug,
    ),

  pendingMappings: (batchId: string, tenantSlug?: string) =>
    request<MigrationPendingValue[]>(
      `/migration/batches/${encodeURIComponent(batchId)}/pending-mappings`,
      undefined,
      tenantSlug,
    ),

  promote: (batchId: string, tenantSlug?: string) =>
    request<MigrationPromoteAccepted>(
      `/migration/batches/${encodeURIComponent(batchId)}/promote`,
      { method: 'POST' },
      tenantSlug,
    ),

  reconcile: (batchId: string, tenantSlug?: string) =>
    request<MigrationReconciliationReport>(
      `/migration/batches/${encodeURIComponent(batchId)}/reconcile`,
      { method: 'POST' },
      tenantSlug,
    ),

  revert: (batchId: string, tenantSlug?: string) =>
    request<MigrationRevertResult>(
      `/migration/batches/${encodeURIComponent(batchId)}/revert`,
      { method: 'POST' },
      tenantSlug,
    ),

  /** Elimina un lote simulado o revertido (ADR-110 v1.4 D16). */
  removeBatch: (batchId: string, tenantSlug?: string) =>
    request<void>(
      `/migration/batches/${encodeURIComponent(batchId)}`,
      { method: 'DELETE' },
      tenantSlug,
    ),

  listMappings: (kind?: MigrationMappingKind, tenantSlug?: string) =>
    request<MigrationMapping[]>(
      `/migration/mappings${kind ? `?kind=${encodeURIComponent(kind)}` : ''}`,
      undefined,
      tenantSlug,
    ),

  createMapping: (payload: MigrationMappingCreate, tenantSlug?: string) =>
    request<MigrationMapping>(
      '/migration/mappings',
      { method: 'POST', body: JSON.stringify(payload) },
      tenantSlug,
    ),

  updateMapping: (mappingId: string, payload: MigrationMappingUpdate, tenantSlug?: string) =>
    request<MigrationMapping>(
      `/migration/mappings/${encodeURIComponent(mappingId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      tenantSlug,
    ),

  removeMapping: (mappingId: string, tenantSlug?: string) =>
    request<void>(
      `/migration/mappings/${encodeURIComponent(mappingId)}`,
      { method: 'DELETE' },
      tenantSlug,
    ),

  /** Conexión con UISP (spec usuarios §2.1): nunca devuelve la clave; `null` si no hay. */
  getUispConnection: (tenantSlug?: string) =>
    request<MigrationSourceConnection | null>('/migration/uisp-connection', undefined, tenantSlug),

  /** Guarda o reemplaza la conexión; la API prueba UISP antes de guardar. */
  saveUispConnection: (payload: MigrationSourceConnectionUpsert, tenantSlug?: string) =>
    request<MigrationSourceConnection>(
      '/migration/uisp-connection',
      { method: 'PUT', body: JSON.stringify(payload) },
      tenantSlug,
    ),

  testUispConnection: (tenantSlug?: string) =>
    request<MigrationSourceConnection>(
      '/migration/uisp-connection/test',
      { method: 'POST' },
      tenantSlug,
    ),

  removeUispConnection: (tenantSlug?: string) =>
    request<void>('/migration/uisp-connection', { method: 'DELETE' }, tenantSlug),

  /** Encola la lectura de `users/admins`; el resultado se ve en `meta.lastFetchedAt`. */
  fetchUispUsers: (tenantSlug?: string) =>
    request<MigrationUispUsersFetchAccepted>(
      '/migration/uisp-users/fetch',
      { method: 'POST' },
      tenantSlug,
    ),

  listUispUsers: (tenantSlug?: string) =>
    request<{ data: MigrationUispUser[]; meta: MigrationUispUsersListMeta }>(
      '/migration/uisp-users',
      { returnFullResponse: true },
      tenantSlug,
    ),

  resolveUispUsers: (payload: MigrationUispUsersResolve, tenantSlug?: string) =>
    request<MigrationUispUsersResolveResult>(
      '/migration/uisp-users/resolve',
      { method: 'POST', body: JSON.stringify(payload), returnFullResponse: true },
      tenantSlug,
    ),

  reopenUispUsers: (ids: string[], tenantSlug?: string) =>
    request<MigrationUispUsersReopenResult>(
      '/migration/uisp-users/reopen',
      { method: 'POST', body: JSON.stringify({ ids }) },
      tenantSlug,
    ),

  inviteUispUsers: (ids: string[], tenantSlug?: string) =>
    request<MigrationUispUsersInviteResult>(
      '/migration/uisp-users/invite',
      { method: 'POST', body: JSON.stringify({ ids }) },
      tenantSlug,
    ),

  /** Importa nombres del personal eliminado de UISP; la respuesta trae solo conteos. */
  importUispUserNames: (payload: MigrationUispUsersNames, tenantSlug?: string) =>
    request<MigrationUispUsersNamesResult>(
      '/migration/uisp-users/names',
      { method: 'POST', body: JSON.stringify(payload) },
      tenantSlug,
    ),

  refreshAuthors: (batchId: string, tenantSlug?: string) =>
    request<MigrationAuthorsRefreshResult>(
      `/migration/batches/${encodeURIComponent(batchId)}/refresh-authors`,
      { method: 'POST' },
      tenantSlug,
    ),
};

/** Resultado de «Enviar invitación» (spec usuarios §2.4), del contrato compartido. */
export type { MigrationUispUsersInviteResult, MigrationUispUsersReopenResult };

/** Soportes documentales del suscriptor traídos por la importación (ADR-110 D13). */
export const subscriberDocumentsApi = {
  list: (subscriberId: string, tenantSlug?: string) =>
    request<{ items: SubscriberDocument[] }>(
      `/crm/subscribers/${encodeURIComponent(subscriberId)}/documents`,
      undefined,
      tenantSlug,
    ),

  /** Archivo del soporte; la API exige crm.subscribers.document.read y audita la descarga. */
  download: (subscriberId: string, documentId: string, tenantSlug?: string) =>
    request<Blob>(
      `/crm/subscribers/${encodeURIComponent(subscriberId)}/documents/${encodeURIComponent(documentId)}/download`,
      { responseType: 'blob' },
      tenantSlug,
    ),
};

/** Catálogo y asignación de etiquetas manuales del suscriptor (ADR-110 D8). */
export const subscriberTagsApi = {
  list: (tenantSlug?: string) =>
    request<SubscriberTag[]>('/crm/subscriber-tags', undefined, tenantSlug),

  create: (payload: CreateSubscriberTag, tenantSlug?: string) =>
    request<SubscriberTag>(
      '/crm/subscriber-tags',
      { method: 'POST', body: JSON.stringify(payload) },
      tenantSlug,
    ),

  update: (tagId: string, payload: UpdateSubscriberTag, tenantSlug?: string) =>
    request<SubscriberTag>(
      `/crm/subscriber-tags/${encodeURIComponent(tagId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      tenantSlug,
    ),

  remove: (tagId: string, tenantSlug?: string) =>
    request<void>(
      `/crm/subscriber-tags/${encodeURIComponent(tagId)}`,
      { method: 'DELETE' },
      tenantSlug,
    ),

  assign: (subscriberId: string, tagId: string, tenantSlug?: string) =>
    request<SubscriberTagChip[]>(
      `/crm/subscribers/${encodeURIComponent(subscriberId)}/tags/${encodeURIComponent(tagId)}`,
      { method: 'PUT' },
      tenantSlug,
    ),

  unassign: (subscriberId: string, tagId: string, tenantSlug?: string) =>
    request<SubscriberTagChip[]>(
      `/crm/subscribers/${encodeURIComponent(subscriberId)}/tags/${encodeURIComponent(tagId)}`,
      { method: 'DELETE' },
      tenantSlug,
    ),
};

/** Respuesta de `POST /crm/subscribers/search`; `total` y `meta` solo vienen con búsqueda libre. */
export interface SubscribersSearchResponse {
  data: Array<SubscriberListItem | SubscriberLookupItem>;
  total?: number;
  meta?: Partial<ListMeta>;
  identifierMatches?: SubscriberLookupItem[];
}

export const subscribersApi = {
  create: (payload: CreateSubscriberPayload, tenantSlug?: string) =>
    request<SubscriberRecord>(
      '/crm/subscribers',
      {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(payload),
      },
      tenantSlug,
    ),

  list: async (
    params?: ListSubscribersParams,
    tenantSlug?: string,
    options?: Pick<RequestOptions, 'signal'>,
  ): Promise<ListSubscribersResponse> => {
    const searchParams = new URLSearchParams();
    const search = params?.search;
    const searchPayload: SearchSubscribersInput | undefined = search ? { search } : undefined;

    if (params?.status) searchParams.set('status', params.status);
    if (params?.personType) searchParams.set('personType', params.personType);
    if (params?.customerSegment) searchParams.set('customerSegment', params.customerSegment);
    if (params?.stratum !== undefined) searchParams.set('stratum', String(params.stratum));
    if (params?.contactPending !== undefined) {
      searchParams.set('contactPending', String(params.contactPending));
    }
    if (params?.fiscalIncomplete !== undefined) {
      searchParams.set('fiscalIncomplete', String(params.fiscalIncomplete));
    }
    if (params?.pendingActivation !== undefined) {
      searchParams.set('pendingActivation', String(params.pendingActivation));
    }
    if (params?.withoutLiveServices !== undefined) {
      searchParams.set('withoutLiveServices', String(params.withoutLiveServices));
    }
    if (params?.tagId) searchParams.set('tagId', params.tagId);
    if (params?.page) searchParams.set('page', String(params.page));
    if (params?.limit) searchParams.set('limit', String(params.limit));
    if (params?.sortBy) searchParams.set('sortBy', params.sortBy);
    if (params?.sortDir) searchParams.set('sortDir', params.sortDir);

    const query = searchParams.toString();
    const hasSearch = Boolean(searchPayload);
    const endpoint = hasSearch ? '/crm/subscribers/search' : '/crm/subscribers';

    const response = await request<{
      data: SubscriberListItem[];
      total?: number;
      meta?: Partial<ListMeta>;
      identifierMatches?: SubscriberLookupItem[];
    }>(
      `${endpoint}${query ? `?${query}` : ''}`,
      {
        ...(searchPayload ? { method: 'POST', body: JSON.stringify(searchPayload) } : {}),
        returnFullResponse: true,
        ...(options?.signal ? { signal: options.signal } : {}),
      },
      tenantSlug,
    );

    const meta = normalizeListMeta(response.meta, {
      dataLength: response.data.length,
      ...(params?.limit !== undefined ? { limit: params.limit } : {}),
    });
    const total = response.total ?? meta.total;

    return {
      data: response.data,
      meta: {
        ...meta,
        total,
      },
      total,
      ...(response.identifierMatches ? { identifierMatches: response.identifierMatches } : {}),
    };
  },

  /**
   * Con `search` responde filas del listado, que ya no se comparan por documento, teléfono ni
   * correo; si el actor tiene `crm.subscribers.lookup` y el término tiene forma de identificador,
   * esas coincidencias llegan aparte en `identifierMatches` (hasta 5). Con criterios exactos
   * (documento, NIT, correo o teléfono) `data` trae solo `SubscriberLookupItem`: id y nombre visible.
   * Errores propios: 429 `SUBSCRIBER_LOOKUP_RATE_LIMITED` (`retryAfterSeconds`) y 503
   * `RATE_LIMIT_STORE_UNAVAILABLE` o `PRIVACY_AUDIT_UNAVAILABLE`.
   */
  search: (params: SearchSubscribersInput, tenantSlug?: string) =>
    request<SubscribersSearchResponse>(
      '/crm/subscribers/search',
      {
        method: 'POST',
        body: JSON.stringify(params),
        returnFullResponse: true,
      },
      tenantSlug,
    ),

  /**
   * La API responde los conteos sin el envoltorio `{ data }`. Leer `data` dejaba los conteos
   * vacíos y el listado en «Cargando conteos de las colas…» para siempre: se lee la respuesta
   * completa y se acepta también la forma envuelta.
   */
  queueCounts: async (tenantSlug?: string): Promise<SubscriberQueueCounts> => {
    const body = await request<SubscriberQueueCounts | { data: SubscriberQueueCounts }>(
      '/crm/subscribers/queue-counts',
      { returnFullResponse: true },
      tenantSlug,
    );
    return 'data' in body ? body.data : body;
  },

  getById: (id: string, tenantSlug?: string) =>
    request<SubscriberRecord>(`/crm/subscribers/${id}`, undefined, tenantSlug),

  /** Historial de ciclo de vida del titular y sus servicios, más reciente primero. */
  lifecycleChanges: (id: string, params?: { page?: number; limit?: number }, tenantSlug?: string) =>
    request<LifecycleHistoryResponse>(
      `/crm/subscribers/${encodeURIComponent(id)}/lifecycle-changes${pageQuery(params)}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  /** Notas manuales del suscriptor (D3): solo se listan y se crean. */
  listNotes: (id: string, params?: { page?: number; limit?: number }, tenantSlug?: string) =>
    request<SubscriberNoteListResponse>(
      `/crm/subscribers/${encodeURIComponent(id)}/notes${pageQuery(params)}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  createNote: (id: string, payload: CreateSubscriberNote, tenantSlug?: string) =>
    request<SubscriberNote>(
      `/crm/subscribers/${encodeURIComponent(id)}/notes`,
      { method: 'POST', body: JSON.stringify(payload) },
      tenantSlug,
    ),

  update: (id: string, payload: UpdateSubscriberPayload, tenantSlug?: string) =>
    request<SubscriberRecord>(
      `/crm/subscribers/${id}`,
      {
        method: 'PATCH',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(payload),
      },
      tenantSlug,
    ),

  updateSection: (
    id: string,
    section: string,
    payload: Record<string, unknown>,
    tenantSlug?: string,
  ) =>
    request<SubscriberRecord>(
      `/crm/subscribers/${id}/section/${section}`,
      {
        method: 'PATCH',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(payload),
      },
      tenantSlug,
    ),

  remove: (id: string, tenantSlug?: string) =>
    request<{ id: string; deleted: true }>(
      `/crm/subscribers/${id}`,
      { method: 'DELETE' },
      tenantSlug,
    ),

  transitionStatus: (id: string, payload: TransitionStatusPayload, tenantSlug?: string) =>
    request<SubscriberRecord>(
      `/crm/subscribers/${id}/status`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      tenantSlug,
    ),

  previewServices: (id: string, payload: LifecyclePreviewRequest, tenantSlug?: string) =>
    request<LifecyclePreviewResponse>(
      `/crm/subscribers/${id}/services/preview`,
      { method: 'POST', body: JSON.stringify(payload) },
      tenantSlug,
    ),

  suspendServices: (id: string, payload: LifecycleSuspendCommand, tenantSlug?: string) =>
    request<unknown>(
      `/crm/subscribers/${id}/services/suspend`,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(payload),
      },
      tenantSlug,
    ),

  reactivateServices: (id: string, payload: LifecycleReactivateCommand, tenantSlug?: string) =>
    request<unknown>(
      `/crm/subscribers/${id}/services/reactivate`,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(payload),
      },
      tenantSlug,
    ),

  terminateServices: (id: string, payload: LifecycleTerminateCommand, tenantSlug?: string) =>
    request<unknown>(
      `/crm/subscribers/${id}/services/terminate`,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(payload),
      },
      tenantSlug,
    ),

  get360: (id: string, tenantSlug?: string) =>
    request<Subscriber360Response>(`/crm/subscribers/${id}/360`, undefined, tenantSlug),
};

// ?? API: perfil tributario por suscriptor ?????????????????????????????????????
export const subscriberTaxApi = {
  /**
   * Obtiene el perfil tributario del suscriptor.
   * Si no existe, el backend lo crea y sugiere IVA por estrato autom?ticamente.
   * Usado por Suscriptor 360 y el flujo de configuraci?n de facturaci?n.
   */
  getProfile: (subscriberId: string, tenantSlug?: string) =>
    request<SubscriberTaxProfileSnapshot>(
      `/crm/subscribers/${subscriberId}/tax-profile`,
      undefined,
      tenantSlug,
    ),

  /** Da por revisado el perfil cuando no aplican otros tributos (409 si quedan sugeridos). */
  confirmProfile: (subscriberId: string, tenantSlug?: string) =>
    request<SubscriberTaxProfileSnapshot>(
      `/crm/subscribers/${subscriberId}/tax-profile/confirm`,
      { method: 'POST' },
      tenantSlug,
    ),

  /**
   * Guarda (upsert) la lista completa de asignaciones tributarias.
   * El ?rea de facturaci?n usa este endpoint para confirmar o ajustar el checklist.
   */
  saveAssignments: (
    subscriberId: string,
    payload: SaveTaxAssignmentsPayload,
    tenantSlug?: string,
  ) =>
    request<SubscriberTaxProfileSnapshot>(
      `/crm/subscribers/${subscriberId}/tax-profile/assignments`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
      tenantSlug,
    ),

  /**
   * Actualiza una asignaci?n tributaria individual.
   * Permite confirmar o ajustar manualmente un tributo espec?fico.
   */
  updateAssignment: (
    subscriberId: string,
    assignmentId: string,
    payload: Partial<UpsertTaxAssignmentPayload>,
    tenantSlug?: string,
  ) =>
    request<SubscriberTaxProfileSnapshot>(
      `/crm/subscribers/${subscriberId}/tax-profile/assignments/${assignmentId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
      tenantSlug,
    ),

  /**
   * Recalcula la sugerencia de IVA del suscriptor seg?n el estrato actual.
   * Solo actualiza asignaciones en estado SUGGESTED; no sobreescribe confirmadas.
   */
  suggestVat: (subscriberId: string, tenantSlug?: string) =>
    request<SubscriberTaxProfileSnapshot>(
      `/crm/subscribers/${subscriberId}/tax-profile/suggest-vat`,
      { method: 'POST' },
      tenantSlug,
    ),
};

// ?? API: contratos / servicios contratados ????????????????????????????????????

export const contractsApi = {
  /** Lista todos los contratos de un subscriber, ordenados por createdAt DESC. */
  listBySubscriber: (
    subscriberId: string,
    params?: { page?: number; limit?: number },
    tenantSlug?: string,
  ) => {
    const searchParams = new URLSearchParams();
    if (params?.page != null) searchParams.set('page', String(params.page));
    if (params?.limit != null) searchParams.set('limit', String(params.limit));
    const query = searchParams.toString();
    return request<ListResponse<Contract>>(
      `/crm/subscribers/${subscriberId}/contracts${query ? `?${query}` : ''}`,
      { returnFullResponse: true },
      tenantSlug,
    );
  },

  /** Tarifa mensual del plan para el alta, bajo el permiso del alta (sin `commercial.prices.read`). */
  getPlanPrice: (subscriberId: string, planId: string, tenantSlug?: string) =>
    request<{ planId: string; customerSegment: CustomerSegment; monthlyPrice: number }>(
      `/crm/subscribers/${subscriberId}/contracts/plan-price?${new URLSearchParams({ planId }).toString()}`,
      undefined,
      tenantSlug,
    ),

  /** Tarifa del plan para el cambio de plan del contrato; el segmento lo fija el servidor, bajo el permiso del cambio de plan. */
  getPlanPriceForChange: (contractId: string, planId: string, tenantSlug?: string) =>
    request<{ planId: string; customerSegment: CustomerSegment; monthlyPrice: number }>(
      `/crm/contracts/${contractId}/plan-price?${new URLSearchParams({ planId }).toString()}`,
      undefined,
      tenantSlug,
    ),

  /** Crea un contrato directo para un subscriber. */
  createForSubscriber: (
    subscriberId: string,
    payload: CreateContractPayload,
    tenantSlug?: string,
  ) =>
    request<Contract>(
      `/crm/subscribers/${subscriberId}/contracts`,
      { method: 'POST', body: JSON.stringify(payload) },
      tenantSlug,
    ),

  /**
   * Crea un contrato DRAFT pre-poblado desde el expediente del subscriber.
   * Requiere que el expediente tenga interestedPlanId.
   */
  createFromExpediente: (
    subscriberId: string,
    payload: CreateContractFromExpedientePayload,
    tenantSlug?: string,
  ) =>
    request<Contract>(
      `/crm/subscribers/${subscriberId}/contracts/from-expediente`,
      { method: 'POST', body: JSON.stringify(payload) },
      tenantSlug,
    ),

  /** Lista todos los contratos (con filtros opcionales ?status=&planId=&page=&limit=). */
  findAll: (
    params?: { status?: ContractStatus; planId?: string; page?: number; limit?: number },
    tenantSlug?: string,
  ) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.planId) qs.set('planId', params.planId);
    if (params?.page != null) qs.set('page', String(params.page));
    if (params?.limit != null) qs.set('limit', String(params.limit));
    const query = qs.toString();
    return request<ListResponse<Contract>>(
      `/crm/contracts${query ? `?${query}` : ''}`,
      { returnFullResponse: true },
      tenantSlug,
    );
  },

  /** Obtiene un contrato por ID. */
  getById: (id: string, tenantSlug?: string) =>
    request<Contract>(`/crm/contracts/${id}`, undefined, tenantSlug),

  /** Aplica el cambio comercial sobre la versión revisada del contrato. */
  changePlan: (id: string, input: ContractPlanChangeInput, tenantSlug?: string) =>
    request<Contract>(
      `/crm/contracts/${id}/plan-change`,
      { method: 'POST', body: JSON.stringify(input) },
      tenantSlug,
    ),

  /** Actualiza campos editables de un contrato (no incluye status). */
  update: (id: string, payload: ContractUpdateInput, tenantSlug?: string) =>
    request<Contract>(
      `/crm/contracts/${id}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      tenantSlug,
    ),

  /** Actualiza y recalcula los datos fiscales del punto de servicio activo. */
  updateServicePoint: (id: string, payload: ContractServicePointUpdateInput, tenantSlug?: string) =>
    request<Contract>(
      `/crm/contracts/${id}/service-point`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      tenantSlug,
    ),

  /** Asocia o reemplaza el soporte de estrato del contrato. */
  uploadStratumEvidence: (id: string, file: File, tenantSlug?: string) => {
    const formData = new FormData();
    formData.append('file', file);
    return request<Contract>(
      `/crm/contracts/${encodeURIComponent(id)}/stratum-evidence`,
      { method: 'POST', body: formData },
      tenantSlug,
    );
  },

  /** URL firmada (vigencia máxima de cinco minutos) para ver el soporte de estrato del contrato. */
  stratumEvidenceSignedUrl: (id: string, tenantSlug?: string) =>
    request<{ signedUrl: string; expiresAt: string }>(
      `/crm/contracts/${encodeURIComponent(id)}/stratum-evidence/signed-url`,
      {},
      tenantSlug,
    ),

  /** Quita el soporte de estrato del contrato. */
  deleteStratumEvidence: (id: string, tenantSlug?: string) =>
    request<Contract>(
      `/crm/contracts/${encodeURIComponent(id)}/stratum-evidence`,
      { method: 'DELETE' },
      tenantSlug,
    ),

  /** Elimina (soft-delete) un contrato en estado DRAFT. */
  remove: (id: string, tenantSlug?: string) =>
    request<void>(`/crm/contracts/${id}`, { method: 'DELETE' }, tenantSlug),

  /** Transiciona DRAFT ? ACTIVE con el ciclo elegido por el operador. */
  activate: (id: string, payload: ActivateContractInput, tenantSlug?: string) =>
    request<Contract>(
      `/crm/contracts/${id}/activate`,
      { method: 'POST', body: JSON.stringify(payload) },
      tenantSlug,
    ),

  /** Transiciona ACTIVE ? SUSPENDED. */
  suspend: (id: string, payload: LifecycleSuspendCommand, tenantSlug?: string) =>
    request<Contract>(
      `/crm/contracts/${id}/suspend`,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(payload),
      },
      tenantSlug,
    ),

  /** Transiciona SUSPENDED ? ACTIVE. */
  reactivate: (id: string, payload: LifecycleReactivateCommand, tenantSlug?: string) =>
    request<Contract>(
      `/crm/contracts/${id}/reactivate`,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(payload),
      },
      tenantSlug,
    ),

  /** Transiciona ACTIVE|SUSPENDED ? TERMINATED. */
  terminate: (id: string, payload: LifecycleTerminateCommand, tenantSlug?: string) =>
    request<Contract>(
      `/crm/contracts/${id}/terminate`,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(payload),
      },
      tenantSlug,
    ),

  /** Transiciona TERMINATED|SUSPENDED ? ARCHIVED. */
  archive: (id: string, tenantSlug?: string) =>
    request<Contract>(`/crm/contracts/${id}/archive`, { method: 'POST' }, tenantSlug),
};

/** La firma espera al worker que incrusta la firma en el PDF; el resto usa el timeout general. */
const CONTRACT_SIGNATURE_TIMEOUT_MS = 60_000;

/**
 * Firma del contrato en la consola de OT (cierre de venta, bloque C; ADR-109).
 * Contrato congelado en `@iwana/shared` (contract-signature.ts). El PDF solo se lee
 * antes de firmar: después el API responde 403 CONTRACT_DOCUMENT_SIGNED (CA-12).
 */
export const contractSigningApi = {
  /** Contrato y titular de la OT (técnico asignado o supervisor); null si no hay uno único. */
  getExecutionOrderContract: (executionOrderId: string, tenantSlug?: string) =>
    request<ExecutionOrderContract | null>(
      `/crm/execution-orders/${encodeURIComponent(executionOrderId)}/contract`,
      { cache: 'no-store' },
      tenantSlug,
    ),

  /** Pide la generación (202): PENDING encolado, READY existente o FAILED con motivo. */
  requestGeneration: (contractId: string, executionOrderId: string, tenantSlug?: string) =>
    request<ContractDocumentGeneration>(
      `/crm/contracts/${encodeURIComponent(contractId)}/document-generations`,
      { method: 'POST', body: JSON.stringify({ executionOrderId }) },
      tenantSlug,
    ),

  /** Última generación para la OT; null si aún no se pidió. */
  getLatestGeneration: (contractId: string, executionOrderId: string, tenantSlug?: string) =>
    request<ContractDocumentGeneration | null>(
      `/crm/contracts/${encodeURIComponent(contractId)}/document-generations/latest?executionOrderId=${encodeURIComponent(executionOrderId)}`,
      undefined,
      tenantSlug,
    ),

  /** PDF sin firmar para leerlo con el cliente; nunca se ofrece como descarga. */
  getDocument: (
    contractId: string,
    generationId: string,
    executionOrderId: string,
    tenantSlug?: string,
  ) =>
    request<Blob>(
      `/crm/contracts/${encodeURIComponent(contractId)}/document-generations/${encodeURIComponent(generationId)}/document?executionOrderId=${encodeURIComponent(executionOrderId)}`,
      { responseType: 'blob', cache: 'no-store' },
      tenantSlug,
    ),

  /** Firma idempotente: un reintento con la misma clave devuelve `replayed: true`. */
  sign: (contractId: string, payload: ContractSignatureRequest, tenantSlug?: string) =>
    request<ContractSignatureResponse>(
      `/crm/contracts/${encodeURIComponent(contractId)}/signature`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(CONTRACT_SIGNATURE_TIMEOUT_MS),
      },
      tenantSlug,
    ),
};

/** Lecturas de catálogo y agenda de corte por servicio. */
export const billingCyclesApi = {
  list: (tenantSlug?: string) =>
    request<BillingCycleOption[]>('/crm/billing-cycles', { returnFullResponse: true }, tenantSlug),

  cutoffAgenda: (params: { date?: string; page?: number; limit?: number }, tenantSlug?: string) => {
    const searchParams = new URLSearchParams();
    if (params.date) searchParams.set('date', params.date);
    if (params.page != null) searchParams.set('page', String(params.page));
    if (params.limit != null) searchParams.set('limit', String(params.limit));
    const query = searchParams.toString();
    return request<CutoffAgendaResponse>(
      `/crm/billing-cycles/cutoff-agenda${query ? `?${query}` : ''}`,
      { returnFullResponse: true },
      tenantSlug,
    );
  },
};

export type BillingDocumentsQuery = {
  page?: number;
  limit?: number;
  status?: BillingDocumentResponse['status'];
  paymentState?: BillingPeriodPaymentState;
  cycleDay?: number;
  subscriberId?: string;
  from?: string;
  to?: string;
};

function billingListQuery(query: Readonly<Record<string, string | number | undefined>>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) search.set(key, String(value));
  }
  const suffix = search.toString();
  return suffix ? `?${suffix}` : '';
}

function billingMutation<T>(
  path: string,
  method: 'POST' | 'PUT',
  payload: object,
  idempotencyKey: string,
) {
  return request<T>(path, {
    method,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(payload),
  });
}

/** Cartera, documentos, pagos y política de facturación. */
export const billingApi = {
  documents: (query: BillingDocumentsQuery) =>
    request<ListResponse<BillingDocumentResponse>>(`/billing/documents${billingListQuery(query)}`, {
      returnFullResponse: true,
    }),
  /** Facturas agrupadas por cliente, paginadas por cliente (vista «Por cliente»). */
  documentsBySubscriber: (query: Omit<BillingDocumentsQuery, 'subscriberId'>) =>
    request<ListResponse<BillingSubscriberDocumentsSummary>>(
      `/billing/documents/by-subscriber${billingListQuery(query)}`,
      { returnFullResponse: true },
    ),
  document: (id: string) =>
    request<BillingDocumentResponse>(`/billing/documents/${encodeURIComponent(id)}`),
  documentPdf: (id: string) =>
    request<Blob>(`/billing/documents/${encodeURIComponent(id)}/pdf`, { responseType: 'blob' }),
  generate: (input: GenerateDocumentsCommand, key: string) =>
    billingMutation<BillingGenerationSummary>('/billing/documents/generate', 'POST', input, key),
  /** Primer cobro de un contrato activo sin periodos (spec 2026-11-11 R3). Idempotente. */
  generateFirstCharge: (input: GenerateFirstChargeCommand, key: string) =>
    billingMutation<BillingFirstChargeResult>(
      '/billing/documents/generate-first-charge',
      'POST',
      input,
      key,
    ),
  issue: (input: IssueDocumentsCommand, key: string) =>
    billingMutation<BillingDocumentResponse[]>('/billing/documents/issue', 'POST', input, key),
  voidDocument: (id: string, input: VoidDocumentCommand, key: string) =>
    billingMutation<BillingDocumentResponse>(
      `/billing/documents/${encodeURIComponent(id)}/void`,
      'POST',
      input,
      key,
    ),
  /** Otorga una cortesía por línea o por valor (spec MOD14 2026-11-12 D4). Idempotente. */
  grantCourtesy: (documentId: string, input: GrantCourtesyCommand, key: string) =>
    billingMutation<BillingCourtesyResponse>(
      `/billing/documents/${encodeURIComponent(documentId)}/courtesies`,
      'POST',
      input,
      key,
    ),
  /** Anula una cortesía con motivo (R5): el saldo vuelve al documento. */
  voidCourtesy: (courtesyId: string, input: VoidCourtesyCommand, key: string) =>
    billingMutation<BillingCourtesyResponse>(
      `/billing/courtesies/${encodeURIComponent(courtesyId)}/void`,
      'POST',
      input,
      key,
    ),
  payments: (query: {
    page?: number;
    limit?: number;
    subscriberId?: string;
    method?: BillingPaymentResponse['method'];
    status?: BillingPaymentResponse['status'];
    from?: string;
    to?: string;
  }) =>
    request<ListResponse<BillingPaymentResponse>>(`/billing/payments${billingListQuery(query)}`, {
      returnFullResponse: true,
    }),
  registerPayment: (input: RegisterPaymentCommand, key: string) =>
    billingMutation<BillingPaymentResponse>('/billing/payments', 'POST', input, key),
  /** Elegibilidad del titular para retenciones y tarifas sugeridas (spec MOD14 2026-11-13 R7). */
  withholdingOptions: (subscriberId: string) =>
    request<BillingWithholdingOptionsResponse>(
      `/billing/subscribers/${encodeURIComponent(subscriberId)}/withholding-options`,
    ),
  voidPayment: (id: string, input: VoidPaymentCommand, key: string) =>
    billingMutation<BillingPaymentResponse>(
      `/billing/payments/${encodeURIComponent(id)}/void`,
      'POST',
      input,
      key,
    ),
  allocateCredit: (id: string, input: AllocateCreditCommand, key: string) =>
    billingMutation<BillingPaymentResponse>(
      `/billing/payments/${encodeURIComponent(id)}/allocations`,
      'POST',
      input,
      key,
    ),
  /**
   * Desasocia una aplicación vigente del pago sin anularlo (spec MOD05↔MOD14 2026-11-13 D6). El
   * valor queda como saldo a favor del pago. La API no usa llave de idempotencia en esta ruta.
   */
  unlinkAllocation: (paymentId: string, allocationId: string, input: UnlinkAllocationCommand) =>
    request<BillingPaymentResponse>(
      `/billing/payments/${encodeURIComponent(paymentId)}/allocations/${encodeURIComponent(allocationId)}/unlink`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
  /** Recibo numerado del pago en PDF (D3); 409 BILLING_RECEIPT_NOT_AVAILABLE si es importado. */
  receiptPdf: (paymentId: string) =>
    request<Blob>(`/billing/payments/${encodeURIComponent(paymentId)}/receipt/pdf`, {
      responseType: 'blob',
      cache: 'no-store',
    }),
  statement: (subscriberId: string) =>
    request<BillingAccountStatement>(
      `/billing/subscribers/${encodeURIComponent(subscriberId)}/statement`,
    ),
  /** Libro del estado de cuenta con saldo corrido (D4, D7); `from`/`to` opcionales. */
  statementLedger: (subscriberId: string, query: BillingStatementLedgerQuery = {}) =>
    request<BillingStatementLedger>(
      `/billing/subscribers/${encodeURIComponent(subscriberId)}/statement/ledger${billingListQuery(query)}`,
    ),
  statementLedgerPdf: (subscriberId: string, query: BillingStatementLedgerQuery = {}) =>
    request<Blob>(
      `/billing/subscribers/${encodeURIComponent(subscriberId)}/statement/ledger/pdf${billingListQuery(query)}`,
      { responseType: 'blob', cache: 'no-store' },
    ),
  /** Envía al titular un documento EMITIDO (D5). 202 con la fila del registro. */
  sendDocumentEmail: (documentId: string) =>
    request<BillingEmailLogEntry>(`/billing/documents/${encodeURIComponent(documentId)}/send`, {
      method: 'POST',
    }),
  /** Envía al titular el recibo de un pago nativo no anulado (D3). */
  sendReceiptEmail: (paymentId: string) =>
    request<BillingEmailLogEntry>(
      `/billing/payments/${encodeURIComponent(paymentId)}/receipt/send`,
      { method: 'POST' },
    ),
  /** Envía al titular el estado de cuenta del periodo (D4). */
  sendStatementEmail: (subscriberId: string, input: SendStatementEmailCommand = {}) =>
    request<BillingEmailLogEntry>(
      `/billing/subscribers/${encodeURIComponent(subscriberId)}/statement/send`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
  /** Registro de correos del titular, del más reciente al más antiguo (R4). */
  emailLog: (subscriberId: string) =>
    request<BillingEmailLogResponse>(
      `/billing/subscribers/${encodeURIComponent(subscriberId)}/email-log`,
    ),
  contractPolicy: (contractId: string) =>
    request<BillingContractPolicyResponse['data']>(
      `/billing/contracts/${encodeURIComponent(contractId)}/policy`,
    ),
  updateContractPolicy: (contractId: string, input: BillingContractPolicyUpdate, key: string) =>
    billingMutation<BillingContractPolicyResponse['data']>(
      `/billing/contracts/${encodeURIComponent(contractId)}/policy`,
      'PUT',
      input,
      key,
    ),
  getPolicy: (tenantSlug?: string) =>
    request<BillingPolicy>('/billing/policy', undefined, tenantSlug),

  updatePolicy: (input: BillingPolicyUpdate, tenantSlug?: string) =>
    request<BillingPolicy>(
      '/billing/policy',
      { method: 'PUT', body: JSON.stringify(input) },
      tenantSlug,
    ),

  preview: (input: BillingPolicyPreviewRequest, tenantSlug?: string) =>
    request<BillingPolicyPreview>(
      '/billing/policy/preview',
      { method: 'POST', body: JSON.stringify(input) },
      tenantSlug,
    ),
};

// ─── MOD11 — Ejecución Operativa / Tareas ────────────────────────────────────

// Los nueve tipos de tareas operativas viven en `@iwana/shared` desde F0
// (contrato congelado v1: packages/shared/src/contracts/operations/
// operational-tasks.ts, spec 2026-09-13 §4.7.3). Este re-export type-only
// mantiene los imports de consumidores en '@/lib/api-client': NINGÚN import
// de consumidor cambió por la migración (restricción 4 del despacho OLA2).
export type {
  OperationalTaskRecord,
  ListOperationalTasksParams,
  ListTasksQuery,
  ListTasksResponse,
  SearchTasksRequest,
  TaskLinks,
  TaskTimelineEntry,
  TaskAssignmentHistoryEntry,
  ListOperationalTasksResponse,
  CreateOperationalTaskDto,
  AssignOperationalTaskDto,
  UpdateOperationalTaskDto,
  TransitionOperationalTaskDto,
  OperationalTaskTimelineEvent,
  OperationalTaskAssignmentHistoryRecord,
} from '@iwana/shared';

// Los tipos del listado de OT viven en @iwana/shared desde F0 (contrato
// congelado v1: packages/shared/src/contracts/operations/execution-orders-list.ts,
// spec 2026-09-13 §4.7.1). Mismo criterio que las tareas: re-export type-only
// para que los consumidores sigan importando desde '@/lib/api-client'.
export type {
  ExecutionOrderListItem,
  ListExecutionOrdersQuery,
  ListExecutionOrdersResponse,
} from '@iwana/shared';

// Uso local del api-client: los mismos tipos, importados como binding local.
import type {
  OperationalTaskRecord,
  ListOperationalTasksParams,
  ListTasksQuery,
  ListTasksResponse,
  SearchTasksRequest,
  TaskLinks,
  TaskTimelineEntry,
  TaskAssignmentHistoryEntry,
  ListOperationalTasksResponse,
  CreateOperationalTaskDto,
  AssignOperationalTaskDto,
  UpdateOperationalTaskDto,
  TransitionOperationalTaskDto,
  OperationalTaskTimelineEvent,
  OperationalTaskAssignmentHistoryRecord,
  ExecutionOrderListItem,
  ListExecutionOrdersQuery,
  ListExecutionOrdersResponse,
} from '@iwana/shared';

export interface LinkTaskScheduleEventDto {
  scheduleEventId: string;
}

export interface LinkTaskWorkOrderDto {
  workOrderId: string;
}

export interface ExecutionOrderRecord {
  id: string;
  tenantId: string;
  executionOrderNumber: string;
  visitRequestId: string | null;
  scheduleEventId: string | null;
  assignedTechnicianId: string | null;
  assignedCrewId: string | null;
  originContext: string;
  originRefId: string | null;
  customerDisplayLabel: string;
  serviceAddress: string | null;
  municipality: string | null;
  sector: string | null;
  workType: WfmWorkType;
  workSummary: string;
  workInstructions: string | null;
  plannedWindowStartAt: string | null;
  plannedWindowEndAt: string | null;
  status: ExecutionOrderStatus;
  result: ExecutionOrderResult | null;
  startedAt: string | null;
  closedAt: string | null;
  closeNotes: string | null;
  createdByUserId: string | null;
  updatedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Respuesta contractual del detalle de una OT; la plantilla puede no existir. */
export type ExecutionOrderDetailResponse = ExecutionOrderDetail;

export type ExecutionOrderActivityRecord = ExecutionOrderActivity;
export type ExecutionOrderItemUsageRecord = ExecutionOrderItemUsage;
export type ExecutionOrderEvidenceRecord = ExecutionOrderEvidence;
export type ExecutionOrderEvidencePage = Page<ExecutionOrderEvidenceRecord>;
export type ExecutionOrderCollectionPage<T> = Page<T>;

export interface ListExecutionOrderEntriesParams {
  page?: number;
  limit?: number;
}

/** DTO legacy derivado del comando congelado de @iwana/shared. */
export type StartExecutionOrderDto = Omit<StartExecutionOrderCommand, 'note'> & {
  note?: string | null;
};

export interface RegisterExecutionOrderFieldWorkDto {
  activityType: string;
  description: string;
}

export type UpdateExecutionOrderFieldWorkDto = Partial<RegisterExecutionOrderFieldWorkDto>;

/**
 * DTO de transporte derivado del comando canonico de @iwana/shared.
 */
export type RegisterExecutionOrderItemUsageDto = RegisterItemUsageCommand & {
  stockMovementId?: string | null;
};

/** DTO legacy derivado del comando congelado de @iwana/shared. */
export type CloseExecutionOrderDto = CloseExecutionOrderCommand & {
  closeNotes?: string | null;
  customerSignatureRef?: string | null;
};

export type RegisterExecutionOrderEvidenceDto = RegisterEvidenceCommand;

/** Headers obligatorios para cada comando de mutación de una OT. */
export function buildExecutionOrderCommandHeaders(
  currentVersion: number,
  idempotencyKey = crypto.randomUUID(),
): Record<string, string> {
  if (!Number.isInteger(currentVersion) || currentVersion < 1) {
    throw new Error('La versión actual de la OT debe ser un entero positivo.');
  }
  if (idempotencyKey.trim().length === 0) {
    throw new Error('La clave de idempotencia debe tener contenido.');
  }

  return {
    'Idempotency-Key': idempotencyKey,
    'If-Match': String(currentVersion),
  };
}

function buildExecutionOrderEntriesPath(
  id: string,
  resource: 'activities' | 'item-usage' | 'evidences',
  params?: ListExecutionOrderEntriesParams,
): string {
  const searchParams = new URLSearchParams();
  if (params?.page !== undefined) searchParams.set('page', String(params.page));
  if (params?.limit !== undefined) searchParams.set('limit', String(params.limit));
  const query = searchParams.toString();
  return `/tasks/execution-orders/${id}/${resource}${query ? `?${query}` : ''}`;
}

export const tasksApi = {
  list: (params?: ListTasksQuery, tenantSlug?: string) => {
    const searchParams = new URLSearchParams();
    if (params?.status) searchParams.set('status', params.status);
    if (params?.type) searchParams.set('type', params.type);
    if (params?.responsibleRefId) searchParams.set('responsibleRefId', params.responsibleRefId);
    if (params?.ticketId) searchParams.set('ticketId', params.ticketId);
    if (params?.queue) searchParams.set('queue', params.queue);
    if (params?.priority) searchParams.set('priority', params.priority);
    if (params?.due) searchParams.set('due', params.due);
    if (params?.sortBy) searchParams.set('sortBy', params.sortBy);
    if (params?.sortDir) searchParams.set('sortDir', params.sortDir);
    if (params?.page) searchParams.set('page', String(params.page));
    if (params?.limit) searchParams.set('limit', String(params.limit));
    const query = searchParams.toString();
    return request<ListTasksResponse>(
      `/tasks${query ? `?${query}` : ''}`,
      { returnFullResponse: true },
      tenantSlug,
    );
  },

  /** El texto va en el cuerpo, nunca en la URL (C6-8): puede ser el nombre de un cliente. */
  search: (body: SearchTasksRequest, tenantSlug?: string) =>
    request<ListTasksResponse>(
      '/tasks/search',
      { method: 'POST', body: JSON.stringify(body), returnFullResponse: true },
      tenantSlug,
    ),

  links: (id: string, tenantSlug?: string) =>
    request<TaskLinks>(`/tasks/${id}/links`, { returnFullResponse: true }, tenantSlug),

  get: (id: string, tenantSlug?: string) =>
    request<OperationalTaskRecord>(`/tasks/${id}`, { returnFullResponse: true }, tenantSlug),

  create: (dto: CreateOperationalTaskDto, idempotencyKey?: string, tenantSlug?: string) =>
    request<OperationalTaskRecord>(
      '/tasks',
      {
        method: 'POST',
        ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
        body: JSON.stringify(dto),
        returnFullResponse: true,
      },
      tenantSlug,
    ),

  assign: (id: string, dto: AssignOperationalTaskDto, tenantSlug?: string) =>
    request<OperationalTaskRecord>(
      `/tasks/${id}/assign`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  update: (id: string, dto: UpdateOperationalTaskDto, tenantSlug?: string) =>
    request<OperationalTaskRecord>(
      `/tasks/${id}`,
      { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  transition: (id: string, dto: TransitionOperationalTaskDto, tenantSlug?: string) =>
    request<OperationalTaskRecord>(
      `/tasks/${id}/transition`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  linkScheduleEvent: (id: string, dto: LinkTaskScheduleEventDto, tenantSlug?: string) =>
    request<OperationalTaskRecord>(
      `/tasks/${id}/link-schedule-event`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  linkWorkOrder: (id: string, dto: LinkTaskWorkOrderDto, tenantSlug?: string) =>
    request<OperationalTaskRecord>(
      `/tasks/${id}/link-work-order`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  timeline: (id: string, tenantSlug?: string) =>
    request<TaskTimelineEntry[]>(`/tasks/${id}/timeline`, { returnFullResponse: true }, tenantSlug),

  assignmentHistory: (id: string, tenantSlug?: string) =>
    request<TaskAssignmentHistoryEntry[]>(
      `/tasks/${id}/assignment-history`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  executionOrders: {
    /**
     * Bandeja de OT — `GET /tasks/execution-orders` (F5, contrato congelado
     * `execution-orders-list.ts` v1). `sortBy`/`sortDir` NO se serializan:
     * con `meta.capabilities.sortableFields` vacío el servidor los ignora y
     * OpenAPI no los anuncia (ADR-065 §22-bis; restricción 4 de F5). El
     * `cursor` no existe en este recurso (ADR-065 §10).
     */
    list: (params?: ListExecutionOrdersQuery, tenantSlug?: string) => {
      const searchParams = new URLSearchParams();
      if (params?.status) searchParams.set('status', params.status);
      if (params?.result) searchParams.set('result', params.result);
      if (params?.workType) searchParams.set('workType', params.workType);
      if (params?.assigneeId) searchParams.set('assigneeId', params.assigneeId);
      if (params?.organizationSiteId) {
        searchParams.set('organizationSiteId', params.organizationSiteId);
      }
      if (params?.ticketId) searchParams.set('ticketId', params.ticketId);
      if (params?.taskId) searchParams.set('taskId', params.taskId);
      if (params?.visitRequestId) searchParams.set('visitRequestId', params.visitRequestId);
      if (params?.windowFrom) searchParams.set('windowFrom', params.windowFrom);
      if (params?.windowTo) searchParams.set('windowTo', params.windowTo);
      // v1.1 (spec 2026-11-19 §3 H–J): `queue` añade `queueCounts`; `number`
      // busca solo por número de OT.
      if (params?.queue) searchParams.set('queue', params.queue);
      if (params?.number) searchParams.set('number', params.number);
      // v1.3: vencimiento del historial; el servidor ordena por él e incluye anuladas.
      if (params?.historyRetention) {
        searchParams.set('historyRetention', params.historyRetention);
      }
      if (params?.page) searchParams.set('page', String(params.page));
      if (params?.limit) searchParams.set('limit', String(params.limit));
      const query = searchParams.toString();
      return request<ListExecutionOrdersResponse>(
        `/tasks/execution-orders${query ? `?${query}` : ''}`,
        { returnFullResponse: true },
        tenantSlug,
      );
    },

    get: (id: string, tenantSlug?: string) =>
      request<ExecutionOrderDetailResponse>(
        `/tasks/execution-orders/${id}`,
        { returnFullResponse: true },
        tenantSlug,
      ),

    listActivities: (id: string, params?: ListExecutionOrderEntriesParams, tenantSlug?: string) =>
      request<
        ExecutionOrderCollectionPage<ExecutionOrderActivityRecord> | ExecutionOrderActivityRecord[]
      >(
        buildExecutionOrderEntriesPath(id, 'activities', params),
        { returnFullResponse: true },
        tenantSlug,
      ),

    listItemUsage: (id: string, params?: ListExecutionOrderEntriesParams, tenantSlug?: string) =>
      request<
        | ExecutionOrderCollectionPage<ExecutionOrderItemUsageRecord>
        | ExecutionOrderItemUsageRecord[]
      >(
        buildExecutionOrderEntriesPath(id, 'item-usage', params),
        { returnFullResponse: true },
        tenantSlug,
      ),

    listEvidence: (id: string, params?: ListExecutionOrderEntriesParams, tenantSlug?: string) =>
      request<ExecutionOrderEvidencePage | ExecutionOrderEvidenceRecord[]>(
        buildExecutionOrderEntriesPath(id, 'evidences', params),
        { returnFullResponse: true },
        tenantSlug,
      ),

    listTemplateVersions: (templateId: string, tenantSlug?: string) =>
      request<ExecutionOrderTemplateVersion[] | { data: ExecutionOrderTemplateVersion[] }>(
        `/tasks/execution-order-templates/${templateId}/versions`,
        { returnFullResponse: true },
        tenantSlug,
      ),

    start: (id: string, dto: StartExecutionOrderDto, currentVersion: number, tenantSlug?: string) =>
      request<ExecutionOrderRecord>(
        `/tasks/execution-orders/${id}/start`,
        {
          method: 'POST',
          headers: buildExecutionOrderCommandHeaders(currentVersion),
          body: JSON.stringify(dto),
          returnFullResponse: true,
        },
        tenantSlug,
      ),

    registerFieldWork: (
      id: string,
      dto: RegisterExecutionOrderFieldWorkDto,
      currentVersion: number,
      tenantSlug?: string,
    ) =>
      request<ExecutionOrderActivityRecord>(
        `/tasks/execution-orders/${id}/field-work`,
        {
          method: 'POST',
          headers: buildExecutionOrderCommandHeaders(currentVersion),
          body: JSON.stringify(dto),
          returnFullResponse: true,
        },
        tenantSlug,
      ),

    updateFieldWork: (
      id: string,
      activityId: string,
      dto: UpdateExecutionOrderFieldWorkDto,
      currentVersion: number,
      tenantSlug?: string,
    ) =>
      request<ExecutionOrderActivityRecord>(
        `/tasks/execution-orders/${id}/activities/${activityId}`,
        {
          method: 'PATCH',
          headers: buildExecutionOrderCommandHeaders(currentVersion),
          body: JSON.stringify(dto),
          returnFullResponse: true,
        },
        tenantSlug,
      ),

    deleteFieldWork: (
      id: string,
      activityId: string,
      currentVersion: number,
      tenantSlug?: string,
    ) =>
      request<void>(
        `/tasks/execution-orders/${id}/activities/${activityId}`,
        {
          method: 'DELETE',
          headers: buildExecutionOrderCommandHeaders(currentVersion),
          returnFullResponse: true,
        } as never,
        tenantSlug,
      ),

    registerItemUsage: (
      id: string,
      dto: RegisterExecutionOrderItemUsageDto,
      currentVersion: number,
      tenantSlug?: string,
      idempotencyKey?: string,
    ) =>
      request<ExecutionOrderItemUsageRecord>(
        `/tasks/execution-orders/${id}/item-usage`,
        {
          method: 'POST',
          headers: buildExecutionOrderCommandHeaders(currentVersion, idempotencyKey),
          body: JSON.stringify(dto),
          returnFullResponse: true,
        },
        tenantSlug,
      ),

    reverseItemUsage: (
      id: string,
      usageId: string,
      dto: ReverseItemUsageCommand,
      currentVersion: number,
      tenantSlug?: string,
    ) =>
      request<unknown>(
        `/tasks/execution-orders/${id}/item-usage/${usageId}/reversal`,
        {
          method: 'POST',
          headers: buildExecutionOrderCommandHeaders(currentVersion),
          body: JSON.stringify(dto),
          returnFullResponse: true,
        },
        tenantSlug,
      ),

    uploadEvidenceAsset: (id: string, file: File, currentVersion: number, tenantSlug?: string) => {
      const formData = new FormData();
      formData.append('file', file);
      return request<EvidenceAssetReceipt>(
        `/tasks/execution-orders/${id}/evidence-assets`,
        {
          method: 'POST',
          headers: buildExecutionOrderCommandHeaders(currentVersion),
          body: formData,
          returnFullResponse: true,
        },
        tenantSlug,
      );
    },

    getEvidenceAsset: (id: string, mediaAssetId: string, tenantSlug?: string) =>
      request<EvidenceAssetReceipt>(
        `/tasks/execution-orders/${id}/evidence-assets/${mediaAssetId}`,
        { returnFullResponse: true },
        tenantSlug,
      ),

    registerEvidence: (
      id: string,
      dto: RegisterExecutionOrderEvidenceDto,
      currentVersion: number,
      tenantSlug?: string,
    ) => {
      if (!dto.requirementKey.trim()) {
        throw new Error('La evidencia requiere un requisito válido de la plantilla.');
      }

      return request<ExecutionOrderEvidenceRecord>(
        `/tasks/execution-orders/${id}/evidence`,
        {
          method: 'POST',
          headers: buildExecutionOrderCommandHeaders(currentVersion),
          body: JSON.stringify(dto),
          returnFullResponse: true,
        },
        tenantSlug,
      );
    },

    assign: (
      id: string,
      dto: AssignExecutionOrderCommand,
      currentVersion: number,
      idempotencyKey: string,
      tenantSlug?: string,
    ) =>
      request<ExecutionOrderCommandReceipt>(
        `/tasks/execution-orders/${id}/assign`,
        {
          method: 'POST',
          headers: buildExecutionOrderCommandHeaders(currentVersion, idempotencyKey),
          body: JSON.stringify(dto),
          returnFullResponse: true,
        },
        tenantSlug,
      ),

    block: (
      id: string,
      dto: BlockExecutionOrderCommand,
      currentVersion: number,
      idempotencyKey: string,
      tenantSlug?: string,
    ) =>
      request<ExecutionOrderCommandReceipt>(
        `/tasks/execution-orders/${id}/block`,
        {
          method: 'POST',
          headers: buildExecutionOrderCommandHeaders(currentVersion, idempotencyKey),
          body: JSON.stringify(dto),
          returnFullResponse: true,
        },
        tenantSlug,
      ),

    unblock: (
      id: string,
      dto: UnblockExecutionOrderCommand,
      currentVersion: number,
      idempotencyKey: string,
      tenantSlug?: string,
    ) =>
      request<ExecutionOrderCommandReceipt>(
        `/tasks/execution-orders/${id}/unblock`,
        {
          method: 'POST',
          headers: buildExecutionOrderCommandHeaders(currentVersion, idempotencyKey),
          body: JSON.stringify(dto),
          returnFullResponse: true,
        },
        tenantSlug,
      ),

    unblockSupervised: (
      id: string,
      dto: UnblockSupervisedExecutionOrderCommand,
      currentVersion: number,
      idempotencyKey: string,
      tenantSlug?: string,
    ) =>
      request<ExecutionOrderCommandReceipt>(
        `/tasks/execution-orders/${id}/unblock-supervised`,
        {
          method: 'POST',
          headers: buildExecutionOrderCommandHeaders(currentVersion, idempotencyKey),
          body: JSON.stringify(dto),
          returnFullResponse: true,
        },
        tenantSlug,
      ),

    annul: (
      id: string,
      dto: { reason: string },
      currentVersion: number,
      idempotencyKey: string,
      tenantSlug?: string,
    ) =>
      request<ExecutionOrderCommandReceipt>(
        `/tasks/execution-orders/${id}/annul`,
        {
          method: 'POST',
          headers: buildExecutionOrderCommandHeaders(currentVersion, idempotencyKey),
          body: JSON.stringify(dto),
          returnFullResponse: true,
        },
        tenantSlug,
      ),

    extendRetention: (
      id: string,
      dto: ExtendExecutionOrderRetentionCommand,
      currentVersion: number,
      idempotencyKey: string,
      tenantSlug?: string,
    ) =>
      request<ExecutionOrderCommandReceipt>(
        `/tasks/execution-orders/${id}/extend-retention`,
        {
          method: 'POST',
          headers: buildExecutionOrderCommandHeaders(currentVersion, idempotencyKey),
          body: JSON.stringify(dto),
          returnFullResponse: true,
        },
        tenantSlug,
      ),

    /** «Devolver a programación»: la ruta no lee `If-Match`. */
    createFollowUp: (
      id: string,
      dto: { reasonCode: string },
      idempotencyKey: string,
      tenantSlug?: string,
    ) =>
      request<FollowUpReceipt>(
        `/tasks/execution-orders/${id}/follow-ups`,
        {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey },
          body: JSON.stringify(dto),
          returnFullResponse: true,
        },
        tenantSlug,
      ),

    close: (id: string, dto: CloseExecutionOrderDto, currentVersion: number, tenantSlug?: string) =>
      request<ExecutionOrderRecord>(
        `/tasks/execution-orders/${id}/close`,
        {
          method: 'POST',
          headers: buildExecutionOrderCommandHeaders(currentVersion),
          body: JSON.stringify(dto),
          returnFullResponse: true,
        },
        tenantSlug,
      ),
  },

  executionOrderTemplates: {
    /** Los cinco tipos de trabajo, en orden, con su versión en uso. */
    inUse: (tenantSlug?: string) =>
      request<{ data: ExecutionOrderTemplateInUse[] }>(
        '/tasks/execution-order-templates/in-use',
        { returnFullResponse: true },
        tenantSlug,
      ),

    publish: (dto: PublishExecutionOrderTemplateInput, tenantSlug?: string) =>
      request<PublishExecutionOrderTemplateResult>(
        '/tasks/execution-order-templates/publications',
        { method: 'POST', body: JSON.stringify(dto) },
        tenantSlug,
      ),
  },
};

// ─── MOD12 — Inventario / SCM ────────────────────────────────────────────────

export interface StockOverviewParams {
  search?: string;
  level?: StockLevel;
  stockLocationId?: string;
  custody?: boolean;
  sortBy?: StockOverviewSortField;
  sortDir?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}

export interface InventoryDashboardSummary {
  itemsCount: number;
  locationsCount: number;
  serializedAssetsCount: number;
  balancesCount: number;
  totalOnHand: number;
  /**
   * Valor estimado del inventario (Σ onHand × costo unitario).
   * Semántica F4: prioriza averageCost → lastPurchaseCost → standardCost → baseCost (D-F4-8).
   */
  estimatedTotalValue: number | null;
  balancesByLocation: InventoryBalanceByLocationSummary[];
  balancesByCategory: InventoryBalanceByCategorySummary[];
  serializedAssetsByStatus: InventoryAssetsByStatusSummary[];
  serializedAssetsByResponsibleType: InventoryAssetsByResponsibleTypeSummary[];
  stockIndicators: InventoryStockIndicators;
}

export interface InventoryBalanceByLocationSummary {
  locationId: string;
  locationCode: string;
  locationName: string;
  totalOnHand: number;
  uniqueItems: number;
}

export interface InventoryBalanceByCategorySummary {
  categoryId: string;
  categoryCodePrefix: string;
  categoryName: string;
  totalOnHand: number;
  uniqueItems: number;
  /**
   * Valor estimado de la categoría (Σ onHand × costo unitario).
   * Semántica F4: prioriza averageCost en la cadena D-F4-8.
   */
  estimatedValue: number | null;
}

export type ReplenishmentCriticality = 'out' | 'below-minimum' | 'below-reorder';

export interface ReplenishmentSuggestionRecord {
  itemId: string;
  itemSku: string;
  itemName: string;
  unitOfMeasure: string;
  available: string;
  pendingPurchase: string;
  minimumStock: string;
  reorderPoint: string;
  targetStock: string;
  /** En unidad base. */
  suggestedQty: string;
  purchaseUnitOfMeasure: string;
  /** En unidad de compra; `null` si falta el factor de conversión y no se puede pedir. */
  suggestedPurchaseQty: string | null;
  orderMultiple: string | null;
  minimumOrderQty: string | null;
  leadTimeDays: number | null;
  preferredSupplier: {
    partyRefId: string;
    displayName: string | null;
    privacyRestricted: boolean;
  } | null;
  estimatedUnitCost: string | null;
  estimatedLineValue: string | null;
  criticality: ReplenishmentCriticality;
}

export interface InventoryAssetsByStatusSummary {
  status: SerializedAssetStatus;
  count: number;
}

export interface InventoryAssetsByResponsibleTypeSummary {
  responsibleType: InventoryResponsibleType;
  count: number;
}

export interface InventoryItemRecord {
  id: string;
  tenantId: string;
  sku: string;
  name: string;
  description: string | null;
  brand: string | null;
  model: string | null;
  itemKind: InventoryItemKind;
  category: InventoryItemCategory;
  categoryId: string;
  categoryName: string;
  categoryCode: string;
  trackingMode: InventoryTrackingMode;
  unitOfMeasure: string;
  /** Los costos llegan en `null` sin `inventory.costs.read`. */
  baseCost: string | null;
  minimumStock: string;
  purchasable: boolean;
  inventoryControlled: boolean;
  assetControlled: boolean;
  preferredSupplierRefId: string | null;
  supplierSku: string | null;
  purchaseUnitOfMeasure: string | null;
  purchaseToBaseUomFactor: string | null;
  standardCost: string | null;
  lastPurchaseCost: string | null;
  /** Costo promedio móvil por ítem (ADR-059). Numeric as string. */
  averageCost: string | null;
  reorderPoint: string;
  targetStock: string;
  minimumOrderQty: string | null;
  orderMultiple: string | null;
  leadTimeDays: number | null;
  usefulLifeMonths: number | null;
  commercialReferenceId: string | null;
  status: InventoryItemStatus;
  /** Código de barras del fabricante (MOD12 · F4). Opcional, editable, único por tenant. */
  barcode: string | null;
  /** Formato declarado junto al código; ambos van juntos o ninguno (CA-F4-08). */
  barcodeType: InventoryBarcodeType | null;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryCatalogOptionRecord {
  id: string;
  sku: string;
  name: string;
  categoryId: string;
  categoryName: string;
  categoryCode: string;
  category: InventoryItemCategory;
  itemKind: InventoryItemKind;
  unitOfMeasure: string;
  purchaseUnitOfMeasure: string | null;
  standardCost: string | null;
  preferredSupplierRefId: string | null;
  preferredSupplierName: string | null;
  supplierSku: string | null;
}

export interface InventoryCategoryRecord {
  id: string;
  tenantId: string;
  code: string;
  codePrefix: string;
  name: string;
  description: string | null;
  status: InventoryCategoryStatus;
  sortOrder: number;
  productCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface StockLocationRecord {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  type: StockLocationType;
  status: StockLocationStatus;
  responsibleRefId: string | null;
  maxCapacity: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SerializedAssetRecord {
  id: string;
  tenantId: string;
  inventoryItemId: string;
  serialNumber: string | null;
  normalizedSerialNumber: string | null;
  macAddress: string | null;
  normalizedMacAddress: string | null;
  assetTag: string | null;
  currentStatus: SerializedAssetStatus;
  /** `null`: no quedó registrada. `DAMAGED` no se entrega hasta repararse. */
  condition: StockBalanceCondition | null;
  currentLocationId: string | null;
  currentResponsibleType: InventoryResponsibleType;
  currentResponsibleRefId: string | null;
  subscriberRefId: string | null;
  contractRefId: string | null;
  purchaseOrderRef: string | null;
  purchaseDate: string | null;
  usefulLifeMonths: number | null;
  warrantyUntil: string | null;
  createdAt: string;
  updatedAt: string;
}

export type UsefulLifeStatus = 'sin-dato' | 'vigente' | 'por-vencer' | 'vencida';

export type AssetLoanStatus = 'abierto' | 'cerrado';

export interface SerializedAssetDetailItemRecord {
  id: string;
  sku: string;
  name: string;
  categoryName: string | null;
}

export interface SerializedAssetDetailLocationRecord {
  id: string;
  code: string;
  name: string;
  type: StockLocationType;
}

export interface SerializedAssetPurchaseOriginRecord {
  purchaseOrderId: string | null;
  purchaseOrderNumber: string | null;
  goodsReceiptId: string | null;
  receivedAt: string | null;
  supplierPartyRefId: string | null;
  supplierDisplayName: string | null;
  unitCost: string | null;
}

export interface SerializedAssetUsefulLifeRecord {
  monthsTotal: number | null;
  monthsElapsed: number | null;
  monthsRemaining: number | null;
  warrantyUntil: string | null;
  status: UsefulLifeStatus;
}

export interface AssetLifecycleEventRecord {
  id: string;
  eventType: AssetLifecycleEventType;
  fromStatus: SerializedAssetStatus | null;
  toStatus: SerializedAssetStatus | null;
  locationId: string | null;
  locationName: string | null;
  responsibleRefId: string | null;
  actorUserId: string | null;
  notes: string | null;
  occurredAt: string;
  stockMovementId: string | null;
}

export interface AssetLoanRecord {
  id: string;
  serializedAssetId: string;
  subscriberRefId: string;
  contractRefId: string | null;
  installedAt: string;
  removedAt: string | null;
  executionOrderRefId: string | null;
  stockMovementId: string | null;
  status: AssetLoanStatus;
}

export interface PaginatedAssetLoans {
  data: AssetLoanRecord[];
  total: number;
  page: number;
  limit: number;
}

export interface ListAssetLoansParams {
  status?: AssetLoanStatus;
  subscriberRefId?: string;
  contractRefId?: string;
  serializedAssetId?: string;
  page?: number;
  limit?: number;
}

export interface PaginatedAssetLifecycleEvents {
  data: AssetLifecycleEventRecord[];
  total: number;
  page: number;
  limit: number;
}

export interface PaginatedAssetMovements {
  data: StockMovementKardexRecord[];
  total: number;
  page: number;
  limit: number;
}

export interface SerializedAssetDetailRecord extends SerializedAssetRecord {
  item: SerializedAssetDetailItemRecord | null;
  currentLocation: SerializedAssetDetailLocationRecord | null;
  purchaseOrigin: SerializedAssetPurchaseOriginRecord | null;
  usefulLife: SerializedAssetUsefulLifeRecord;
  lifecycle: PaginatedAssetLifecycleEvents;
  movements: PaginatedAssetMovements;
  loans: { data: AssetLoanRecord[]; total: number };
}

export interface GetSerializedAssetParams {
  lifecyclePage?: number;
  lifecycleLimit?: number;
  movementsPage?: number;
  movementsLimit?: number;
}

/** Estados incluidos en el listado de alertas de vida útil (excluye `sin-dato` y `vigente`). */
export type UsefulLifeAlertStatus = Extract<UsefulLifeStatus, 'por-vencer' | 'vencida'>;

export interface UsefulLifeAlertRecord {
  id: string;
  serialNumber: string | null;
  assetTag: string | null;
  sku: string | null;
  itemName: string | null;
  status: UsefulLifeAlertStatus;
  monthsRemaining: number | null;
  monthsTotal: number | null;
  purchaseDate: string | null;
  warrantyUntil: string | null;
}

export interface PaginatedUsefulLifeAlerts {
  data: UsefulLifeAlertRecord[];
  total: number;
  page: number;
  pageSize: number;
  limit: number;
}

export interface ListUsefulLifeAlertsParams {
  status?: UsefulLifeAlertStatus;
  page?: number;
  pageSize?: number;
}

export interface StockBalanceRecord {
  id: string;
  tenantId: string;
  itemId: string;
  locationId: string;
  lotId: string | null;
  /**
   * Número de lote legible (lote capturado al registrar la compra).
   * Opcional: ausente = sin lote o lote huérfano.
   */
  lotNumber?: string | null;
  condition: StockBalanceCondition;
  quantityOnHand: string;
  quantityReserved: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Respuesta del endpoint de custodia del ejecutor (`GET /inventory/custody`).
 * Instancia el contrato congelado v1 de `@iwana/shared` con los registros
 * canónicos vigentes del portal; cuando se promuevan a `@iwana/shared`
 * este alias se reduce al import directo.
 */
export type ExecutorCustodyResponse = ExecutorCustodyResponseContract<
  SerializedAssetRecord,
  StockBalanceRecord
>;

export interface StockMovementRecord {
  id: string;
  tenantId: string;
  movementNumber: string;
  origin: StockMovementOrigin;
  originContext: string;
  originRefId: string | null;
  idempotencyKey: string;
  notes: string | null;
  actorUserId: string | null;
  reversedByMovementId: string | null;
  isReversal: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StockMovementLineRecord {
  id: string;
  tenantId: string;
  movementId: string;
  itemId: string;
  locationId: string;
  lotId: string | null;
  serializedAssetId: string | null;
  quantity: string;
  unitCost: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Snapshot fiscal informativo por movimiento (Fase 26, réplica del shape de
 * `SupplierQuoteTaxRecord`). `effect`/`applies` fijos en servidor; montos en
 * strings de 2 decimales. Opcionales en lectura para tolerar backend legacy.
 */
export interface CounterPurchaseTaxSnapshot {
  code: string;
  name: string;
  category: string;
  effect: 'ADD' | 'WITHHOLD';
  applies: true;
  rate: string;
  baseAmount: string;
  taxAmount: string;
}

export interface StockMovementResultRecord {
  movement: StockMovementRecord;
  lines: StockMovementLineRecord[];
  /** `false`: la clave de idempotencia ya había registrado el movimiento. */
  created?: boolean;
  /** Snapshot fiscal informativo. Ausente en respuestas legacy durante el rollout. */
  taxes?: CounterPurchaseTaxSnapshot[];
  /** Neto estimado a pagar (base + ADD − WITHHOLD). Ausente en backend legacy. */
  payableAmount?: string;
}

export interface StockMovementKardexLineRecord {
  id: string;
  itemId: string;
  itemName: string | null;
  itemSku: string | null;
  locationId: string;
  locationName: string | null;
  lotId: string | null;
  lotNumber: string | null;
  serializedAssetId: string | null;
  quantity: string;
  unitCost: string | null;
}

export interface StockMovementKardexRecord {
  id: string;
  movementNumber: string;
  origin: StockMovementOrigin;
  originContext: string;
  originRefId: string | null;
  adjustmentReason: StockAdjustmentReason | null;
  notes: string | null;
  actorUserId: string | null;
  isReversal: boolean;
  createdAt: string;
  lines: StockMovementKardexLineRecord[];
}

export interface PaginatedStockMovements {
  data: StockMovementKardexRecord[];
  total: number;
  page: number;
  limit: number;
}

export interface ListStockMovementsParams {
  itemId?: string;
  locationId?: string;
  serializedAssetId?: string;
  origin?: StockMovementOrigin;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface CreateStockAdjustmentDto {
  itemId: string;
  locationId: string;
  lotId?: string | null;
  condition?: StockBalanceCondition;
  quantityDelta: number;
  reason: StockAdjustmentReason;
  notes?: string | null;
  idempotencyKey: string;
}

export interface PurchaseRequestRecord {
  id: string;
  tenantId: string;
  requestNumber: string;
  title: string;
  status: PurchaseRequestStatus;
  /**
   * Eje de abastecimiento derivado en servidor: responde «¿la mercancía ya
   * entró a inventario?», que `status` no puede responder porque el ciclo
   * administrativo se detiene en `CONVERTED_TO_PO`.
   *
   * Opcional a propósito: un API aún sin desplegar no lo emite. La ausencia se
   * resuelve con `resolvePurchaseRequestFulfillmentStatus`, que degrada al
   * comportamiento previo (CONVERTED_TO_PO se asume PENDING_RECEIPT).
   */
  fulfillmentStatus?: PurchaseRequestFulfillmentStatus;
  /** Alguna orden se cerró con cantidades sin recibir; derivado en servidor. */
  closedWithShortage?: boolean;
  /**
   * Eje de cobertura de adjudicación derivado en servidor (Fase 30,
   * ADR-087 propuesto): responde «¿cuánto de ella está adjudicado u
   * ordenado?». Opcional a propósito: un API aún sin desplegar no lo emite.
   */
  awardCoverage?: PurchaseRequestAwardCoverage;
  requestType: PurchaseRequestType;
  priority: PurchaseRequestPriority;
  requestedByUserId: string;
  /** Quien la editó por última vez; tampoco puede aprobarla. */
  lastEditedByUserId?: string | null;
  requestingArea: string | null;
  justification: string | null;
  operationalRefType: string | null;
  operationalRefId: string | null;
  exceptionReason: string | null;
  approvedByUserId: string | null;
  resolutionReason?: string | null;
  resolvedByUserId?: string | null;
  neededByDate: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseRequestLineRecord {
  id: string;
  tenantId: string;
  purchaseRequestId: string;
  sourceKind: PurchaseRequestLineSourceKind;
  inventoryItemId: string | null;
  freeTextDescription: string | null;
  quantityRequested: string;
  /** Ya pedido en órdenes no canceladas; llega en el detalle de la solicitud. */
  orderedQuantity?: string;
  unitOfMeasure: string;
  suggestedPartyRefId: string | null;
  lineStatus: PurchaseRequestLineStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseRequestLineAwardRecord {
  id: string;
  tenantId: string;
  purchaseRequestLineId: string;
  supplierQuoteId: string | null;
  awardedPartyRefId: string;
  awardedQuantity: string;
  /** Ya pedido en órdenes no canceladas; llega en el detalle de la solicitud. */
  orderedQuantity?: string;
  /**
   * Costo unitario congelado como snapshot del award (adenda Fase 30 §12.5):
   * derivado de la línea de cotización o aportado por la escotilla §7.
   * Ausente/null en awards anteriores a la adenda.
   */
  unitCost?: string | null;
  /** Moneda del snapshot; null en awards de escotilla (no declaran moneda). */
  currency?: string | null;
  awardNotes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseApprovalPolicyRecord {
  canApprove: boolean;
  requiresException: boolean;
  blockingReason: string | null;
  approvalLevel: string;
}

export interface PurchaseTaxPresetRecord {
  code: string;
  name: string;
  category: string;
  baseRate: number | null;
  treatment: string;
  context: string;
}

export interface PurchaseRequestDetailRecord {
  request: PurchaseRequestRecord;
  lines: PurchaseRequestLineRecord[];
  quotes: SupplierQuoteRecord[];
  awards: PurchaseRequestLineAwardRecord[];
  orders: PurchaseOrderRecord[];
  estimatedAmount: number;
  approvalPolicy: PurchaseApprovalPolicyRecord;
  rfq: PurchaseRfqDetailRecord | null;
  /** Presets PURCHASE para el formulario de cotización. Ausente si el GET aún no los emite. */
  purchaseTaxPresets?: PurchaseTaxPresetRecord[];
  /**
   * Eje de cobertura de adjudicación derivado en servidor (Fase 30,
   * ADR-087 propuesto): raíz del detalle y `request.awardCoverage` llevan el
   * mismo valor. Ausente si el GET aún no lo emite.
   */
  awardCoverage?: PurchaseRequestAwardCoverage;
}

export interface PurchaseRfqRecord {
  id: string;
  tenantId: string;
  purchaseRequestId: string;
  rfqNumber: string;
  status: string;
  currency: string;
  responseDeadline: string | null;
  sentAt: string | null;
  closedAt: string | null;
  createdByUserId: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseRfqInvitationRecord {
  id: string;
  tenantId: string;
  rfqId: string;
  partyRefId: string;
  status: string;
  invitedAt: string | null;
  respondedAt: string | null;
  declinedAt: string | null;
  declineReason: string | null;
  displayName?: string | null;
  privacyRestricted?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseRfqDetailRecord {
  rfq: PurchaseRfqRecord;
  invitations: PurchaseRfqInvitationRecord[];
}

export interface SupplierSummaryRecord {
  partyRefId: string;
  displayName: string;
  primaryContact: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  status: string;
  /** Datos bloqueados: `displayName` llega con un texto fijo y el resto de la identidad, vacío. */
  privacyRestricted: boolean;
}

export interface SupplierListItemRecord {
  partyRefId: string;
  displayName: string;
  status: PartyStatus;
  /** Datos bloqueados: `displayName` llega con un texto fijo y el resto de la identidad, vacío. */
  privacyRestricted: boolean;
  /** `null` si el tercero no tiene perfil comercial. */
  supplierCode: string | null;
}

export interface SupplierSearchResultRecord {
  data: SupplierListItemRecord[];
  total: number;
  page: number;
  limit: number;
}

export interface ListSuppliersParams {
  search?: string;
  page?: number;
}

export interface SupplierProfilePartyRecord {
  partyRefId: string;
  displayName: string;
  primaryContact: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  status: PartyStatus;
  /** Datos bloqueados: `displayName` llega con un texto fijo y el resto de la identidad, vacío. */
  privacyRestricted: boolean;
}

export interface SupplierProfileRecord {
  id: string;
  supplierCode: string;
  partyRefId: string;
  status: SupplierProfileStatus;
  paymentTermsDays: number | null;
  currency: string | null;
  incoterm: string | null;
  defaultLeadTimeDays: number | null;
  purchasingContactName: string | null;
  purchasingContactEmail: string | null;
  purchasingContactPhone: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  party: SupplierProfilePartyRecord | null;
}

export interface CreateSupplierDto {
  partyType: PartyType;
  documentType: DocumentTypeParty;
  documentNumber: string;
  displayName: string;
  legalName?: string | null;
  contacts?: Array<{
    type: PartyContactType;
    value: string;
    isPrimary?: boolean;
    metadata?: Record<string, unknown> | null;
  }>;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  city?: string | null;
  department?: string | null;
  paymentTermsDays?: number | null;
  currency?: string | null;
  incoterm?: string | null;
  defaultLeadTimeDays?: number | null;
  purchasingContactName?: string | null;
  purchasingContactEmail?: string | null;
  purchasingContactPhone?: string | null;
  notes?: string | null;
}

export interface UpdateSupplierDto {
  paymentTermsDays?: number | null;
  currency?: string | null;
  incoterm?: string | null;
  defaultLeadTimeDays?: number | null;
  purchasingContactName?: string | null;
  purchasingContactEmail?: string | null;
  purchasingContactPhone?: string | null;
  notes?: string | null;
}

export interface SetSupplierStatusDto {
  status: SupplierProfileStatus;
}

export interface ListSupplierProfilesParams {
  status?: SupplierProfileStatus;
  search?: string;
  page?: number;
  limit?: number;
}

export interface SupplierIdentityMatchRecord {
  partyRefId: string;
  partyType: PartyType;
  documentType: DocumentTypeParty;
  displayName: string;
  legalName: string | null;
  summary: SupplierProfilePartyRecord;
}

export interface LookupSupplierByDocumentResult {
  match: SupplierIdentityMatchRecord | null;
  hasSupplierProfile: boolean;
}

export interface LookupSupplierByDocumentParams {
  documentType: DocumentTypeParty;
  documentNumber: string;
}

export interface SupplierProfileListResult {
  data: SupplierProfileRecord[];
  /** Dual-emit ADR-065 — preferir `meta` cuando exista. */
  meta?: ListMeta;
  /** @deprecated Dual-emit — leer `meta.total`. */
  total: number;
  /** @deprecated Dual-emit — leer `meta.page`. */
  page: number;
  /** @deprecated Dual-emit — leer `meta.limit`. */
  limit: number;
}

export interface SupplierQuoteLineRecord {
  id: string;
  tenantId: string;
  supplierQuoteId: string;
  purchaseRequestLineId: string;
  quantity: string;
  unitCost: string;
  lineAmount: string;
  createdAt: string;
  updatedAt: string;
}

export type SupplierQuoteTaxEffect = 'ADD' | 'WITHHOLD';

export interface SupplierQuoteTaxRecord {
  code: string;
  name: string;
  category: string;
  effect?: SupplierQuoteTaxEffect;
  applies: boolean;
  rate: string | number;
  baseAmount: string;
  taxAmount: string;
}

export interface SupplierQuoteRecord {
  id: string;
  tenantId: string;
  purchaseRequestId: string;
  partyRefId: string;
  quoteNumber: string;
  amount: string;
  shippingCost: string;
  /** Cómo se cubre el envío. Ausente en GET previo a la columna shipping_arrangement. */
  shippingArrangement?: 'FREE' | 'ON_INVOICE' | 'PAY_CARRIER';
  currency: string;
  validUntil: string | null;
  notes: string | null;
  rfqId?: string | null;
  rfqInvitationId?: string | null;
  lines?: SupplierQuoteLineRecord[];
  /** Neto a pagar. Ausente en cotizaciones legacy o GET previo a Fase 25. */
  payableAmount?: string;
  taxes?: SupplierQuoteTaxRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseOrderRecord {
  id: string;
  tenantId: string;
  orderNumber: string;
  purchaseRequestId: string | null;
  partyRefId: string;
  status: PurchaseOrderStatus;
  expectedDeliveryDate: string | null;
  createdByUserId?: string | null;
  approvedByUserId: string | null;
  cancellationReason: string | null;
  cancelledByUserId: string | null;
  closedByUserId: string | null;
  closeReason?: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseOrderLineRecord {
  id: string;
  tenantId: string;
  purchaseOrderId: string;
  itemId: string;
  purchaseRequestLineId: string | null;
  quantity: string;
  unitCost: string;
  receivedQuantity: string;
  /** Acumulados de las recepciones; llegan en el detalle de la orden. */
  shortageQuantity?: string;
  damagedQuantity?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseOrderDetailRecord extends PurchaseOrderRecord {
  lines: PurchaseOrderLineRecord[];
}

export interface ListPurchaseOrdersParams {
  status?: PurchaseOrderStatus;
  purchaseRequestId?: string;
  page?: number;
  limit?: number;
}

export interface GoodsReceiptRecord {
  id: string;
  tenantId: string;
  receiptNumber: string;
  purchaseOrderId: string;
  status: GoodsReceiptStatus;
  receivedAt: string;
  receivedByUserId: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GoodsReceiptLineRecord {
  id: string;
  tenantId: string;
  goodsReceiptId: string;
  purchaseOrderLineId: string;
  itemId: string;
  quantityReceived: string;
  lotId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GoodsReceiptResultRecord {
  receipt: GoodsReceiptRecord;
  /** `null` cuando solo se reportaron faltantes o dañados. */
  movement: StockMovementRecord | null;
  lines: StockMovementLineRecord[];
}

/**
 * Alias de compatibilidad Ola 3 → contrato ADR-065.
 * @deprecated Preferir `ListMeta` de `@iwana/shared`.
 */
export type InventoryListMeta = ListMeta;

export type InventoryPaginatedList<T> = ListResponse<T>;

/** Default FE alineado a API (`INVENTORY_LIST_DEFAULT_LIMIT`). */
export const INVENTORY_LIST_PAGE_SIZE = 20;

export interface ListInventoryItemsParams {
  search?: string;
  categoryId?: string;
  category?: InventoryItemCategory;
  itemKind?: InventoryItemKind;
  trackingMode?: InventoryTrackingMode;
  status?: InventoryItemStatus;
  purchasable?: boolean;
  preferredSupplierRefId?: string;
  commercialReferenceId?: string;
  /** Ola 6: overview «solo bajo mínimo» (out ∪ below-minimum). */
  belowMinimum?: boolean;
  /** Alcance de agregación de saldos para `belowMinimum`. */
  stockLocationId?: string;
  cursor?: string;
  limit?: number;
}

export interface CreateInventoryItemDto {
  sku?: string;
  name: string;
  description?: string | null;
  brand?: string | null;
  model?: string | null;
  itemKind?: InventoryItemKind;
  categoryId?: string;
  category?: InventoryItemCategory;
  trackingMode: InventoryTrackingMode;
  unitOfMeasure: string;
  baseCost?: number;
  minimumStock?: number;
  purchasable?: boolean;
  inventoryControlled?: boolean;
  assetControlled?: boolean;
  preferredSupplierRefId?: string | null;
  supplierSku?: string | null;
  purchaseUnitOfMeasure?: string | null;
  purchaseToBaseUomFactor?: number | null;
  standardCost?: number;
  lastPurchaseCost?: number | null;
  /** Costo promedio (contrato F4). En UI se muestra en lectura; el backend lo actualiza en recepción. */
  averageCost?: number;
  reorderPoint?: number;
  targetStock?: number;
  minimumOrderQty?: number | null;
  orderMultiple?: number | null;
  leadTimeDays?: number | null;
  usefulLifeMonths?: number | null;
  commercialReferenceId?: string | null;
  status?: InventoryItemStatus;
  /**
   * Código de barras (MOD12 · F4). Opcional; blancos equivalen a ausencia.
   * Se envía SIEMPRE junto a `barcodeType` (uno sin el otro se rechaza).
   */
  barcode?: string | null;
  /**
   * Formato declarado del código; obligatorio junto a `barcode`.
   * EAN13 y UPCA validan dígito de control (backend autoritativo).
   */
  barcodeType?: InventoryBarcodeType | null;
}

export type UpdateInventoryItemDto = Partial<CreateInventoryItemDto>;

export interface ListInventoryCategoriesParams {
  search?: string;
  status?: InventoryCategoryStatus;
  cursor?: string;
  limit?: number;
}

export interface CreateInventoryCategoryDto {
  code: string;
  codePrefix: string;
  name: string;
  description?: string | null;
  status?: InventoryCategoryStatus;
  sortOrder?: number;
}

export type UpdateInventoryCategoryDto = Partial<CreateInventoryCategoryDto>;

export interface SuggestInventoryCategoryPrefixParams {
  name: string;
  codePrefix?: string;
  excludeCategoryId?: string;
}

export interface SuggestInventoryCategoryPrefixResult {
  code: string;
  codePrefix: string;
  sortOrder: number;
}

export interface ListCatalogOptionsParams {
  search?: string;
}

export interface ListStockLocationsParams {
  type?: StockLocationType;
  status?: StockLocationStatus;
  responsibleRefId?: string;
  /** Ola 6: búsqueda por nombre/código/responsable. */
  search?: string;
  /** Ola 6: `mobile` → tipos de custodia móvil. */
  custody?: 'mobile';
  /** Ola 6: grupo inactivo/archivado. */
  statusGroup?: 'inactive_group';
  /** Ola 6: solo ubicaciones con saldo > 0. */
  withStock?: boolean;
  cursor?: string;
  limit?: number;
}

export interface CreateStockLocationDto {
  code?: string;
  name: string;
  type: StockLocationType;
  status?: StockLocationStatus;
  responsibleRefId?: string | null;
  maxCapacity?: number | null;
}

export interface UpdateStockLocationDto {
  name?: string;
  status?: StockLocationStatus;
  responsibleRefId?: string | null;
  maxCapacity?: number | null;
}

export interface ListSerializedAssetsParams {
  itemId?: string;
  /**
   * Estado o lista separada por comas (B2 S1: `AVAILABLE,AVAILABLE_REFURBISHED`).
   * Se tipa abierto para no romper el valor único vigente mientras el BE despliega B2.
   */
  status?: SerializedAssetStatus | string;
  locationId?: string;
  serialNumber?: string;
  /** `true` quita los dañados: para elegir equipos que se van a entregar. */
  excludeDamaged?: boolean;
  /** Offset numerado (excluyente con `cursor`). */
  page?: number;
  cursor?: string;
  limit?: number;
}

export interface ListStockBalancesParams {
  itemId?: string;
  locationId?: string;
  condition?: StockBalanceCondition;
  cursor?: string;
  limit?: number;
}

/**
 * Query de B1 (`GET /inventory/issues/pickable-items`, SPEC §5.2):
 * `sourceLocationId` requerido; `scope` decide el universo (`with-stock` =
 * solo con disponible > 0, `catalog` = catálogo completo con `totalAvailable`
 * en cero cuando no hay saldo). Orden canónico en servidor.
 */
export interface ListPickableItemsParams {
  sourceLocationId: string;
  q?: string;
  scope?: 'with-stock' | 'catalog';
  /** Página numerada (ADR-065): el endpoint pagina por `page` y rechaza `cursor`. */
  page?: number;
  cursor?: string;
  limit?: number;
}

export interface TransferStockDto {
  itemId: string;
  sourceLocationId: string;
  destinationLocationId: string;
  quantity: number;
  lotId?: string | null;
  serializedAssetId?: string | null;
  serialNumber?: string | null;
  condition?: StockBalanceCondition;
  handoffReference: string;
  handoffNotes?: string | null;
  notes?: string | null;
  idempotencyKey?: string | null;
}

export interface SaleMovementDto {
  itemId: string;
  locationId: string;
  quantity: number;
  commercialRefId: string;
  serializedAssetId?: string | null;
  serialNumber?: string | null;
  lotId?: string | null;
  notes?: string | null;
  idempotencyKey?: string | null;
}

export interface ReturnAssetDto {
  itemId: string;
  sourceLocationId: string;
  destinationLocationId: string;
  quantity?: number;
  serializedAssetId?: string | null;
  serialNumber?: string | null;
  lotId?: string | null;
  /** Obligatorio con serial; sin serial no se envía. */
  targetStatus?: SerializedAssetStatus;
  notes?: string | null;
  idempotencyKey?: string | null;
}

export interface CreateCounterPurchaseLineDto {
  itemId: string;
  quantityReceived: number;
  unitCost: number;
  lotNumber?: string | null;
  serialNumbers?: string[];
  condition?: StockBalanceCondition;
}

export interface CreateCounterPurchaseDto {
  partyRefId: string;
  invoiceNumber: string;
  purchaseDate?: string | null;
  destinationLocationId: string;
  notes?: string | null;
  idempotencyKey?: string | null;
  lines: CreateCounterPurchaseLineDto[];
  /**
   * Tributos informativos a nivel cabecera (Fase 26). Solo se envían filas
   * aplicadas; el servidor ignora montos y recalcula contra el catálogo.
   */
  taxes?: Array<{ code: string; applies: boolean; rate?: number }>;
}

export interface WriteOffAssetDto {
  serializedAssetId?: string | null;
  itemId?: string | null;
  locationId?: string | null;
  quantity?: number;
  reason: WriteOffReason;
  notes?: string | null;
  idempotencyKey?: string | null;
  /** Solo en una unidad móvil: cuándo ocurrió (ADR-123 D8). */
  occurredOn?: string;
  occurredTime?: string;
  side?: WriteOffSide;
}

export interface InventoryWriteOffRecord {
  id: string;
  tenantId: string;
  serializedAssetId: string | null;
  itemId: string | null;
  /** `null`: baja de un equipo perdido en tránsito. */
  locationId: string | null;
  /** Solo en el listado: hay otra baja pendiente igual. */
  possibleDuplicate?: boolean;
  quantity: string;
  reason: WriteOffReason;
  status: WriteOffStatus;
  requestedByUserId: string;
  approvedByUserId: string | null;
  approvedAt: string | null;
  rejectedByUserId: string | null;
  rejectedAt: string | null;
  rejectionNotes: string | null;
  stockMovementId: string | null;
  notes: string | null;
  idempotencyKey: string | null;
  createdAt: string;
  updatedAt: string;
  movementNumber?: string | null;
  /** Nombres que la API adjunta a la solicitud. */
  item?: { id: string; sku: string; name: string } | null;
  location?: { id: string; code: string; name: string } | null;
  serializedAsset?: { id: string; serialNumber: string; inventoryItemId: string } | null;
  /** Quiénes respondían; la API solo envía la clave a quien puede verlo. */
  responders?: WriteOffResponders | null;
  /** Lo ocurrido: `YYYY-MM-DD` y `HH:mm:ss`, en la zona de la empresa. */
  occurredOn?: string | null;
  occurredTime?: string | null;
  /** Relevo cuyo faltante originó la baja. */
  handoverId?: string | null;
}

export type PaginatedWriteOffs = InventoryPaginatedList<InventoryWriteOffRecord>;

export interface ListWriteOffsParams {
  status?: WriteOffStatus;
  reason?: WriteOffReason;
  itemId?: string;
  serializedAssetId?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  limit?: number;
}

export interface RejectWriteOffDto {
  notes?: string | null;
}

type WriteOffApiDetail = InventoryWriteOffRecord & {
  movement?: { id: string; movementNumber: string } | null;
};

type WriteOffApproveApiResponse = {
  writeOff: WriteOffApiDetail;
  movementResult?: { movement?: { movementNumber?: string | null } };
};

function normalizeWriteOffRecord(payload: WriteOffApiDetail): InventoryWriteOffRecord {
  const { movement, ...rest } = payload;

  return {
    ...rest,
    quantity: String(rest.quantity),
    movementNumber: rest.movementNumber ?? movement?.movementNumber ?? null,
  };
}

async function normalizeWriteOffApproveResponse(
  payload: WriteOffApproveApiResponse | WriteOffApiDetail,
): Promise<InventoryWriteOffRecord> {
  if ('writeOff' in payload && payload.writeOff) {
    const normalized = normalizeWriteOffRecord(payload.writeOff);
    return {
      ...normalized,
      movementNumber:
        normalized.movementNumber ?? payload.movementResult?.movement?.movementNumber ?? null,
    };
  }

  return normalizeWriteOffRecord(payload as WriteOffApiDetail);
}

export interface StockIssueLineInputDto {
  itemId: string;
  requestedQty: number;
  lotId?: string | null;
  serializedAssetId?: string | null;
  /**
   * Grupo de seriales de la línea (contrato congelado v2, MOD12 S2 §5.1 en
   * `@iwana/shared`): uuids únicos; para ítems serializados su longitud debe
   * coincidir con `requestedQty`.
   */
  serializedAssetIds?: string[];
  condition?: StockBalanceCondition;
}

export interface CreateStockIssueDto {
  type: StockIssueType;
  sourceLocationId: string;
  destinationLocationId?: string | null;
  destinationRefId?: string | null;
  originRefId?: string | null;
  commercialRefId?: string | null;
  reason?: string | null;
  costCenter?: string | null;
  lines: StockIssueLineInputDto[];
  /** Un reintento con la misma clave y los mismos datos devuelve la salida ya creada. */
  idempotencyKey?: string;
}

export interface UpdateStockIssueDto extends Partial<Omit<CreateStockIssueDto, 'idempotencyKey'>> {
  status?: Exclude<
    StockIssueStatus,
    StockIssueStatus.CANCELLED | StockIssueStatus.DISPATCHED | StockIssueStatus.RECEIVED
  >;
}

export interface DispatchStockIssueDto {
  handoffMethod: string;
  handoffNotes?: string | null;
  handoffAttachments?: unknown[];
}

export interface ListStockIssuesParams {
  type?: StockIssueType;
  status?: StockIssueStatus;
  sourceLocationId?: string;
  destinationLocationId?: string;
  /** Ola 6: id, bodegas, refs, costCenter. */
  search?: string;
  /** Ola 6: offset; excluyente con cursor. */
  page?: number;
  cursor?: string;
  limit?: number;
}

export interface StockIssueLineRecord {
  id: string;
  tenantId: string;
  issueId: string;
  itemId: string;
  requestedQty: string;
  dispatchedQty: string | null;
  lotId: string | null;
  /**
   * Número de lote legible (lote capturado al registrar la compra).
   * Opcional: ausente = sin lote o lote huérfano.
   */
  lotNumber?: string | null;
  /**
   * Producto legible (enriquecido por el API; ausente = ítem huérfano).
   */
  itemSku?: string | null;
  itemName?: string | null;
  itemBrand?: string | null;
  itemModel?: string | null;
  serializedAssetId: string | null;
  /**
   * Grupo de seriales de la línea (lectura v2.1, MOD12 S2 §5.5, contrato
   * `StockIssueLineRecord` en `@iwana/shared`): id + número de serie
   * por elemento. Opcional en el transporte durante el despliegue del track B;
   * el cliente cae al singular de transición cuando aún no viaja.
   */
  serializedAssets?: StockIssueLineSerialRef[];
  condition: StockBalanceCondition;
  createdAt: string;
  updatedAt: string;
}

export interface StockIssueRecord {
  id: string;
  tenantId: string;
  type: StockIssueType;
  status: StockIssueStatus;
  sourceLocationId: string;
  destinationLocationId: string | null;
  destinationRefId: string | null;
  originRefId: string | null;
  commercialRefId: string | null;
  reason: string | null;
  costCenter: string | null;
  handoffMethod: string | null;
  handoffNotes: string | null;
  handoffAttachments: unknown[] | null;
  createdByUserId: string | null;
  dispatchedByUserId: string | null;
  closedAt: string | null;
  stockMovementId: string | null;
  linesCount?: number;
  /**
   * Origen y destino legibles (enriquecidos por el API en lista y detalle;
   * ausente = ubicación huérfana, el cliente degrada sin exponer el UUID).
   */
  sourceLocationCode?: string | null;
  sourceLocationName?: string | null;
  destinationLocationCode?: string | null;
  destinationLocationName?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StockIssueDetailRecord extends StockIssueRecord {
  lines: StockIssueLineRecord[];
  /**
   * Origen y destino legibles (enriquecidos por el API; ausente = huérfano).
   */
  sourceLocationCode?: string | null;
  sourceLocationName?: string | null;
  destinationLocationCode?: string | null;
  destinationLocationName?: string | null;
}

export interface ListStockCountsParams {
  status?: StockCountStatus;
  locationId?: string;
  /** Offset numerado (excluyente con `cursor`). */
  page?: number;
  cursor?: string;
  limit?: number;
}

export interface CreateStockCountDto {
  locationId: string;
  categoryId?: string | null;
  notes?: string | null;
}

export interface UpdateStockCountLineDto {
  id?: string;
  itemId?: string;
  lotId?: string | null;
  condition?: StockBalanceCondition;
  expectedQty?: number;
  /** `null` borra la cantidad ya anotada. */
  countedQty: number | null;
}

export interface UpdateStockCountDto {
  lines: UpdateStockCountLineDto[];
}

export interface StockCountLineRecord {
  id: string;
  tenantId: string;
  countId: string;
  itemId: string;
  lotId: string | null;
  condition: StockBalanceCondition;
  expectedQty: string;
  countedQty: string | null;
  variance: string | null;
  itemSku?: string | null;
  itemName?: string | null;
  createdAt: string;
}

export interface StockCountRecord {
  id: string;
  tenantId: string;
  countNumber: string;
  status: StockCountStatus;
  locationId: string;
  categoryId: string | null;
  notes: string | null;
  createdByUserId: string;
  closedByUserId: string | null;
  closedAt: string | null;
  stockMovementId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StockCountDetailRecord extends StockCountRecord {
  lines: StockCountLineRecord[];
}

export type PurchaseRequestKpiPreset =
  | 'pendingQuotes'
  | 'pendingApproval'
  | 'readyForPo'
  | 'pendingReceipt'
  | 'urgent'
  | 'overdue';

export interface ListPurchaseRequestsParams {
  status?: PurchaseRequestStatus;
  requestType?: PurchaseRequestType;
  priority?: PurchaseRequestPriority;
  requestingArea?: string;
  /** Ola 6: número, título o área. */
  search?: string;
  /** Ola 6: presets KPI del portal. */
  kpiPreset?: PurchaseRequestKpiPreset;
  /** Ola 6: offset; excluyente con cursor. */
  page?: number;
  cursor?: string;
  limit?: number;
}

export interface CreatePurchaseRequestLineDto {
  sourceKind: PurchaseRequestLineSourceKind;
  inventoryItemId?: string | null;
  freeTextDescription?: string | null;
  quantityRequested: number;
  unitOfMeasure: string;
  suggestedPartyRefId?: string | null;
  notes?: string | null;
}

export interface CreatePurchaseRequestDto {
  title: string;
  requestType: PurchaseRequestType;
  priority?: PurchaseRequestPriority;
  requestingArea: string;
  /** Opcional. Si se envía, mínimo 10 caracteres. */
  justification?: string;
  operationalRefType?: string | null;
  operationalRefId?: string | null;
  neededByDate?: string | null;
  notes?: string | null;
  lines: CreatePurchaseRequestLineDto[];
}

export interface AddSupplierQuoteLineDto {
  purchaseRequestLineId: string;
  unitCost: number;
}

export interface AddSupplierQuoteTaxDto {
  code: string;
  applies: boolean;
  rate?: number;
}

export interface AddSupplierQuoteDto {
  partyRefId: string;
  quoteNumber: string;
  amount?: number;
  shippingCost?: number;
  shippingArrangement?: 'FREE' | 'ON_INVOICE' | 'PAY_CARRIER';
  currency: string;
  validUntil?: string | null;
  notes?: string | null;
  rfqInvitationId?: string | null;
  lines?: AddSupplierQuoteLineDto[];
  taxes?: AddSupplierQuoteTaxDto[];
}

export interface UpdateSupplierQuoteDto {
  quoteNumber: string;
  amount?: number;
  shippingCost?: number;
  shippingArrangement?: 'FREE' | 'ON_INVOICE' | 'PAY_CARRIER';
  currency: string;
  validUntil?: string | null;
  notes?: string | null;
  lines?: AddSupplierQuoteLineDto[];
  taxes?: AddSupplierQuoteTaxDto[];
}

export interface CreateRfqDto {
  currency?: string;
  responseDeadline?: string | null;
  notes?: string | null;
}

export interface InviteSuppliersDto {
  partyRefIds: string[];
}

export interface DeclineInvitationDto {
  declineReason?: string | null;
}

export interface ApprovePurchaseRequestDto {
  notes?: string | null;
  exceptionReason?: string | null;
}

export interface RejectPurchaseRequestDto {
  reason: string;
}

export interface CancelPurchaseRequestDto {
  reason: string;
}

export interface UpdatePurchaseRequestDto {
  title?: string;
  priority?: PurchaseRequestPriority;
  requestingArea?: string;
  justification?: string;
  neededByDate?: string | null;
  notes?: string | null;
  lines?: CreatePurchaseRequestLineDto[];
}

export interface ClosePurchaseOrderDto {
  /** Obligatorio si la orden está recibida parcialmente. */
  reason: string;
}

export interface CancelPurchaseOrderDto {
  reason: string;
}

export interface PurchaseRequestLineAwardInput {
  purchaseRequestLineId: string;
  awardedPartyRefId: string;
  awardedQuantity: number;
  supplierQuoteId?: string | null;
  awardNotes?: string | null;
  /**
   * Costo unitario aportado por el cliente. SOLO viaja por la escotilla de
   * proveedor sin cotización (spec §7): en los demás casos lo deriva el
   * servidor y un valor divergente se rechaza con `UNIT_COST_MISMATCH`.
   */
  unitCost?: number | null;
}

/**
 * Respuesta de revocación de una adjudicación
 * (`DELETE /purchasing/requests/:id/awards/:awardId`, contrato
 * `RevokeAwardResponse` de Fase 30): estado de la línea tras eliminar la
 * adjudicación y cobertura derivada resultante.
 */
export interface RevokeAwardResponse {
  awardId: string;
  lineStatusAfter: PurchaseRequestLineStatus;
  coverage: PurchaseRequestAwardCoverage;
}

export interface CreatePurchaseRequestAwardsDto {
  awards: PurchaseRequestLineAwardInput[];
}

export interface PurchaseOrderLineInput {
  itemId: string;
  quantity: number;
  unitCost: number;
  purchaseRequestLineId?: string | null;
}

export interface PurchaseOrderBatchOrderInput {
  partyRefId: string;
  expectedDeliveryDate?: string | null;
  notes?: string | null;
  lines: PurchaseOrderLineInput[];
}

export interface CreatePurchaseOrderDto {
  purchaseRequestId: string;
  /** Modo legado: un proveedor + lines. Omitir si se usa `orders`. */
  partyRefId?: string;
  expectedDeliveryDate?: string | null;
  notes?: string | null;
  lines?: PurchaseOrderLineInput[];
  /** Modo batch: una OC por entrada (típicamente un proveedor). */
  orders?: PurchaseOrderBatchOrderInput[];
  status?: PurchaseOrderStatus;
}

export interface CreatePurchaseOrderBatchResult {
  orders: PurchaseOrderRecord[];
}

export type CreatePurchaseOrderResult = PurchaseOrderRecord | CreatePurchaseOrderBatchResult;

export interface ReceivePurchaseOrderLineDto {
  purchaseOrderLineId: string;
  itemId: string;
  quantityReceived: number;
  quantityShortage?: number;
  quantityDamaged?: number;
  lotNumber?: string | null;
  expiryDate?: string | null;
  serialNumbers?: string[];
  unitCost?: number | null;
  condition?: StockBalanceCondition;
}

export interface ReceivePurchaseOrderDto {
  destinationLocationId: string;
  receivedAt?: string | null;
  notes?: string | null;
  lines: ReceivePurchaseOrderLineDto[];
  status?: GoodsReceiptStatus;
  /** Máx. 160. Misma clave y datos devuelve la recepción ya registrada; otros datos, 409. */
  idempotencyKey?: string;
}

function buildInventoryQuery(params?: Record<string, string | undefined>): string {
  const searchParams = new URLSearchParams();
  Object.entries(params ?? {}).forEach(([key, value]) => {
    if (value) {
      searchParams.set(key, value);
    }
  });

  const query = searchParams.toString();
  return query ? `?${query}` : '';
}

/** Cambio de una unidad móvil: la API devuelve la unidad como quedó. */
function postMobileUnit(path: string, dto: object, method: 'POST' | 'PATCH' = 'POST') {
  return request<MobileUnitDetail>(`/inventory/mobile-units/${path}`, {
    method,
    body: JSON.stringify(dto),
    returnFullResponse: true,
  });
}

export const inventoryApi = {
  /** Unidades móviles (ADR-123). */
  mobileUnits: {
    list: (
      params: {
        page?: number;
        limit?: number;
        search?: string;
        status?: MobileUnitListStatus;
      } = {},
      tenantSlug?: string,
    ) =>
      request<MobileUnitListResponse>(
        `/inventory/mobile-units${buildInventoryQuery({
          page: params.page !== undefined ? String(params.page) : undefined,
          limit: params.limit !== undefined ? String(params.limit) : undefined,
          search: params.search,
          status: params.status,
        })}`,
        { returnFullResponse: true },
        tenantSlug,
      ),
    get: (id: string, tenantSlug?: string) =>
      request<MobileUnitDetail>(
        `/inventory/mobile-units/${encodeURIComponent(id)}`,
        { returnFullResponse: true },
        tenantSlug,
      ),
    people: (tenantSlug?: string) =>
      request<MobileUnitCandidatesResponse>(
        '/inventory/mobile-units/people',
        { returnFullResponse: true },
        tenantSlug,
      ),
    create: (dto: CreateMobileUnitInput, tenantSlug?: string) =>
      request<MobileUnitDetail>(
        '/inventory/mobile-units',
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),
    update: (id: string, dto: UpdateMobileUnitInput, tenantSlug?: string) =>
      request<MobileUnitDetail>(
        `/inventory/mobile-units/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),
    close: (id: string, tenantSlug?: string) =>
      request<MobileUnitDetail>(
        `/inventory/mobile-units/${encodeURIComponent(id)}/close`,
        { method: 'POST', returnFullResponse: true },
        tenantSlug,
      ),
    openHandover: (id: string, dto: OpenMobileUnitHandoverInput) =>
      postMobileUnit(`${encodeURIComponent(id)}/handovers`, dto),
    cancelHandover: (id: string, handoverId: string, dto: MobileUnitReasonInput) =>
      postMobileUnit(
        `${encodeURIComponent(id)}/handovers/${encodeURIComponent(handoverId)}/cancel`,
        dto,
      ),
    openSupport: (id: string, dto: OpenMobileUnitAbsenceInput) =>
      postMobileUnit(`${encodeURIComponent(id)}/supports`, dto),
    openAway: (id: string, dto: OpenMobileUnitAbsenceInput) =>
      postMobileUnit(`${encodeURIComponent(id)}/absences`, dto),
    changeReturn: (absenceId: string, dto: UpdateMobileUnitAbsenceInput) =>
      postMobileUnit(`absences/${encodeURIComponent(absenceId)}`, dto, 'PATCH'),
    endAbsence: (absenceId: string, dto: EndMobileUnitAbsenceInput = {}) =>
      postMobileUnit(`absences/${encodeURIComponent(absenceId)}/end`, dto),
    voidSupport: (absenceId: string, dto: MobileUnitReasonInput) =>
      postMobileUnit(`absences/${encodeURIComponent(absenceId)}/void`, dto),
    resolveDifference: (confirmationId: string, dto: ResolveMobileUnitDifferenceInput) =>
      postMobileUnit(`confirmations/${encodeURIComponent(confirmationId)}/resolve`, dto),
    closeWithout: (confirmationId: string, dto: MobileUnitReasonInput) =>
      postMobileUnit(`confirmations/${encodeURIComponent(confirmationId)}/close-without`, dto),
    responders: (id: string, params: { occurredOn: string; occurredTime?: string }) =>
      request<MobileUnitRespondersPreview>(
        `/inventory/mobile-units/${encodeURIComponent(id)}/responders${buildInventoryQuery(params)}`,
        { returnFullResponse: true },
      ),
  },

  /** Lo de la propia persona (ADR-123 D9). */
  myUnit: {
    get: () => request<MyUnit>('/inventory/my-unit', { returnFullResponse: true }),
    confirm: (confirmationId: string, version?: string) =>
      request<MyUnitConfirmation>(
        `/inventory/my-unit/confirmations/${encodeURIComponent(confirmationId)}/confirm`,
        {
          method: 'POST',
          body: JSON.stringify(version ? { version } : {}),
          returnFullResponse: true,
        },
      ),
    reportDifference: (confirmationId: string, dto: ReportMyUnitDifferenceInput) =>
      request<MyUnitConfirmation>(
        `/inventory/my-unit/confirmations/${encodeURIComponent(confirmationId)}/difference`,
        {
          method: 'POST',
          body: JSON.stringify(dto),
          returnFullResponse: true,
        },
      ),
  },

  listItems: (params?: ListInventoryItemsParams, tenantSlug?: string) =>
    request<InventoryPaginatedList<InventoryItemRecord>>(
      `/inventory/items${buildInventoryQuery({
        search: params?.search,
        categoryId: params?.categoryId,
        category: params?.category,
        itemKind: params?.itemKind,
        trackingMode: params?.trackingMode,
        status: params?.status,
        purchasable:
          params?.purchasable === true
            ? 'true'
            : params?.purchasable === false
              ? 'false'
              : undefined,
        preferredSupplierRefId: params?.preferredSupplierRefId,
        commercialReferenceId: params?.commercialReferenceId,
        belowMinimum: params?.belowMinimum === true ? 'true' : undefined,
        stockLocationId: params?.stockLocationId,
        cursor: params?.cursor,
        limit: params?.limit != null ? String(params.limit) : undefined,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  /**
   * Lookup typeahead E-4 para pickers (`SearchablePicker`).
   * Respuesta `{ data: { id, label, sublabel }[], total }` — sin ListMeta.
   */
  searchItemsForPicker: (
    params: { q: string; status?: string; limit?: number },
    options?: Pick<RequestOptions, 'signal'>,
    tenantSlug?: string,
  ) => {
    const searchParams = new URLSearchParams();
    searchParams.set('q', params.q);
    if (params.status) searchParams.set('status', params.status);
    if (params.limit !== undefined) searchParams.set('limit', String(params.limit));

    return request<PickerSearchResponse>(
      `/inventory/items/search?${searchParams.toString()}`,
      {
        returnFullResponse: true,
        ...(options?.signal ? { signal: options.signal } : {}),
      },
      tenantSlug,
    );
  },

  getItem: (id: string, tenantSlug?: string) =>
    request<InventoryItemRecord>(
      `/inventory/items/${id}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  createItem: (dto: CreateInventoryItemDto, tenantSlug?: string) =>
    request<InventoryItemRecord>(
      '/inventory/items',
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  updateItem: (id: string, dto: UpdateInventoryItemDto, tenantSlug?: string) =>
    request<InventoryItemRecord>(
      `/inventory/items/${id}`,
      { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  deleteItem: (id: string, tenantSlug?: string) =>
    request<void>(
      `/inventory/items/${id}`,
      { method: 'DELETE', returnFullResponse: true },
      tenantSlug,
    ),

  listCatalogOptions: (params?: ListCatalogOptionsParams, tenantSlug?: string) =>
    request<InventoryCatalogOptionRecord[]>(
      `/inventory/items/catalog/options${buildInventoryQuery({
        search: params?.search,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  /** Lista categorías de inventario (cursor + total, ADR-064). */
  listCategories: (params?: ListInventoryCategoriesParams, tenantSlug?: string) =>
    request<InventoryPaginatedList<InventoryCategoryRecord>>(
      `/inventory/categories${buildInventoryQuery({
        search: params?.search,
        status: params?.status,
        cursor: params?.cursor,
        limit: params?.limit !== undefined ? String(params.limit) : undefined,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  suggestCategoryPrefix: (params: SuggestInventoryCategoryPrefixParams, tenantSlug?: string) =>
    request<SuggestInventoryCategoryPrefixResult>(
      `/inventory/categories/suggest-prefix${buildInventoryQuery({
        name: params.name,
        codePrefix: params.codePrefix,
        excludeCategoryId: params.excludeCategoryId,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  getCategory: (id: string, tenantSlug?: string) =>
    request<InventoryCategoryRecord>(
      `/inventory/categories/${id}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  createCategory: (dto: CreateInventoryCategoryDto, tenantSlug?: string) =>
    request<InventoryCategoryRecord>(
      '/inventory/categories',
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  updateCategory: (id: string, dto: UpdateInventoryCategoryDto, tenantSlug?: string) =>
    request<InventoryCategoryRecord>(
      `/inventory/categories/${id}`,
      { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  listLocations: (params?: ListStockLocationsParams, tenantSlug?: string) =>
    request<InventoryPaginatedList<StockLocationRecord>>(
      `/inventory/locations${buildInventoryQuery({
        type: params?.type,
        status: params?.status,
        responsibleRefId: params?.responsibleRefId,
        search: params?.search,
        custody: params?.custody,
        statusGroup: params?.statusGroup,
        withStock: params?.withStock === true ? 'true' : undefined,
        cursor: params?.cursor,
        limit: params?.limit != null ? String(params.limit) : undefined,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  /**
   * Custodia activa del ejecutor: equipos serializados y materiales con stock.
   * Contrato congelado v1; `page`/`limit` aplican a ambas colecciones y sin
   * custodia activa responde 200 con `location` null y colecciones vacías.
   */
  getExecutorCustody: (
    responsibleRefId: string,
    params?: { page?: number; limit?: number },
    tenantSlug?: string,
  ) =>
    request<ExecutorCustodyResponse>(
      `/inventory/custody${buildInventoryQuery({
        responsibleRefId,
        page: params?.page !== undefined ? String(params.page) : undefined,
        limit: params?.limit !== undefined ? String(params.limit) : undefined,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  /**
   * Equipos, materiales e historial de equipos de un suscriptor (contrato A1 v1.0,
   * spec 2026-11-16 equipos del suscriptor §2.1). La primera llamada va sin parámetros;
   * las páginas siguientes repiten la ruta con la página de la sección que se pide.
   * Suscriptor vacío o de otro tenant: 200 con colecciones vacías.
   */
  getSubscriberEquipment: (
    subscriberRefId: string,
    params?: SubscriberEquipmentQuery,
    tenantSlug?: string,
  ) =>
    request<SubscriberEquipmentResponse>(
      `/inventory/subscribers/${encodeURIComponent(subscriberRefId)}/equipment${buildInventoryQuery(
        {
          materialsPage:
            params?.materialsPage !== undefined ? String(params.materialsPage) : undefined,
          materialsLimit:
            params?.materialsLimit !== undefined ? String(params.materialsLimit) : undefined,
          historyPage: params?.historyPage !== undefined ? String(params.historyPage) : undefined,
          historyLimit:
            params?.historyLimit !== undefined ? String(params.historyLimit) : undefined,
          historyAssetId: params?.historyAssetId,
        },
      )}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  /**
   * Lookup typeahead E-4 — ubicaciones / bodegas.
   * Label = nombre; sublabel = código.
   */
  searchLocationsForPicker: (
    params: { q: string; status?: string; limit?: number },
    options?: Pick<RequestOptions, 'signal'>,
    tenantSlug?: string,
  ) => {
    const searchParams = new URLSearchParams();
    searchParams.set('q', params.q);
    if (params.status) searchParams.set('status', params.status);
    if (params.limit !== undefined) searchParams.set('limit', String(params.limit));

    return request<PickerSearchResponse>(
      `/inventory/locations/search?${searchParams.toString()}`,
      {
        returnFullResponse: true,
        ...(options?.signal ? { signal: options.signal } : {}),
      },
      tenantSlug,
    );
  },

  createLocation: (dto: CreateStockLocationDto, tenantSlug?: string) =>
    request<StockLocationRecord>(
      '/inventory/locations',
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  updateLocation: (id: string, dto: UpdateStockLocationDto, tenantSlug?: string) =>
    request<StockLocationRecord>(
      `/inventory/locations/${id}`,
      { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  listAssets: (params?: ListSerializedAssetsParams, tenantSlug?: string) =>
    request<InventoryPaginatedList<SerializedAssetRecord>>(
      `/inventory/assets${buildInventoryQuery({
        itemId: params?.itemId,
        status: params?.status,
        locationId: params?.locationId,
        serialNumber: params?.serialNumber,
        excludeDamaged: params?.excludeDamaged ? 'true' : undefined,
        page: params?.page != null ? String(params.page) : undefined,
        cursor: params?.cursor,
        limit: params?.limit != null ? String(params.limit) : undefined,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  /**
   * Lookup typeahead E-4 — activos serializados.
   * Label = serial|tag; sublabel = SKU ….
   */
  searchAssetsForPicker: (
    params: { q: string; limit?: number },
    options?: Pick<RequestOptions, 'signal'>,
    tenantSlug?: string,
  ) => {
    const searchParams = new URLSearchParams();
    searchParams.set('q', params.q);
    if (params.limit !== undefined) searchParams.set('limit', String(params.limit));

    return request<PickerSearchResponse>(
      `/inventory/assets/search?${searchParams.toString()}`,
      {
        returnFullResponse: true,
        ...(options?.signal ? { signal: options.signal } : {}),
      },
      tenantSlug,
    );
  },

  getAsset: (id: string, params?: GetSerializedAssetParams, tenantSlug?: string) =>
    request<SerializedAssetDetailRecord>(
      `/inventory/assets/${id}${buildInventoryQuery({
        lifecyclePage: params?.lifecyclePage != null ? String(params.lifecyclePage) : undefined,
        lifecycleLimit: params?.lifecycleLimit != null ? String(params.lifecycleLimit) : undefined,
        movementsPage: params?.movementsPage != null ? String(params.movementsPage) : undefined,
        movementsLimit: params?.movementsLimit != null ? String(params.movementsLimit) : undefined,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  finishAssetTesting: (id: string, dto: FinishTestingRequest, tenantSlug?: string) =>
    request<AssetReviewResponse>(
      `/inventory/assets/${id}/finish-testing`,
      { method: 'POST', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  finishAssetRepair: (id: string, dto: FinishRepairRequest, tenantSlug?: string) =>
    request<AssetReviewResponse>(
      `/inventory/assets/${id}/finish-repair`,
      { method: 'POST', body: JSON.stringify(dto) },
      tenantSlug,
    ),

  listUsefulLifeAlerts: (params?: ListUsefulLifeAlertsParams, tenantSlug?: string) =>
    request<PaginatedUsefulLifeAlerts>(
      `/inventory/assets/useful-life-alerts${buildInventoryQuery({
        status: params?.status,
        page: params?.page != null ? String(params.page) : undefined,
        pageSize: params?.pageSize != null ? String(params.pageSize) : undefined,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  listLoans: (params?: ListAssetLoansParams, tenantSlug?: string) =>
    request<PaginatedAssetLoans>(
      `/inventory/loans${buildInventoryQuery({
        status: params?.status,
        subscriberRefId: params?.subscriberRefId,
        contractRefId: params?.contractRefId,
        serializedAssetId: params?.serializedAssetId,
        page: params?.page != null ? String(params.page) : undefined,
        limit: params?.limit != null ? String(params.limit) : undefined,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  listBalances: (params?: ListStockBalancesParams, tenantSlug?: string) =>
    request<InventoryPaginatedList<StockBalanceRecord>>(
      `/inventory/balances${buildInventoryQuery({
        itemId: params?.itemId,
        locationId: params?.locationId,
        condition: params?.condition,
        cursor: params?.cursor,
        limit: params?.limit != null ? String(params.limit) : undefined,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  /**
   * Ítems elegibles para salida desde una bodega (B1 S1, SPEC §5.2).
   * Contrato congelado `StockIssuePickableItem` (`@iwana/shared`): el FE consume
   * este endpoint vía mocks tipados del contrato mientras el BE lo despliega; el
   * binding final es solo esta función (capa de fetch sustituible).
   */
  listPickableItems: (
    params: ListPickableItemsParams,
    options?: Pick<RequestOptions, 'signal'>,
    tenantSlug?: string,
  ) =>
    request<InventoryPaginatedList<StockIssuePickableItem>>(
      `/inventory/issues/pickable-items${buildInventoryQuery({
        sourceLocationId: params.sourceLocationId,
        q: params.q?.trim() ? params.q.trim() : undefined,
        scope: params.scope,
        cursor: params.cursor,
        page: params.page != null ? String(params.page) : undefined,
        limit: params.limit != null ? String(params.limit) : undefined,
      })}`,
      {
        returnFullResponse: true,
        ...(options?.signal ? { signal: options.signal } : {}),
      },
      tenantSlug,
    ),

  listMovements: (params?: ListStockMovementsParams, tenantSlug?: string) =>
    request<PaginatedStockMovements>(
      `/inventory/movements${buildInventoryQuery({
        itemId: params?.itemId,
        locationId: params?.locationId,
        serializedAssetId: params?.serializedAssetId,
        origin: params?.origin,
        dateFrom: params?.dateFrom,
        dateTo: params?.dateTo,
        search: params?.search,
        page: params?.page != null ? String(params.page) : undefined,
        limit: params?.limit != null ? String(params.limit) : undefined,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  listReplenishmentSuggestions: (tenantSlug?: string) =>
    request<ReplenishmentSuggestionRecord[]>(
      '/inventory/replenishment/suggestions',
      { returnFullResponse: true },
      tenantSlug,
    ),

  getMovement: (id: string, tenantSlug?: string) =>
    request<StockMovementKardexRecord>(
      `/inventory/movements/${id}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  createAdjustment: (dto: CreateStockAdjustmentDto, tenantSlug?: string) =>
    request<StockMovementResultRecord>(
      '/inventory/adjustments',
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  /** Material sin serial que pasa de dañado a reacondicionado. */
  refurbishMaterial: (dto: RefurbishMaterialRequest, tenantSlug?: string) =>
    request<StockMovementResultRecord>(
      '/inventory/refurbishments',
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  dashboard: (tenantSlug?: string) =>
    request<InventoryDashboardSummary>(
      '/inventory/dashboard',
      { returnFullResponse: true },
      tenantSlug,
    ),

  /** Existencias por producto. Un parámetro vacío no viaja: el servidor responde 400. */
  stockOverview: (params: StockOverviewParams = {}, tenantSlug?: string) =>
    request<StockOverviewResponse>(
      `/inventory/stock-overview${buildInventoryQuery({
        search: params.search,
        level: params.level,
        stockLocationId: params.stockLocationId,
        custody: params.custody ? 'true' : undefined,
        sortBy: params.sortBy,
        sortDir: params.sortDir,
        page: params.page !== undefined ? String(params.page) : undefined,
        limit: params.limit !== undefined ? String(params.limit) : undefined,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  stockBreakdown: (itemId: string, tenantSlug?: string) =>
    request<StockBreakdownResponse>(
      `/inventory/stock-overview/${encodeURIComponent(itemId)}/breakdown`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  custodySummary: (params: { page?: number; limit?: number } = {}, tenantSlug?: string) =>
    request<CustodySummaryResponse>(
      `/inventory/custody/summary${buildInventoryQuery({
        page: params.page !== undefined ? String(params.page) : undefined,
        limit: params.limit !== undefined ? String(params.limit) : undefined,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  transfer: (dto: TransferStockDto, tenantSlug?: string) =>
    request<StockMovementResultRecord>(
      '/inventory/transfers',
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  sale: (dto: SaleMovementDto, tenantSlug?: string) =>
    request<StockMovementResultRecord>(
      '/inventory/movements/sale',
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  registerReturn: (dto: ReturnAssetDto, tenantSlug?: string) =>
    request<StockMovementResultRecord>(
      '/inventory/returns',
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  writeOff: async (dto: WriteOffAssetDto, tenantSlug?: string) =>
    normalizeWriteOffRecord(
      await request<WriteOffApiDetail>(
        '/inventory/write-offs',
        { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
        tenantSlug,
      ),
    ),

  writeOffs: {
    list: async (params?: ListWriteOffsParams, tenantSlug?: string) => {
      const response = await request<InventoryPaginatedList<WriteOffApiDetail>>(
        `/inventory/write-offs${buildInventoryQuery({
          status: params?.status,
          reason: params?.reason,
          itemId: params?.itemId,
          serializedAssetId: params?.serializedAssetId,
          dateFrom: params?.dateFrom,
          dateTo: params?.dateTo,
          page: params?.page != null ? String(params.page) : undefined,
          limit: params?.limit != null ? String(params.limit) : undefined,
        })}`,
        { returnFullResponse: true },
        tenantSlug,
      );

      return {
        ...response,
        data: response.data.map(normalizeWriteOffRecord),
      };
    },

    get: async (id: string, tenantSlug?: string) =>
      normalizeWriteOffRecord(
        await request<WriteOffApiDetail>(
          `/inventory/write-offs/${id}`,
          { returnFullResponse: true },
          tenantSlug,
        ),
      ),

    approve: async (id: string, tenantSlug?: string) =>
      normalizeWriteOffApproveResponse(
        await request<WriteOffApproveApiResponse>(
          `/inventory/write-offs/${id}/approve`,
          { method: 'POST', body: JSON.stringify({}), returnFullResponse: true },
          tenantSlug,
        ),
      ),

    reject: async (id: string, dto?: RejectWriteOffDto, tenantSlug?: string) =>
      normalizeWriteOffRecord(
        await request<WriteOffApiDetail>(
          `/inventory/write-offs/${id}/reject`,
          { method: 'POST', body: JSON.stringify(dto ?? {}), returnFullResponse: true },
          tenantSlug,
        ),
      ),
  },

  createCounterPurchase: (dto: CreateCounterPurchaseDto, tenantSlug?: string) =>
    request<StockMovementResultRecord>(
      '/inventory/counter-purchases',
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  /** Totales del tenant por estado, sin filtros. Respuesta plana. */
  getIssueSummary: (tenantSlug?: string) =>
    request<StockIssueSummary>(
      '/inventory/issues/summary',
      { returnFullResponse: true },
      tenantSlug,
    ),

  listIssues: (params?: ListStockIssuesParams, tenantSlug?: string) =>
    request<InventoryPaginatedList<StockIssueRecord>>(
      `/inventory/issues${buildInventoryQuery({
        type: params?.type,
        status: params?.status,
        sourceLocationId: params?.sourceLocationId,
        destinationLocationId: params?.destinationLocationId,
        search: params?.search,
        page: params?.page != null ? String(params.page) : undefined,
        cursor: params?.cursor,
        limit: params?.limit != null ? String(params.limit) : undefined,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  createIssue: (dto: CreateStockIssueDto, tenantSlug?: string) =>
    request<StockIssueDetailRecord>(
      '/inventory/issues',
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  getIssue: (id: string, tenantSlug?: string) =>
    request<StockIssueDetailRecord>(
      `/inventory/issues/${id}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  updateIssue: (id: string, dto: UpdateStockIssueDto, tenantSlug?: string) =>
    request<StockIssueDetailRecord>(
      `/inventory/issues/${id}`,
      { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  cancelIssue: (id: string, tenantSlug?: string) =>
    request<StockIssueRecord>(
      `/inventory/issues/${id}/cancel`,
      { method: 'POST', body: JSON.stringify({}), returnFullResponse: true },
      tenantSlug,
    ),

  dispatchIssue: (id: string, dto: DispatchStockIssueDto, tenantSlug?: string) =>
    request<StockIssueDetailRecord>(
      `/inventory/issues/${id}/dispatch`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  listCounts: (params?: ListStockCountsParams, tenantSlug?: string) =>
    request<InventoryPaginatedList<StockCountRecord>>(
      `/inventory/counts${buildInventoryQuery({
        status: params?.status,
        locationId: params?.locationId,
        page: params?.page != null ? String(params.page) : undefined,
        cursor: params?.cursor,
        limit: params?.limit != null ? String(params.limit) : undefined,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  /** Totales del tenant por estado. «En conteo» incluye los conteos abiertos. */
  getCountSummary: (tenantSlug?: string) =>
    request<StockCountSummary>(
      '/inventory/counts/summary',
      { returnFullResponse: true },
      tenantSlug,
    ),

  createCount: (dto: CreateStockCountDto, tenantSlug?: string) =>
    request<StockCountDetailRecord>(
      '/inventory/counts',
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  getCount: (id: string, tenantSlug?: string) =>
    request<StockCountDetailRecord>(
      `/inventory/counts/${id}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  updateCount: (id: string, dto: UpdateStockCountDto, tenantSlug?: string) =>
    request<StockCountDetailRecord>(
      `/inventory/counts/${id}`,
      { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  closeCount: (id: string, tenantSlug?: string) =>
    request<StockCountDetailRecord>(
      `/inventory/counts/${id}/close`,
      { method: 'POST', body: JSON.stringify({}), returnFullResponse: true },
      tenantSlug,
    ),

  cancelCount: (id: string, tenantSlug?: string) =>
    request<StockCountRecord>(
      `/inventory/counts/${id}/cancel`,
      { method: 'POST', body: JSON.stringify({}), returnFullResponse: true },
      tenantSlug,
    ),
};

export const purchasingApi = {
  /** Totales del tenant por indicador, sin filtros. Respuesta plana. */
  getRequestSummary: (tenantSlug?: string) =>
    request<PurchaseRequestSummary>(
      '/purchasing/requests/summary',
      { returnFullResponse: true },
      tenantSlug,
    ),

  listRequests: (params?: ListPurchaseRequestsParams, tenantSlug?: string) =>
    request<InventoryPaginatedList<PurchaseRequestRecord>>(
      `/purchasing/requests${buildInventoryQuery({
        status: params?.status,
        requestType: params?.requestType,
        priority: params?.priority,
        requestingArea: params?.requestingArea,
        search: params?.search,
        kpiPreset: params?.kpiPreset,
        page: params?.page != null ? String(params.page) : undefined,
        cursor: params?.cursor,
        limit: params?.limit != null ? String(params.limit) : undefined,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  getRequestDetail: (id: string, tenantSlug?: string) =>
    request<PurchaseRequestDetailRecord>(
      `/purchasing/requests/${id}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  /**
   * Presets PURCHASE para el panel de compra de mostrador (Fase 26).
   * El panel es 100% props-driven: `PurchaseWorkspace` los carga al abrir el
   * modo counter-purchase. Nunca llamar `/taxation/` desde la UI de inventory.
   */
  getTaxPresets: (tenantSlug?: string) =>
    request<PurchaseTaxPresetRecord[]>(
      '/purchasing/tax-presets',
      { returnFullResponse: true },
      tenantSlug,
    ),

  createRequest: (dto: CreatePurchaseRequestDto, tenantSlug?: string) =>
    request<PurchaseRequestRecord>(
      '/purchasing/requests',
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  updateRequest: (id: string, dto: UpdatePurchaseRequestDto, tenantSlug?: string) =>
    request<PurchaseRequestRecord>(
      `/purchasing/requests/${id}`,
      { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  addQuote: (id: string, dto: AddSupplierQuoteDto, tenantSlug?: string) =>
    request<SupplierQuoteRecord>(
      `/purchasing/requests/${id}/quotes`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  updateQuote: (id: string, quoteId: string, dto: UpdateSupplierQuoteDto, tenantSlug?: string) =>
    request<SupplierQuoteRecord>(
      `/purchasing/requests/${id}/quotes/${quoteId}`,
      { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  approveRequest: (id: string, dto: ApprovePurchaseRequestDto, tenantSlug?: string) =>
    request<PurchaseRequestRecord>(
      `/purchasing/requests/${id}/approve`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  rejectRequest: (id: string, dto: RejectPurchaseRequestDto, tenantSlug?: string) =>
    request<PurchaseRequestRecord>(
      `/purchasing/requests/${id}/reject`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  cancelRequest: (id: string, dto: CancelPurchaseRequestDto, tenantSlug?: string) =>
    request<PurchaseRequestRecord>(
      `/purchasing/requests/${id}/cancel`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  createAwards: (id: string, dto: CreatePurchaseRequestAwardsDto, tenantSlug?: string) =>
    request<PurchaseRequestLineAwardRecord[]>(
      `/purchasing/requests/${id}/awards`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  /**
   * Revoca una adjudicación sin orden viva (Fase 30, spec §6.5): el servidor
   * es la autoridad y responde 409 `AWARD_ALREADY_ORDERED` si hay línea de
   * orden viva. Nunca importa nada de `apps/api`: la forma vive en el
   * contrato congelado `purchase-award-matrix.contract.ts`.
   */
  revokeAward: (id: string, awardId: string, tenantSlug?: string) =>
    request<RevokeAwardResponse>(
      `/purchasing/requests/${id}/awards/${awardId}`,
      { method: 'DELETE', returnFullResponse: true },
      tenantSlug,
    ),

  getProviderSummary: (partyRefId: string, tenantSlug?: string) =>
    request<SupplierSummaryRecord>(
      `/purchasing/providers/${partyRefId}/summary`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  searchSuppliers: (
    params?: ListSuppliersParams,
    tenantSlug?: string,
    options?: Pick<RequestOptions, 'signal'>,
  ) =>
    request<SupplierSearchResultRecord>(
      `/purchasing/providers${buildInventoryQuery({
        search: params?.search,
        page: params?.page ? String(params.page) : undefined,
      })}`,
      {
        returnFullResponse: true,
        ...(options?.signal ? { signal: options.signal } : {}),
      },
      tenantSlug,
    ),

  createSupplier: (dto: CreateSupplierDto, tenantSlug?: string) =>
    request<SupplierProfileRecord>(
      '/purchasing/suppliers',
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  listSuppliers: (params?: ListSupplierProfilesParams, tenantSlug?: string) =>
    request<SupplierProfileListResult>(
      `/purchasing/suppliers${buildInventoryQuery({
        status: params?.status,
        search: params?.search,
        page: params?.page ? String(params.page) : undefined,
        limit: params?.limit ? String(params.limit) : undefined,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  lookupSupplierByDocument: (params: LookupSupplierByDocumentParams, tenantSlug?: string) =>
    request<LookupSupplierByDocumentResult>(
      `/purchasing/suppliers/lookup${buildInventoryQuery({
        documentType: params.documentType,
        documentNumber: params.documentNumber,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  getSupplier: (partyRefId: string, tenantSlug?: string) =>
    request<SupplierProfileRecord>(
      `/purchasing/suppliers/${partyRefId}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  updateSupplier: (partyRefId: string, dto: UpdateSupplierDto, tenantSlug?: string) =>
    request<SupplierProfileRecord>(
      `/purchasing/suppliers/${partyRefId}`,
      { method: 'PATCH', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  setSupplierStatus: (partyRefId: string, dto: SetSupplierStatusDto, tenantSlug?: string) =>
    request<SupplierProfileRecord>(
      `/purchasing/suppliers/${partyRefId}/status`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  createOrder: (dto: CreatePurchaseOrderDto, tenantSlug?: string) =>
    request<CreatePurchaseOrderResult>(
      '/purchasing/orders',
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  listOrders: (params?: ListPurchaseOrdersParams, tenantSlug?: string) =>
    request<InventoryPaginatedList<PurchaseOrderRecord>>(
      `/purchasing/orders${buildInventoryQuery({
        status: params?.status,
        purchaseRequestId: params?.purchaseRequestId,
        page: params?.page != null ? String(params.page) : undefined,
        limit: params?.limit != null ? String(params.limit) : undefined,
      })}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  getOrder: (id: string, tenantSlug?: string) =>
    request<PurchaseOrderDetailRecord>(
      `/purchasing/orders/${id}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  receiveOrder: (id: string, dto: ReceivePurchaseOrderDto, tenantSlug?: string) =>
    request<GoodsReceiptResultRecord>(
      `/purchasing/orders/${id}/receipts`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  approveOrder: (id: string, tenantSlug?: string) =>
    request<PurchaseOrderRecord>(
      `/purchasing/orders/${id}/approve`,
      { method: 'POST', returnFullResponse: true },
      tenantSlug,
    ),

  cancelOrder: (id: string, dto: CancelPurchaseOrderDto, tenantSlug?: string) =>
    request<PurchaseOrderRecord>(
      `/purchasing/orders/${id}/cancel`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  closeOrder: (id: string, dto?: ClosePurchaseOrderDto, tenantSlug?: string) =>
    request<PurchaseOrderRecord>(
      `/purchasing/orders/${id}/close`,
      {
        method: 'POST',
        ...(dto ? { body: JSON.stringify(dto) } : {}),
        returnFullResponse: true,
      },
      tenantSlug,
    ),

  createRfq: (purchaseRequestId: string, dto: CreateRfqDto, tenantSlug?: string) =>
    request<PurchaseRfqRecord>(
      `/purchasing/requests/${purchaseRequestId}/rfq`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  inviteSuppliers: (rfqId: string, dto: InviteSuppliersDto, tenantSlug?: string) =>
    request<PurchaseRfqInvitationRecord[]>(
      `/purchasing/rfqs/${rfqId}/invitations`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  sendRfq: (rfqId: string, tenantSlug?: string) =>
    request<PurchaseRfqRecord>(
      `/purchasing/rfqs/${rfqId}/send`,
      { method: 'POST', returnFullResponse: true },
      tenantSlug,
    ),

  closeRfq: (rfqId: string, tenantSlug?: string) =>
    request<PurchaseRfqRecord>(
      `/purchasing/rfqs/${rfqId}/close`,
      { method: 'POST', returnFullResponse: true },
      tenantSlug,
    ),

  declineInvitation: (
    rfqId: string,
    invitationId: string,
    dto: DeclineInvitationDto,
    tenantSlug?: string,
  ) =>
    request<PurchaseRfqInvitationRecord>(
      `/purchasing/rfqs/${rfqId}/invitations/${invitationId}/decline`,
      { method: 'POST', body: JSON.stringify(dto), returnFullResponse: true },
      tenantSlug,
    ),

  getRfq: (rfqId: string, tenantSlug?: string) =>
    request<PurchaseRfqDetailRecord>(
      `/purchasing/rfqs/${rfqId}`,
      { returnFullResponse: true },
      tenantSlug,
    ),

  downloadRfqInvitationsZip: (rfqId: string, tenantSlug?: string) =>
    requestFile(
      `/purchasing/rfqs/${rfqId}/invitations/pdf.zip`,
      `RFQ-${rfqId}-cotizaciones.zip`,
      tenantSlug,
    ),

  downloadRfqInvitationPdf: (rfqId: string, invitationId: string, tenantSlug?: string) =>
    requestFile(
      `/purchasing/rfqs/${rfqId}/invitations/${invitationId}/pdf`,
      `RFQ-${rfqId}-${invitationId}.pdf`,
      tenantSlug,
    ),

  /**
   * PDF de una orden de compra (Fase 31): documento para enviar al proveedor
   * por el canal habitual. Mismo contrato binario que las descargas de RFQ.
   */
  downloadPurchaseOrderPdf: (purchaseOrderId: string, tenantSlug?: string) =>
    requestFile(
      `/purchasing/orders/${purchaseOrderId}/pdf`,
      `orden-${purchaseOrderId}.pdf`,
      tenantSlug,
    ),

  /**
   * ZIP con el PDF de cada orden viva de la solicitud (Fase 31): una descarga
   * cuando la adjudicación generó N órdenes (una por proveedor).
   */
  downloadRequestOrdersZip: (requestId: string, tenantSlug?: string) =>
    requestFile(
      `/purchasing/requests/${requestId}/orders/pdf.zip`,
      `solicitud-${requestId}-ordenes.zip`,
      tenantSlug,
    ),
};

// Cliente tipado de Habeas Data. Las respuestas de detalle se validan contra el
// schema compartido para detectar cualquier deriva entre portal y API.
export const privacyApi = {
  listRetentionPolicies: async (): Promise<RetentionPolicy[]> =>
    retentionPolicySchema.array().parse(await request<unknown>('/privacy/retention-policies')),

  listRequests: async (
    params: {
      kind?: RequestKind;
      status?: RequestStatus;
      dueWithinDays?: number;
      pendingTask?: RequestTaskKind;
      cursor?: string;
      limit?: number;
    } = {},
  ): Promise<{
    data: RequestSummary[];
    meta: { nextCursor: string | null; total: number; limit: number };
  }> => {
    const query = new URLSearchParams();
    if (params.kind) query.set('kind', params.kind);
    if (params.status) query.set('status', params.status);
    if (params.dueWithinDays !== undefined) {
      query.set('dueWithinDays', String(params.dueWithinDays));
    }
    if (params.pendingTask) query.set('pendingTask', params.pendingTask);
    if (params.cursor) query.set('cursor', params.cursor);
    query.set('limit', String(params.limit ?? 20));
    const response = await request<{
      data: unknown[];
      meta: { nextCursor: string | null; total: number; limit: number };
    }>(`/privacy/requests?${query.toString()}`, { returnFullResponse: true });
    return {
      data: response.data.map((item) => dataSubjectRequestSummarySchema.parse(item)),
      meta: response.meta,
    };
  },

  getRequest: async (id: string): Promise<DataSubjectRequestDetail> => {
    const detail = await request<unknown>(`/privacy/requests/${id}`);
    return dataSubjectRequestDetailSchema.parse(detail);
  },

  getErasurePreview: async (id: string): Promise<ErasurePreview> => {
    const preview = await request<unknown>(`/privacy/requests/${id}/erasure-preview`);
    return erasurePreviewSchema.parse(preview);
  },

  createRequest: (payload: CreateDataSubjectRequest) =>
    request<{
      request: { id: string; status: string; dueAt: string };
      suspendedContractIds: string[];
      tasks: Array<{
        id: string;
        kind: string;
        dueAt: string;
        doneAt: string | null;
        note: string | null;
      }>;
    }>('/privacy/requests', {
      method: 'POST',
      body: JSON.stringify(createDataSubjectRequestSchema.parse(payload)),
    }),

  /** Asigna la ficha del titular a una solicitud abierta. El documento viaja solo en el cuerpo. */
  assignTitular: async (
    id: string,
    payload: AssignRequestTitular,
  ): Promise<DataSubjectRequestDetail> => {
    const detail = await request<unknown>(`/privacy/requests/${id}/titular`, {
      method: 'POST',
      body: JSON.stringify(assignRequestTitularSchema.parse(payload)),
    });
    return dataSubjectRequestDetailSchema.parse(detail);
  },

  requireInfo: (id: string, payload: { missingItems: string; channel: ResponseChannel }) =>
    request<unknown>(`/privacy/requests/${id}/require-info`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  completeRequest: (id: string, payload: { completedAt?: string } = {}) =>
    request<unknown>(`/privacy/requests/${id}/complete`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  extendRequest: (id: string, payload: { reason: string }) =>
    request<unknown>(`/privacy/requests/${id}/extend`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  resolveRequest: (id: string, payload: ResolveDataSubjectRequest) =>
    request<unknown>(`/privacy/requests/${id}/resolve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  rejectRequest: (
    id: string,
    payload: {
      responseText: string;
      responseChannel: ResponseChannel;
      legalBasis: RequestLegalBasis;
    },
  ) =>
    request<unknown>(`/privacy/requests/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  transferRequest: (
    id: string,
    payload: { transferredTo: string; reason: string; channel: ResponseChannel },
  ) =>
    request<unknown>(`/privacy/requests/${id}/transfer`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  verifyIdentity: (id: string, payload: VerifyIdentityRequest) =>
    request<unknown>(`/privacy/requests/${id}/verify-identity`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  completeTask: (id: string, taskId: string, note: string) =>
    request<unknown>(`/privacy/requests/${id}/tasks/${taskId}/complete`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    }),
  getRequesterEvidence: (id: string) =>
    request<{ url: string; expiresAt: string }>(`/privacy/requests/${id}/evidence`),

  listAuthorizations: async (partyId: string): Promise<DataAuthorizationView[]> => {
    const response = await request<unknown[]>(`/privacy/parties/${partyId}/authorizations`);
    return response.map((item) => dataAuthorizationViewSchema.parse(item));
  },
  createAuthorization: (payload: CreateDataAuthorization) =>
    request<{ authorizationId: string; created?: boolean }>('/privacy/authorizations', {
      method: 'POST',
      body: JSON.stringify(createDataAuthorizationSchema.parse(payload)),
    }),
  getAuthorizationProof: (partyId: string, authorizationId: string): Promise<AuthorizationProof> =>
    request<unknown>(`/privacy/parties/${partyId}/authorizations/${authorizationId}/proof`).then(
      (proof) => authorizationProofSchema.parse(proof),
    ),
  getPartyMarks: async (partyId: string): Promise<PartyPrivacyMark[]> => {
    const response = await request<unknown[]>(`/privacy/parties/${partyId}/marks`);
    return response.map((item) => partyPrivacyMarkSchema.parse(item));
  },

  listLegalTexts: async (): Promise<LegalText[]> => {
    const response = await request<unknown[]>('/privacy/legal-texts');
    return response.map((item) => legalTextSchema.parse(item));
  },
  listPurposes: async (): Promise<import('@iwana/shared').PurposeSetting[]> => {
    const response = await request<unknown[]>('/privacy/purposes');
    return response.map((item) => purposeSettingSchema.parse(item));
  },
  updatePurposes: (payload: import('@iwana/shared').UpdatePurposeSettings) =>
    request<import('@iwana/shared').PurposeSetting[]>('/privacy/purposes', {
      method: 'PUT',
      body: JSON.stringify(updatePurposeSettingsSchema.parse(payload)),
    }),
  getCurrentLegalText: async (type: LegalTextType): Promise<LegalText> => {
    const response = await request<unknown>(
      `/privacy/legal-texts/current?type=${encodeURIComponent(type)}`,
    );
    return legalTextSchema.parse(response);
  },
  createLegalText: (payload: CreateLegalText) =>
    request<LegalText>('/privacy/legal-texts', {
      method: 'POST',
      body: JSON.stringify(createLegalTextSchema.parse(payload)),
    }),

  listIncidents: async (): Promise<PrivacyIncident[]> => {
    const response = await request<unknown[]>('/privacy/incidents');
    return response.map((item) => privacyIncidentSchema.parse(item));
  },
  createIncident: (payload: CreatePrivacyIncident) =>
    request<PrivacyIncident>('/privacy/incidents', {
      method: 'POST',
      body: JSON.stringify(createPrivacyIncidentSchema.parse(payload)),
    }),
  reportIncident: (id: string, payload: { reportedAt: string; externalReference: string }) =>
    request<PrivacyIncident>(`/privacy/incidents/${id}/reported`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getInventory: async (): Promise<PrivacyInventory> =>
    privacyInventorySchema.parse(await request<unknown>('/privacy/inventory')),

  listRetentionCases: async (params: ListRetentionCasesQuery): Promise<RetentionCaseList> => {
    const query = new URLSearchParams({ section: params.section });
    if (params.type) query.set('type', params.type);
    query.set('page', String(params.page));
    query.set('limit', String(params.limit));
    return retentionCaseListSchema.parse(
      await request<unknown>(`/privacy/retention-expiry?${query.toString()}`),
    );
  },
  anonymizeRetentionCase: async (
    id: string,
    payload: AnonymizeRetentionCase,
  ): Promise<RetentionCaseResult> =>
    retentionCaseResultSchema.parse(
      await request<unknown>(`/privacy/retention-expiry/${id}/anonymize`, {
        method: 'POST',
        body: JSON.stringify(anonymizeRetentionCaseSchema.parse(payload)),
      }),
    ),

  uploadEvidence: async (file: File): Promise<PrivacyEvidenceResponse> => {
    const body = new FormData();
    body.append('file', file);
    const response = await request<unknown>('/privacy/evidence', {
      method: 'POST',
      body,
    });
    return privacyEvidenceResponseSchema.parse(response);
  },
};

// ─── Inicio del portal · resúmenes N1–N3 (HLD-MOD02 v3.0 §3 y §8; Fase 2 «Pulso y atención») ───
import {
  AssuranceDashboardSeriesSchema,
  BillingDashboardSummarySchema,
  SubscribersDashboardSummarySchema,
  type AssuranceDashboardSeries,
  type BillingDashboardSummary,
  type SubscribersDashboardSummary,
} from '@iwana/shared';

export type { AssuranceDashboardSeries, BillingDashboardSummary, SubscribersDashboardSummary };

/** La respuesta no cumple el contrato congelado: el bloque no pinta nada (HLD v3.0 §2). */
export class DashboardContractError extends Error {
  constructor() {
    super('No pudimos leer este resumen. Reintenta en unos minutos.');
    this.name = 'DashboardContractError';
  }
}

type DashboardContractSchema<T> = {
  safeParse: (input: unknown) => { success: true; data: T } | { success: false };
};

/**
 * Lee `{ data }` sin depender de cómo `request` desenvuelve el sobre y valida `data` con el
 * esquema de `@iwana/shared`. Sin query: N1 y N2 responden 400 a cualquier parámetro.
 */
async function requestDashboardContract<T>(
  path: string,
  schema: DashboardContractSchema<T>,
  tenantSlug?: string,
): Promise<T> {
  const body = await request<unknown>(path, { returnFullResponse: true }, tenantSlug);
  const envelope = body !== null && typeof body === 'object' ? (body as { data?: unknown }) : {};
  const parsed = schema.safeParse(envelope.data);
  if (!parsed.success) throw new DashboardContractError();
  return parsed.data;
}

/** Días de la serie de casos del inicio (contrato DS §6: 14 días). */
export const DASHBOARD_CASES_SERIES_DAYS = 14;

export const dashboardSeriesApi = {
  /** N1 · facturado, recaudado y cartera vencida del mes con serie de 12 meses. */
  billingSummary: (tenantSlug?: string): Promise<BillingDashboardSummary> =>
    requestDashboardContract(
      '/billing/dashboard/summary',
      BillingDashboardSummarySchema,
      tenantSlug,
    ),
  /** N2 · altas y retiros del mes con serie de 12 meses. */
  subscribersSummary: (tenantSlug?: string): Promise<SubscribersDashboardSummary> =>
    requestDashboardContract(
      '/crm/subscribers/dashboard/summary',
      SubscribersDashboardSummarySchema,
      tenantSlug,
    ),
  /** N3 · casos creados y resueltos por día. */
  casesSeries: (
    tenantSlug?: string,
    days = DASHBOARD_CASES_SERIES_DAYS,
  ): Promise<AssuranceDashboardSeries> =>
    requestDashboardContract(
      `/assurance/dashboard/series?days=${days}`,
      AssuranceDashboardSeriesSchema,
      tenantSlug,
    ),
};
