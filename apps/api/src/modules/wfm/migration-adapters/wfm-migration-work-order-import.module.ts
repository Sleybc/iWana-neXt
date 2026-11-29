import { Module } from '@nestjs/common';
import { MigrationWorkOrderImportPort } from '../../migration/ports/migration-import.ports';
import { WfmMigrationWorkOrderImportAdapter } from './wfm-migration-work-order-import.adapter';

/**
 * Expone a la importación solo el puerto de OT históricas (ADR-110 D3, ola D E1). Módulo
 * delgado, sin `WfmModule`: evita el ciclo Health → Tasks → Assurance → Wfm → Tasks.
 */
@Module({
  providers: [
    WfmMigrationWorkOrderImportAdapter,
    {
      provide: MigrationWorkOrderImportPort,
      useExisting: WfmMigrationWorkOrderImportAdapter,
    },
  ],
  exports: [MigrationWorkOrderImportPort],
})
export class WfmMigrationWorkOrderImportModule {}
