import { AccessPermissionKey } from '@iwana/shared';
import type { WfmActorPermissions } from './wfm-actor-permissions';

const K = AccessPermissionKey;

/** `list`: bandeja (claves `.list`). `record`: ficha y respuestas de escritura (claves `.read`). */
export type VisitRequestProjectionMode = 'list' | 'record';

/**
 * ADR-120 SR8-11 / RF-ACC-32: datos del suscriptor que una solicitud de visita incrusta, por el
 * grupo de `crm.subscribers.*` que los gobierna en CRM (ola 5, D-3). Identidad: `customerDisplayName`
 * y `subscriberId`. Dirección: `address`, `latitude` y `longitude`. El municipio y el sector son datos
 * territoriales de despacho (filtros y `filter-options`) y no se proyectan.
 */
export const VISIT_REQUEST_IDENTITY_FIELDS = [
  'customerDisplayName',
  'subscriberId',
  'originLabel',
] as const;
export const VISIT_REQUEST_ADDRESS_FIELDS = ['address', 'latitude', 'longitude'] as const;

/** Etiqueta genérica del tipo de trabajo: reemplaza al título, que suele componerse con el nombre del cliente. */
const WORK_TYPE_LABEL: Record<string, string> = {
  INSTALLATION: 'Instalación',
  SUPPORT: 'Soporte',
  TECHNICAL_VISIT: 'Visita técnica',
  RETIREMENT: 'Retiro',
  MAINTENANCE: 'Mantenimiento',
};

/**
 * Deja en `null` los campos de los grupos que el actor no tiene (SECD2-01: sin identidad, `originLabel`
 * en `null` y el `title` pasa a la etiqueta del tipo de trabajo). Con `assigned` (evento asignado al
 * actor) cuentan también las claves «asignados». Sin permisos en el request
 * (`undefined`) no concede ninguno (SR-09). No muta la entrada. La identidad la dan `read` o `list`
 * en ambos modos (como la superficie de la ola 1); la dirección, `address.list` en la bandeja y
 * `address.read` en la ficha, sin las claves «asignados» (una solicitud no es un recurso asignado).
 */
export function projectVisitRequestSubscriberData<T extends object>(
  visitRequest: T,
  permissions: WfmActorPermissions,
  mode: VisitRequestProjectionMode,
  assigned = false,
): T {
  const has = (key: AccessPermissionKey) => permissions?.includes(key) === true;
  const identity =
    has(K.CRM_SUBSCRIBERS_READ) ||
    has(K.CRM_SUBSCRIBERS_LIST) ||
    (assigned && has(K.CRM_SUBSCRIBERS_READ_ASSIGNED));
  const address =
    has(mode === 'list' ? K.CRM_SUBSCRIBERS_ADDRESS_LIST : K.CRM_SUBSCRIBERS_ADDRESS_READ) ||
    (assigned && has(K.CRM_SUBSCRIBERS_ADDRESS_READ_ASSIGNED));
  if (identity && address) return visitRequest;
  const projected = { ...visitRequest } as Record<string, unknown>;
  const hide = (fields: readonly string[]) => {
    for (const field of fields) if (field in projected) projected[field] = null;
  };
  if (!identity) {
    hide(VISIT_REQUEST_IDENTITY_FIELDS);
    if ('title' in projected) {
      const workType = projected['workType'] ?? projected['type'];
      projected['title'] = (typeof workType === 'string' && WORK_TYPE_LABEL[workType]) || null;
    }
  }
  if (!address) hide(VISIT_REQUEST_ADDRESS_FIELDS);
  return projected as T;
}

/** Proyecta cada fila de un listado paginado (`{ items, meta }`). */
export function projectVisitRequestPage<T extends { items: object[] }>(
  page: T,
  permissions: WfmActorPermissions,
): T {
  return {
    ...page,
    items: page.items.map((item) => projectVisitRequestSubscriberData(item, permissions, 'list')),
  };
}

/** Evento de agenda: igual que la solicitud, con las claves «asignados» si lo atiende el actor (SECD2-02). */
export function projectScheduleEventSubscriberData<T extends { assignedUserId?: string | null }>(
  event: T,
  permissions: WfmActorPermissions,
  mode: VisitRequestProjectionMode,
  actorId: string,
): T {
  return projectVisitRequestSubscriberData(
    event,
    permissions,
    mode,
    event.assignedUserId === actorId,
  );
}

/** Listado de eventos (`{ data, meta }`). */
export function projectScheduleEventPage<
  T extends { data: Array<{ assignedUserId?: string | null }> },
>(page: T, permissions: WfmActorPermissions, actorId: string): T {
  return {
    ...page,
    data: page.data.map((event) =>
      projectScheduleEventSubscriberData(event, permissions, 'list', actorId),
    ),
  };
}
