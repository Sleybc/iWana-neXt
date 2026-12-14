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
import {
  Badge,
  Button,
  EmptyState,
  ListToolbar,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TablePageSizeSelect,
  TablePager,
  TableResultsStrip,
  TableRow,
  TableSkeletonRows,
  TableSortableHead,
  Tooltip,
} from '@iwana/ui';
import {
  getPortalUserRoleLabel,
  getPortalUserStatusLabel,
  getPortalUserStatusVariant,
  PORTAL_TENANT_ROLE_FILTER_OPTIONS,
  PORTAL_USER_STATUS_FILTER_OPTIONS,
} from '@/lib/user-labels';
import { PortalRowActions, PortalRowIconButton } from '@/components/shared/portal-row-actions';
import { getDeleteUserBlockedReason } from './can-delete-user';
import { getResetPasswordBlockedReason } from './can-reset-user-password';

/** `security`: columna que solo llega con `users.security.read` (ADR-120 ola 7, D-3). */
interface HeaderDef {
  id: string;
  label: string;
  className?: string;
  align?: 'right';
  security?: true;
  actions?: true;
}

const TABLE_HEADERS: readonly HeaderDef[] = [
  { id: 'user', label: 'Usuario' },
  { id: 'role', label: 'Rol', security: true },
  { id: 'status', label: 'Estado' },
  {
    id: 'mfa',
    label: 'Verificación en dos pasos',
    className: 'hidden md:table-cell',
    security: true,
  },
  {
    id: 'lastLogin',
    label: 'Último acceso',
    className: 'hidden sm:table-cell',
    security: true,
  },
  { id: 'created', label: 'Creado', className: 'hidden lg:table-cell' },
  { id: 'actions', label: 'Acciones', align: 'right', actions: true },
];

const USERS_RESOURCE = { singular: 'usuario', plural: 'usuarios' } as const;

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
    (header) => (canSeeSecurity || !header.security) && (showActions || !header.actions),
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

  const mutedText = 'text-iwana-neutral-700 dark:text-iwana-neutral-400';
  const filterGrid = (
    <div className="grid gap-3 px-4 pb-4 sm:grid-cols-2 md:px-5 lg:grid-cols-4">
      <Select
        id="status-filter"
        label="Estado"
        value={statusFilter}
        onChange={(e) => onStatusChange(e.target.value)}
        options={PORTAL_USER_STATUS_FILTER_OPTIONS}
      />
      {canSeeSecurity && (
        <Select
          id="role-filter"
          label="Rol"
          value={roleFilter}
          onChange={(e) => onRoleChange(e.target.value)}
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
        <div className="flex items-end">
          <Button type="button" variant="secondary" size="lg" onClick={onClearFilters}>
            Limpiar filtros
          </Button>
        </div>
      ) : null}
    </div>
  );

  return (
    <div>
      {canManage || onExportCsv ? (
        <div className="flex flex-wrap items-center gap-2 px-4 pt-4 md:px-5">
          {canManage && (
            <>
              <Button type="button" variant="primary" size="lg" onClick={onCreateUser}>
                <Plus aria-hidden="true" />
                Nuevo usuario
              </Button>
              <Button type="button" variant="outline" size="lg" onClick={onImportCsv}>
                <Upload aria-hidden="true" />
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
                  size="lg"
                  onClick={onExportCsv}
                  disabled={isExporting}
                  aria-busy={isExporting}
                  aria-describedby={exportHintId}
                >
                  {isExporting ? (
                    <Loader2 className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Download aria-hidden="true" />
                  )}
                  {isExporting ? 'Exportando…' : 'Exportar'}
                </Button>
              </Tooltip>
              <p
                id={exportHintId}
                className="sr-only [@media(hover:none)]:not-sr-only [@media(hover:none)]:mt-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
              >
                {exportHint}
              </p>
            </div>
          )}
        </div>
      ) : null}

      <ListToolbar
        search={{
          value: searchValue,
          onSearchChange,
          label: 'Buscar usuario',
          placeholder: 'Buscar por nombre o correo…',
        }}
      />
      {filterGrid}

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {loadingAnnouncement}
      </div>

      {!isLoading && users.length === 0 ? (
        hasActiveFilters ? (
          <EmptyState
            variant="embedded"
            title="Sin resultados"
            message="Ningún usuario coincide con los filtros actuales."
            action={
              <Button type="button" variant="outline" size="sm" onClick={onClearFilters}>
                Limpiar filtros
              </Button>
            }
          />
        ) : (
          <EmptyState
            variant="embedded"
            title="Aún no hay usuarios"
            message={
              canManage
                ? 'Crea el primer usuario interno para gestionar los accesos de tu equipo.'
                : 'Todavía no hay usuarios internos registrados en la empresa.'
            }
            action={
              canManage ? (
                <Button type="button" variant="primary" size="sm" onClick={onCreateUser}>
                  Nuevo usuario
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <Table
          caption="Listado de usuarios internos"
          busy={isLoading}
          busyLabel={users.length === 0 ? 'Cargando usuarios…' : 'Actualizando usuarios…'}
        >
          <TableHeader>
            <TableRow>
              {headers.map((header) =>
                onSortChange && sortableFields.includes(header.id) ? (
                  <TableSortableHead
                    size="lg"
                    key={header.id}
                    field={header.id}
                    {...(header.className ? { className: header.className } : {})}
                    activeSort={activeSort}
                    loading={isLoading}
                    onSortChange={onSortChange}
                  >
                    {header.label}
                  </TableSortableHead>
                ) : (
                  <TableHead
                    key={header.id}
                    {...(header.align ? { align: header.align } : {})}
                    {...(header.className ? { className: header.className } : {})}
                  >
                    {header.label}
                  </TableHead>
                ),
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && users.length === 0 ? (
              <TableSkeletonRows columns={headers.length} rows={5} />
            ) : null}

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
                <TableRow key={user.id} inactive={isInactiveRowStatus(user.status)}>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-medium">
                        {formatFullName(user.firstName, user.lastName) || user.email}
                      </span>
                      <span className={`text-xs ${mutedText}`}>{user.email}</span>
                    </div>
                  </TableCell>
                  {canSeeSecurity && (
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        <Badge variant="neutral">
                          {(user.role === UserRole.ADMIN ||
                            isPlatformOnlyRole(user.role ?? '')) && (
                            <ShieldCheck aria-hidden="true" />
                          )}
                          {getPortalUserRoleLabel(user.role ?? '')}
                        </Badge>
                        <span
                          className={
                            user.isOperationalResource
                              ? 'text-xs text-iwana-secondary-700 dark:text-iwana-secondary-400'
                              : `text-xs ${mutedText}`
                          }
                        >
                          {user.isOperationalResource ? 'Despacho operativo' : 'Agenda general'}
                        </span>
                      </div>
                    </TableCell>
                  )}
                  <TableCell>
                    <Badge variant={getPortalUserStatusVariant(user.status)}>
                      {getPortalUserStatusLabel(user.status)}
                    </Badge>
                  </TableCell>
                  {canSeeSecurity && (
                    <>
                      <TableCell className="hidden md:table-cell">
                        <div className="flex flex-col items-start gap-1">
                          {user.mfaEnabled ? (
                            <>
                              <span className="text-xs text-iwana-secondary-700 dark:text-iwana-secondary-400">
                                Habilitado
                              </span>
                              {user.mfaRequired && <Badge variant="warning">Requerido</Badge>}
                            </>
                          ) : user.mfaRequired ? (
                            <Badge variant="warning">Requerido</Badge>
                          ) : (
                            <span className={`text-xs ${mutedText}`}>No configurado</span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell mono className={`hidden sm:table-cell ${mutedText}`}>
                        {formatDate(user.lastLoginAt ?? null)}
                      </TableCell>
                    </>
                  )}
                  <TableCell mono className={`hidden lg:table-cell ${mutedText}`}>
                    {formatDate(user.createdAt)}
                  </TableCell>
                  {showActions && (
                    <TableCell>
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
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      {isPageMode &&
      onPageChange &&
      page !== undefined &&
      pageCount !== undefined &&
      from !== undefined &&
      to !== undefined &&
      total > 0 ? (
        <TablePager
          page={page}
          pageCount={Math.max(1, pageCount)}
          onPageChange={onPageChange}
          from={from}
          to={to}
          total={total}
          resource={USERS_RESOURCE}
          loading={isLoading}
          {...(pageSize !== undefined && onPageSizeChange
            ? {
                pageSizeControl: (
                  <TablePageSizeSelect
                    value={pageSize}
                    onChange={onPageSizeChange}
                    disabled={isLoading}
                  />
                ),
              }
            : {})}
        />
      ) : hasMore ? (
        <>
          <TableResultsStrip
            loadMoreCount={{ shown: users.length, total, resource: USERS_RESOURCE }}
          />
          <div className="flex items-center justify-center border-t border-line-subtle px-5 py-4">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onLoadMore}
              disabled={isLoading}
              loading={isLoading}
            >
              Cargar más
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}
