import { Module } from '@nestjs/common';
import { ExecutionOrderSchedulingModule } from '../tasks/execution-order-scheduling.module';
import { WfmInstallationVisitReadAdapter } from './ports/wfm-installation-visit-read.adapter';
import { WfmInstallationVisitReadPort } from './ports/wfm-installation-visit-read.port';

/** Módulo fino del estado de la visita de instalación: CRM lo importa sin `WfmModule` (ciclos). */
@Module({
  imports: [ExecutionOrderSchedulingModule],
  providers: [{ provide: WfmInstallationVisitReadPort, useClass: WfmInstallationVisitReadAdapter }],
  exports: [WfmInstallationVisitReadPort],
})
export class WfmInstallationVisitReadModule {}
