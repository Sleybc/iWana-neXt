'use client';

import {
  Avatar,
  Badge,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableSkeletonRows,
  TableSortableHead,
  type BadgeProps,
  type TableSort,
} from '@iwana/ui';
import { formatFullName, UserRole } from '@iwana/shared';
import { ChevronLeft, ChevronRight, KeyRound, Shield, ShieldOff, UserCog } from 'lucide-react';
import type { UserListItem } from '@/lib/api-client';
import { getWebUserRoleLabel, getWebUserStatusLabel } from '@/lib/user-labels';

const TABLE_HEADERS = [
  { id: 'user', label: 'Usuario', className: 'min-w-[220px]' },
  { id: 'role', label: 'Rol', className: 'min-w-[120px]' },
  { id: 'status', label: 'Estado', className: 'min-w-[120px]' },
  {
    id: 'mfa',
    label: 'Verificación en dos pasos',
    className: 'hidden md:table-cell min-w-[100px]',
  },
  { id: 'reset', label: 'Restablecimiento', className: 'hidden lg:table-cell min-w-[140px]' },
  { id: 'lastLogin', label: 'Último acceso', className: 'hidden sm:table-cell min-w-[160px]' },
  { id: 'actions', label: 'Acciones', className: 'w-[120px]' },
] as const;

type UserSortField = Exclude<(typeof TABLE_HEADERS)[number]['id'], 'actions'>;
export type UserTableSort = { by: UserSortField; dir: 'asc' | 'desc' };

type BadgeVariant = NonNullable<BadgeProps['variant']>;

/** Mapea el rol del usuario a la variante semántica del Badge del DS */
function roleBadgeVariant(role: string): BadgeVariant {
  switch (role) {
    case UserRole.ADMIN:
      return 'primary';
    case UserRole.NOC:
      return 'primary';
    case UserRole.SUPPORT:
      return 'neutral';
    case UserRole.TECHNICIAN:
      return 'warning';
    case UserRole.SALES:
      return 'success';
    case UserRole.ACCOUNTANT:
    case UserRole.WAREHOUSE:
      return 'primary';
    case UserRole.HR:
      return 'lime';
    case UserRole.SUBSCRIBER:
      return 'neutral';
    default:
      return 'neutral';
  }
}

/** Mapea el estado del usuario a la variante semántica del Badge del DS */
function statusBadgeVariant(status: string): BadgeVariant {
  switch (status) {
    case 'ACTIVE':
      return 'success';
    case 'SUSPENDED':
      return 'error';
    case 'PENDING':
    case 'PENDING_VERIFICATION':
      return 'warning';
    case 'INACTIVE':
      return 'neutral';
    default:
      return 'neutral';
  }
}

function userDisplayName(user: UserListItem): string {
  const fullName = formatFullName(user.firstName, user.lastName).trim();
  return fullName || user.email;
}

function formatLastLogin(value: string | null): string {
  if (!value) {
    return 'Sin acceso registrado';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return 'Sin acceso registrado';
  }

  return new Intl.DateTimeFormat('es-CO', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function SecurityIndicator({
  enabled,
  enabledLabel,
  disabledLabel,
  enabledIcon: EnabledIcon,
  disabledIcon: DisabledIcon,
}: {
  enabled: boolean;
  enabledLabel: string;
  disabledLabel: string;
  enabledIcon: typeof Shield;
  disabledIcon: typeof ShieldOff;
}) {
  const Icon = enabled ? EnabledIcon : DisabledIcon;

  return (
    <Badge variant={enabled ? 'success' : 'neutral'}>
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      {enabled ? enabledLabel : disabledLabel}
    </Badge>
  );
}

const SORT_FIELDS: readonly string[] = TABLE_HEADERS.filter(
  (header) => header.id !== 'actions',
).map((header) => header.id);

function isUserSortField(value: string): value is UserSortField {
  return SORT_FIELDS.includes(value);
}

function TableHeaderRow({
  sort,
  onSortChange,
}: {
  sort: UserTableSort | null;
  onSortChange?: (sort: UserTableSort | null) => void;
}) {
  const activeSort: TableSort | null = sort;
  return (
    <TableRow>
      {TABLE_HEADERS.map((header) =>
        header.id !== 'actions' && onSortChange ? (
          <TableSortableHead
            size="lg"
            key={header.id}
            field={header.id}
            activeSort={activeSort}
            onSortChange={(next) => {
              if (next === null) onSortChange(null);
              else if (isUserSortField(next.by)) onSortChange({ by: next.by, dir: next.dir });
            }}
            className={header.className}
          >
            {header.label}
          </TableSortableHead>
        ) : (
          <TableHead key={header.id} className={header.className}>
            {header.label}
          </TableHead>
        ),
      )}
    </TableRow>
  );
}

function EmptyStateRow({
  colSpan,
  title,
  description,
}: {
  colSpan: number;
  title: string;
  description?: string;
}) {
  return (
    <TableRow>
      <TableCell colSpan={colSpan}>
        {/* Ocupa el ancho visible, no el desplazable: en un celular el texto quedaba cortado. */}
        <div className="sticky left-3 w-[calc(100cqw-1.5rem)]">
          <EmptyState
            variant="block"
            icon={<UserCog />}
            message={description ?? title}
            {...(description ? { title } : {})}
          />
        </div>
      </TableCell>
    </TableRow>
  );
}

export function UsersTable({
  users,
  isLoading,
  total,
  hasNextPage,
  hasPrevPage,
  tenantName,
  emptyStateTitle,
  emptyStateDescription,
  onNext,
  onPrev,
  onManage,
  sort = null,
  onSortChange,
}: {
  users: UserListItem[];
  isLoading: boolean;
  total: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
  tenantName?: string;
  emptyStateTitle?: string;
  emptyStateDescription?: string;
  onNext: () => void;
  onPrev: () => void;
  onManage: (user: UserListItem) => void;
  sort?: UserTableSort | null;
  onSortChange?: (sort: UserTableSort | null) => void;
}) {
  const visibleCount = users.length;
  const cardSubtitle = tenantName
    ? `Revisa roles, estado de seguridad y accesos recientes del equipo interno de ${tenantName}.`
    : 'Selecciona una empresa para revisar su equipo interno, roles y estado de seguridad.';

  return (
    <Card padding="none" className="overflow-hidden">
      <CardHeader>
        <div>
          <CardTitle>Directorio de usuarios de empresa</CardTitle>
          <CardDescription>{cardSubtitle}</CardDescription>
        </div>
      </CardHeader>

      <Table
        className="@container"
        caption="Listado de usuarios de empresa"
        busy={isLoading}
        busyLabel="Cargando usuarios de empresa…"
      >
        <TableHeader>
          <TableHeaderRow sort={sort} {...(onSortChange ? { onSortChange } : {})} />
        </TableHeader>
        <TableBody>
          {isLoading ? (
            <TableSkeletonRows columns={TABLE_HEADERS.length} identity rows={5} />
          ) : visibleCount === 0 ? (
            <EmptyStateRow
              colSpan={TABLE_HEADERS.length}
              title={emptyStateTitle ?? 'No hay usuarios para la empresa seleccionada.'}
              {...(emptyStateDescription ? { description: emptyStateDescription } : {})}
            />
          ) : (
            users.map((user) => (
              <TableRow key={user.id}>
                <TableCell>
                  <div className="flex items-center gap-3">
                    <Avatar
                      size="sm"
                      name={formatFullName(user.firstName, user.lastName)}
                      labelledById={`usuario-nombre-${user.id}`}
                    />
                    <div className="min-w-0">
                      <p
                        id={`usuario-nombre-${user.id}`}
                        className="truncate font-medium text-iwana-primary dark:text-white"
                      >
                        {userDisplayName(user)}
                      </p>
                      <p className="truncate text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
                        {user.email}
                      </p>
                    </div>
                  </div>
                </TableCell>

                <TableCell>
                  <Badge variant={roleBadgeVariant(user.role)}>
                    {getWebUserRoleLabel(user.role)}
                  </Badge>
                </TableCell>

                <TableCell>
                  <Badge variant={statusBadgeVariant(user.status)}>
                    {getWebUserStatusLabel(user.status)}
                  </Badge>
                </TableCell>

                <TableCell className="hidden md:table-cell">
                  <SecurityIndicator
                    enabled={user.mfaEnabled}
                    enabledLabel="Activo"
                    disabledLabel="Inactivo"
                    enabledIcon={Shield}
                    disabledIcon={ShieldOff}
                  />
                </TableCell>

                <TableCell className="hidden lg:table-cell">
                  {user.passwordResetRequired ? (
                    <Badge variant="warning">
                      <KeyRound className="size-3.5 shrink-0" aria-hidden="true" />
                      Pendiente
                    </Badge>
                  ) : (
                    <span className="text-iwana-neutral-800 dark:text-iwana-neutral-300">
                      Al día
                    </span>
                  )}
                </TableCell>

                <TableCell className="hidden sm:table-cell">
                  <span className="tabular-nums text-iwana-neutral-800 dark:text-iwana-neutral-300">
                    {formatLastLogin(user.lastLoginAt)}
                  </span>
                </TableCell>

                <TableCell>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onManage(user)}
                  >
                    Gestionar
                  </Button>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

      {!isLoading && (
        <div className="flex flex-col gap-3 border-t border-line-subtle px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
            Mostrando {visibleCount} de {total} usuarios de empresa
          </p>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="lg"
              onClick={onPrev}
              disabled={!hasPrevPage || isLoading}
            >
              <ChevronLeft aria-hidden="true" />
              Anterior
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              onClick={onNext}
              disabled={!hasNextPage || isLoading}
            >
              Siguiente
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
