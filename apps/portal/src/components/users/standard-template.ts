import type { UserRole } from '@iwana/shared';
import type { AccessProfileView } from '@/lib/api-client';

type TemplateCandidate = Pick<AccessProfileView, 'id' | 'isActive' | 'standardTemplateRole'>;

/** Plantilla «Acceso estándar» de una categoría (RF-ACC-26), según el campo de solo lectura del API. */
export function findStandardTemplate<T extends TemplateCandidate>(
  profiles: readonly T[],
  role: UserRole | string | null | undefined,
): T | undefined {
  if (!role) return undefined;
  return profiles.find((profile) => profile.isActive && profile.standardTemplateRole === role);
}

/**
 * Al cambiar de categoría desmarca la plantilla de la anterior y marca la de la nueva.
 * Los roles de empresa propios no se tocan (RF-ACC-26).
 */
export function swapStandardTemplate(
  selectedIds: readonly string[],
  profiles: readonly TemplateCandidate[],
  fromRole: UserRole | string | null | undefined,
  toRole: UserRole | string | null | undefined,
): string[] {
  const fromId = findStandardTemplate(profiles, fromRole)?.id;
  const toId = findStandardTemplate(profiles, toRole)?.id;
  const kept = selectedIds.filter((id) => id !== fromId);
  return toId && !kept.includes(toId) ? [...kept, toId] : kept;
}

export function hasSameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|');
}
