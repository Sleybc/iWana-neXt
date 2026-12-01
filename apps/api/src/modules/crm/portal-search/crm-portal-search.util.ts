import { AccessPermissionKey } from '@iwana/shared';

/**
 * Misma regla que `resolveBlockedReadAccess` de los listados de CRM: ver titulares
 * bloqueados o anonimizados exige `privacy.read` o `crm.blocked-data.read` (ADR-119 D5).
 */
export function canSeeBlockedTitulars(permissions: ReadonlySet<AccessPermissionKey>): boolean {
  return (
    permissions.has(AccessPermissionKey.PRIVACY_READ) ||
    permissions.has(AccessPermissionKey.CRM_BLOCKED_DATA_READ)
  );
}

export function portalSearchPrivacy(
  anonymizedAt: Date | string | null,
  blocked: boolean,
): 'none' | 'blocked' | 'anonymized' {
  if (anonymizedAt !== null) return 'anonymized';
  return blocked ? 'blocked' : 'none';
}

/** Variantes con que el documento pudo guardarse (crudo, solo dígitos, con puntos de miles). */
export function documentVariants(raw: string, document: string): string[] {
  const base = document.split('-')[0]!;
  const dotted = base.replace(/\B(?=(\d{3})+(?!\d))/gu, '.');
  return [...new Set([raw, document, base, dotted])];
}

/** Variantes con que el teléfono pudo guardarse (crudo, local, con indicativo). */
export function phoneVariants(raw: string, local: string): string[] {
  return [...new Set([raw, local, `+57${local}`, `57${local}`, `+57 ${local}`])];
}

/** Texto visible del ítem: recortado, sin vacíos (el contrato exige 1 a 200 caracteres). */
export function portalSearchText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, 200) : null;
}
