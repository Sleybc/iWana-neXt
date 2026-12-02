import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Subscriber } from './entities/subscriber.entity';
import { SubscriberTaxProfile } from './entities/subscriber-tax-profile.entity';
import { SubscriberTaxAssignment } from './entities/subscriber-tax-assignment.entity';
import { VatTreatmentService } from './vat-treatment.service';
import { SubscriberStatusTransitionService } from './subscriber-status-transition.service';
import { SubscriberFiscalCompletenessService } from './subscriber-fiscal-completeness.service';
import { SubscribersService } from './subscribers.service';
import { SubscribersController } from './subscribers.controller';
import { SubscriberCreationService } from './subscriber-creation.service';
import { SubscriberTaxProfileService } from './subscriber-tax-profile.service';
import { SubscriberTaxController } from './subscriber-tax.controller';
import { AuditModule } from '../../audit/audit.module';
import { SubscriberActivationListener } from './listeners/subscriber-activation.listener';
import { SubscriberCancellationListener } from './listeners/subscriber-cancellation.listener';
import { PartiesModule } from '../../parties/parties.module';
import { TaxationModule } from '../../taxation/taxation.module';
import { CrmSubscriberReadPort } from '../ports/crm-subscriber-read.port';
import { AccessControlModule } from '../../access-control/access-control.module';
import { PrivacyModule } from '../../privacy/privacy.module';
import { SubscribersBlockedTitularGuard } from './guards/subscribers-blocked-titular.guard';
import { CrmLifecycleChange } from './entities/crm-lifecycle-change.entity';
import { SubscriberLifecycleService } from './subscriber-lifecycle.service';
import { InventoryModule } from '../../inventory/inventory.module';
import { ExecutionOrderSchedulingModule } from '../../tasks/execution-order-scheduling.module';
import { CommercialModule } from '../../commercial/commercial.module';
import { QuotesModule } from '../quotes/quotes.module';
import { SubscriberNotesController } from './notes/subscriber-notes.controller';
import { SubscriberNotesService } from './notes/subscriber-notes.service';
import {
  SubscriberTagAssignmentController,
  SubscriberTagCatalogController,
} from './tags/subscriber-tags.controller';
import { SubscriberTagsService } from './tags/subscriber-tags.service';
import { SubscriberTagAssignmentPort } from '../ports/subscriber-tag-assignment.port';
import { ContractPendingSignatureReadModule } from '../pending-signature/contract-pending-signature-read.module';
import { TenantModule } from '../../tenant/tenant.module';
import { SubscribersDashboardController } from './dashboard/subscribers-dashboard.controller';
import { SubscribersDashboardService } from './dashboard/subscribers-dashboard.service';
import { WfmScheduleAssignmentReadModule } from '../../wfm/wfm-schedule-assignment-read.module';
import { PersonalIdentifierLookupLimiter } from '../../../common/personal-identifier-lookup-limiter';
import { SubscriberAccessMonitorModule } from './access/subscriber-access-monitor.module';
import { SubscriberAssignmentScopeService } from './access/subscriber-assignment-scope.service';
import { SubscriberAssignedScopeInterceptor } from './access/subscriber-assigned-scope.interceptor';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Subscriber,
      SubscriberTaxProfile,
      SubscriberTaxAssignment,
      CrmLifecycleChange,
    ]),
    AuditModule,
    PartiesModule,
    TaxationModule,
    AccessControlModule,
    PrivacyModule,
    InventoryModule,
    ExecutionOrderSchedulingModule,
    CommercialModule,
    QuotesModule,
    ContractPendingSignatureReadModule,
    // Zona horaria del tenant para el resumen del inicio (HLD-MOD02 v3.0 §3 N2).
    TenantModule,
    // Alcance «asignados» (ADR-120 SR-10): agenda por puerto; la OT llega por
    // ExecutionOrderSchedulingModule.
    WfmScheduleAssignmentReadModule,
    SubscriberAccessMonitorModule,
  ],
  controllers: [
    // Antes que SubscribersController: `crm/subscribers/:id` no debe capturar `dashboard/summary`.
    SubscribersDashboardController,
    SubscribersController,
    SubscriberTaxController,
    SubscriberNotesController,
    SubscriberTagCatalogController,
    SubscriberTagAssignmentController,
  ],
  providers: [
    VatTreatmentService,
    SubscriberFiscalCompletenessService,
    SubscriberStatusTransitionService,
    SubscriberLifecycleService,
    SubscribersService,
    SubscriberCreationService,
    SubscriberActivationListener,
    SubscriberCancellationListener,
    SubscriberTaxProfileService,
    SubscribersBlockedTitularGuard,
    SubscriberNotesService,
    SubscriberTagsService,
    SubscribersDashboardService,
    SubscriberAssignmentScopeService,
    SubscriberAssignedScopeInterceptor,
    PersonalIdentifierLookupLimiter,
    { provide: SubscriberTagAssignmentPort, useExisting: SubscriberTagsService },
    { provide: CrmSubscriberReadPort, useExisting: SubscribersService },
  ],
  exports: [
    SubscribersService,
    CrmSubscriberReadPort,
    SubscriberTagAssignmentPort,
    SubscriberCreationService,
    VatTreatmentService,
    SubscriberFiscalCompletenessService,
    SubscriberTaxProfileService,
    SubscriberLifecycleService,
  ],
})
export class SubscribersModule {}
