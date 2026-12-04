// apps/portal/src/components/users/UsersTable.tsx
'use client';

import { useId } from 'react';
import type { InternalUser, UsersPaginationMeta } from '@/lib/api-client';
import type { TableSortState } from '@/lib/use-table-query-state';
import { formatFullName, isPlatformOnlyRole, UserRole, UserStatus } from '@iwana/shared';
import {
  Download,
  Pencil,
  Plus,
  Trash2,
  ShieldCheck,
  KeyRound,
  Loader2,
  Upload,
} from 'lucide-react';
import { Badge, Button, Select, Tooltip, cn } from '@iwana/ui';
import {
  getPortalUserRoleLabel,
  getPortalUserStatusLabel,
  getPortalUserStatusVariant,
  PORTAL_TENANT_ROLE_FILTER_OPTIONS,
  PORTAL_USER_STATUS_FILTER_OPTIONS,
} from '@/lib/user-labels';
import {
  PortalDataTableHead,
  PortalDataTableSortableHead,
  PortalEmptyState,
  PortalPageSizeSelect,
  PortalSearchField,
  PortalSkeletonBlock,
  PortalTablePager,
  PortalTablePagination,
  portalDataTableBodyClassName,
  portalDataTableCellClassName,
  portalDataTableHeadRowClassName,
  portalDataTableInactiveRowClassName,
  portalDataTableShellClassName,
  portalTableRowHoverClassName,
} from '@/components/shared/portal-ui';
import { PortalRowActions, PortalRowIconButton } from '@/components/shared/portal-row-actions';
import { getDeleteUserBlockedReason } from './can-delete-user';
import { getResetPasswordBlockedReason } from './can-reset-user-password';

/** `security`: columna que solo llega con `users.security.read` (ADR-120 ola 7, D-3). */
const TABLE_HEADERS = [
  { id: 'user', label: 'Usuario', className: 'min-w-[180px]' },
  { id: 'role', label: 'Rol', className: 'min-w-[140px]', security: true },
  { id: 'status', label: 'Estado', className: 'min-w-[110px]' },
  {
    id: 'mfa',
    label: 'Verificación en dos pasos',
    className: 'hidden md:table-cell min-w-[140px]',
    security: true,
  },
  {
    id: 'lastLogin',
    label: 'Último acceso',
    className: 'hidden sm:table-cell min-w-[140px]',
    security: true,
  },
  { id: 'created', label: 'Creado', className: 'hidden lg:table-cell min-w-[140px]' },
  { id: 'actions', label: 'Acciones', className: 'w-[140px] text-right', actions: true },
] as const;

const SKELETON_ROW_COUNT = 5;

interface UsersTableProps {
  users: InternalUser[];
  isLoading: boolean;
  meta: UsersPaginationMeta | null;
  onEdit: (user: InternalUser) => void;
  onDelete: (user: InternalUser) => void;
  onResetPassword: (user: InternalUser) => void;
  onLoadMore: () => void;
  /** ADR-065 page-based props (randomAccess=true). */
  page?: number | undefined;
  pageCount?: number | undefined;
  from?: number | undefined;
  to?: number | undefined;
  /** ADR-065 page navigation callback. */
  onPageChange?: ((page: number) => void) | undefined;
  /** ADR-065 page-size callback. */
  pageSize?: number | undefined;
  onPageSizeChange?: ((pageSize: number) => void) | undefined;
  /** La modalidad la declara `meta.capabilities.randomAccess`, nunca la UI local. */
  isPageMode?: boolean | undefined;
  onSortChange?: (sort: TableSortState | null) => void;
  /** Criterios controlados desde UsersClient (única fuente de verdad). */
  searchValue: string;
  statusFilter: string;
  roleFilter: string;
  onSearchChange: (value: string) => void;
  onStatusChange: (value: string) => void;
  onRoleChange: (value: string) => void;
  onClearFilters: () => void;
  /** Abre el flujo de alta (toolbar y empty state de primera vez). */
  onCreateUser: () => void;
  /** Abre la importación masiva por CSV. */
  onImportCsv: () => void;
  /** Descarga los usuarios de los filtros aplicados con todos sus datos. */
  onExportCsv?: (() => void) | undefined;
  /** Exportación en curso: deshabilita el botón y anuncia el progreso. */
  isExporting?: boolean | undefined;
  currentUserId?: string;
  currentUserRole?: string;
  /** Id del usuario cuya edición se está preparando (FE-11). */
  preparingEditUserId?: string | null;
  /** `users.manage`: alta, importación, reinicio de clave y eliminación (ADR-120 ola 7, D-9). */
  canManage?: boolean;
  /** `users.manage` o `users.data.manage`: editar al menos los datos de la persona. */
  canEdit?: boolean;
  /** `users.security.read`: columnas y filtro de rol, verificación en dos pasos y último acceso. */
  canSeeSecurity?: boolean;
}

function formatDate(value: string | null): string {
  if (!value) return '-';
  return new Intl.DateTimeFormat('es-CO', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

function isInactiveRowStatus(status: string): boolean {
  return status === UserStatus.INACTIVE || status === UserStatus.SUSPENDED;
}

interface UserRowActionsProps {
  user: InternalUser;
  canEdit: boolean;
  canManage: boolean;
  deleteBlockedReason: string | null;
  resetBlockedReason: string | null;
  preparingEditUserId: string | null;
  isPreparingEdit: boolean;
  onEdit: (user: InternalUser) => void;
  onDelete: (user: InternalUser) => void;
  onResetPassword: (user: InternalUser) => void;
}

function UserRowActions({
  user,
  canEdit,
  canManage,
  deleteBlockedReason,
  resetBlockedReason,
  preparingEditUserId,
  isPreparingEdit,
  onEdit,
  onDelete,
  onResetPassword,
}: UserRowActionsProps) {
  const rowBusy = Boolean(preparingEditUserId);

  return (
    <PortalRowActions>
      {canEdit && (
        <PortalRowIconButton
          label={`Editar usuario ${user.email}`}
          hint="Editar usuario"
          onClick={() => onEdit(user)}
          disabled={rowBusy}
          busy={isPreparingEdit}
        >
          <Pencil className="h-4 w-4" aria-hidden="true" />
        </PortalRowIconButton>
      )}
      {canManage && (
        <>
          <PortalRowIconButton
            label={`Reiniciar contraseña de ${user.email}`}
            hint="Reiniciar contraseña"
            onClick={() => onResetPassword(user)}
            disabled={rowBusy}
            blockedReason={resetBlockedReason}
            className="hover:bg-amber-50 hover:text-amber-600 dark:hover:bg-amber-900/20 dark:hover:text-amber-400"
          >
            <KeyRound className="h-4 w-4" aria-hidden="true" />
          </PortalRowIconButton>
          <PortalRowIconButton
            label={`Eliminar usuario ${user.email}`}
            hint="Eliminar usuario"
            onClick={() => onDelete(user)}
            disabled={rowBusy}
            blockedReason={deleteBlockedReason}
            tone="danger"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </PortalRowIconButton>
        </>
      )}
    </PortalRowActions>
  );
}

export function UsersTable({
  users,
  isLoading,
  meta,
  onEdit,
  onDelete,
  onResetPassword,
  onLoadMore,
  page,
  pageCount,
  from,
  to,
  onPageChange,
  pageSize,
  onPageSizeChange,
  isPageMode = false,
  onSortChange,
  searchValue,
  statusFilter,
  roleFilter,
  onSearchChange,
  onStatusChange,
  onRoleChange,
  onClearFilters,
  onCreateUser,
  onImportCsv,
  onExportCsv,
  isExporting = false,
  currentUserId,
  currentUserRole,
  preparingEditUserId = null,
  canManage = true,
  canEdit = true,
  canSeeSecurity = true,
}: UsersTableProps) {
  const showActions = canEdit || canManage;
  const headers = TABLE_HEADERS.filter(
    (header) =>
      (canSeeSecurity || !('security' in header)) && (showActions || !('actions' in header)),
  );
  const hasActiveFilters = Boolean(statusFilter || roleFilter || searchValue);
  const exportHintId = useId();
  const exportHint = hasActiveFilters
    ? 'Descarga los usuarios que cumplen los filtros aplicados'
    : 'Descarga todos los usuarios con sus datos';
  const hasMore = Boolean(meta?.nextCursor);
  const total = meta?.total ?? users.length;
  const sortableFields = meta?.capabilities.sortableFields ?? [];
  const activeSort = meta?.sort ?? null;
  const mobileSortOptions = headers
    .filter(({ id }) => sortableFields.includes(id))
    .flatMap(({ id, label }) => [
      { value: `${id}:asc`, label: `${label} · ascendente` },
      { value: `${id}:desc`, label: `${label} · descendente` },
    ]);
  const loadingAnnouncement =
    isLoading && users.length === 0
      ? 'Cargando usuarios'
      : isLoading
        ? 'Actualizando listado de usuarios'
        : `${users.length} usuarios mostrados`;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <PortalSearchField
            id="search-filter"
            value={searchValue}
            onChange={onSearchChange}
            placeholder="Buscar por nombre o correo…"
            label="Buscar usuario"
            className="min-w-0 flex-1"
          />
          <div className="flex w-full shrink-0 flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            {canManage && (
              <>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  className="h-11 min-h-11 w-full px-3 sm:w-auto"
                  onClick={onCreateUser}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Nuevo usuario
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-11 min-h-11 w-full px-3 sm:w-auto"
                  onClick={onImportCsv}
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Importar CSV
                </Button>
              </>
            )}
            {onExportCsv && (
              <div>
                <Tooltip label={exportHint} side="top">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-11 min-h-11 w-full px-3 sm:w-auto"
                    onClick={onExportCsv}
                    disabled={isExporting}
                    aria-busy={isExporting}
                    aria-describedby={exportHintId}
                  >
                    {isExporting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {isExporting ? 'Exportando…' : 'Exportar'}
                  </Button>
                </Tooltip>
                <p
                  id={exportHintId}
                  className="sr-only [@media(hover:none)]:not-sr-only [@media(hover:none)]:mt-1 text-xs text-gray-600 dark:text-gray-300"
                >
                  {exportHint}
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[220px_220px_auto] lg:items-end">
          <Select
            id="status-filter"
            label="Estado"
            value={statusFilter}
            onChange={(e) => onStatusChange(e.target.value)}
            className="h-12"
            options={PORTAL_USER_STATUS_FILTER_OPTIONS}
          />
          {canSeeSecurity && (
            <Select
              id="role-filter"
              label="Rol"
              value={roleFilter}
              onChange={(e) => onRoleChange(e.target.value)}
              className="h-12"
              options={PORTAL_TENANT_ROLE_FILTER_OPTIONS}
            />
          )}
          {onSortChange && mobileSortOptions.length > 0 && (
            <div className="lg:hidden">
              <Select
                id="users-sort"
                label="Ordenar por"
                disabled={isLoading}
                value={activeSort ? `${activeSort.by}:${activeSort.dir}` : ''}
                onChange={(event) => {
                  const [by, dir] = event.target.value.split(':');
                  onSortChange(by && (dir === 'asc' || dir === 'desc') ? { by, dir } : null);
                }}
                options={[{ value: '', label: 'Orden por defecto' }, ...mobileSortOptions]}
              />
            </div>
          )}
          {hasActiveFilters ? (
            <Button
              type="button"
              variant="secondary"
              onClick={onClearFilters}
              className="h-12 px-4"
            >
              Limpiar filtros
            </Button>
          ) : null}
        </div>
      </div>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {loadingAnnouncement}
      </div>

      <div className={portalDataTableShellClassName}>
        <div className="overflow-x-auto">
          <table
            className="w-full min-w-[720px] border-collapse text-sm"
            aria-label="Listado de usuarios internos"
          >
            <caption className="sr-only">
              Usuarios internos de la empresa con rol, estado, verificación en dos pasos y acciones
              de gestión
            </caption>
            <thead className={portalDataTableHeadRowClassName}>
              <tr>
                {headers.map((header) =>
                  onSortChange && sortableFields.includes(header.id) ? (
                    <PortalDataTableSortableHead
                      key={header.id}
                      field={header.id}
                      className={header.className}
                      activeSort={activeSort}
                      loading={isLoading}
                      onSortChange={onSortChange}
                    >
                      {header.label}
                    </PortalDataTableSortableHead>
                  ) : (
                    <PortalDataTableHead key={header.id} className={header.className}>
                      {header.label}
                    </PortalDataTableHead>
                  ),
                )}
              </tr>
            </thead>
            <tbody className={portalDataTableBodyClassName}>
              {isLoading && users.length === 0 && (
                <>
                  {Array.from({ length: SKELETON_ROW_COUNT }, (_, index) => (
                    <tr key={`users-skeleton-${index}`}>
                      <td className={portalDataTableCellClassName} colSpan={headers.length}>
                        <PortalSkeletonBlock className="h-10 w-full rounded-xl" />
                      </td>
                    </tr>
                  ))}
                </>
              )}

              {!isLoading && users.length === 0 && (
                <tr>
                  <td
                    colSpan={headers.length}
                    className={cn(portalDataTableCellClassName, 'py-12')}
                  >
                    {hasActiveFilters ? (
                      <PortalEmptyState
                        embedded
                        title="Sin resultados"
                        description="Ningún usuario coincide con los filtros actuales."
                        className="w-full text-left"
                        action={
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={onClearFilters}
                          >
                            Limpiar filtros
                          </Button>
                        }
                      />
                    ) : (
                      <div className="relative w-full overflow-hidden">
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute -right-8 -top-10 h-36 w-36 rounded-full bg-iwana-secondary/5"
                        />
                        <PortalEmptyState
                          embedded
                          title="Aún no hay usuarios"
                          description={
                            canManage
                              ? 'Crea el primer usuario interno para gestionar los accesos de tu equipo.'
                              : 'Todavía no hay usuarios internos registrados en la empresa.'
                          }
                          className="relative w-full text-left"
                          action={
                            canManage ? (
                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                onClick={onCreateUser}
                              >
                                Nuevo usuario
                              </Button>
                            ) : undefined
                          }
                        />
                      </div>
                    )}
                  </td>
                </tr>
              )}

              {users.map((user) => {
                const deleteRuleParams = {
                  targetId: user.id,
                  targetRole: user.role ?? '',
                  targetIsPrincipalAdmin: user.isPrincipalAdmin,
                  actorUserId: currentUserId,
                  actorRole: currentUserRole,
                };
                const deleteBlockedReason = getDeleteUserBlockedReason(deleteRuleParams);
                const isPreparingEdit = preparingEditUserId === user.id;
                const resetBlockedReason = getResetPasswordBlockedReason({
                  targetRole: user.role ?? '',
                  actorRole: currentUserRole,
                });

                return (
                  <tr
                    key={user.id}
                    className={cn(
                      portalTableRowHoverClassName,
                      isInactiveRowStatus(user.status) && portalDataTableInactiveRowClassName,
                    )}
                  >
                    <td className={portalDataTableCellClassName}>
                      <div className="flex flex-col">
                        <span className="font-medium text-gray-900 dark:text-white">
                          {formatFullName(user.firstName, user.lastName) || user.email}
                        </span>
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                          {user.email}
                        </span>
                      </div>
                    </td>
                    {canSeeSecurity && (
                      <td className={portalDataTableCellClassName}>
                        <div className="flex flex-col gap-1">
                          <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1 text-xs font-medium text-gray-700 dark:border-dark-border dark:bg-dark-surface-3 dark:text-gray-200">
                            {(user.role === UserRole.ADMIN ||
                              isPlatformOnlyRole(user.role ?? '')) && (
                              <ShieldCheck
                                className="h-3.5 w-3.5 text-iwana-primary dark:text-iwana-primary-400"
                                aria-hidden="true"
                              />
                            )}
                            {getPortalUserRoleLabel(user.role ?? '')}
                          </span>
                          <span
                            className={
                              user.isOperationalResource
                                ? 'text-xs text-iwana-secondary-700 dark:text-iwana-secondary-400'
                                : 'text-xs text-gray-500 dark:text-gray-400'
                            }
                          >
                            {user.isOperationalResource ? 'Despacho operativo' : 'Agenda general'}
                          </span>
                        </div>
                      </td>
                    )}
                    <td className={portalDataTableCellClassName}>
                      <Badge variant={getPortalUserStatusVariant(user.status)}>
                        {getPortalUserStatusLabel(user.status)}
                      </Badge>
                    </td>
                    {canSeeSecurity && (
                      <>
                        <td className={cn(portalDataTableCellClassName, 'hidden md:table-cell')}>
                          <div className="flex flex-col gap-0.5">
                            {user.mfaEnabled ? (
                              <>
                                <span className="text-xs text-iwana-secondary-700 dark:text-iwana-secondary-400">
                                  Habilitado
                                </span>
                                {user.mfaRequired && (
                                  <span className="text-xs text-amber-700 dark:text-amber-400">
                                    Requerido
                                  </span>
                                )}
                              </>
                            ) : user.mfaRequired ? (
                              <span className="text-xs text-amber-700 dark:text-amber-400">
                                Requerido
                              </span>
                            ) : (
                              <span className="text-xs text-gray-500 dark:text-gray-400">
                                No configurado
                              </span>
                            )}
                          </div>
                        </td>
                        <td
                          className={cn(
                            portalDataTableCellClassName,
                            'hidden font-mono tabular-nums text-gray-500 sm:table-cell dark:text-gray-400',
                          )}
                        >
                          {formatDate(user.lastLoginAt ?? null)}
                        </td>
                      </>
                    )}
                    <td
                      className={cn(
                        portalDataTableCellClassName,
                        'hidden font-mono tabular-nums text-gray-500 lg:table-cell dark:text-gray-400',
                      )}
                    >
                      {formatDate(user.createdAt)}
                    </td>
                    {showActions && (
                      <td className={portalDataTableCellClassName}>
                        <UserRowActions
                          user={user}
                          canEdit={canEdit}
                          canManage={canManage}
                          deleteBlockedReason={deleteBlockedReason}
                          resetBlockedReason={resetBlockedReason}
                          preparingEditUserId={preparingEditUserId}
                          isPreparingEdit={isPreparingEdit}
                          onEdit={onEdit}
                          onDelete={onDelete}
                          onResetPassword={onResetPassword}
                        />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {isPageMode &&
        onPageChange &&
        page !== undefined &&
        pageCount !== undefined &&
        from !== undefined &&
        to !== undefined &&
        total > 0 ? (
          <PortalTablePager
            page={page}
            pageCount={Math.max(1, pageCount)}
            onPageChange={onPageChange}
            from={from}
            to={to}
            total={total}
            resource={{ singular: 'usuario', plural: 'usuarios' }}
            loading={isLoading}
            pageSizeControl={
              pageSize !== undefined && onPageSizeChange ? (
                <PortalPageSizeSelect
                  value={pageSize}
                  onChange={onPageSizeChange}
                  disabled={isLoading}
                />
              ) : undefined
            }
          />
        ) : (
          <PortalTablePagination
            hasMore={hasMore}
            onLoadMore={onLoadMore}
            loading={isLoading}
            resourceLabel="usuarios"
            shown={users.length}
            total={total}
          />
        )}
      </div>
    </div>
  );
}
