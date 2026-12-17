import { Module } from '@nestjs/common';
import { PlanActiveContractsCountReadPort } from '../../commercial/ports/plan-active-contracts-count-read.port';
import { PlanActiveContractsCountReadAdapter } from './plan-active-contracts-count-read.adapter';

/**
 * Módulo fino de CRM: conteo de contratos activos por plan para Comercial. Expone solo el puerto
 * y no importa `CommercialModule` (ContractsModule ya lo importa y habría un ciclo).
 */
@Module({
  providers: [
    PlanActiveContractsCountReadAdapter,
    { provide: PlanActiveContractsCountReadPort, useExisting: PlanActiveContractsCountReadAdapter },
  ],
  exports: [PlanActiveContractsCountReadPort],
})
export class PlanActiveContractsCountReadModule {}
