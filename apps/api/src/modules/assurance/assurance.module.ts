import { BullModule } from '@nestjs/bullmq';
import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  SupportTicket,
  TicketComment,
  TicketCommentAttachment,
  TicketPqrRecord,
  TicketSlaPolicy,
  TicketTimelineEvent,
  TicketWorkOrderLink,
} from '@iwana/db';
import { ASSURANCE_FIELD_SERVICE_QUEUE } from '@iwana/shared';
import { WfmModule } from '../wfm/wfm.module';
import { TenantModule } from '../tenant/tenant.module';
import { OrganizationModule } from '../organization/organization.module';
import { SubscribersModule } from '../crm/subscribers/subscribers.module';
import { ExecutionOrderSchedulingModule } from '../tasks/execution-order-scheduling.module';
import { AssuranceAssigneeNamesModule } from '../users/ports/assurance-assignee-names.module';
import { AssuranceController } from './assurance.controller';
import { AccessControlModule } from '../access-control/access-control.module';
import { MediaModule } from '../media/media.module';
import { AssuranceExecutionOrderNotifierAdapter } from './ports/assurance-execution-order-notifier.adapter';
import { AssuranceFieldServiceAdapter } from './ports/assurance-field-service.adapter';
import { AssuranceFieldServicePort } from './ports/assurance-field-service.port';
import { AssuranceSubscriberTicketLinksReadAdapter } from './ports/assurance-subscriber-ticket-links-read.adapter';
import { AssuranceTicketReferenceReadPort } from './ports/assurance-ticket-reference-read.port';
import { AssuranceTicketReferenceReadAdapter } from './ports/assurance-ticket-reference-read.adapter';
import { AssuranceSubscriberTicketLinksReadPort } from './ports/assurance-subscriber-ticket-links-read.port';
import { ASSURANCE_EXECUTION_ORDER_NOTIFIER_PORT } from '../tasks/ports/assurance-execution-order-notifier.port';
import { AssuranceDashboardService } from './services/assurance-dashboard.service';
import { CommentsService } from './services/comments.service';
import { PqrService } from './services/pqr.service';
import { PqrCunService } from './services/pqr-cun.service';
import { PqrDeadlineShortenService } from './services/pqr-deadline-shorten.service';
import { PqrOperatorCodeListener } from './listeners/pqr-operator-code.listener';
import { PqrBusinessDaysListener } from './listeners/pqr-business-days.listener';
import { AssuranceTenantSettingsReadPort } from './ports/assurance-tenant-settings-read.port';
import { AssuranceTenantSettingsReadAdapter } from './ports/assurance-tenant-settings-read.adapter';
import { AuditModule } from '../audit/audit.module';
import { SlaService } from './services/sla.service';
import { TicketsService } from './services/tickets.service';
import { TimelineService } from './services/timeline.service';
import { TicketsPortalSearchProvider } from './tickets-portal-search.provider';
import { AssuranceTicketTitularReadAdapter } from './ports/assurance-ticket-titular-read.adapter';
import { AssuranceTicketTitularReadPort } from './ports/assurance-ticket-titular-read.port';
import { TicketAttachmentsService } from './services/ticket-attachments.service';
import { AssuranceDashboardSeriesModule } from './dashboard/assurance-dashboard-series.module';

@Module({
  imports: [
    forwardRef(() => WfmModule),
    SubscribersModule,
    // Puerto de lectura de órdenes de ejecución (MOD10 D4) sin importar TasksModule (ciclo).
    ExecutionOrderSchedulingModule,
    // Nombre del responsable en el listado (spec MOD05 Soporte §16 B-1), solo el puerto.
    AssuranceAssigneeNamesModule,
    TypeOrmModule.forFeature([
      SupportTicket,
      TicketComment,
      TicketCommentAttachment,
      TicketTimelineEvent,
      TicketSlaPolicy,
      TicketPqrRecord,
      TicketWorkOrderLink,
    ]),
    BullModule.registerQueue({
      name: ASSURANCE_FIELD_SERVICE_QUEUE,
    }),
    AccessControlModule,
    AuditModule,
    // Solo por el puerto TicketAttachmentMediaPort (adjuntos de tickets, spec MOD09 §2.2).
    MediaModule,
    // Serie diaria de casos del inicio del portal (HLD-MOD02 v3.0 §3 N3).
    AssuranceDashboardSeriesModule,
    // Solo por AssuranceTenantSettingsReadPort: IO del CUN de la empresa (spec 2026-11-29 §3.1.4).
    TenantModule,
    // Solo por PqrBusinessDaysReadPort: sábado hábil según el horario de la empresa (spec §3.7).
    OrganizationModule,
  ],
  controllers: [AssuranceController],
  providers: [
    TicketsService,
    // Proveedor de la búsqueda del portal; SearchModule lo descubre (ADR-119 D3).
    TicketsPortalSearchProvider,
    { provide: AssuranceTicketTitularReadPort, useClass: AssuranceTicketTitularReadAdapter },
    CommentsService,
    TimelineService,
    SlaService,
    PqrService,
    PqrCunService,
    PqrDeadlineShortenService,
    PqrOperatorCodeListener,
    PqrBusinessDaysListener,
    {
      provide: AssuranceTenantSettingsReadPort,
      useClass: AssuranceTenantSettingsReadAdapter,
    },
    AssuranceDashboardService,
    TicketAttachmentsService,
    {
      provide: AssuranceSubscriberTicketLinksReadPort,
      useClass: AssuranceSubscriberTicketLinksReadAdapter,
    },
    {
      // Enlace al ticket de origen desde la consola de la OT (MOD11, spec 2026-11-18 §4).
      provide: AssuranceTicketReferenceReadPort,
      useClass: AssuranceTicketReferenceReadAdapter,
    },
    {
      provide: AssuranceFieldServicePort,
      useClass: AssuranceFieldServiceAdapter,
    },
    {
      provide: ASSURANCE_EXECUTION_ORDER_NOTIFIER_PORT,
      useClass: AssuranceExecutionOrderNotifierAdapter,
    },
  ],
  exports: [
    ASSURANCE_EXECUTION_ORDER_NOTIFIER_PORT,
    AssuranceSubscriberTicketLinksReadPort,
    AssuranceTicketReferenceReadPort,
    AssuranceTicketTitularReadPort,
  ],
})
export class AssuranceModule {}
