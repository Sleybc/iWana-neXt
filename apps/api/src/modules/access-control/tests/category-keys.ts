import { AccessPermissionKey, UserRole } from '@iwana/shared';
import {
  ADMIN_FULL_ACCESS_PERMISSIONS,
  MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES,
} from '../access-control.constants';

/**
 * Claves que recibe cada categoría con su plantilla estándar (ADMIN, su acceso completo). Es el
 * mismo cálculo de la foto congelada, sin cargar `AppModule`: lo usan las pruebas que fijan, por
 * categoría, quién pasa una ruta una vez retirado su techo de roles (ADR-120 ola 1, B3).
 */
export function categoryKeys(role: UserRole): ReadonlySet<AccessPermissionKey> {
  if (role === UserRole.ADMIN) return new Set(ADMIN_FULL_ACCESS_PERMISSIONS);
  const template = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find(
    (candidate) => candidate.baseRoleConstraint === role,
  );
  return new Set(template?.permissionKeys ?? []);
}

/** Categorías cuya plantilla trae al menos una de las claves, ordenadas. */
export function categoriesHoldingAny(...keys: readonly AccessPermissionKey[]): UserRole[] {
  return Object.values(UserRole)
    .filter((role) => keys.some((key) => categoryKeys(role).has(key)))
    .sort();
}
