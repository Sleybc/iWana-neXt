// apps/web/src/components/tenants/TenantsTable.tsx
'use client';
import { useEffect, useMemo, useState, type Ref } from 'react';
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardHeader,
  CardTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ListToolbar,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableResultsStrip,
  TableRow,
  TableSkeletonRows,
  TableSortableHead,
  Tooltip,
  type TableActiveFilter,
  type TableResource,
  type TableSort,
} from '@iwana/ui';
import { MoreHorizontal } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { TenantStatusBadge } from '@/components/tenants/TenantStatusBadge';
import type { TenantListItem } from '@/lib/api-client';
import { PLATFORM_UI_COPY } from '@/lib/platform-ui-copy';
import { labelForTenantStatus, type TenantStatus } from '@/lib/tenant-status-label';

export type SortField = 'name' | 'status' | 'updatedAt' | 'createdAt';
export type SortDir = 'asc' | 'desc';

const ALL_STATUSES = 'TODAS' as const;
export type StatusFilterValue = TenantStatus | typeof ALL_STATUSES;

const STATUS_ORDER: TenantStatus[] = [
  'ACTIVE',
  'PROVISIONING',
  'PROVISIONING_FAILED',
  'SUSPENDED',
  'INACTIVE',
  'MARKED_FOR_DELETION',
];

type Tenant = Pick<TenantListItem, 'id' | 'name' | 'slug' | 'status' | 'createdAt'> &
  Partial<Pick<TenantListItem, 'contactEmail' | 'updatedAt'>>;

interface TenantsTableProps {
  tenants: Tenant[];
  isLoading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  searchQuery?: string;
  onSearchChange?: (value: string) => void;
  statusFilter?: StatusFilterValue;
  onStatusFilterChange?: (value: StatusFilterValue) => void;
  onSuspend?: (id: string) => void;
  onActivate?: (id: string) => void;
  onRetryProvisioning?: (id: string) => void;
  /** ADR-064 analogía: hay más páginas en servidor (offset/limit). */
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  sortField?: SortField;
  sortDir?: SortDir;
  onSortChange?: (field: SortField, dir: SortDir) => void;
  titleRef?: Ref<HTMLHeadingElement>;
  /** Destino del foco si el reintento vuelve a fallar. */
  errorRef?: Ref<HTMLDivElement>;
}

const STATUS_FILTER_OPTIONS = [
  { value: ALL_STATUSES, label: 'Todas' },
  ...STATUS_ORDER.map((key) => ({
    value: key,
    label: labelForTenantStatus(key, { form: 'plural' }),
  })),
];

const TENANTS_RESOURCE: TableResource = {
  singular: 'empresa',
  plural: 'empresas',
  feminine: true,
};

/** Orden bajo `sm` y rótulo de la franja: las ocho combinaciones campo + dirección. */
const SORT_OPTIONS = [
  { value: 'createdAt:desc', label: 'Más recientes primero' },
  { value: 'createdAt:asc', label: 'Más antiguas primero' },
  { value: 'updatedAt:desc', label: 'Última actualización, más reciente primero' },
  { value: 'updatedAt:asc', label: 'Última actualización, más antigua primero' },
  { value: 'name:asc', label: 'Nombre, A a Z' },
  { value: 'name:desc', label: 'Nombre, Z a A' },
  { value: 'status:asc', label: 'Estado, A a Z' },
  { value: 'status:desc', label: 'Estado, Z a A' },
] as const;

function formatTableDate(value?: string): string {
  if (!value) {
    return 'Sin fecha';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return 'Sin fecha';
  }

  return new Intl.DateTimeFormat('es-CO', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

function TableDate({ value }: { value?: string | undefined }) {
  const label = formatTableDate(value);
  const isValid = Boolean(value) && !Number.isNaN(new Date(value as string).getTime());

  if (!isValid) {
    return <span>{label}</span>;
  }

  return (
    <time dateTime={value} className="whitespace-nowrap">
      {label}
    </time>
  );
}

function ActionsDropdown({
  tenantId,
  tenantStatus,
  onSuspend,
  onActivate,
  onRetryProvisioning,
}: {
  tenantId: string;
  tenantStatus: TenantStatus;
  onSuspend?: (id: string) => void;
  onActivate?: (id: string) => void;
  onRetryProvisioning?: (id: string) => void;
}) {
  const router = useRouter();

  const canSuspend = tenantStatus === 'ACTIVE' && !!onSuspend;
  const canActivate =
    (tenantStatus === 'SUSPENDED' ||
      tenantStatus === 'INACTIVE' ||
      tenantStatus === 'MARKED_FOR_DELETION') &&
    !!onActivate;
  const canRetry =
    (tenantStatus === 'PROVISIONING_FAILED' || tenantStatus === 'PROVISIONING') &&
    !!onRetryProvisioning;

  return (
    <DropdownMenu>
      <Tooltip label="Abrir menú de acciones" side="top">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-lg" aria-label="Abrir menú de acciones">
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>

      <DropdownMenuContent align="end" size="lg">
        <DropdownMenuItem onClick={() => router.push(`/tenants/${tenantId}/settings`)}>
          Ver configuración
        </DropdownMenuItem>

        {canSuspend && (
          <DropdownMenuItem variant="danger" onClick={() => onSuspend!(tenantId)}>
            Suspender
          </DropdownMenuItem>
        )}

        {canActivate && (
          <DropdownMenuItem variant="success" onClick={() => onActivate!(tenantId)}>
            {tenantStatus === 'MARKED_FOR_DELETION' ? 'Restaurar' : 'Reactivar'}
          </DropdownMenuItem>
        )}

        {canRetry && (
          <DropdownMenuItem variant="warning" onClick={() => onRetryProvisioning!(tenantId)}>
            Reintentar configuración
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Tabla de empresas para el dashboard administrativo.
 * Soporta búsqueda por nombre/contacto, filtro por estado, ordenamiento por columna
 * y un dropdown de acciones (3 puntos) por fila con navegación a configuración,
 * suspensión, reactivación y reintento de provisioning.
 */
export function TenantsTable({
  tenants,
  isLoading = false,
  error = null,
  onRetry,
  searchQuery = '',
  onSearchChange,
  statusFilter: controlledStatus,
  onStatusFilterChange,
  onSuspend,
  onActivate,
  onRetryProvisioning,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  sortField: controlledSortField,
  sortDir: controlledSortDir,
  onSortChange,
  titleRef,
  errorRef,
}: TenantsTableProps) {
  const router = useRouter();
  const [internalSearch, setInternalSearch] = useState(searchQuery);
  const [internalStatus, setInternalStatus] = useState<StatusFilterValue>(ALL_STATUSES);
  const [internalSortField, setInternalSortField] = useState<SortField>('createdAt');
  const [internalSortDir, setInternalSortDir] = useState<SortDir>('desc');

  const search = onSearchChange ? searchQuery : internalSearch;
  const statusFilter = onStatusFilterChange ? (controlledStatus ?? ALL_STATUSES) : internalStatus;
  const sortField = onSortChange ? (controlledSortField ?? 'createdAt') : internalSortField;
  const sortDir = onSortChange ? (controlledSortDir ?? 'desc') : internalSortDir;
  const isServerFiltered = Boolean(onSearchChange && onStatusFilterChange);

  const setSearch = (value: string) => {
    if (onSearchChange) {
      onSearchChange(value);
      return;
    }
    setInternalSearch(value);
  };

  const setStatusFilter = (value: StatusFilterValue) => {
    if (onStatusFilterChange) {
      onStatusFilterChange(value);
      return;
    }
    setInternalStatus(value);
  };

  useEffect(() => {
    if (!onSearchChange) {
      setInternalSearch(searchQuery);
    }
  }, [onSearchChange, searchQuery]);

  const hasActiveFilters = Boolean(search.trim()) || statusFilter !== ALL_STATUSES;

  const applySort = (field: SortField, dir: SortDir) => {
    if (onSortChange) {
      onSortChange(field, dir);
      return;
    }
    setInternalSortField(field);
    setInternalSortDir(dir);
  };

  /** Ciclo del DS: ascendente → descendente → orden por defecto (fecha de creación, descendente). */
  const handleSort = (next: TableSort | null) =>
    next ? applySort(next.by as SortField, next.dir) : applySort('createdAt', 'desc');

  const activeSort: TableSort = { by: sortField, dir: sortDir };
  const sortValue = `${sortField}:${sortDir}`;
  const sortLabel = SORT_OPTIONS.find((option) => option.value === sortValue)?.label;

  const openTenantSettings = (tenantId: string) => {
    router.push(`/tenants/${tenantId}/settings`);
  };

  const rows = useMemo(() => {
    const q = search.toLowerCase();
    const source = isServerFiltered
      ? tenants
      : tenants.filter((tenant) => {
          const matchSearch =
            tenant.name.toLowerCase().includes(q) ||
            tenant.slug.toLowerCase().includes(q) ||
            tenant.contactEmail?.toLowerCase().includes(q);
          const matchStatus = statusFilter === ALL_STATUSES || tenant.status === statusFilter;
          return matchSearch && matchStatus;
        });

    return [...source].sort((a, b) => {
      let cmp = 0;
      if (sortField === 'name') cmp = a.name.localeCompare(b.name);
      else if (sortField === 'status') cmp = a.status.localeCompare(b.status);
      else if (sortField === 'updatedAt')
        cmp = (a.updatedAt ?? '').localeCompare(b.updatedAt ?? '');
      else cmp = a.createdAt.localeCompare(b.createdAt);
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [isServerFiltered, search, statusFilter, sortField, sortDir, tenants]);

  const activeFilters: TableActiveFilter[] = [
    ...(search.trim()
      ? [{ key: 'search', label: `Búsqueda: ${search.trim()}`, onRemove: () => setSearch('') }]
      : []),
    ...(statusFilter !== ALL_STATUSES
      ? [
          {
            key: 'status',
            label: `Estado: ${labelForTenantStatus(statusFilter, { form: 'plural' })}`,
            onRemove: () => setStatusFilter(ALL_STATUSES),
          },
        ]
      : []),
  ];

  const clearFilters = () => {
    setSearch('');
    setStatusFilter(ALL_STATUSES);
  };

  const isEmpty = !error && !isLoading && rows.length === 0;

  return (
    <Card padding="none" busy={isLoading} className="min-w-0 overflow-hidden">
      <CardHeader>
        <CardTitle ref={titleRef} tabIndex={-1} id="tenants-directory-title" as="h2">
          {PLATFORM_UI_COPY.tenants.tableTitle}
        </CardTitle>
        <Button asChild variant="primary" size="lg">
          <Link href="/tenants/new">{PLATFORM_UI_COPY.tenants.newCompany}</Link>
        </Button>
      </CardHeader>

      <ListToolbar
        size="lg"
        busy={isLoading}
        search={{
          value: search,
          onSearchChange: setSearch,
          label: 'Buscar empresa',
          placeholder: PLATFORM_UI_COPY.tenants.searchPlaceholder,
        }}
        statusFilter={{
          label: 'Filtrar por estado',
          options: STATUS_FILTER_OPTIONS,
          value: statusFilter,
          onValueChange: (value) => setStatusFilter(value as StatusFilterValue),
        }}
        sort={{
          options: SORT_OPTIONS,
          value: sortValue,
          onValueChange: (value) => {
            const [field, dir] = value.split(':') as [SortField, SortDir];
            applySort(field, dir);
          },
        }}
      />

      {(!error || isLoading) && (tenants.length > 0 || hasActiveFilters) ? (
        <TableResultsStrip
          size="lg"
          activeFilters={activeFilters}
          onClearFilters={clearFilters}
          {...(sortLabel ? { sortLabel } : {})}
        />
      ) : null}

      {error && !isLoading ? (
        <div ref={errorRef} tabIndex={-1} className="border-t border-line-subtle p-5">
          <Alert variant="error">
            <AlertDescription>{error}</AlertDescription>
            {onRetry ? (
              <div className="mt-3">
                <Button type="button" onClick={onRetry} variant="secondary" size="lg">
                  {PLATFORM_UI_COPY.dashboard.retry}
                </Button>
              </div>
            ) : null}
          </Alert>
        </div>
      ) : isEmpty ? (
        <EmptyState
          variant="embedded"
          title={
            hasActiveFilters
              ? PLATFORM_UI_COPY.tenants.emptyFilterTitle
              : PLATFORM_UI_COPY.tenants.emptyParkTitle
          }
          message={
            hasActiveFilters
              ? PLATFORM_UI_COPY.tenants.emptyFilterHint
              : PLATFORM_UI_COPY.tenants.emptyParkHint
          }
          action={
            hasActiveFilters ? undefined : (
              <Button asChild variant="primary" size="lg">
                <Link href="/tenants/new">{PLATFORM_UI_COPY.tenants.firstCompanyCta}</Link>
              </Button>
            )
          }
        />
      ) : (
        <Table
          caption="Lista de empresas"
          regionLabelledBy="tenants-directory-title"
          busy={isLoading}
        >
          <TableHeader>
            <TableRow>
              <TableSortableHead
                size="lg"
                field="name"
                activeSort={activeSort}
                onSortChange={handleSort}
                className="min-w-36"
              >
                Empresa
              </TableSortableHead>
              <TableSortableHead
                size="lg"
                field="status"
                activeSort={activeSort}
                onSortChange={handleSort}
              >
                Estado
              </TableSortableHead>
              <TableSortableHead
                size="lg"
                field="updatedAt"
                activeSort={activeSort}
                onSortChange={handleSort}
              >
                Última actualización
              </TableSortableHead>
              <TableSortableHead
                size="lg"
                field="createdAt"
                activeSort={activeSort}
                onSortChange={handleSort}
              >
                Fecha de creación
              </TableSortableHead>
              <TableHead align="right">Acciones</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableSkeletonRows columns={5} rows={5} />
            ) : (
              rows.map((tenant) => (
                <TableRow key={tenant.id} onActivate={() => openTenantSettings(tenant.id)}>
                  <TableCell>
                    <div className="flex flex-col items-start wrap-anywhere">
                      <Button size="lg" asChild variant="link">
                        <Link href={`/tenants/${tenant.id}/settings`}>{tenant.name}</Link>
                      </Button>
                      <span className="text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
                        {tenant.contactEmail || 'Sin contacto principal registrado'}
                      </span>
                      <span className="font-mono text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
                        {tenant.slug}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <TenantStatusBadge status={tenant.status} />
                  </TableCell>
                  <TableCell mono>
                    <TableDate value={tenant.updatedAt ?? undefined} />
                  </TableCell>
                  <TableCell mono>
                    <TableDate value={tenant.createdAt} />
                  </TableCell>
                  <TableCell className="text-right">
                    <ActionsDropdown
                      tenantId={tenant.id}
                      tenantStatus={tenant.status}
                      {...(onSuspend && { onSuspend })}
                      {...(onActivate && { onActivate })}
                      {...(onRetryProvisioning && { onRetryProvisioning })}
                    />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      )}

      {tenants.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-subtle px-5 py-3">
          <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {hasMore
              ? `${tenants.length} empresas cargadas`
              : `${tenants.length} ${tenants.length === 1 ? 'empresa' : 'empresas'}`}
          </span>
          {hasMore && onLoadMore ? (
            <Button
              type="button"
              size="lg"
              variant="secondary"
              loading={isLoadingMore}
              disabled={isLoadingMore}
              onClick={onLoadMore}
            >
              Cargar más
            </Button>
          ) : null}
        </div>
      )}
    </Card>
  );
}
