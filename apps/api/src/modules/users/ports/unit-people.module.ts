import { Module } from '@nestjs/common';
import { UnitPeoplePort } from '../../inventory/ports/unit-people.port';
import { UnitPeopleAdapter } from './unit-people.adapter';

/**
 * Usuarios consumido por Inventario (ADR-123 D7). Expone solo el puerto: Inventario no importa
 * UsersModule ni la clase del adaptador.
 */
@Module({
  providers: [UnitPeopleAdapter, { provide: UnitPeoplePort, useExisting: UnitPeopleAdapter }],
  exports: [UnitPeoplePort],
})
export class UnitPeopleModule {}
