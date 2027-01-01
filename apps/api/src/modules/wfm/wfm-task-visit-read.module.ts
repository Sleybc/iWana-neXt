import { Module } from '@nestjs/common';
import { WfmTaskVisitReadAdapter } from './ports/wfm-task-visit-read.adapter';
import { WfmTaskVisitReadPort } from './ports/wfm-task-visit-read.port';

/** Módulo fino del puerto de visitas de una tarea: sin importar `WfmModule` (ciclo). */
@Module({
  providers: [{ provide: WfmTaskVisitReadPort, useClass: WfmTaskVisitReadAdapter }],
  exports: [WfmTaskVisitReadPort],
})
export class WfmTaskVisitReadModule {}
