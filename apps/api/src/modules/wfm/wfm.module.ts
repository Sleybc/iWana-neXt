import { Module, OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  NonRealizationCause,
  ScheduleEvent,
  WorkOrder,
  WorkOrderTask,
  ScheduleRescheduleLog,
  TechnicianAvailability,
  VisitRequest,
  WfmOperationalEventuality,
} from '@iwana/db';
import { OrganizationModule } from '../organization/organization.module';
import { TenantModule } from '../tenant/tenant.module';
import { ExpedienteDisplayNameReadModule } from '../crm/expedientes/expediente-display-name-read.module';
import { InstallationSchedulingReadModule } from '../crm/expedientes/installation-scheduling-read.module';
import { SubscribersModule } from '../crm/subscribers/subscribers.module';
import { UsersModule } from '../users/users.module';
import { ExecutionOrderSchedulingModule } from '../tasks/execution-order-scheduling.module';
import { WfmController } from './wfm.controller';
import { WfmSubscriberVisitsController } from './wfm-subscriber-visits.controller';
import { SubscriberUpcomingVisitsService } from './services/subscriber-upcoming-visits.service';
import { AssuranceSubscriberTicketsReadModule } from '../assurance/ports/assurance-subscriber-tickets-read.module';
import { NonRealizationCausesService } from './services/non-realization-causes.service';
import { NonRealizationSlaService } from './services/non-realization-sla.service';
import { OperationalEventualitiesService } from './services/operational-eventualities.service';
import { ScheduleConflictService } from './services/schedule-conflict.service';
import { ScheduleEventsService } from './services/schedule-events.service';
import { VisitRequestsService } from './services/visit-requests.service';
import { WorkOrdersService } from './services/work-orders.service';
import { TechnicianAvailabilityService } from './services/technician-availability.service';
import { WfmDashboardService } from './services/wfm-dashboard.service';
import { ScheduleRecommendationsService } from './services/schedule-recommendations.service';
import { OperatingWindowResolverService } from './services/operating-window-resolver.service';
import { WfmWorkOrderReadPort } from './ports/wfm-work-order-read.port';
import { WfmWorkOrderReadAdapter } from './ports/wfm-work-order-read.adapter';
import { WfmTenantSettingsReadPort } from './ports/wfm-tenant-settings-read.port';
import { WfmTenantSettingsReadAdapter } from './ports/wfm-tenant-settings-read.adapter';
import { WfmOrganizationSitesReadPort } from './ports/wfm-organization-sites-read.port';
import { WfmOrganizationSitesAdapter } from './services/wfm-organization-sites.adapter';
import { FieldServiceWorkAdapter } from './ports/field-service-work.adapter';
import { FieldServiceWorkPort } from '../assurance/ports/field-service-work.port';
import { WfmPrivacyModule } from './privacy/wfm-privacy.module';
import { AccessControlModule } from '../access-control/access-control.module';
import { AuditModule } from '../audit/audit.module';

/**
 * Modulo WFM — Fase 01: Agenda, Work Orders y disponibilidad de tecnicos.
 * Bounded context: agenda operativa, reagendamiento, dashboard.
 * Expone WfmWorkOrderReadPort para comunicacion inter-modulo con CRM.
 */
@Module({
  imports: [
    TenantModule,
    OrganizationModule,
    // Nombre del expediente por puerto de CRM (B-11): WFM no importa el servicio ni el módulo de expedientes.
    ExpedienteDisplayNameReadModule,
    // Etapa y requisitos para coordinar una instalación: los decide CRM (spec MOD05 §5.1).
    InstallationSchedulingReadModule,
    AuditModule,
    SubscribersModule,
    UsersModule,
    // Puerto tipado MOD09→MOD11 (ADR-047): módulo fino sin AssuranceModule,
    // evita el ciclo Health → Tasks → Assurance → Wfm → Tasks.
    ExecutionOrderSchedulingModule,
    WfmPrivacyModule,
    AccessControlModule,
    // Tickets del suscriptor por puerto de Assurance (spec 2026-11-20 v1.1, H13); módulo fino sin ciclo.
    AssuranceSubscriberTicketsReadModule,
    TypeOrmModule.forFeature([
      NonRealizationCause,
      ScheduleEvent,
      WorkOrder,
      WorkOrderTask,
      ScheduleRescheduleLog,
      TechnicianAvailability,
      VisitRequest,
      WfmOperationalEventuality,
    ]),
  ],
  controllers: [WfmController, WfmSubscriberVisitsController],
  providers: [
    NonRealizationCausesService,
    NonRealizationSlaService,
    ScheduleConflictService,
    ScheduleEventsService,
    VisitRequestsService,
    WorkOrdersService,
    TechnicianAvailabilityService,
    WfmDashboardService,
    ScheduleRecommendationsService,
    OperatingWindowResolverService,
    OperationalEventualitiesService,
    SubscriberUpcomingVisitsService,
    WfmOrganizationSitesAdapter,
    FieldServiceWorkAdapter,
    WfmTenantSettingsReadAdapter,
    {
      provide: WfmWorkOrderReadPort,
      useClass: WfmWorkOrderReadAdapter,
    },
    {
      provide: WfmTenantSettingsReadPort,
      useExisting: WfmTenantSettingsReadAdapter,
    },
    {
      provide: WfmOrganizationSitesReadPort,
      useExisting: WfmOrganizationSitesAdapter,
    },
    {
      provide: FieldServiceWorkPort,
      useClass: FieldServiceWorkAdapter,
    },
  ],
  exports: [WfmWorkOrderReadPort, FieldServiceWorkPort, WfmPrivacyModule],
})
export class WfmModule implements OnModuleInit {
  constructor(
    private readonly scheduleEventsService: ScheduleEventsService,
    private readonly nonRealizationSlaService: NonRealizationSlaService,
  ) {}

  onModuleInit() {
    // Cablear NonRealizationSlaService en ScheduleEventsService
    // (evita dependencia circular vía constructor)
    this.scheduleEventsService.nonRealizationSlaService = this.nonRealizationSlaService;
  }
}
