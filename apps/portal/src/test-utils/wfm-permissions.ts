import { AccessPermissionKey, UserRole } from '@iwana/shared';
import type { PermissionsContextValue } from '@/components/access-control/permissions-context';

/**
 * Permisos de WFM por tipo de usuario, según las plantillas estándar de ADR-120 ola 8, para que
 * las pruebas de Programación entreguen al componente un contexto de permisos y no un rol.
 * `override` fija un conjunto exacto en una prueba concreta (se restablece con `null`).
 */
const K = AccessPermissionKey;

const FIELD: readonly AccessPermissionKey[] = [
  K.WFM_SCHEDULE_READ,
  K.WFM_WORK_ORDERS_EXECUTE,
  K.WFM_PLANNING_READ,
];
const DISPATCH: readonly AccessPermissionKey[] = [
  ...FIELD,
  K.WFM_DISPATCH_READ,
  K.WFM_DISPATCH_MANAGE,
  K.WFM_VISIT_REQUESTS_READ,
  K.WFM_VISIT_REQUESTS_MANAGE,
  K.OPERATIONS_TASKS_CREATE,
  K.OPERATIONS_TASKS_MANAGE,
];

const BY_ROLE: Record<string, ReadonlySet<AccessPermissionKey>> = {
  [UserRole.ADMIN]: new Set([...DISPATCH, K.WFM_SCHEDULE_MANAGE, K.WFM_EVENTUALITIES_MANAGE]),
  [UserRole.NOC]: new Set(DISPATCH),
  [UserRole.SUPPORT]: new Set(DISPATCH),
  [UserRole.SALES]: new Set([
    K.WFM_VISIT_REQUESTS_READ,
    K.WFM_VISIT_REQUESTS_MANAGE,
    K.WFM_PLANNING_READ,
  ]),
  [UserRole.TECHNICIAN]: new Set(FIELD),
  [UserRole.CONTRACTOR]: new Set(FIELD),
};
const EMPTY: ReadonlySet<AccessPermissionKey> = new Set();

export const wfmPermissionsTestState: { override: ReadonlySet<AccessPermissionKey> | null } = {
  override: null,
};

const contexts = new WeakMap<ReadonlySet<AccessPermissionKey>, PermissionsContextValue>();

/** Contexto estable por conjunto de permisos (la identidad no cambia entre renders). */
export function wfmPermissionsContextFor(role?: string | null): PermissionsContextValue {
  const permissions =
    wfmPermissionsTestState.override ?? (role ? BY_ROLE[role] : undefined) ?? EMPTY;
  let context = contexts.get(permissions);
  if (!context) {
    context = {
      status: 'ready',
      effectivePermissions: permissions,
      hasPermission: (permission) => permissions.has(permission),
      hasAnyPermission: (required) => required.some((item) => permissions.has(item)),
      retry: () => undefined,
    };
    contexts.set(permissions, context);
  }
  return context;
}
