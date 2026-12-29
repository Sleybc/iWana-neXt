import { AccessPermissionKey, UserRole } from '@iwana/shared';

/**
 * Claves del inicio que trae la plantilla estándar de cada perfil base. Fuente única de las pruebas
 * del inicio y del menú. Origen: `ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2` de
 * `apps/api/src/modules/access-control/access-control.constants.ts` (la que siembran las
 * migraciones de plantillas), filtrada a las claves de `DASHBOARD_SOURCE_PERMISSIONS` más
 * `wfm.visit_requests.read` y `inventory.costs.read`. Si la matriz cambia, se regenera aquí.
 */
export const STANDARD_TEMPLATE_DASHBOARD_KEYS: Readonly<
  Partial<Record<UserRole, readonly AccessPermissionKey[]>>
> = {
  [UserRole.ADMIN]: [
    'wfm.schedule.read',
    'crm.subscribers.list',
    'crm.subscribers.dashboard.read',
    'crm.billing_cycles.read',
    'crm.expedientes.read',
    'commercial.catalog.read',
    'commercial.offers.read',
    'audit.logs.read',
    'tenant.read',
    'tenant.summary.read',
    'wfm.dispatch.read',
    'wfm.visit_requests.read',
    'assurance.dashboard.read',
    'assurance.dashboard.series.read',
    'inventory.stock.read',
    'inventory.costs.read',
    'network.provisioning.read',
    'billing.dashboard.read',
  ] as AccessPermissionKey[],
  [UserRole.NOC]: [
    'tenant.read',
    'wfm.schedule.read',
    'wfm.dispatch.read',
    'wfm.visit_requests.read',
    'assurance.dashboard.read',
    'assurance.dashboard.series.read',
    'inventory.stock.read',
    'inventory.costs.read',
    'commercial.catalog.read',
    'network.provisioning.read',
    'crm.subscribers.list',
    'crm.billing_cycles.read',
  ] as AccessPermissionKey[],
  [UserRole.SUPPORT]: [
    'tenant.read',
    'wfm.schedule.read',
    'wfm.dispatch.read',
    'wfm.visit_requests.read',
    'crm.expedientes.read',
    'assurance.dashboard.read',
    'assurance.dashboard.series.read',
    'inventory.stock.read',
    'inventory.costs.read',
    'commercial.catalog.read',
    'commercial.offers.read',
    'crm.subscribers.list',
    'crm.billing_cycles.read',
  ] as AccessPermissionKey[],
  [UserRole.SALES]: [
    'billing.dashboard.read',
    'wfm.visit_requests.read',
    'crm.expedientes.read',
    'commercial.catalog.read',
    'commercial.offers.read',
    'crm.subscribers.list',
    'crm.subscribers.dashboard.read',
    'crm.billing_cycles.read',
  ] as AccessPermissionKey[],
  [UserRole.TECHNICIAN]: ['wfm.schedule.read', 'inventory.stock.read'] as AccessPermissionKey[],
  [UserRole.ACCOUNTANT]: [
    'tenant.read',
    'billing.dashboard.read',
    'commercial.catalog.read',
    'commercial.offers.read',
    'crm.subscribers.list',
    'crm.subscribers.dashboard.read',
    'crm.billing_cycles.read',
  ] as AccessPermissionKey[],
  [UserRole.CONTRACTOR]: ['wfm.schedule.read'] as AccessPermissionKey[],
  [UserRole.AUDITOR]: [
    'audit.logs.read',
    'crm.expedientes.read',
    'assurance.dashboard.read',
    'inventory.stock.read',
    'inventory.costs.read',
    'commercial.catalog.read',
    'commercial.offers.read',
    'crm.billing_cycles.read',
  ] as AccessPermissionKey[],
  [UserRole.WAREHOUSE]: [
    'commercial.catalog.read',
    'inventory.stock.read',
    'inventory.costs.read',
  ] as AccessPermissionKey[],
};

/**
 * Claves de la mesa de ayuda (tickets, plazos) de la plantilla estándar de cada perfil base. Origen:
 * `ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2` del API, que `STANDARD_TEMPLATE_DASHBOARD_KEYS` filtra y
 * por eso no las trae. Si la matriz cambia, se regenera aquí.
 */
export const STANDARD_TEMPLATE_TICKET_KEYS: Readonly<
  Partial<Record<UserRole, readonly AccessPermissionKey[]>>
> = {
  [UserRole.ADMIN]: [
    'assurance.tickets.read',
    'assurance.tickets.manage',
    'assurance.sla_policies.manage',
  ] as AccessPermissionKey[],
  [UserRole.NOC]: [
    'assurance.tickets.read',
    'assurance.tickets.manage',
    'assurance.sla_policies.read',
  ] as AccessPermissionKey[],
  [UserRole.SUPPORT]: [
    'assurance.tickets.read',
    'assurance.tickets.manage',
    'assurance.sla_policies.read',
  ] as AccessPermissionKey[],
  [UserRole.TECHNICIAN]: ['assurance.tickets.read_assigned'] as AccessPermissionKey[],
  [UserRole.AUDITOR]: [
    'assurance.tickets.read',
    'assurance.sla_policies.read',
  ] as AccessPermissionKey[],
};
