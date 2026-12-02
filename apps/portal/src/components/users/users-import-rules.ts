import { isAccessProfileEffectiveForUser, type UserRole } from '@iwana/shared';
import type { PermissionsStatus } from '@/components/access-control/permissions-context';
import type { AccessProfileView } from '@/lib/api-client';
import { getPortalUserRoleLabel } from '@/lib/user-labels';
import { getAccessProfileDisplayName } from '@/lib/system-vocabulary';
import { normalizeImportText as normalize } from './users-import-csv';

export type ImportStatusResolution =
  | { status: 'INACTIVE' }
  | { notice: string }
  | { error: string }
  | Record<string, never>;

/** Spec 2026-11-28 §2.2: el archivo puede dejar inactiva una cuenta, nunca activarla. */
export function resolveImportStatus(raw: string): ImportStatusResolution {
  const value = normalize(raw);
  if (value === '' || value === 'pendiente de verificacion' || value === 'pending_verification') {
    return {};
  }
  if (value === 'inactivo' || value === 'inactive') return { status: 'INACTIVE' };
  if (value === 'activo' || value === 'active') {
    return { notice: 'Se crea pendiente: la persona debe crear su contraseña para activarse.' };
  }
  return { error: `Estado no importable: "${raw.trim()}"` };
}

/** Spec 2026-11-28 §2.4. */
export function resolveImportOperationalResource(
  raw: string,
): { value: boolean } | { error: string } | Record<string, never> {
  const value = normalize(raw);
  if (value === '') return {};
  if (['si', 'true', '1'].includes(value)) return { value: true };
  if (['no', 'false', '0'].includes(value)) return { value: false };
  return { error: 'Disponible para despacho: use Sí o No' };
}

/** Spec 2026-11-28 §2.3: nombres separados por «;» → ids de roles de empresa activos. */
export function resolveImportCompanyRoles(
  raw: string,
  baseRole: UserRole,
  profiles: readonly AccessProfileView[],
): { profileIds: string[]; warnings: string[] } {
  const names = [
    ...new Map(
      raw
        .split(';')
        .map((name) => name.trim())
        .filter(Boolean)
        .map((name) => [normalize(name), name] as const),
    ).values(),
  ];
  const active = profiles.filter((p) => p.isActive);
  const profileIds: string[] = [];
  const warnings: string[] = [];

  for (const name of names) {
    // Un rol del sistema se guarda como «Acceso estándar Técnico» pero el portal lo
    // muestra como «Técnico de campo»: se acepta cualquiera de los dos nombres.
    const matches = active.filter(
      (p) =>
        normalize(p.name) === normalize(name) ||
        normalize(getAccessProfileDisplayName(p)) === normalize(name),
    );
    if (matches.length === 0) {
      warnings.push(`«${name}» no existe en esta empresa`);
    } else if (matches.length > 1) {
      warnings.push(`«${name}» coincide con más de un rol de empresa`);
    } else if (
      !isAccessProfileEffectiveForUser({ profile: matches[0]!, user: { role: baseRole } })
    ) {
      // El API asigna todo o nada: si el rol no cuenta para esta categoría (p. ej. externa),
      // aquí se avisa y no se envía.
      warnings.push(`«${name}» no se puede asignar a ${getPortalUserRoleLabel(baseRole)}`);
    } else if (!profileIds.includes(matches[0]!.id)) {
      profileIds.push(matches[0]!.id);
    }
  }

  return { profileIds, warnings };
}

/**
 * Qué puede hacer la importación con la columna «Roles de empresa» (§2.3).
 * 'loading' = aún no se sabe (permisos o roles cargando): no se deja importar con esa columna.
 * 'unavailable' = fallaron los permisos o los roles: se avisa y no se envía ninguno.
 */
export type CompanyRolesAccess = 'assign' | 'no-read' | 'no-assign' | 'loading' | 'unavailable';

export type CompanyRolesLoadStatus = 'loading' | 'ready' | 'error';

export function resolveCompanyRolesAccess(input: {
  permissionsStatus: PermissionsStatus;
  canRead: boolean;
  canAssign: boolean;
  profilesStatus: CompanyRolesLoadStatus;
}): CompanyRolesAccess {
  // Con los permisos sin cargar, `hasPermission` responde false: no es una negativa real.
  if (input.permissionsStatus === 'loading') return 'loading';
  if (input.permissionsStatus === 'degraded') return 'unavailable';
  if (!input.canRead) return 'no-read';
  if (!input.canAssign) return 'no-assign';
  if (input.profilesStatus === 'loading') return 'loading';
  if (input.profilesStatus === 'error') return 'unavailable';
  return 'assign';
}
