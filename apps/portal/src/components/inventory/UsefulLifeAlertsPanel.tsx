'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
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
  type UsefulLifeAlertRecord,
  type UsefulLifeAlertStatus,
} from '@/lib/api-client';
import { EMPTY_LIST_META, listPageWindow, normalizeListMeta } from '@/lib/list-meta';
import { PORTAL_DEFAULT_PAGE_SIZE } from '@/lib/portal-page-size';
import { useTableQueryState } from '@/lib/use-table-query-state';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import {
  formatInventoryDateOnly,
  getUsefulLifeStatusBadgeVariant,
  getUsefulLifeStatusLabel,
  USEFUL_LIFE_STATUS_LABELS,
} from './inventory-labels';
import { useLatestRequest } from './use-latest-request';

export type UsefulLifeAlertStatusFilter = UsefulLifeAlertStatus | 'all';

interface UsefulLifeAlertsPanelProps {
  onOpenAssetDetail: (assetId: string) => void;
  onNavigateToReplenishment?: () => void;
}

const STATUS_FILTER_OPTIONS: Array<{ value: UsefulLifeAlertStatusFilter; label: string }> = [
  { value: 'all', label: 'Por vencer y vencida' },
  { value: 'por-vencer', label: USEFUL_LIFE_STATUS_LABELS['por-vencer'] },
  { value: 'vencida', label: USEFUL_LIFE_STATUS_LABELS.vencida },
];

const ALERTS_RESOURCE = { singular: 'alerta', plural: 'alertas' } as const;
const FILTER_KEYS = ['status'] as const;
const PAGE_OUT_OF_RANGE_NOTICE = 'Esa página ya no existe. Mostrando la última página disponible.';

function mapInventoryError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Tu sesión expiró. Inicia sesión de nuevo para continuar.';
    if (error.status === 403) return 'No tienes permisos para consultar alertas de vida útil.';
    if (error.status === 404) return 'El recurso solicitado ya no está disponible.';
    return error.message;
  }

  return 'No fue posible cargar las alertas de vida útil.';
}

function resolveAssetLabel(alert: UsefulLifeAlertRecord): string {
  const sku = alert.sku?.trim() || 'Sin SKU';
  const serial = alert.serialNumber?.trim() || alert.assetTag?.trim() || 'Sin serial';
  return `${sku} · ${serial}`;
}

function formatMonthsRemaining(value: number | null): string {
  if (value == null || !Number.isFinite(value)) {
    return '—';
  }
  if (value <= 0) {
    return '0';
  }
  return String(value);
}

function UsefulLifeAlertsPanelInner({
  onOpenAssetDetail,
  onNavigateToReplenishment,
}: UsefulLifeAlertsPanelProps) {
  const outOfRangeShownRef = useRef(false);
  const hasLoadedOnceRef = useRef(false);
  const tableShellRef = useRef<HTMLDivElement | null>(null);

  const { page, pageSize, filters, setPage, setPageSize, setFilters, setQuery } =
    useTableQueryState({
      namespace: 'usefulLife',
      filterKeys: FILTER_KEYS,
      defaultPageSize: PORTAL_DEFAULT_PAGE_SIZE,
    });

  const statusFilter = (filters.status as UsefulLifeAlertStatusFilter | undefined) ?? 'all';
  const [alerts, setAlerts] = useState<UsefulLifeAlertRecord[]>([]);
  const [meta, setMeta] = useState<ListMeta>(EMPTY_LIST_META);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outOfRangeNotice, setOutOfRangeNotice] = useState<string | null>(null);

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
        const response = await inventoryApi.listUsefulLifeAlerts({
          ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
          page,
          pageSize,
        });
        if (!load.isCurrent()) return;
        const nextMeta = normalizeListMeta(
          {
            page: response.page,
            limit: response.limit ?? response.pageSize ?? pageSize,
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

        setAlerts(response.data);
        setMeta(nextMeta);
        hasLoadedOnceRef.current = true;
      } catch (loadError: unknown) {
        if (!load.isCurrent()) return;
        setError(mapInventoryError(loadError));
        if (!soft) {
          setAlerts([]);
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
  }, [loadPage]);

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
    <div className="space-y-4" data-testid="useful-life-alerts-panel">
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
                    : (event.target.value as UsefulLifeAlertStatusFilter),
              })
            }
            options={STATUS_FILTER_OPTIONS}
            data-testid="useful-life-alerts-status-filter"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {onNavigateToReplenishment ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={onNavigateToReplenishment}
              data-testid="useful-life-alerts-replenishment-cta"
            >
              Ver reposición
            </Button>
          ) : null}
          <Button type="button" size="sm" variant="secondary" onClick={() => void loadPage()}>
            Actualizar
          </Button>
        </div>
      </div>

      {onNavigateToReplenishment ? (
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          Para productos con stock bajo usa la bandeja de reposición en Existencias; no se duplica
          aquí.
        </p>
      ) : null}

      {error ? (
        <Alert variant="error">
          <AlertTitle>No fue posible cargar alertas de vida útil</AlertTitle>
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
      ) : alerts.length === 0 ? (
        <EmptyState
          variant="block"
          title="Sin alertas de vida útil"
          message="No hay activos por vencer ni con vida útil vencida con los filtros actuales."
        />
      ) : (
        <Card ref={tableShellRef} padding="none" className="overflow-hidden">
          <Table
            caption="Alertas de vida útil"
            className="max-md:hidden"
            busy={refreshing}
            busyLabel="Actualizando alertas…"
          >
            <TableHeader>
              <TableRow>
                <TableHead>Activo</TableHead>
                <TableHead>Producto</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead>Meses restantes</TableHead>
                <TableHead>Compra</TableHead>
                <TableHead>Garantía</TableHead>
                <TableHead>Acción</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {alerts.map((alert) => (
                <TableRow key={alert.id} data-testid={`useful-life-alert-row-${alert.id}`}>
                  <TableCell mono>{resolveAssetLabel(alert)}</TableCell>
                  <TableCell>{alert.itemName?.trim() || 'Producto no identificado'}</TableCell>
                  <TableCell>
                    <Badge variant={getUsefulLifeStatusBadgeVariant(alert.status)}>
                      {getUsefulLifeStatusLabel(alert.status)}
                    </Badge>
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {formatMonthsRemaining(alert.monthsRemaining)}
                  </TableCell>
                  <TableCell>{formatInventoryDateOnly(alert.purchaseDate)}</TableCell>
                  <TableCell>{formatInventoryDateOnly(alert.warrantyUntil)}</TableCell>
                  <TableCell>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => onOpenAssetDetail(alert.id)}
                    >
                      Ver ficha 360
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <DataList label="Alertas de vida útil">
            {alerts.map((alert) => (
              <DataListItem
                key={alert.id}
                title={resolveAssetLabel(alert)}
                subtitle={alert.itemName?.trim() || 'Producto no identificado'}
                meta={
                  <Badge variant={getUsefulLifeStatusBadgeVariant(alert.status)}>
                    {getUsefulLifeStatusLabel(alert.status)}
                  </Badge>
                }
                actions={
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => onOpenAssetDetail(alert.id)}
                  >
                    Ver ficha 360
                  </Button>
                }
                fields={[
                  {
                    label: 'Meses restantes',
                    value: formatMonthsRemaining(alert.monthsRemaining),
                    numeric: true,
                  },
                  { label: 'Compra', value: formatInventoryDateOnly(alert.purchaseDate) },
                  { label: 'Garantía', value: formatInventoryDateOnly(alert.warrantyUntil) },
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
              resource={ALERTS_RESOURCE}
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
              resourceLabel="alertas"
              shown={to}
              total={meta.total}
            />
          ) : null}
        </Card>
      )}
    </div>
  );
}

export function UsefulLifeAlertsPanel(props: UsefulLifeAlertsPanelProps) {
  return (
    <Suspense fallback={<SkeletonBlock className="h-72" />}>
      <UsefulLifeAlertsPanelInner {...props} />
    </Suspense>
  );
}
