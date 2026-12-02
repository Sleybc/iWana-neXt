import { Module } from '@nestjs/common';
import { WfmScheduleAssignmentReadAdapter } from './ports/wfm-schedule-assignment-read.adapter';
import { WfmScheduleAssignmentReadPort } from './ports/wfm-schedule-assignment-read.port';

/** Módulo fino del puerto de agenda asignada: CRM lo importa sin importar `WfmModule` (ciclos). */
@Module({
  providers: [
    { provide: WfmScheduleAssignmentReadPort, useClass: WfmScheduleAssignmentReadAdapter },
  ],
  exports: [WfmScheduleAssignmentReadPort],
})
export class WfmScheduleAssignmentReadModule {}
