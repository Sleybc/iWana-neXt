import { AccessPermissionKey } from '@iwana/shared';
import { useAuth } from '@/components/auth/AuthProvider';
import { usePermissions } from '@/components/access-control/permissions-context';

export interface MigrationAccess {
  ready: boolean;
  /** Lotes y equivalencias de clientes (`migration.clients.import.manage`). */
  clients: boolean;
  /** Revertir un lote exige además borrar suscriptores (`crm.subscribers.delete`). */
  canRevert: boolean;
  /** Usuarios de UISP (`migration.users.import.manage`, solo administrador). */
  users: boolean;
  /** Credencial compartida de UISP (`migration.uisp_connection.manage`, solo administrador). */
  uispConnection: boolean;
  /** Alguna de las tres: la página muestra solo las secciones que le corresponden. */
  any: boolean;
}

/** Cada sección se separa por su clave, igual que el API (ADR-120 ola 2, D-5). */
export function useMigrationAccess(): MigrationAccess {
  const { isLoading } = useAuth();
  const { status, hasPermission } = usePermissions();
  const clients = hasPermission(AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE);
  const users = hasPermission(AccessPermissionKey.MIGRATION_USERS_IMPORT_MANAGE);
  const uispConnection = hasPermission(AccessPermissionKey.MIGRATION_UISP_CONNECTION_MANAGE);
  return {
    ready: !isLoading && status !== 'loading',
    clients,
    canRevert: clients && hasPermission(AccessPermissionKey.CRM_SUBSCRIBERS_DELETE),
    users,
    uispConnection,
    any: clients || users || uispConnection,
  };
}

/** Intervalo de refresco mientras un lote procesa o se promueve. */
export const MIGRATION_POLL_INTERVAL_MS = 4_000;
