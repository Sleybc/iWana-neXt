import { Module } from '@nestjs/common';
import { CrmInstallationSchedulingReadPort } from '../ports/crm-installation-scheduling-read.port';
import { InstallationSchedulingReadAdapter } from './installation-scheduling-read.adapter';

/** Módulo fino del puerto: no importa `ExpedientesModule`, así que no puede cerrar un ciclo. */
@Module({
  providers: [
    { provide: CrmInstallationSchedulingReadPort, useClass: InstallationSchedulingReadAdapter },
  ],
  exports: [CrmInstallationSchedulingReadPort],
})
export class InstallationSchedulingReadModule {}
