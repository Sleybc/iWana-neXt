import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { effectiveAccessProfileSql, permissionSuspendedSql } from '@iwana/db';
import { AccessPermissionKey, UserStatus } from '@iwana/shared';
import {
  IPermissionInSiteReadPort,
  type ExecutionOrderSupervisionInSiteInput,
} from './permission-in-site-read.port';

/** Predicado único en SQL (RF-ACC-23): perfil y asignación vigentes y usuario interno. */
const EFFECTIVE_PROFILE_SQL = effectiveAccessProfileSql({
  profile: 'profile',
  assignment: 'assignment',
  userRole: 'users.role',
  asOf: '$4::date',
});

/** Suspensión por usuario (SR2-05): la misma que descarta `EffectivePermissionsService`. */
const SUSPENDED_SQL = permissionSuspendedSql({
  tenantId: '$1',
  userId: 'users.id',
  permissionKey: 'profile_permission.permission_key',
});

@Injectable()
export class PermissionInSiteReadAdapter implements IPermissionInSiteReadPort {
  async holdsExecutionOrderSupervisionInSite(
    manager: EntityManager,
    input: ExecutionOrderSupervisionInSiteInput,
  ): Promise<boolean> {
    const rows = (await manager.query(
      `SELECT 1 AS found
         FROM users
         INNER JOIN user_access_profiles assignment
            ON assignment.user_id = users.id AND assignment.tenant_id = $1
         INNER JOIN access_profiles profile
            ON profile.id = assignment.profile_id
           AND profile.tenant_id = $1
           AND ${EFFECTIVE_PROFILE_SQL}
           AND (profile.scope_site_id IS NULL OR profile.scope_site_id = $5)
         INNER JOIN access_profile_permissions profile_permission
            ON profile_permission.profile_id = profile.id
           AND profile_permission.tenant_id = $1
           AND profile_permission.permission_key = $6
        WHERE users.id = $2
          AND users.tenant_id = $1
          AND users.status = $3
          AND NOT ${SUSPENDED_SQL}
        LIMIT 1`,
      [
        input.tenantId,
        input.userId,
        UserStatus.ACTIVE,
        input.asOf,
        input.siteId,
        AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE,
      ],
    )) as unknown[];
    return rows.length > 0;
  }
}
