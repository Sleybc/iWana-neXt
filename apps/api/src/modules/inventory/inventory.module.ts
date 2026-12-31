import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  AssetLifecycleEvent,
  AssetLoanAssignment,
  GoodsReceipt,
  GoodsReceiptLine,
  InventoryItem,
  InventoryCategory,
  InventoryWriteOff,
  MobileUnitAbsence,
  MobileUnitConfirmation,
  MobileUnitConfirmationEvent,
  MobileUnitHandover,
  MobileUnitHandoverLine,
  MobileUnitMember,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseRequest,
  PurchaseRequestLine,
  PurchaseRequestLineAward,
  PurchaseRfq,
  PurchaseRfqInvitation,
  SerializedAsset,
  StockBalance,
  StockLocation,
  StockLot,
  StockIssue,
  StockIssueLine,
  StockIssueLineSerial,
  StockCount,
  StockCountLine,
  StockMovement,
  StockMovementLine,
  StockMovementTax,
  SupplierProfile,
  SupplierQuote,
  SupplierQuoteLine,
  SupplierQuoteTax,
} from '@iwana/db';
import {
  INVENTORY_EXECUTION_REQUESTS_QUEUE,
  OPERATIONS_EXECUTION_EVENTS_QUEUE,
  OPERATIONS_EXECUTION_DLQ,
} from '@iwana/shared';
import { PartiesModule } from '../parties/parties.module';
import { CommercialModule } from '../commercial/commercial.module';
import { TenantModule } from '../tenant/tenant.module';
import { TaxationModule } from '../taxation/taxation.module';
import { UnitPeopleModule } from '../users/ports/unit-people.module';
import { AuditModule } from '../audit/audit.module';
import {
  INVENTORY_MOVEMENT_PORT,
  InventoryMovementPortAdapter,
} from './ports/inventory-movement.port';
import {
  CommercialProductReferencePort,
  CommercialProductReferencePortAdapter,
} from './ports/commercial-product-reference.port';
import { SupplierPartyPort, SupplierPartyPortAdapter } from './ports/supplier-party.port';
import { TenantContactPort } from './ports/tenant-contact.port';
import { TenantContactPortAdapter } from './ports/tenant-contact.adapter';
import { AssetLoanReadPort, AssetLoanReadPortAdapter } from './ports/asset-loan-read.port';
import { InventoryController } from './inventory.controller';
import { MobileUnitChangesController } from './mobile-unit-changes.controller';
import { MobileUnitsController } from './mobile-units.controller';
import { MyUnitController } from './my-unit.controller';
import { PurchasingController } from './purchasing.controller';
import { AssetLifecycleService } from './services/asset-lifecycle.service';
import { AssetLoanService } from './services/asset-loan.service';
import { CustomerSiteLocationResolver } from './services/customer-site-location.resolver';
import { GoodsReceiptService } from './services/goods-receipt.service';
import { InventoryCategoryService } from './services/inventory-category.service';
import { InventoryDashboardService } from './services/inventory-dashboard.service';
import { InventoryItemService } from './services/inventory-item.service';
import { ReplenishmentService } from './services/replenishment.service';
import { PurchasingPolicyService } from './services/purchasing-policy.service';
import { PurchasingQueryService } from './services/purchasing-query.service';
import { PurchasingService } from './services/purchasing.service';
import { SerializedAssetService } from './services/serialized-asset.service';
import { StockBalanceService } from './services/stock-balance.service';
import { StockIssuePickingService } from './services/stock-issue-picking.service';
import { SerializedGroupValidator } from './services/serialized-group.validator';
import { ExecutorCustodyService } from './services/executor-custody.service';
import { StockLedgerService } from './services/stock-ledger.service';
import { StockMovementQueryService } from './services/stock-movement-query.service';
import { StockIssueService } from './services/stock-issue.service';
import { CycleCountService } from './services/cycle-count.service';
import { CounterPurchaseService } from './services/counter-purchase.service';
import { InventoryCostingService } from './services/inventory-costing.service';
import { RfqPdfService } from './services/rfq-pdf.service';
import { PurchaseOrderPdfService } from './services/purchase-order-pdf.service';
import { RfqService } from './services/rfq.service';
import { StockLocationService } from './services/stock-location.service';
import { MobileUnitConfirmationService } from './services/mobile-unit-confirmation.service';
import { MobileUnitAbsenceService } from './services/mobile-unit-absence.service';
import { MobileUnitHandoverService } from './services/mobile-unit-handover.service';
import { MobileUnitRecordService } from './services/mobile-unit-record.service';
import { MobileUnitService } from './services/mobile-unit.service';
import { MyUnitService } from './services/my-unit.service';
import { StockOverviewService } from './services/stock-overview.service';
import { WriteOffRespondersService } from './services/write-off-responders.service';
import { WriteOffService } from './services/write-off.service';
import { SupplierProfileService } from './services/supplier-profile.service';
import { InventoryDomainEventPublisher } from './services/inventory-domain-event-publisher.service';
import { InventoryDomainEventsListener } from './listeners/inventory-domain-events.listener';
import { AccessControlModule } from '../access-control/access-control.module';
import { InventoryExecutionRequestProcessor } from './services/inventory-execution-request.processor';
import { ServiceProvisioningInventoryActivationListener } from './listeners/service-provisioning-activation.listener';

@Module({
  imports: [
    PartiesModule,
    CommercialModule,
    TenantModule,
    AccessControlModule,
    TaxationModule,
    AuditModule,
    UnitPeopleModule,
    BullModule.registerQueue(
      { name: INVENTORY_EXECUTION_REQUESTS_QUEUE },
      { name: OPERATIONS_EXECUTION_EVENTS_QUEUE },
      { name: OPERATIONS_EXECUTION_DLQ },
    ),
    TypeOrmModule.forFeature([
      InventoryItem,
      InventoryCategory,
      StockLocation,
      StockBalance,
      StockLot,
      SerializedAsset,
      StockIssue,
      StockIssueLine,
      StockIssueLineSerial,
      StockCount,
      StockCountLine,
      StockMovement,
      StockMovementLine,
      StockMovementTax,
      PurchaseRequest,
      PurchaseRequestLine,
      PurchaseRequestLineAward,
      SupplierQuote,
      SupplierQuoteLine,
      SupplierQuoteTax,
      PurchaseRfq,
      PurchaseRfqInvitation,
      PurchaseOrder,
      PurchaseOrderLine,
      GoodsReceipt,
      GoodsReceiptLine,
      AssetLifecycleEvent,
      AssetLoanAssignment,
      InventoryWriteOff,
      SupplierProfile,
      MobileUnitMember,
      MobileUnitAbsence,
      MobileUnitHandover,
      MobileUnitHandoverLine,
      MobileUnitConfirmation,
      MobileUnitConfirmationEvent,
    ]),
  ],
  controllers: [
    InventoryController,
    PurchasingController,
    MobileUnitsController,
    MobileUnitChangesController,
    MyUnitController,
  ],
  providers: [
    InventoryItemService,
    InventoryCategoryService,
    StockLocationService,
    CustomerSiteLocationResolver,
    StockLedgerService,
    InventoryCostingService,
    StockMovementQueryService,
    StockIssueService,
    CycleCountService,
    StockBalanceService,
    SerializedAssetService,
    StockIssuePickingService,
    SerializedGroupValidator,
    ExecutorCustodyService,
    PurchasingPolicyService,
    PurchasingQueryService,
    PurchasingService,
    GoodsReceiptService,
    CounterPurchaseService,
    RfqService,
    RfqPdfService,
    PurchaseOrderPdfService,
    AssetLifecycleService,
    AssetLoanService,
    InventoryDashboardService,
    StockOverviewService,
    MobileUnitConfirmationService,
    MobileUnitRecordService,
    MobileUnitService,
    MobileUnitHandoverService,
    MobileUnitAbsenceService,
    MyUnitService,
    ReplenishmentService,
    SupplierProfileService,
    WriteOffRespondersService,
    WriteOffService,
    InventoryDomainEventPublisher,
    InventoryDomainEventsListener,
    InventoryExecutionRequestProcessor,
    ServiceProvisioningInventoryActivationListener,
    InventoryMovementPortAdapter,
    CommercialProductReferencePortAdapter,
    SupplierPartyPortAdapter,
    TenantContactPortAdapter,
    AssetLoanReadPortAdapter,
    {
      provide: INVENTORY_MOVEMENT_PORT,
      useExisting: InventoryMovementPortAdapter,
    },
    {
      provide: CommercialProductReferencePort,
      useExisting: CommercialProductReferencePortAdapter,
    },
    {
      provide: SupplierPartyPort,
      useExisting: SupplierPartyPortAdapter,
    },
    {
      provide: TenantContactPort,
      useExisting: TenantContactPortAdapter,
    },
    {
      provide: AssetLoanReadPort,
      useExisting: AssetLoanReadPortAdapter,
    },
  ],
  exports: [
    InventoryItemService,
    InventoryCategoryService,
    StockLocationService,
    CustomerSiteLocationResolver,
    StockLedgerService,
    InventoryCostingService,
    StockIssueService,
    CycleCountService,
    StockBalanceService,
    SerializedAssetService,
    PurchasingPolicyService,
    PurchasingQueryService,
    PurchasingService,
    GoodsReceiptService,
    CounterPurchaseService,
    AssetLifecycleService,
    AssetLoanService,
    InventoryDashboardService,
    ReplenishmentService,
    SupplierProfileService,
    WriteOffService,
    InventoryDomainEventPublisher,
    InventoryMovementPortAdapter,
    CommercialProductReferencePortAdapter,
    SupplierPartyPortAdapter,
    TenantContactPortAdapter,
    INVENTORY_MOVEMENT_PORT,
    CommercialProductReferencePort,
    SupplierPartyPort,
    TenantContactPort,
    AssetLoanReadPort,
  ],
})
export class InventoryModule {}
