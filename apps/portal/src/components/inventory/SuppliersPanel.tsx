'use client';

import type { ReactNode } from 'react';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Truck } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  EmptyState,
  ListToolbar,
  TablePageSizeSelect,
  TablePager,
  TableResultsStrip,
} from '@iwana/ui';
import type { ListMeta } from '@iwana/shared';
import { ApiError, purchasingApi, type SupplierProfileRecord } from '@/lib/api-client';
import { EMPTY_LIST_META, listPageWindow, normalizeListMeta } from '@/lib/list-meta';
import { PORTAL_DEFAULT_PAGE_SIZE } from '@/lib/portal-page-size';
import { useTableQueryState } from '@/lib/use-table-query-state';
import { useLatestRequest } from './use-latest-request';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import { SuppliersTable } from './SuppliersTable';
import { InventoryCatalogProductsSkeleton } from './InventoryCatalogProductsSkeleton';

interface SuppliersPanelProps {
  onCreate: () => void;
  onRowClick: (supplier: SupplierProfileRecord) => void;
  createAction?: ReactNode;
  /** `inventory.purchasing.manage`: sin él no se ofrece el alta (B7). */
  canManage?: boolean;
  /** Incrementar tras mutaciones del padre. */
  listRevision?: number;
}

const SUPPLIERS_RESOURCE = { singular: 'proveedor', plural: 'proveedores' } as const;
const SUPPLIERS_NAMESPACE = 'suppliers';
const SUPPLIERS_FILTER_KEYS = ['search'] as const;
const PAGE_OUT_OF_RANGE_NOTICE = 'Esa página ya no existe. Mostrando la última página disponible.';

function mapSuppliersListError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Tu sesión expiró. Inicia sesión de nuevo para continuar.';
    if (error.status === 403) return 'No tienes permisos para consultar proveedores.';
    if (error.status === 404) return 'El recurso solicitado ya no está disponible.';
    return error.message;
  }
  return 'No fue posible cargar los proveedores.';
}

function SuppliersPanelInner({
  onCreate,
  onRowClick,
  createAction,
  canManage = true,
  listRevision = 0,
}: SuppliersPanelProps) {
  const listRequest = useLatestRequest();
  const outOfRangeShownRef = useRef(false);
  const hasLoadedOnceRef = useRef(false);
  const tableShellRef = useRef<HTMLDivElement | null>(null);

  const { page, pageSize, filters, setPage, setPageSize, setFilters, setQuery } =
    useTableQueryState({
      namespace: SUPPLIERS_NAMESPACE,
      filterKeys: SUPPLIERS_FILTER_KEYS,
      defaultPageSize: PORTAL_DEFAULT_PAGE_SIZE,
    });

  const search = filters.search ?? '';

  const [suppliers, setSuppliers] = useState<SupplierProfileRecord[]>([]);
  const [meta, setMeta] = useState<ListMeta>(EMPTY_LIST_META);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [outOfRangeNotice, setOutOfRangeNotice] = useState<string | null>(null);

  const loadPage = useCallback(
    async (opts?: { soft?: boolean }) => {
      const soft = opts?.soft === true && hasLoadedOnceRef.current;
      if (soft) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setListError(null);
      const load = listRequest.begin();

      try {
        const response = await purchasingApi.listSuppliers({
          page,
          limit: pageSize,
          ...(search.trim() ? { search: search.trim() } : {}),
        });
        if (!load.isCurrent()) return;
        const nextMeta = normalizeListMeta(
          response.meta ?? {
            page: response.page,
            limit: response.limit ?? pageSize,
            total: response.total,
            mode: 'page',
            capabilities: { randomAccess: true, sortableFields: [] },
          },
          { dataLength: response.data.length, limit: pageSize },
        );
        const requestedPage = page;
        const totalPages = nextMeta.totalPages ?? 0;

        if (totalPages > 0 && requestedPage > totalPages) {
          if (!outOfRangeShownRef.current) {
            outOfRangeShownRef.current = true;
            setOutOfRangeNotice(PAGE_OUT_OF_RANGE_NOTICE);
          }
          setQuery({ page: totalPages }, { history: 'replace' });
          return;
        }

        if (response.data.length === 0 && requestedPage > 1 && nextMeta.total > 0) {
          setQuery({ page: Math.max(1, totalPages || requestedPage - 1) }, { history: 'replace' });
          return;
        }

        setSuppliers(response.data);
        setMeta(nextMeta);
        hasLoadedOnceRef.current = true;
      } catch (loadError: unknown) {
        if (!load.isCurrent()) return;
        setListError(mapSuppliersListError(loadError));
        if (!soft) {
          setSuppliers([]);
          setMeta(EMPTY_LIST_META);
        }
      } finally {
        if (load.end()) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [listRequest, page, pageSize, search, setQuery],
  );

  useEffect(() => {
    void loadPage({ soft: true });
  }, [loadPage, listRevision]);

  const prevPageRef = useRef(page);
  useEffect(() => {
    if (prevPageRef.current === page) return;
    prevPageRef.current = page;
    const el = tableShellRef.current;
    if (el && typeof el.scrollIntoView === 'function') {
      try {
        el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      } catch {
        // jsdom
      }
    }
  }, [page]);

  const pageCount = meta.totalPages ?? (meta.total > 0 ? 1 : 0);
  const effectivePage = meta.page ?? page;
  const { from, to } = listPageWindow({
    page: effectivePage,
    limit: meta.limit || pageSize,
    total: meta.total,
  });
  const randomAccess = meta.capabilities.randomAccess;
  const showPager = !isLoading && meta.total > 0;
  const showPageSize = showPager && randomAccess && meta.total > Math.min(10, 20, 50);
  const hasSearch = Boolean(search.trim());
  const resultsLabel =
    meta.total === 0 && !hasSearch
      ? '0 proveedores'
      : suppliers.length === 0
        ? 'Sin resultados con esta búsqueda'
        : `${from}–${to} de ${meta.total} proveedor${meta.total === 1 ? '' : 'es'}`;

  const emptyAction = canManage
    ? (createAction ?? (
        <Button type="button" onClick={onCreate}>
          Nuevo proveedor
        </Button>
      ))
    : undefined;

  if (isLoading && suppliers.length === 0 && !hasLoadedOnceRef.current) {
    return listError ? (
      <Alert variant="error">
        <AlertTitle>No fue posible cargar los proveedores</AlertTitle>
        <AlertDescription>{listError}</AlertDescription>
      </Alert>
    ) : (
      <InventoryCatalogProductsSkeleton />
    );
  }

  const clearSearch = () => setFilters({ search: null });

  return (
    <div className="space-y-4">
      {listError ? (
        <Alert variant="error">
          <AlertTitle>No fue posible cargar los proveedores</AlertTitle>
          <AlertDescription>{listError}</AlertDescription>
        </Alert>
      ) : null}

      {outOfRangeNotice ? (
        <Alert variant="warning" live="polite">
          <AlertTitle>Página fuera de rango</AlertTitle>
          <AlertDescription>{outOfRangeNotice}</AlertDescription>
        </Alert>
      ) : null}

      <ListToolbar
        search={{
          label: 'Buscar proveedor',
          placeholder: 'Nombre o código',
          value: search,
          onSearchChange: (value) => setFilters({ search: value.trim() || null }),
        }}
      />

      {hasSearch ? (
        <TableResultsStrip
          activeFilters={[
            { key: 'search', label: `Búsqueda: ${search.trim()}`, onRemove: clearSearch },
          ]}
          onClearFilters={clearSearch}
        />
      ) : null}

      {suppliers.length === 0 ? (
        <p role="status" className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          {resultsLabel}
        </p>
      ) : null}

      {!isLoading && suppliers.length === 0 && !hasSearch ? (
        <EmptyState
          variant="block"
          title="Sin proveedores registrados"
          message="Registra proveedores para vincularlos a compras y cotizaciones."
          icon={<Truck />}
          action={emptyAction}
        />
      ) : !isLoading && suppliers.length === 0 ? (
        <EmptyState
          variant="block"
          title="Sin resultados con esta búsqueda"
          message="Cambia la búsqueda para encontrar otro proveedor."
          action={
            <Button type="button" variant="secondary" onClick={clearSearch}>
              Limpiar búsqueda
            </Button>
          }
        />
      ) : (
        <Card ref={tableShellRef} padding="none" busy={isRefreshing} className="overflow-hidden">
          <SuppliersTable
            suppliers={suppliers}
            isLoading={isLoading}
            isRefreshing={isRefreshing}
            suppressEmptyState
            onRowClick={onRowClick}
          />
          {showPager && randomAccess ? (
            <TablePager
              page={effectivePage}
              pageCount={Math.max(1, pageCount)}
              onPageChange={setPage}
              from={from}
              to={to}
              total={meta.total}
              resource={SUPPLIERS_RESOURCE}
              loading={isRefreshing}
              pageSizeControl={
                showPageSize ? (
                  <TablePageSizeSelect
                    value={pageSize}
                    onChange={setPageSize}
                    disabled={isRefreshing}
                  />
                ) : undefined
              }
            />
          ) : null}
          {showPager && !randomAccess ? (
            <OperationsLoadMore
              hasMore={meta.hasMore}
              onLoadMore={() => setPage(page + 1)}
              loading={isRefreshing}
              resourceLabel="proveedores"
              shown={to}
              total={meta.total}
            />
          ) : null}
        </Card>
      )}
    </div>
  );
}

export function SuppliersPanel(props: SuppliersPanelProps) {
  return (
    <Suspense fallback={<InventoryCatalogProductsSkeleton />}>
      <SuppliersPanelInner {...props} />
    </Suspense>
  );
}
