import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessControlModule } from '../../access-control/access-control.module';
import { AttributionsController } from './attributions.controller';
import { AttributionsService } from './attributions.service';
import { SalesAttribution } from './entities/sales-attribution.entity';
import { ExpedienteRecord } from '../expedientes/entities/expediente-record.entity';
import { CrmAttributionReadPort } from '../ports/crm-attribution-read.port';

@Module({
  imports: [TypeOrmModule.forFeature([SalesAttribution, ExpedienteRecord]), AccessControlModule],
  controllers: [AttributionsController],
  providers: [
    AttributionsService,
    { provide: CrmAttributionReadPort, useExisting: AttributionsService },
  ],
  exports: [AttributionsService, CrmAttributionReadPort],
})
export class AttributionsModule {}
