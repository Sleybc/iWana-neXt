import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { CRM_INSTALLATION_VISIT_EVENTS_QUEUE } from '@iwana/shared';
import { TenantModule } from '../../tenant/tenant.module';
import { WfmInstallationVisitReadModule } from '../../wfm/wfm-installation-visit-read.module';
import { ExpedientesModule } from '../expedientes/expedientes.module';
import { InstallationStageSyncService } from './installation-stage-sync.service';
import { InstallationVisitEventsProcessor } from './installation-visit-events.processor';

/** La etapa de la oportunidad sigue a la visita de instalación (spec MOD05 2026-12-21, R6). */
@Module({
  imports: [
    TenantModule,
    ExpedientesModule,
    WfmInstallationVisitReadModule,
    BullModule.registerQueue({ name: CRM_INSTALLATION_VISIT_EVENTS_QUEUE }),
  ],
  providers: [InstallationStageSyncService, InstallationVisitEventsProcessor],
})
export class InstallationStageSyncModule {}
