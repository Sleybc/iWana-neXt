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
