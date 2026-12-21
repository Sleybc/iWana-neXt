import { AccessPermissionKey } from '../enums/access-control';

/**
 * Claves que dan lectura de la zona de la empresa (`GET /wfm/agenda-settings`): la clave de cada
 * pantalla del portal que pinta o guarda horas, con el gate que la abre. Una clave solo entra si
 * abre la pantalla sin otra. La API la usa en `@AnyOfPermissions` y el portal para decidir si pide
 * la zona; `agenda-zone-keys.ts` de la API la congela con literales.
 * - `wfm.schedule.read`, `wfm.visit_requests.read`: Agenda y Visitas pendientes.
 * - `operations.tasks.read`, `.read_assigned`, `.read_own`: Tareas y alta de tarea.
 * - `operations.execution_orders.read`, `.read_assigned`: OT.
 * - `crm.subscribers.read`, `.read_assigned`: pestaña Actividad de la ficha del suscriptor.
 * - `commercial.offers.read`: promociones y combos.
 * - `inventory.stock.read`: Inventario, con reposición y compras.
 * - `wfm.dispatch.read`: eventualidades operativas en Ajustes.
 * - `crm.expedientes.list`, `.read`: tablero de Oportunidades y ficha del expediente, que pintan fechas
 *   (decisión del dueño, 2026-12-20; ADR-120 D1: el acceso lo deciden los permisos efectivos).
 */
export const COMPANY_ZONE_READ_PERMISSIONS = [
  AccessPermissionKey.WFM_SCHEDULE_READ,
  AccessPermissionKey.WFM_VISIT_REQUESTS_READ,
  AccessPermissionKey.OPERATIONS_TASKS_READ,
  AccessPermissionKey.OPERATIONS_TASKS_READ_ASSIGNED,
  AccessPermissionKey.OPERATIONS_TASKS_READ_OWN,
  AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ,
  AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED,
  AccessPermissionKey.CRM_SUBSCRIBERS_READ,
  AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED,
  AccessPermissionKey.COMMERCIAL_OFFERS_READ,
  AccessPermissionKey.INVENTORY_STOCK_READ,
  AccessPermissionKey.WFM_DISPATCH_READ,
  AccessPermissionKey.CRM_EXPEDIENTES_LIST,
  AccessPermissionKey.CRM_EXPEDIENTES_READ,
] as const;
