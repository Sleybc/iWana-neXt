import { Module } from '@nestjs/common';
import { WfmScheduleEventTitularReadAdapter } from './ports/wfm-schedule-event-titular-read.adapter';
import { WfmScheduleEventTitularReadPort } from './ports/wfm-schedule-event-titular-read.port';
import { WfmVisitRequestTitularReadAdapter } from './ports/wfm-visit-request-titular-read.adapter';
import { WfmVisitRequestTitularReadPort } from './ports/wfm-visit-request-titular-read.port';

/** Módulo fino de los puertos de lectura de titulares de visitas y eventos de agenda: sin importar `WfmModule` (ciclos). */
@Module({
  providers: [
    { provide: WfmVisitRequestTitularReadPort, useClass: WfmVisitRequestTitularReadAdapter },
    { provide: WfmScheduleEventTitularReadPort, useClass: WfmScheduleEventTitularReadAdapter },
  ],
  exports: [WfmVisitRequestTitularReadPort, WfmScheduleEventTitularReadPort],
})
export class WfmVisitRequestTitularReadModule {}
