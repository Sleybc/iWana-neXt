import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NonRealizationCause } from '@iwana/db';
import { NON_REALIZATION_CAUSE_READ_PORT } from '../tasks/ports/non-realization-cause-read.port';
import { WfmNonRealizationCauseReadAdapter } from './ports/wfm-non-realization-cause-read.adapter';

/** Módulo fino del catálogo de causas: `tasks` lo importa sin importar `WfmModule` (ciclos). */
@Module({
  imports: [TypeOrmModule.forFeature([NonRealizationCause])],
  providers: [
    { provide: NON_REALIZATION_CAUSE_READ_PORT, useClass: WfmNonRealizationCauseReadAdapter },
  ],
  exports: [NON_REALIZATION_CAUSE_READ_PORT],
})
export class WfmNonRealizationCauseReadModule {}
