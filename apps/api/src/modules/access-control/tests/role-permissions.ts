import { MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES } from '../access-control.constants';

/**
 * Permisos que concede la plantilla de sistema de cada categoría. Los specs que antes decidían por
 * `actor.role` ahora pasan estos permisos: la autoridad es el permiso (ADR-120 ola 4).
 */
export function permissionsFor(actor: { role: string }): ReadonlySet<string> {
  const template = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find(
    (candidate) => candidate.baseRoleConstraint === actor.role,
  );
  return new Set<string>(template?.permissionKeys ?? []);
}
