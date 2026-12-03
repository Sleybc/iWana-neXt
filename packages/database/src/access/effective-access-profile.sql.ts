import { UserRole, isInternalUserRole } from '@iwana/shared';

/** Categorías internas como literales SQL: salen del enum, nunca de la entrada. */
const INTERNAL_ROLES_SQL = Object.values(UserRole)
  .filter(isInternalUserRole)
  .map((role) => `'${role}'`)
  .join(', ');

/**
 * Gemelo SQL de `isAccessProfileEffectiveForUser` (`@iwana/shared`, RF-ACC-23): perfil y
 * asignación activos y vigentes, y usuario interno. La categoría del perfil no interviene.
 * Los argumentos son alias y marcadores escritos en el código, nunca datos externos.
 * `effective-access-profile.sql.integration.spec.ts` lo compara con la función compartida.
 */
export function effectiveAccessProfileSql(refs: {
  /** Alias de `access_profiles`. */
  profile: string;
  /** Alias de `user_access_profiles`. */
  assignment: string;
  /** Expresión con la categoría del usuario, p. ej. `users.role`. */
  userRole: string;
  /** Marcador de la fecha civil de evaluación, p. ej. `$5::date` o `:today`. */
  asOf: string;
}): string {
  const { profile, assignment, userRole, asOf } = refs;
  return `(${profile}.is_active = TRUE
    AND ${profile}.deleted_at IS NULL
    AND ${assignment}.is_active = TRUE
    AND ${assignment}.valid_from <= ${asOf}
    AND (${assignment}.valid_to IS NULL OR ${assignment}.valid_to >= ${asOf})
    AND ${userRole} IN (${INTERNAL_ROLES_SQL}))`;
}

/**
 * Predicado SQL «la clave está suspendida para el usuario» (ADR-120 D7.4, SR2-05): fila en
 * `access_permission_suspensions`. Mismo criterio que `EffectivePermissionsService` al calcular los
 * permisos efectivos. Los argumentos son expresiones escritas en el código, nunca datos externos.
 */
export function permissionSuspendedSql(refs: {
  /** Expresión con el tenant, p. ej. `$1`. */
  tenantId: string;
  /** Expresión con el usuario, p. ej. `users.id`. */
  userId: string;
  /** Expresión con la clave, p. ej. `profile_permission.permission_key`. */
  permissionKey: string;
}): string {
  const { tenantId, userId, permissionKey } = refs;
  return `EXISTS (SELECT 1 FROM access_permission_suspensions suspension
     WHERE suspension.tenant_id = ${tenantId}
       AND suspension.user_id = ${userId}
       AND suspension.permission_key = ${permissionKey})`;
}
