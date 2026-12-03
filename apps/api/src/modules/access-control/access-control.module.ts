import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  AccessPermissionCatalog,
  AccessProfile,
  AccessProfilePermission,
  User,
  UserAccessProfile,
} from '@iwana/db';
import { AuditModule } from '../audit/audit.module';
import { AccessControlController } from './access-control.controller';
import { AccessControlService } from './access-control.service';
import { PermissionsGuard } from './guards/permissions.guard';
import { AccessEscalationService } from './services/access-escalation.service';
import { AccessGovernanceService } from './services/access-governance.service';
import { EffectivePermissionsService } from './services/effective-permissions.service';
import { IPermissionHoldersReadPort } from './ports/permission-holders-read.port';
import { PermissionHoldersReadAdapter } from './ports/permission-holders-read.adapter';
import { IActiveUserEmailReadPort } from './ports/active-user-email-read.port';
import { ActiveUserEmailReadAdapter } from './ports/active-user-email-read.adapter';
import { IPermissionInSiteReadPort } from './ports/permission-in-site-read.port';
import { PermissionInSiteReadAdapter } from './ports/permission-in-site-read.adapter';
import { EffectivePermissionScopeAdapter } from './ports/effective-permission-scope.adapter';
import { EffectivePermissionScopePort } from './ports/effective-permission-scope.port';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      AccessPermissionCatalog,
      AccessProfile,
      AccessProfilePermission,
      UserAccessProfile,
      User,
    ]),
    AuditModule,
  ],
  controllers: [AccessControlController],
  providers: [
    AccessControlService,
    EffectivePermissionsService,
    EffectivePermissionScopeAdapter,
    { provide: EffectivePermissionScopePort, useExisting: EffectivePermissionScopeAdapter },
    AccessGovernanceService,
    AccessEscalationService,
    PermissionsGuard,
    PermissionHoldersReadAdapter,
    { provide: IPermissionHoldersReadPort, useExisting: PermissionHoldersReadAdapter },
    ActiveUserEmailReadAdapter,
    { provide: IActiveUserEmailReadPort, useExisting: ActiveUserEmailReadAdapter },
    PermissionInSiteReadAdapter,
    { provide: IPermissionInSiteReadPort, useExisting: PermissionInSiteReadAdapter },
  ],
  exports: [
    AccessControlService,
    EffectivePermissionsService,
    EffectivePermissionScopePort,
    AccessGovernanceService,
    AccessEscalationService,
    PermissionsGuard,
    IPermissionHoldersReadPort,
    IActiveUserEmailReadPort,
    IPermissionInSiteReadPort,
  ],
})
export class AccessControlModule {}
