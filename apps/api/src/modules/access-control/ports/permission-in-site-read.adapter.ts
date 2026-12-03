import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { effectiveAccessProfileSql } from '@iwana/db';
import { bogotaCivilDate, UserStatus } from '@iwana/shared';
import {
  IPermissionInSiteReadPort,
  type PermissionInSiteInput,
} from './permission-in-site-read.port';

/** Predicado único en SQL (RF-ACC-23): perfil y asignación vigentes y usuario interno. */
const EFFECTIVE_PROFILE_SQL = effectiveAccessProfileSql({
  profile: 'profile',
  assignment: 'assignment',
  userRole: 'users.role',
  asOf: '$4::date',
});

@Injectable()
export class PermissionInSiteReadAdapter implements IPermissionInSiteReadPort {
  async holdsInSite(manager: EntityManager, input: PermissionInSiteInput): Promise<boolean> {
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
        LIMIT 1`,
      [
        input.tenantId,
        input.userId,
        UserStatus.ACTIVE,
        // Fecha civil de Bogotá, la del predicado (ADR-120 B8-4).
        bogotaCivilDate(),
        input.siteId,
        input.permission,
      ],
    )) as unknown[];
    return rows.length > 0;
  }
}
