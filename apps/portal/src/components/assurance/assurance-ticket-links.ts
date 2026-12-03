import { AccessPermissionKey, type TicketPartyProfileKind } from '@iwana/shared';
import {
  EXECUTION_ORDERS_READ_PERMISSIONS,
  hasAnyOf,
} from '@/components/access-control/permission-groups';
import { buildPendingVisitInboxHref } from '@/components/scheduling/pending-visit-scheduling-handoff';
import { buildAgendaEventHref } from '@/components/scheduling/agenda-event-link';

/**
 * Enlaces del detalle del ticket (spec MOD10 §3 L, CA-12). Cada enlace exige el permiso de lectura
 * del módulo destino; sin él, el dato se muestra como texto. Los identificadores llegan del
 * servidor, pero se validan como UUID antes de construir la ruta: un valor inesperado no enlaza.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

type HasPermission = (permission: AccessPermissionKey) => boolean;

/**
 * Claves con las que el servidor nombra al suscriptor del ticket y busca por cliente (ADR-120
 * SR-07 y ola 4 D-6); el listado, la ficha o la ficha asignada bastan.
 */
export const TICKET_CLIENT_SEARCH_PERMISSIONS: readonly AccessPermissionKey[] = [
  AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
  AccessPermissionKey.CRM_SUBSCRIBERS_READ,
  AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED,
];

/** Permisos de lectura de la ficha a la que enlaza una parte del ticket: cualquiera abre el enlace. */
export const TICKET_PARTY_PROFILE_PERMISSION: Readonly<
  Record<TicketPartyProfileKind, readonly AccessPermissionKey[]>
> = {
  SUBSCRIBER: [
    AccessPermissionKey.CRM_SUBSCRIBERS_READ,
    AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED,
  ],
  // El servidor nombra el expediente con `list` o `read`, pero la ficha exige `read` (ADR-120 ola 5).
  EXPEDIENTE: [AccessPermissionKey.CRM_EXPEDIENTES_READ],
};

const TICKET_PARTY_PROFILE_PATH: Readonly<Record<TicketPartyProfileKind, string>> = {
  SUBSCRIBER: '/dashboard/crm/subscribers',
  EXPEDIENTE: '/dashboard/crm/expedientes',
};

/** Ficha del solicitante o del relacionado; `null` sin permiso, sin ficha o con id no válido. */
export function getTicketPartyProfileHref(
  profile: { kind: TicketPartyProfileKind; id: string } | null | undefined,
  hasPermission: HasPermission,
): string | null {
  if (!profile || !isUuid(profile.id)) return null;
  const base = TICKET_PARTY_PROFILE_PATH[profile.kind];
  const permissions = TICKET_PARTY_PROFILE_PERMISSION[profile.kind];
  if (!base || !permissions || !permissions.some((permission) => hasPermission(permission))) {
    return null;
  }
  return `${base}/${encodeURIComponent(profile.id)}`;
}

/**
 * Visita activa; exige `wfm.schedule.read`. Con evento agendado abre su panel en la agenda
 * (spec MOD09 agenda §3 G); sin evento, la solicitud en la bandeja de visitas.
 */
export function getTicketVisitHref(
  visitId: string | null | undefined,
  hasPermission: HasPermission,
  scheduleEventId?: string | null,
): string | null {
  if (!hasPermission(AccessPermissionKey.WFM_SCHEDULE_READ)) return null;
  if (isUuid(scheduleEventId)) return buildAgendaEventHref(scheduleEventId);
  if (!isUuid(visitId)) return null;
  return buildPendingVisitInboxHref(visitId);
}

/** Orden de ejecución en su consola (`?executionOrderId=`); exige `read` o `read_assigned` de órdenes de ejecución. */
export function getTicketExecutionOrderHref(
  executionOrderId: string | null | undefined,
  hasPermission: HasPermission,
): string | null {
  if (!isUuid(executionOrderId) || !hasAnyOf(hasPermission, EXECUTION_ORDERS_READ_PERMISSIONS)) {
    return null;
  }
  return `/dashboard/operations/execution-orders?executionOrderId=${encodeURIComponent(executionOrderId)}`;
}
