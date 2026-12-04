// apps/portal/src/components/access-control/permission-groups.ts
// Grupos de claves «cualquiera de» de la ola 4 de ADR-120 (tareas y mesa de ayuda): cada clave
// es un alcance de la misma lectura (todas / asignadas / propias), y el portal decide por clave,
// nunca por rol. Fuente única: pantallas, menú y búsqueda importan de aquí.
import { AccessPermissionKey } from '@iwana/shared';

export const TASKS_READ_PERMISSIONS: readonly AccessPermissionKey[] = [
  AccessPermissionKey.OPERATIONS_TASKS_READ,
  AccessPermissionKey.OPERATIONS_TASKS_READ_ASSIGNED,
  AccessPermissionKey.OPERATIONS_TASKS_READ_OWN,
];

/** Alta de tareas: cualquier tipo, o solo instalaciones de origen CRM. */
export const TASKS_CREATE_PERMISSIONS: readonly AccessPermissionKey[] = [
  AccessPermissionKey.OPERATIONS_TASKS_CREATE,
  AccessPermissionKey.OPERATIONS_TASKS_CREATE_CRM_INSTALLATION,
];

export const EXECUTION_ORDERS_READ_PERMISSIONS: readonly AccessPermissionKey[] = [
  AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
  AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
];

export const TICKETS_READ_PERMISSIONS: readonly AccessPermissionKey[] = [
  AccessPermissionKey.ASSURANCE_TICKETS_READ,
  AccessPermissionKey.ASSURANCE_TICKETS_READ_ASSIGNED,
];

/** Operar un ticket (comentar, cambiar estado, pedir visita): todos o solo los asignados. */
export const TICKETS_OPERATE_PERMISSIONS: readonly AccessPermissionKey[] = [
  AccessPermissionKey.ASSURANCE_TICKETS_MANAGE,
  AccessPermissionKey.ASSURANCE_TICKETS_MANAGE_ASSIGNED,
];

/**
 * Visitas pendientes y entrada del menú de Programación (ADR-120 D2, H-11): la agenda completa
 * (`schedule.read`) o solo las solicitudes de visita de origen CRM (`visit_requests.read`).
 */
export const PENDING_VISITS_READ_PERMISSIONS: readonly AccessPermissionKey[] = [
  AccessPermissionKey.WFM_VISIT_REQUESTS_READ,
  AccessPermissionKey.WFM_SCHEDULE_READ,
];

/** `true` si el usuario tiene al menos una de las claves; acepta el `hasPermission` del contexto. */
export function hasAnyOf(
  hasPermission: (permission: AccessPermissionKey) => boolean,
  keys: readonly AccessPermissionKey[],
): boolean {
  return keys.some((key) => hasPermission(key));
}
