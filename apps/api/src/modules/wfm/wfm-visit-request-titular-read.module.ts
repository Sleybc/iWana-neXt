import { Module } from '@nestjs/common';
import { WfmVisitRequestTitularReadAdapter } from './ports/wfm-visit-request-titular-read.adapter';
import { WfmVisitRequestTitularReadPort } from './ports/wfm-visit-request-titular-read.port';

/** Módulo fino del puerto de lectura de titulares de visitas: sin importar `WfmModule` (ciclos). */
@Module({
  providers: [
    { provide: WfmVisitRequestTitularReadPort, useClass: WfmVisitRequestTitularReadAdapter },
  ],
  exports: [WfmVisitRequestTitularReadPort],
})
export class WfmVisitRequestTitularReadModule {}
