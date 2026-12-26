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
  Panel,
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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@iwana/ui';
import { Handshake, MonitorSmartphone, Timer } from 'lucide-react';
import { SerializedAssetStatus, type ListMeta } from '@iwana/shared';
import {
  ApiError,
  inventoryApi,
  type InventoryItemRecord,
  type SerializedAssetRecord,
  type StockLocationRecord,
} from '@/lib/api-client';
import { EMPTY_LIST_META, listPageWindow, normalizeListMeta } from '@/lib/list-meta';
import { PORTAL_DEFAULT_PAGE_SIZE } from '@/lib/portal-page-size';
import { useTableQueryState } from '@/lib/use-table-query-state';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import {
  formatInventoryDateOnly,
  getSerializedAssetStatusLabel,
  SERIALIZED_ASSET_STATUS_LABELS,
} from './inventory-labels';
import { ConditionBadge } from './ConditionBadge';
import { ASSET_REVIEW_ACTION_LABELS, getAssetReviewAction } from './AssetReviewDialog';
import { loadListView } from './inventory-list-pagination';
import { useAssetNames } from './use-missing-names';
import { AssetLoansPanel } from './AssetLoansPanel';
import { UsefulLifeAlertsPanel } from './UsefulLifeAlertsPanel';
import { useLatestRequest } from './use-latest-request';

export type AssetsSubview = 'list' | 'loans' | 'useful-life';

const ASSETS_RESOURCE = { singular: 'activo', plural: 'activos' } as const;
const ASSETS_NAMESPACE = 'assets';
const ASSETS_FILTER_KEYS = ['status'];
const STATUS_FILTER_OPTIONS = [
  { value: '', label: 'Todos los estados' },
  ...Object.entries(SERIALIZED_ASSET_STATUS_LABELS).map(([value, label]) => ({ value, label })),
];
const PAGE_OUT_OF_RANGE_NOTICE = 'Esa página ya no existe. Mostrando la última página disponible.';

function AssetStatus({ asset }: { asset: SerializedAssetRecord }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {getSerializedAssetStatusLabel(asset.currentStatus)}
      <ConditionBadge condition={asset.condition} />
    </span>
  );
}

interface AssetsWorkspaceProps {
  items?: InventoryItemRecord[];
  locations?: StockLocationRecord[];
  /** Enriquecimiento opcional de etiquetas en comodatos (no alimenta el listado). */
  enrichmentAssets?: SerializedAssetRecord[];
  /** Incrementar tras mutaciones externas para forzar recarga. */
  listRevision?: number;
  initialSubview?: AssetsSubview;
  onSubviewChange?: (subview: AssetsSubview) => void;
  onOpenAssetDetail: (assetId: string) => void;
  /** Cierra las pruebas o la reparación; sin él no se ofrece. */
  onFinishReview?: (asset: SerializedAssetRecord) => void;
  onNavigateToReplenishment?: () => void;
}

function mapAssetsListError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Tu sesión expiró. Inicia sesión de nuevo para continuar.';
    if (error.status === 403) return 'No tienes permisos para consultar activos.';
    if (error.status === 404) return 'El recurso solicitado ya no está disponible.';
    return error.message;
  }
  return 'No fue posible cargar los activos.';
}

function AssetsListSection({
  items,
  locations,
  listRevision,
  onOpenAssetDetail,
  onFinishReview,
}: {
  items: InventoryItemRecord[];
  locations: StockLocationRecord[];
  listRevision: number;
  onOpenAssetDetail: (assetId: string) => void;
  onFinishReview?: ((asset: SerializedAssetRecord) => void) | undefined;
}) {
  const outOfRangeShownRef = useRef(false);
  const hasLoadedOnceRef = useRef(false);
  const tableShellRef = useRef<HTMLDivElement | null>(null);

  const { page, pageSize, filters, setFilters, setPage, setPageSize, setQuery } =
    useTableQueryState({
      namespace: ASSETS_NAMESPACE,
      filterKeys: ASSETS_FILTER_KEYS,
      defaultPageSize: PORTAL_DEFAULT_PAGE_SIZE,
    });
  // La URL la puede escribir cualquiera: un estado desconocido daría 400, así que no viaja.
  const status = Object.values<string>(SerializedAssetStatus).includes(filters.status ?? '')
    ? filters.status!
    : '';

  const [assets, setAssets] = useState<SerializedAssetRecord[]>([]);
  const [meta, setMeta] = useState<ListMeta>(EMPTY_LIST_META);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [outOfRangeNotice, setOutOfRangeNotice] = useState<string | null>(null);

  const { itemName, locationName } = useAssetNames(assets, items, locations, listRevision);

  const listRequest = useLatestRequest();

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
        const response = await loadListView(
          (next) =>
            inventoryApi.listAssets({ page: next, limit: pageSize, ...(status ? { status } : {}) }),
          page,
          pageSize,
        );
        if (!load.isCurrent()) return;
        const nextMeta = normalizeListMeta(response.meta, {
          dataLength: response.data.length,
          limit: pageSize,
        });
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

        setAssets(response.data);
        setMeta(nextMeta);
        hasLoadedOnceRef.current = true;
      } catch (loadError: unknown) {
        if (!load.isCurrent()) return;
        setListError(mapAssetsListError(loadError));
        if (!soft) {
          setAssets([]);
          setMeta(EMPTY_LIST_META);
        }
      } finally {
        if (load.end()) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [listRequest, page, pageSize, setQuery, status],
  );

  useEffect(() => {
    void loadPage({ soft: true });
  }, [loadPage, listRevision]);

  // Al cerrar una revisión, el botón de la fila desaparece: el foco pasa a «Ver detalle» o, si la
  // fila salió del filtro, al filtro de estado.
  const filterRef = useRef<HTMLDivElement>(null);
  const reviewedRef = useRef<string | null>(null);
  useEffect(() => {
    const id = reviewedRef.current;
    const asset = assets.find((entry) => entry.id === id);
    if (!id || (asset && getAssetReviewAction(asset.currentStatus))) return;
    reviewedRef.current = null;
    if (document.activeElement !== document.body) return;
    const buttons = document.querySelectorAll<HTMLButtonElement>(`[data-asset-view="${id}"]`);
    // Uno es de la tabla y otro de la lista móvil: el oculto no recibe el foco.
    buttons.forEach((button) => button.offsetParent && button.focus());
    if (buttons.length === 0) {
      filterRef.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus();
    }
  }, [assets]);

  const reviewButton = (asset: SerializedAssetRecord) => {
    const action = onFinishReview ? getAssetReviewAction(asset.currentStatus) : null;
    return action ? (
      <Button
        type="button"
        size="sm"
        aria-label={`${ASSET_REVIEW_ACTION_LABELS[action]} del equipo ${asset.serialNumber ?? asset.assetTag ?? 'sin serial'}`}
        onClick={() => {
          reviewedRef.current = asset.id;
          onFinishReview?.(asset);
        }}
      >
        {ASSET_REVIEW_ACTION_LABELS[action]}
      </Button>
    ) : null;
  };
  const viewButton = (asset: SerializedAssetRecord) => (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      data-asset-view={asset.id}
      onClick={() => onOpenAssetDetail(asset.id)}
    >
      Ver detalle
    </Button>
  );

  const prevPageRef = useRef(page);
  useEffect(() => {
    if (prevPageRef.current === page) return;
    prevPageRef.current = page;
    // Con «Cargar más» las filas se suman: volver arriba haría perder el sitio.
    if (!meta.capabilities.randomAccess) return;
    const el = tableShellRef.current;
    if (el && typeof el.scrollIntoView === 'function') {
      try {
        el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      } catch {
        // jsdom
      }
    }
  }, [page, meta.capabilities.randomAccess]);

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
    <div className="space-y-4">
      {listError ? (
        <Alert variant="error">
          <AlertTitle>No fue posible cargar activos</AlertTitle>
          <AlertDescription>{listError}</AlertDescription>
        </Alert>
      ) : null}

      {outOfRangeNotice ? (
        <Alert variant="warning" live="polite">
          <AlertTitle>Página fuera de rango</AlertTitle>
          <AlertDescription>{outOfRangeNotice}</AlertDescription>
        </Alert>
      ) : null}

      <div ref={filterRef} className="sm:max-w-xs">
        <Select
          label="Estado"
          value={status}
          options={STATUS_FILTER_OPTIONS}
          onChange={(event) => setFilters({ status: event.target.value })}
        />
      </div>

      {isLoading ? (
        <SkeletonBlock className="h-72" />
      ) : assets.length === 0 ? (
        <EmptyState
          variant="block"
          title={status ? 'Sin equipos en este estado' : 'Sin activos con serial'}
          message={
            status
              ? 'Cambia el filtro de estado para ver otros equipos.'
              : 'Recibe una compra o registra equipos con serial para verlos aquí.'
          }
        />
      ) : (
        <>
          <Card ref={tableShellRef} padding="none" className="overflow-hidden">
            <Table
              caption="Activos con serial"
              className="max-md:hidden"
              busy={isRefreshing}
              busyLabel="Actualizando activos…"
            >
              <TableHeader>
                <TableRow>
                  <TableHead>Serial</TableHead>
                  <TableHead>Producto</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead>Ubicación</TableHead>
                  <TableHead>Compra</TableHead>
                  <TableHead>Acción</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {assets.map((asset) => (
                  <TableRow key={asset.id} data-testid={`asset-row-${asset.id}`}>
                    <TableCell mono>
                      {asset.serialNumber ?? asset.assetTag ?? 'Sin serial'}
                    </TableCell>
                    <TableCell>{itemName(asset)}</TableCell>
                    <TableCell>
                      <AssetStatus asset={asset} />
                    </TableCell>
                    <TableCell>{locationName(asset)}</TableCell>
                    <TableCell>{formatInventoryDateOnly(asset.purchaseDate)}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-2">
                        {reviewButton(asset)}
                        {viewButton(asset)}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <DataList label="Activos con serial">
              {assets.map((asset) => (
                <DataListItem
                  key={asset.id}
                  title={asset.serialNumber ?? asset.assetTag ?? 'Sin serial'}
                  subtitle={itemName(asset)}
                  meta={
                    // La acción va debajo: junto al título lo dejaría sin ancho en 390 px.
                    <div className="space-y-2">
                      <p>
                        <AssetStatus asset={asset} />
                      </p>
                      {reviewButton(asset)}
                    </div>
                  }
                  actions={viewButton(asset)}
                  fields={[
                    { label: 'Ubicación', value: locationName(asset) },
                    { label: 'Compra', value: formatInventoryDateOnly(asset.purchaseDate) },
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
                resource={ASSETS_RESOURCE}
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
                resourceLabel="activos"
                shown={assets.length}
                total={meta.total}
              />
            ) : null}
          </Card>
        </>
      )}
    </div>
  );
}

export function AssetsWorkspace({
  items = [],
  locations = [],
  enrichmentAssets = [],
  listRevision = 0,
  initialSubview = 'list',
  onSubviewChange,
  onOpenAssetDetail,
  onFinishReview,
  onNavigateToReplenishment,
}: AssetsWorkspaceProps) {
  return (
    <Panel
      title="Activos con serial"
      description="Equipos identificados por serial para soporte, mantenimiento y comodato."
    >
      <Tabs
        variant="underline"
        value={initialSubview}
        onValueChange={(value) => onSubviewChange?.(value as AssetsSubview)}
      >
        <TabsList aria-label="Vistas de activos">
          <TabsTrigger value="list">
            <MonitorSmartphone className="size-4" aria-hidden="true" />
            Lista de activos
          </TabsTrigger>
          <TabsTrigger value="loans">
            <Handshake className="size-4" aria-hidden="true" />
            Comodatos
          </TabsTrigger>
          <TabsTrigger value="useful-life">
            <Timer className="size-4" aria-hidden="true" />
            Vida útil
          </TabsTrigger>
        </TabsList>

        <TabsContent value="list" className="space-y-4">
          <Suspense fallback={<SkeletonBlock className="h-72" />}>
            <AssetsListSection
              items={items}
              locations={locations}
              listRevision={listRevision}
              onOpenAssetDetail={onOpenAssetDetail}
              onFinishReview={onFinishReview}
            />
          </Suspense>
        </TabsContent>

        <TabsContent value="loans" className="space-y-4">
          <AssetLoansPanel
            onOpenAssetDetail={onOpenAssetDetail}
            assets={enrichmentAssets}
            items={items}
          />
        </TabsContent>

        <TabsContent value="useful-life" className="space-y-4">
          <UsefulLifeAlertsPanel
            onOpenAssetDetail={onOpenAssetDetail}
            {...(onNavigateToReplenishment ? { onNavigateToReplenishment } : {})}
          />
        </TabsContent>
      </Tabs>
    </Panel>
  );
}
