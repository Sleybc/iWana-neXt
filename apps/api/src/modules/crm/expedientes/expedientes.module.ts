import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CrmActorReadPort } from '../ports/crm-actor-read.port';
import { ExpedienteService } from './expediente.service';
import { StatusTransitionService } from './status-transition.service';
import { CompletenessCalculator } from './completeness-calculator.service';
import { CrmActorReadAdapter } from './crm-actor-read.adapter';
import { ExpedienteSectionCompletenessService } from './expediente-section-completeness.service';
import { PipelineRecommendationService } from './pipeline-recommendation.service';
import { ExpedientesController } from './expedientes.controller';
import { PipelineController } from './expedientes.controller';
import { ExpedienteRecord } from './entities/expediente-record.entity';
import { ContactAttempt } from './entities/contact-attempt.entity';
import { ConsentRecord } from './entities/consent-record-v2.entity';
import { CoverageCheck } from './entities/coverage-check.entity';
import { StatusChange } from './entities/status-change.entity';
import { CrmConversionFailure } from './entities/crm-conversion-failure.entity';
import { QuotesModule } from '../quotes/quotes.module';
import { AuditModule } from '../../audit/audit.module';
import { SubscribersModule } from '../subscribers/subscribers.module';
import { AttributionsModule } from '../attributions/attributions.module';
import { ResponsibilitiesModule } from '../responsibilities/responsibilities.module';
import { ExpedienteDetailBootstrapService } from './expediente-detail-bootstrap.service';
import { AccessControlModule } from '../../access-control/access-control.module';
import { PrivacyModule } from '../../privacy/privacy.module';
import { PersonalIdentifierLookupLimiter } from '../../../common/personal-identifier-lookup-limiter';
import { SubscriberAccessMonitorModule } from '../subscribers/access/subscriber-access-monitor.module';
import { ExpedientesBlockedTitularGuard } from './guards/expedientes-blocked-titular.guard';
import { ExpedienteActivationRetryService } from './expediente-activation-retry.service';
import { ExpedienteActivationRetryPort } from '../ports/expediente-activation-retry.port';
import { NetworkCommercialStatusModule } from '../../network/network-commercial-status.module';
import { ContractPendingSignatureReadModule } from '../pending-signature/contract-pending-signature-read.module';
import { WfmInstallationVisitReadModule } from '../../wfm/wfm-installation-visit-read.module';
import { TenantModule } from '../../tenant/tenant.module';
import { AttributionsController } from '../attributions/attributions.controller';
import { ResponsibilitiesController } from '../responsibilities/responsibilities.controller';
import { ExpedienteSubresourceAccess } from './expediente-subresource-access';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ExpedienteRecord,
      ContactAttempt,
      ConsentRecord,
      CoverageCheck,
      StatusChange,
      CrmConversionFailure,
    ]),
    AuditModule,
    SubscribersModule,
    QuotesModule,
    AttributionsModule,
    ResponsibilitiesModule,
    AccessControlModule,
    PrivacyModule,
    SubscriberAccessMonitorModule,
    NetworkCommercialStatusModule,
    ContractPendingSignatureReadModule,
    WfmInstallationVisitReadModule,
    TenantModule,
  ],
  // Responsable y origen viven aquí: su guard de titular bloqueado necesita `ExpedienteService`.
  controllers: [
    ExpedientesController,
    PipelineController,
    AttributionsController,
    ResponsibilitiesController,
  ],
  providers: [
    ExpedienteService,
    StatusTransitionService,
    CompletenessCalculator,
    ExpedienteSectionCompletenessService,
    PipelineRecommendationService,
    ExpedienteDetailBootstrapService,
    ExpedientesBlockedTitularGuard,
    ExpedienteSubresourceAccess,
    PersonalIdentifierLookupLimiter,
    { provide: CrmActorReadPort, useClass: CrmActorReadAdapter },
    ExpedienteActivationRetryService,
    { provide: ExpedienteActivationRetryPort, useExisting: ExpedienteActivationRetryService },
  ],
  exports: [ExpedienteService, ExpedienteActivationRetryPort],
})
export class ExpedientesModule {}
