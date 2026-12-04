import { AccessPermissionKey } from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';

/** Texto neutro de un dato de suscriptor que la API no entrega por permisos (ADR-120 D2, SR8-11). */
export const VISIT_REQUEST_RESTRICTED_LABEL = 'Restringido por tus permisos';
/** Mismo texto para el municipio de un servicio y los soportes del expediente (ADR-120 D3). */
export const RESTRICTED_BY_PERMISSIONS_LABEL = VISIT_REQUEST_RESTRICTED_LABEL;

const IDENTITY_KEYS = [
  AccessPermissionKey.CRM_SUBSCRIBERS_READ,
  AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
] as const;

// `list` en la bandeja y `read` en la ficha: la solicitud puede venir de cualquiera de las dos.
const ADDRESS_KEYS = [
  AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_LIST,
  AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ,
] as const;

export interface VisitRequestFieldAccess {
  /** `customerDisplayName` y `subscriberId`. */
  identity: boolean;
  /** `address`, `latitude` y `longitude`. */
  address: boolean;
}

/**
 * Qué grupos de datos del suscriptor ve el actor en una solicitud de visita. Con permisos sin
 * resolver (carga, degradado, conjunto vacío) no se declara restringido nada: el portal nunca
 * afirma una restricción que no conoce. La API es la autoridad (`null` = no entregado).
 */
export function useVisitRequestFieldAccess(): VisitRequestFieldAccess {
  const { status, effectivePermissions, hasPermission } = usePermissions();
  const resolved = status === 'ready' && effectivePermissions.size > 0;
  const allows = (keys: readonly AccessPermissionKey[]) =>
    !resolved || keys.some((key) => hasPermission(key));
  return { identity: allows(IDENTITY_KEYS), address: allows(ADDRESS_KEYS) };
}

/** `null` con el grupo sin permiso = restringido; `null` con permiso = sin dato registrado. */
export function isRestrictedValue(value: unknown, allowed: boolean): boolean {
  return !allowed && (value === null || value === undefined);
}

export const EVENT_ADDRESS_RESTRICTED_LABEL = 'Dirección restringida por tus permisos';

/**
 * Ubicación de un evento de agenda: dirección, sector y municipio. Con la dirección restringida
 * (`null` y sin permiso) lo dice, en lugar de callar como si no estuviera registrada.
 */
export function formatScheduleEventLocation(
  event: { address?: string | null; sector?: string | null; municipality?: string | null },
  addressAllowed: boolean,
): string {
  const address = isRestrictedValue(event.address, addressAllowed)
    ? EVENT_ADDRESS_RESTRICTED_LABEL
    : event.address;
  return [address, event.sector, event.municipality].filter(Boolean).join(' · ');
}
