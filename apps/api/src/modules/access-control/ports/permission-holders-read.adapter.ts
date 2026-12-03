import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import {
  ADMIN_ONLY_PERMISSION_KEYS,
  AccessPermissionKey,
  bogotaCivilDate,
  UserRole,
  UserStatus,
} from '@iwana/shared';
import { effectiveAccessProfileSql } from '@iwana/db';
import { ADMIN_FULL_ACCESS_PERMISSIONS } from '../access-control.constants';
import { IPermissionHoldersReadPort, PermissionHolder } from './permission-holders-read.port';

interface PermissionHolderRow {
  userId: string;
  email: string;
}

/** Predicado único en SQL (RF-ACC-23): perfil y asignación vigentes y usuario interno. */
const EFFECTIVE_PROFILE_SQL = effectiveAccessProfileSql({
  profile: 'profile',
  assignment: 'assignment',
  userRole: 'users.role',
  asOf: '$5::date',
});

@Injectable()
export class PermissionHoldersReadAdapter implements IPermissionHoldersReadPort {
  async holders(
    permission: AccessPermissionKey,
    manager: EntityManager,
  ): Promise<PermissionHolder[]> {
    const rows = (await manager.query(
      // Sin DISTINCT: cada usuario sale una vez (las condiciones van en EXISTS), y PostgreSQL
      // rechaza DISTINCT con un ORDER BY por LOWER(email) fuera de la lista del SELECT.
      `SELECT users.id::text AS "userId", users.email
       FROM users
       WHERE users.status = $2
         AND users.deleted_at IS NULL
         AND users.email IS NOT NULL
         AND BTRIM(users.email) <> ''
         AND (
           (users.role = $3 AND $1 = ANY($4::text[]))
           OR EXISTS (
             SELECT 1
             FROM user_access_profiles assignment
             INNER JOIN access_profiles profile
               ON profile.id = assignment.profile_id
              AND profile.tenant_id = users.tenant_id
             INNER JOIN access_profile_permissions profile_permission
               ON profile_permission.profile_id = profile.id
              AND profile_permission.tenant_id = users.tenant_id
             WHERE assignment.tenant_id = users.tenant_id
               AND assignment.user_id = users.id
               AND ${EFFECTIVE_PROFILE_SQL}
               AND profile.scope_site_id IS NULL
               AND profile_permission.permission_key = $1
               AND NOT ($1 = ANY($6::text[]))
               -- D7.4 (SR2-05): una clave suspendida para el usuario no lo hace destinatario.
               AND NOT EXISTS (
                 SELECT 1 FROM access_permission_suspensions suspension
                  WHERE suspension.tenant_id = users.tenant_id
                    AND suspension.user_id = users.id
                    AND suspension.permission_key = $1
               )
           )
         )
       ORDER BY LOWER(users.email), users.id`,
      [
        permission,
        UserStatus.ACTIVE,
        UserRole.ADMIN,
        [...ADMIN_FULL_ACCESS_PERMISSIONS],
        bogotaCivilDate(),
        // Una clave ADMIN_ONLY no llega por perfil: solo por el acceso completo de ADMIN.
        [...ADMIN_ONLY_PERMISSION_KEYS],
      ],
    )) as PermissionHolderRow[];

    return rows.filter(
      (row): row is PermissionHolder =>
        typeof row.userId === 'string' &&
        row.userId.trim() !== '' &&
        typeof row.email === 'string' &&
        row.email.trim() !== '',
    );
  }
}
