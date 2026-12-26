import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { OrganizationModule } from '../organization/organization.module';
import { TenantModule } from '../tenant/tenant.module';
import { UsersModule } from '../users/users.module';
import { WfmEventAssignmentPort } from './ports/wfm-event-assignment.port';
import { WfmTenantSettingsReadAdapter } from './ports/wfm-tenant-settings-read.adapter';
import { WfmTenantSettingsReadPort } from './ports/wfm-tenant-settings-read.port';
import { OperatingWindowResolverService } from './services/operating-window-resolver.service';
import { ScheduleConflictService } from './services/schedule-conflict.service';
import { ScheduleEventAssignmentService } from './services/schedule-event-assignment.service';

/**
 * Módulo fino del puerto de asignación de visitas: `tasks` lo importa para mover la visita al
 * asignar su orden, sin importar `WfmModule` (ciclos Tasks → Assurance → Wfm → Tasks).
 */
@Module({
  imports: [TenantModule, AuditModule, UsersModule, OrganizationModule],
  providers: [
    ScheduleConflictService,
    OperatingWindowResolverService,
    WfmTenantSettingsReadAdapter,
    { provide: WfmTenantSettingsReadPort, useExisting: WfmTenantSettingsReadAdapter },
    ScheduleEventAssignmentService,
    { provide: WfmEventAssignmentPort, useExisting: ScheduleEventAssignmentService },
  ],
  exports: [WfmEventAssignmentPort],
})
export class WfmEventAssignmentModule {}
