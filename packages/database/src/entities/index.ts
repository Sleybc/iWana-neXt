/**
 * Barrel export de entidades TypeORM del paquete @iwana/db.
 * Sprint 1 — Entidades de MOD01: Auth + Tenant + Audit.
 * Sprint 2 — Entidades de MOD03: Media/Assets.
 */

// Schema publico
export { Tenant } from './tenant.entity';
export { PlatformUser } from './platform-user.entity';
export { PlatformAuditLog } from './platform-audit-log.entity';
export { PlatformBrandingSettings } from './platform-branding-settings.entity';
export { PlatformHealthSample } from './platform-health-sample.entity';
export type { PlatformHealthSampleQueue } from './platform-health-sample.entity';
export { MediaAsset, MediaUsage } from './media-asset.entity';
export type { MediaThemeVariant } from './media-asset.entity';

// Schema por tenant (dinamico via SET LOCAL search_path)
export { User } from './user.entity';
export { RefreshToken } from './refresh-token.entity';
export { AuditLog } from './audit-log.entity';

// MOD09 — WFM / Programacion Fase 1
export { NonRealizationCause } from './non-realization-cause.entity';
export { ScheduleEvent } from './schedule-event.entity';
export { WorkOrder } from './work-order.entity';
export { WorkOrderTask } from './work-order-task.entity';
export { ScheduleRescheduleLog } from './schedule-reschedule-log.entity';
export { TechnicianAvailability } from './technician-availability.entity';
export { VisitRequest } from './visit-request.entity';
export { WfmCompanyBusinessHours } from './wfm-company-business-hours.entity';
export { WfmHolidayBlackout } from './wfm-holiday-blackout.entity';
export { WfmOperationalEventuality } from './wfm-operational-eventuality.entity';

// MOD00 — Configuracion / Organizacion y control de acceso
export { OrganizationSite } from './organization-site.entity';
export { OrganizationSiteCapabilityEntity } from './organization-site-capability.entity';
export { OrganizationSiteBusinessHour } from './organization-site-business-hour.entity';
export { OrganizationCompanyBusinessHours } from './organization-company-business-hours.entity';
export { OrganizationBusinessHoursException } from './organization-business-hours-exception.entity';
export { OrganizationSiteAssignment } from './organization-site-assignment.entity';
export { OrganizationSiteResponsibilityEntity } from './organization-site-responsibility.entity';
export { AccessPermissionCatalog } from './access-permission-catalog.entity';
export { AccessProfile } from './access-profile.entity';
export { AccessProfilePermission } from './access-profile-permission.entity';
export { UserAccessProfile } from './user-access-profile.entity';

// MOD10 — Service Assurance
export { SupportTicket } from './support-ticket.entity';
export { TicketComment } from './ticket-comment.entity';
export { TicketCommentAttachment } from './ticket-comment-attachment.entity';
export { TicketPqrRecord } from './ticket-pqr-record.entity';
export { TicketSlaPolicy } from './ticket-sla-policy.entity';
export { TicketTimelineEvent } from './ticket-timeline-event.entity';
export { TicketWorkOrderLink } from './ticket-work-order-link.entity';

// MOD11 — Ejecucion Operativa / Tareas
export { OperationalTask } from './operational-task.entity';
export { TaskTimelineEvent } from './task-timeline-event.entity';
export { OperationalTaskIdempotencyRecord } from './operational-task-idempotency.entity';
export { TaskAssignmentHistory } from './task-assignment-history.entity';
export { ExecutionOrder } from './execution-order.entity';
export { ExecutionOrderActivity } from './execution-order-activity.entity';
export { ExecutionOrderItemUsage } from './execution-order-item-usage.entity';
export { ExecutionOrderItemUsageReversal } from './execution-order-item-usage-reversal.entity';
export { ExecutionOrderEvidence } from './execution-order-evidence.entity';
export {
  ExecutionOrderEvidenceUploadIntent,
  EXECUTION_ORDER_EVIDENCE_UPLOAD_INTENT_STATUSES,
} from './execution-order-evidence-upload-intent.entity';
export type { ExecutionOrderEvidenceUploadIntentStatus } from './execution-order-evidence-upload-intent.entity';
export { ExecutionOrderOutboxEvent } from './execution-order-outbox-event.entity';
export { ExecutionOrderInboxEvent } from './execution-order-inbox-event.entity';
export { ExecutionOrderIdempotencyRecord } from './execution-order-idempotency.entity';
export { ExecutionOrderAuditIntent } from './execution-order-audit-intent.entity';
export { ExecutionOrderTemplate } from './execution-order-template.entity';
export { ExecutionOrderTemplateVersion } from './execution-order-template-version.entity';
export { ExecutionOrderTemplateRequirement } from './execution-order-template-requirement.entity';
export { ExecutionOrderStatusTransition } from './execution-order-status-transition.entity';

// MOD12 — Inventario / SCM
export { InventoryCategory } from './inventory-category.entity';
export { InventoryItem } from './inventory-item.entity';
export { StockLocation } from './stock-location.entity';
export { StockBalance } from './stock-balance.entity';
export { StockLot } from './stock-lot.entity';
export { SerializedAsset } from './serialized-asset.entity';
export { StockMovement } from './stock-movement.entity';
export { StockMovementLine } from './stock-movement-line.entity';
export { PurchaseRequest } from './purchase-request.entity';
export { PurchaseRequestLine } from './purchase-request-line.entity';
export { PurchaseRequestLineAward } from './purchase-request-line-award.entity';
export { PurchaseRfq } from './purchase-rfq.entity';
export { PurchaseRfqInvitation } from './purchase-rfq-invitation.entity';
export { SupplierQuote } from './supplier-quote.entity';
export { SupplierQuoteLine } from './supplier-quote-line.entity';
export { SupplierQuoteTax } from './supplier-quote-tax.entity';
export { StockMovementTax } from './stock-movement-tax.entity';
export { PurchaseOrder } from './purchase-order.entity';
export { PurchaseOrderLine } from './purchase-order-line.entity';
export { GoodsReceipt } from './goods-receipt.entity';
export { GoodsReceiptLine } from './goods-receipt-line.entity';
export { AssetLifecycleEvent } from './asset-lifecycle-event.entity';
export { AssetLoanAssignment } from './asset-loan-assignment.entity';
export { InventoryWriteOff } from './inventory-write-off.entity';
export { StockIssue } from './stock-issue.entity';
export { StockIssueLine } from './stock-issue-line.entity';
export { StockIssueLineSerial } from './stock-issue-line-serial.entity';
export { StockCount } from './stock-count.entity';
export { StockCountLine } from './stock-count-line.entity';
export { SupplierProfile } from './supplier-profile.entity';
export { MobileUnitMember } from './mobile-unit-member.entity';
export { MobileUnitAbsence } from './mobile-unit-absence.entity';
export { MobileUnitHandover } from './mobile-unit-handover.entity';
export { MobileUnitHandoverLine } from './mobile-unit-handover-line.entity';
export { MobileUnitConfirmation } from './mobile-unit-confirmation.entity';
export { MobileUnitConfirmationEvent } from './mobile-unit-confirmation-event.entity';

// MOD13 — Red y Aprovisionamiento · Fase 01
export { NetworkRouter } from './network-router.entity';
export { Ipv4Network } from './ipv4-network.entity';
export { NetworkPlanProfile } from './network-plan-profile.entity';
export { NetworkSetting } from './network-setting.entity';
export { ServiceProvisioning } from './service-provisioning.entity';
export { IpAssignment } from './ip-assignment.entity';
export { NetworkInboxEvent } from './network-inbox-event.entity';
export { NetworkRouterInterface } from './network-router-interface.entity';
export { NetworkRouterInterfaceIpv4Address } from './network-router-interface-ipv4-address.entity';

// MOD14 — Facturación · Fase 01
export { BillingPolicy } from './billing-policy.entity';
export { BillingContractPolicy } from './billing-contract-policy.entity';
export { BillingPeriod } from './billing-period.entity';
export { BillingDocument } from './billing-document.entity';
export { BillingDocumentLine } from './billing-document-line.entity';
export { BillingPayment } from './billing-payment.entity';
export { BillingPaymentAllocation } from './billing-payment-allocation.entity';
export { BillingPeriodSignal } from './billing-period-signal.entity';
