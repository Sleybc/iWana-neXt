import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessControlModule } from '../../access-control/access-control.module';
import { ResponsibilitiesController } from './responsibilities.controller';
import { ResponsibilitiesService } from './responsibilities.service';
import { OperationalResponsibilityHistory } from './entities/operational-responsibility-history.entity';
import { CrmResponsibilityReadPort } from '../ports/crm-responsibility-read.port';

@Module({
  imports: [TypeOrmModule.forFeature([OperationalResponsibilityHistory]), AccessControlModule],
  controllers: [ResponsibilitiesController],
  providers: [
    ResponsibilitiesService,
    { provide: CrmResponsibilityReadPort, useExisting: ResponsibilitiesService },
  ],
  exports: [ResponsibilitiesService, CrmResponsibilityReadPort],
})
export class ResponsibilitiesModule {}
