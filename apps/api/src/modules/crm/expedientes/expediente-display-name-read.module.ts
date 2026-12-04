import { Module } from '@nestjs/common';
import { CrmExpedienteDisplayNameReadPort } from '../ports/crm-expediente-display-name-read.port';
import { ExpedienteService } from './expediente.service';
import { ExpedientesModule } from './expedientes.module';

/** Módulo fino del puerto de nombres de expediente: quien lo importe no ve `ExpedienteService`. */
@Module({
  imports: [ExpedientesModule],
  providers: [{ provide: CrmExpedienteDisplayNameReadPort, useExisting: ExpedienteService }],
  exports: [CrmExpedienteDisplayNameReadPort],
})
export class ExpedienteDisplayNameReadModule {}
