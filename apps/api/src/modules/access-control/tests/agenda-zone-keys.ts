import type { AccessPermissionKey } from '@iwana/shared';

/**
 * Las 12 claves que abren `GET /wfm/agenda-settings`, como literales congelados (sec-eng B-1):
 * las pruebas no pueden compararse con la constante del controlador. Agregar o quitar una es
 * cambiar quién lee la zona de la empresa y se decide con el orquestador.
 */
export const AGENDA_ZONE_KEYS_FROZEN = [
  'wfm.schedule.read',
  'wfm.visit_requests.read',
  'operations.tasks.read',
  'operations.tasks.read_assigned',
  'operations.tasks.read_own',
  'operations.execution_orders.read',
  'operations.execution_orders.read_assigned',
  'crm.subscribers.read',
  'crm.subscribers.read_assigned',
  'commercial.offers.read',
  'inventory.stock.read',
  'wfm.dispatch.read',
] as unknown as readonly AccessPermissionKey[];
