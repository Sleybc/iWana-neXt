'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  DataList,
  DataListItem,
  EmptyState,
  Select,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TablePager,
  TablePageSizeSelect,
  TableRow,
} from '@iwana/ui';
import type { ListMeta } from '@iwana/shared';
import {
  ApiError,
  inventoryApi,
  type AssetLoanRecord,
  type AssetLoanStatus,
  type InventoryItemRecord,
  type SerializedAssetRecord,
} from '@/lib/api-client';
import { EMPTY_LIST_META, listPageWindow, normalizeListMeta } from '@/lib/list-meta';
import { PORTAL_DEFAULT_PAGE_SIZE } from '@/lib/portal-page-size';
import { useTableQueryState } from '@/lib/use-table-query-state';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import {
  ASSET_LOAN_STATUS_LABELS,
  formatInventoryOpaqueRef,
  formatInventoryDateTime,
  getAssetLoanStatusLabel,
} from './inventory-labels';
import { useAssetsById, useItemsById } from './use-missing-names';
import { useLatestRequest } from './use-latest-request';

export type AssetLoanStatusFilter = AssetLoanStatus | 'all';

interface AssetLoansPanelProps {
  onOpenAssetDetail: (assetId: string) => void;
  /** Enriquecimiento opcional de etiquetas (SKU · serial) desde el workspace. */
  assets?: SerializedAssetRecord[];
  items?: InventoryItemRecord[];
  /** Incrementar tras mutaciones externas para forzar recarga. */
  revision?: number;
}

const STATUS_FILTER_OPTIONS: Array<{ value: AssetLoanStatusFilter; label: string }> = [
  { value: 'all', label: 'Todos' },
  { value: 'abierto', label: ASSET_LOAN_STATUS_LABELS.abierto },
  { value: 'cerrado', label: ASSET_LOAN_STATUS_LABELS.cerrado },
];

const LOANS_RESOURCE = { singular: 'comodato', plural: 'comodatos' } as const;
const FILTER_KEYS = ['status'] as const;
const PAGE_OUT_OF_RANGE_NOTICE = 'Esa página ya no existe. Mostrando la última página disponible.';

function mapInventoryError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Tu sesión expiró. Inicia sesión de nuevo para continuar.';
    if (error.status === 403) return 'No tienes permisos para consultar comodatos.';
    if (error.status === 404) return 'El recurso solicitado ya no está disponible.';
    return error.message;
  }

  return 'No fue posible cargar los comodatos.';
}

function resolveAssetLabel(
  loan: AssetLoanRecord,
  assets: ReturnType<typeof useAssetsById>,
  items: ReturnType<typeof useItemsById>,
): string {
  const asset = assets.byId.get(loan.serializedAssetId);
  if (!asset) return assets.placeholder(loan.serializedAssetId, 'Equipo no disponible');
  const sku =
    items.byId.get(asset.inventoryItemId)?.sku ??
    items.placeholder(asset.inventoryItemId, 'Producto no disponible');
  return `${sku} · ${asset.serialNumber ?? asset.assetTag ?? 'Sin serial'}`;
}

function AssetLoansPanelInner({
  onOpenAssetDetail,
  assets = [],
  items = [],
  revision = 0,
}: AssetLoansPanelProps) {
  const outOfRangeShownRef = useRef(false);
  const hasLoadedOnceRef = useRef(false);
  const tableShellRef = useRef<HTMLDivElement | null>(null);

  const { page, pageSize, filters, setPage, setPageSize, setFilters, setQuery } =
    useTableQueryState({
      namespace: 'assetLoans',
      filterKeys: FILTER_KEYS,
      defaultPageSize: PORTAL_DEFAULT_PAGE_SIZE,
    });

  const statusFilter = (filters.status as AssetLoanStatusFilter | undefined) ?? 'all';
  const [loans, setLoans] = useState<AssetLoanRecord[]>([]);
  const [meta, setMeta] = useState<ListMeta>(EMPTY_LIST_META);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outOfRangeNotice, setOutOfRangeNotice] = useState<string | null>(null);
  const loanAssets = useAssetsById(
    loans.map((loan) => loan.serializedAssetId),
    assets,
  );
  const loanItems = useItemsById(
    loanAssets.records.map((asset) => asset.inventoryItemId),
    items,
  );

  const listRequest = useLatestRequest();

  const loadPage = useCallback(
    async (opts?: { soft?: boolean }) => {
      const soft = opts?.soft === true && hasLoadedOnceRef.current;
      if (soft) {
        setRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setError(null);

      const load = listRequest.begin();

      try {
        const response = await inventoryApi.listLoans({
          ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
          page,
          limit: pageSize,
        });
        if (!load.isCurrent()) return;
        const nextMeta = normalizeListMeta(
          {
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

        setLoans(response.data);
        setMeta(nextMeta);
        hasLoadedOnceRef.current = true;
      } catch (loadError: unknown) {
        if (!load.isCurrent()) return;
        setError(mapInventoryError(loadError));
        if (!soft) {
          setLoans([]);
          setMeta(EMPTY_LIST_META);
        }
      } finally {
        if (load.end()) {
          setIsLoading(false);
          setRefreshing(false);
        }
      }
    },
    [listRequest, page, pageSize, setQuery, statusFilter],
  );

  useEffect(() => {
    void loadPage({ soft: true });
  }, [loadPage, revision]);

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

  return (
    <div className="space-y-4" data-testid="asset-loans-panel">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="w-full max-w-xs">
          <Select
            label="Estado"
            value={statusFilter}
            onChange={(event) =>
              setFilters({
                status:
                  event.target.value === 'all'
                    ? null
                    : (event.target.value as AssetLoanStatusFilter),
              })
            }
            options={STATUS_FILTER_OPTIONS}
            data-testid="asset-loans-status-filter"
          />
        </div>
        <Button type="button" size="sm" variant="secondary" onClick={() => void loadPage()}>
          Actualizar
        </Button>
      </div>

      {error ? (
        <Alert variant="error">
          <AlertTitle>No fue posible cargar comodatos</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {outOfRangeNotice ? (
        <Alert variant="warning" live="polite">
          <AlertTitle>Página fuera de rango</AlertTitle>
          <AlertDescription>{outOfRangeNotice}</AlertDescription>
        </Alert>
      ) : null}

      {isLoading ? (
        <SkeletonBlock className="h-72" />
      ) : loans.length === 0 ? (
        <EmptyState
          variant="block"
          title="Sin comodatos registrados"
          message="Los equipos instalados en clientes desde una orden de trabajo aparecerán aquí."
        />
      ) : (
        <Card ref={tableShellRef} padding="none" className="overflow-hidden">
          <Table
            caption="Comodatos de equipos"
            className="max-md:hidden"
            busy={refreshing}
            busyLabel="Actualizando comodatos…"
          >
            <TableHeader>
              <TableRow>
                <TableHead>Activo</TableHead>
                <TableHead>Suscriptor</TableHead>
                <TableHead>Contrato</TableHead>
                <TableHead>Instalado el</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead>Acción</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loans.map((loan) => (
                <TableRow key={loan.id} data-testid={`asset-loan-row-${loan.id}`}>
                  <TableCell>{resolveAssetLabel(loan, loanAssets, loanItems)}</TableCell>
                  <TableCell>
                    {formatInventoryOpaqueRef('subscriber', loan.subscriberRefId)}
                  </TableCell>
                  <TableCell>{formatInventoryOpaqueRef('contract', loan.contractRefId)}</TableCell>
                  <TableCell>{formatInventoryDateTime(loan.installedAt)}</TableCell>
                  <TableCell>{getAssetLoanStatusLabel(loan.status)}</TableCell>
                  <TableCell>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => onOpenAssetDetail(loan.serializedAssetId)}
                    >
                      Ver ficha 360
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <DataList label="Comodatos de equipos">
            {loans.map((loan) => (
              <DataListItem
                key={loan.id}
                title={resolveAssetLabel(loan, loanAssets, loanItems)}
                subtitle={getAssetLoanStatusLabel(loan.status)}
                actions={
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => onOpenAssetDetail(loan.serializedAssetId)}
                  >
                    Ver ficha 360
                  </Button>
                }
                fields={[
                  {
                    label: 'Suscriptor',
                    value: formatInventoryOpaqueRef('subscriber', loan.subscriberRefId),
                  },
                  {
                    label: 'Contrato',
                    value: formatInventoryOpaqueRef('contract', loan.contractRefId),
                  },
                  { label: 'Instalado el', value: formatInventoryDateTime(loan.installedAt) },
                ]}
              />
            ))}
          </DataList>
          {showPager && randomAccess ? (
            <TablePager
              page={effectivePage}
              pageCount={Math.max(1, pageCount)}
              onPageChange={setPage}
              from={from}
              to={to}
              total={meta.total}
              resource={LOANS_RESOURCE}
              loading={refreshing}
              pageSizeControl={
                showPageSize ? (
                  <TablePageSizeSelect
                    value={pageSize}
                    onChange={setPageSize}
                    disabled={refreshing}
                  />
                ) : undefined
              }
            />
          ) : null}
          {showPager && !randomAccess ? (
            <OperationsLoadMore
              hasMore={meta.hasMore}
              onLoadMore={() => setPage(page + 1)}
              loading={refreshing}
              resourceLabel="comodatos"
              shown={to}
              total={meta.total}
            />
          ) : null}
        </Card>
      )}
    </div>
  );
}

export function AssetLoansPanel(props: AssetLoansPanelProps) {
  return (
    <Suspense fallback={<SkeletonBlock className="h-72" />}>
      <AssetLoansPanelInner {...props} />
    </Suspense>
  );
}
