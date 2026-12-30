import { AssurancePrivacyModule } from '../assurance/privacy/assurance-privacy.module';
import { BillingPrivacyModule } from '../billing/privacy/billing-privacy.module';
import { PartiesPrivacyModule } from '../parties/privacy/parties-privacy.module';
import { forwardRef, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessControlModule } from '../access-control/access-control.module';
import { AuditModule } from '../audit/audit.module';
import { MediaModule } from '../media/media.module';
import { DataAuthorizationEntity } from './entities/data-authorization.entity';
import { LegalTextEntity } from './entities/legal-text.entity';
import { PartyPrivacyMarkEntity } from './entities/party-privacy-mark.entity';
import { RetentionPolicyEntity } from './entities/retention-policy.entity';
import { PrivacyIncidentEntity } from './entities/privacy-incident.entity';
import { DataSubjectRequestEntity } from './entities/data-subject-request.entity';
import { DataSubjectRequestEventEntity } from './entities/data-subject-request-event.entity';
import { DataSubjectRequestTaskEntity } from './entities/data-subject-request-task.entity';
import { AuthorizationsController } from './authorizations/authorizations.controller';
import { AuthorizationsService } from './authorizations/authorizations.service';
import { PrivacyAuthorizationAdapter } from './authorizations/privacy-authorization.adapter';
import { LegalTextsController } from './legal-texts/legal-texts.controller';
import { LegalTextsService } from './legal-texts/legal-texts.service';
import { MarksController } from './marks/marks.controller';
import { MarksService } from './marks/marks.service';
import { PrivacyMarksAdapter } from './marks/privacy-marks.adapter';
import { RetentionController } from './retention/retention.controller';
import { RetentionService } from './retention/retention.service';
import { IncidentsController } from './incidents/incidents.controller';
import { IncidentsService } from './incidents/incidents.service';
import { PrivacyInventoryController } from './inventory/inventory.controller';
import { PrivacyInventoryService } from './inventory/inventory.service';
import { PrivacyEvidenceController } from './evidence/privacy-evidence.controller';
import { PrivacyRequestsController } from './requests/requests.controller';
import { PrivacyRequestsService } from './requests/requests.service';
import { IPrivacyRequestsReadPort } from './requests/ports/privacy-requests-read.port';
import { PrivacyRequestsReadAdapter } from './requests/ports/privacy-requests-read.adapter';
import { IPrivacyAuthorizationReadPort } from './ports/privacy-authorization-read.port';
import { IPrivacyAuthorizationWritePort } from './ports/privacy-authorization-write.port';
import { IPrivacyLegalTextReadPort } from './ports/privacy-legal-text-read.port';
import { IPrivacyMarksReadPort } from './ports/privacy-marks-read.port';
import { CrmPrivacyAdaptersModule } from '../crm/privacy-adapters/crm-privacy-adapters.module';
import { PrivacyDueAlertsProcessor } from './alerts/privacy-due-alerts.processor';
import { PrivacyDueAlertsMetrics } from './alerts/privacy-due-alerts.metrics';
import { PRIVACY_DUE_ALERTS_QUEUE } from './alerts/privacy-due-alerts.constants';
import { ConservationDutyService } from './retention/conservation-duty.service';
import { RetentionExpiryService } from './retention/retention-expiry.service';
import { RetentionExpiryProcessor } from './retention/retention-expiry.processor';
import { RetentionExpiryCasesController } from './retention/retention-expiry-cases.controller';
import { RetentionExpiryCasesService } from './retention/retention-expiry-cases.service';
import { RETENTION_EXPIRY_QUEUE } from './retention/retention-expiry.constants';
import { RetentionAuditPort } from './retention/retention-audit.port';
import { AuditService } from '../audit/audit.service';
import { PurposesController } from './purposes/purposes.controller';
import { PurposesService } from './purposes/purposes.service';
import { IPrivacyPurposeReadPort } from './ports/privacy-purpose-read.port';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      DataAuthorizationEntity,
      LegalTextEntity,
      PartyPrivacyMarkEntity,
      RetentionPolicyEntity,
      PrivacyIncidentEntity,
      DataSubjectRequestEntity,
      DataSubjectRequestEventEntity,
      DataSubjectRequestTaskEntity,
    ]),
    AccessControlModule,
    AuditModule,
    MediaModule,
    BillingPrivacyModule,
    AssurancePrivacyModule,
    PartiesPrivacyModule,
    forwardRef(() => CrmPrivacyAdaptersModule),
    BullModule.registerQueue({ name: PRIVACY_DUE_ALERTS_QUEUE }),
    BullModule.registerQueue({ name: RETENTION_EXPIRY_QUEUE }),
  ],
  controllers: [
    AuthorizationsController,
    LegalTextsController,
    PurposesController,
    MarksController,
    RetentionController,
    RetentionExpiryCasesController,
    IncidentsController,
    PrivacyInventoryController,
    PrivacyRequestsController,
    PrivacyEvidenceController,
  ],
  providers: [
    AuthorizationsService,
    PrivacyAuthorizationAdapter,
    {
      provide: IPrivacyAuthorizationReadPort,
      useExisting: PrivacyAuthorizationAdapter,
    },
    {
      provide: IPrivacyAuthorizationWritePort,
      useExisting: PrivacyAuthorizationAdapter,
    },
    MarksService,
    PrivacyMarksAdapter,
    {
      provide: IPrivacyMarksReadPort,
      useExisting: PrivacyMarksAdapter,
    },
    LegalTextsService,
    PurposesService,
    { provide: IPrivacyPurposeReadPort, useExisting: PurposesService },
    {
      provide: IPrivacyLegalTextReadPort,
      useExisting: LegalTextsService,
    },
    RetentionService,
    ConservationDutyService,
    RetentionExpiryService,
    {
      provide: RetentionAuditPort,
      useExisting: AuditService,
    },
    RetentionExpiryProcessor,
    RetentionExpiryCasesService,
    IncidentsService,
    PrivacyInventoryService,
    PrivacyRequestsService,
    PrivacyDueAlertsProcessor,
    PrivacyDueAlertsMetrics,
    PrivacyRequestsReadAdapter,
    {
      provide: IPrivacyRequestsReadPort,
      useExisting: PrivacyRequestsReadAdapter,
    },
  ],
  exports: [
    IPrivacyAuthorizationReadPort,
    IPrivacyAuthorizationWritePort,
    IPrivacyLegalTextReadPort,
    IPrivacyPurposeReadPort,
    IPrivacyMarksReadPort,
    IPrivacyRequestsReadPort,
    CrmPrivacyAdaptersModule,
  ],
})
export class PrivacyModule {}
