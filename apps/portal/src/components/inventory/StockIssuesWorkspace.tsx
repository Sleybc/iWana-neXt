'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  Panel,
  SkeletonBlock,
  TablePager,
  TablePageSizeSelect,
} from '@iwana/ui';
import { StockIssueStatus, type ListMeta } from '@iwana/shared';
import type {
  CreateStockIssueDto,
  DispatchStockIssueDto,
  InventoryItemRecord,
  SerializedAssetRecord,
  StockIssueDetailRecord,
  StockIssueRecord,
  StockLocationRecord,
  UpdateStockIssueDto,
} from '@/lib/api-client';
import { usePortalConfirmation } from '@/components/shared/use-portal-confirmation';
import { ApiError, inventoryApi } from '@/lib/api-client';
import { ensureIdempotencyKey } from '@/lib/idempotency-key';
import { EMPTY_LIST_META, listPageWindow, normalizeListMeta } from '@/lib/list-meta';
import { PORTAL_DEFAULT_PAGE_SIZE } from '@/lib/portal-page-size';
import { useTableQueryState } from '@/lib/use-table-query-state';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import {
  buildStockIssuesListParams,
  hasActiveIssueFilters,
  issueFiltersFromTableQuery,
  STOCK_ISSUES_FILTER_KEYS,
  STOCK_ISSUES_NAMESPACE,
  tableQueryFromIssueFilters,
} from './issue-list-query';
import type { StockIssueFilters } from './issue-filters';
import { getStockIssueStatusLabel } from './inventory-labels';
import { loadListView } from './inventory-list-pagination';
import { PurchaseCreateModeShell } from './PurchaseCreateModeShell';
import { StockIssueComposer } from './StockIssueComposer';
import { StockIssueCreateModeHeader } from './StockIssueCreateModeHeader';
import { StockIssueDetailDrawer } from './StockIssueDetailDrawer';
import { InventoryListAnnouncement } from './InventoryKpiFilters';
import { STOCK_ISSUE_CARDS, StockIssuesSummary } from './StockIssuesSummary';
import { StockIssuesTable } from './StockIssuesTable';
import { StockIssuesToolbar } from './StockIssuesToolbar';
import { useReturnFocusOnInbox } from './use-create-mode-focus';
import { useServerSummary } from './use-server-summary';
import { useLatestRequest } from './use-latest-request';

type StockIssuesWorkspaceMode = 'inbox' | 'create' | 'edit';

const ISSUES_RESOURCE = { singular: 'salida', plural: 'salidas' } as const;
const PAGE_OUT_OF_RANGE_NOTICE = 'Esa página ya no existe. Mostrando la última página disponible.';

function mapIssuesListError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Tu sesión expiró. Inicia sesión de nuevo para continuar.';
    if (error.status === 403) return 'No tienes permisos para consultar salidas.';
    if (error.status === 404) return 'El recurso solicitado ya no está disponible.';
    return error.message;
  }
  return 'No fue posible cargar las salidas.';
}

const fetchIssueSummary = () => inventoryApi.getIssueSummary();

export interface StockIssuesWorkspaceProps {
  items?: InventoryItemRecord[];
  assets?: SerializedAssetRecord[];
  locations?: StockLocationRecord[];
  /** Incrementar tras mutaciones del padre. */
  listRevision?: number;
  isSubmitting?: boolean;
  error?: string | null;
  /** Sin `inventory.stock.manage` las salidas solo se consultan. */
  canManage?: boolean;
  /** «Entregar material» desde una unidad móvil: abre una salida nueva con ese destino. */
  deliverToUnitId?: string | null | undefined;
  onDeliveryClosed?: (() => void) | undefined;
  onCreate: (dto: CreateStockIssueDto) => Promise<void>;
  onUpdate: (id: string, dto: UpdateStockIssueDto) => Promise<void>;
  onCancel: (id: string) => Promise<void>;
  onDispatch: (id: string, dto: DispatchStockIssueDto) => Promise<void>;
  onOpenDetail: (id: string) => Promise<StockIssueDetailRecord>;
  onRefresh: () => void | Promise<void>;
}

function StockIssuesWorkspaceInner({
  items = [],
  assets = [],
  locations = [],
  listRevision = 0,
  isSubmitting,
  error,
  canManage = true,
  deliverToUnitId,
  onDeliveryClosed,
  onCreate,
  onUpdate,
  onCancel,
  onDispatch,
  onOpenDetail,
  onRefresh,
}: StockIssuesWorkspaceProps) {
  const { confirm, confirmation } = usePortalConfirmation();
  const outOfRangeShownRef = useRef(false);
  const hasLoadedOnceRef = useRef(false);
  const tableShellRef = useRef<HTMLDivElement | null>(null);

  const {
    page,
    pageSize,
    filters: urlFilters,
    setPage,
    setPageSize,
    setFilters: setUrlFilters,
    setQuery,
  } = useTableQueryState({
    namespace: STOCK_ISSUES_NAMESPACE,
    filterKeys: STOCK_ISSUES_FILTER_KEYS,
    defaultPageSize: PORTAL_DEFAULT_PAGE_SIZE,
  });

  const filters = useMemo(() => issueFiltersFromTableQuery(urlFilters), [urlFilters]);
  const setFilters = useCallback(
    (next: StockIssueFilters) => {
      setUrlFilters(tableQueryFromIssueFilters(next));
    },
    [setUrlFilters],
  );

  const [issues, setIssues] = useState<StockIssueRecord[]>([]);
  const [meta, setMeta] = useState<ListMeta>(EMPTY_LIST_META);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [outOfRangeNotice, setOutOfRangeNotice] = useState<string | null>(null);

  const [workspaceMode, setWorkspaceMode] = useState<StockIssuesWorkspaceMode>('inbox');
  const [editingIssue, setEditingIssue] = useState<StockIssueDetailRecord | null>(null);
  const [composerDirty, setComposerDirty] = useState(false);
  const [draftLineCount, setDraftLineCount] = useState(0);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detail, setDetail] = useState<StockIssueDetailRecord | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  // Una por formulario: con ella la API devuelve la salida ya registrada en vez de crear otra.
  const createKeyRef = useRef<string | null>(null);

  const [enrichedItems, setEnrichedItems] = useState<Map<string, InventoryItemRecord>>(
    () => new Map(),
  );
  const [enrichedLocations, setEnrichedLocations] = useState<Map<string, StockLocationRecord>>(
    () => new Map(),
  );
  const [enrichedAssets, setEnrichedAssets] = useState<Map<string, SerializedAssetRecord>>(
    () => new Map(),
  );
  const resolvedItemIdsRef = useRef<Set<string>>(new Set());
  const resolvedLocationIdsRef = useRef<Set<string>>(new Set());
  const resolvedAssetIdsRef = useRef<Set<string>>(new Set());
  const locationsFetchedRef = useRef(false);

  const locationMap = useMemo(() => {
    const merged = new Map<string, StockLocationRecord>();
    for (const location of locations) {
      merged.set(location.id, location);
    }
    for (const [id, location] of enrichedLocations) {
      if (!merged.has(id)) {
        merged.set(id, location);
      }
    }
    return merged;
  }, [locations, enrichedLocations]);
  const itemMap = useMemo(() => {
    const merged = new Map<string, InventoryItemRecord>();
    for (const item of items) {
      merged.set(item.id, item);
    }
    for (const [id, item] of enrichedItems) {
      if (!merged.has(id)) {
        merged.set(id, item);
      }
    }
    return merged;
  }, [items, enrichedItems]);
  const assetsById = useMemo(() => {
    const merged = new Map<string, SerializedAssetRecord>();
    for (const asset of assets) {
      merged.set(asset.id, asset);
    }
    for (const [id, asset] of enrichedAssets) {
      if (!merged.has(id)) {
        merged.set(id, asset);
      }
    }
    return merged;
  }, [assets, enrichedAssets]);

  const createButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusTo = useReturnFocusOnInbox(workspaceMode === 'inbox');
  const {
    data: summary,
    failed: summaryFailed,
    reload: reloadSummary,
  } = useServerSummary(fetchIssueSummary);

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
      // atajo: se pide en toda recarga del listado, también al filtrar o paginar; separar si pesa.
      void reloadSummary();

      const load = listRequest.begin();

      try {
        const response = await loadListView(
          (next) => inventoryApi.listIssues(buildStockIssuesListParams(filters, next, pageSize)),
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

        setIssues(response.data);
        setMeta(nextMeta);
        hasLoadedOnceRef.current = true;
      } catch (loadError: unknown) {
        if (!load.isCurrent()) return;
        setListError(mapIssuesListError(loadError));
        if (!soft) {
          setIssues([]);
          setMeta(EMPTY_LIST_META);
        }
      } finally {
        if (load.end()) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [listRequest, filters, page, pageSize, reloadSummary, setQuery],
  );

  useEffect(() => {
    void loadPage({ soft: true });
  }, [loadPage, listRevision]);

  // Una creación puede terminar cuando el usuario ya cambió filtros o página.
  const loadPageRef = useRef(loadPage);
  loadPageRef.current = loadPage;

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

  // Enriquecimiento bajo demanda para el detalle y la tabla: el workspace es
  // self-fetch (Ola 6) y el padre ya no garantiza items/ubicaciones/activos.
  // Sin esto el drawer cae a UUIDs (origen/producto) y a códigos cortos (lote/serial).
  useEffect(() => {
    const missing = new Set<string>();
    for (const issue of issues) {
      if (issue.sourceLocationId && !locationMap.has(issue.sourceLocationId)) {
        missing.add(issue.sourceLocationId);
      }
      if (issue.destinationLocationId && !locationMap.has(issue.destinationLocationId)) {
        missing.add(issue.destinationLocationId);
      }
    }
    if (detail) {
      if (detail.sourceLocationId && !locationMap.has(detail.sourceLocationId)) {
        missing.add(detail.sourceLocationId);
      }
      if (detail.destinationLocationId && !locationMap.has(detail.destinationLocationId)) {
        missing.add(detail.destinationLocationId);
      }
    }
    const pending = [...missing].filter((id) => !resolvedLocationIdsRef.current.has(id));
    if (pending.length === 0) {
      return;
    }
    if (locationsFetchedRef.current) {
      for (const id of pending) {
        resolvedLocationIdsRef.current.add(id);
      }
      return;
    }
    let cancelled = false;
    locationsFetchedRef.current = true;
    void inventoryApi
      .listLocations({ limit: 100 })
      .then((response) => {
        if (cancelled) {
          return;
        }
        const found = new Map<string, StockLocationRecord>();
        for (const location of response.data) {
          found.set(location.id, location);
        }
        if (found.size > 0) {
          setEnrichedLocations((current) => {
            const next = new Map(current);
            for (const [id, location] of found) {
              if (!next.has(id)) {
                next.set(id, location);
              }
            }
            return next;
          });
        }
      })
      .catch(() => {
        // Degrada al id: la tabla y el drawer ya muestran el fallback.
      })
      .finally(() => {
        if (!cancelled) {
          for (const id of pending) {
            resolvedLocationIdsRef.current.add(id);
          }
        }
      });
    return () => {
      cancelled = true;
    };
  }, [issues, detail, locationMap]);

  useEffect(() => {
    if (!detail) {
      return;
    }
    const missingItemIds = [
      ...new Set(
        detail.lines
          .map((line) => line.itemId)
          .filter((id) => id && !itemMap.has(id) && !resolvedItemIdsRef.current.has(id)),
      ),
    ];
    if (missingItemIds.length === 0) {
      return;
    }
    let cancelled = false;
    void Promise.all(
      missingItemIds.map((itemId) => inventoryApi.getItem(itemId).catch(() => null)),
    ).then((resolved) => {
      if (cancelled) {
        return;
      }
      const found = new Map<string, InventoryItemRecord>();
      for (const item of resolved) {
        if (item) {
          found.set(item.id, item);
        }
      }
      if (found.size > 0) {
        setEnrichedItems((current) => {
          const next = new Map(current);
          for (const [id, item] of found) {
            if (!next.has(id)) {
              next.set(id, item);
            }
          }
          return next;
        });
      }
      for (const id of missingItemIds) {
        resolvedItemIdsRef.current.add(id);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [detail, itemMap]);

  useEffect(() => {
    if (!detail) {
      return;
    }
    const wanted = new Set<string>();
    for (const line of detail.lines) {
      if (line.serializedAssetId) {
        wanted.add(line.serializedAssetId);
      }
      if (Array.isArray(line.serializedAssets)) {
        for (const entry of line.serializedAssets) {
          if (entry?.id) {
            wanted.add(entry.id);
          }
        }
      }
    }
    const missingAssetIds = [...wanted].filter(
      (id) => !assetsById.has(id) && !resolvedAssetIdsRef.current.has(id),
    );
    if (missingAssetIds.length === 0) {
      return;
    }
    let cancelled = false;
    void Promise.all(
      missingAssetIds.map((assetId) => inventoryApi.getAsset(assetId).catch(() => null)),
    ).then((resolved) => {
      if (cancelled) {
        return;
      }
      const found = new Map<string, SerializedAssetRecord>();
      for (const asset of resolved) {
        if (asset) {
          found.set(asset.id, asset);
        }
      }
      if (found.size > 0) {
        setEnrichedAssets((current) => {
          const next = new Map(current);
          for (const [id, asset] of found) {
            if (!next.has(id)) {
              next.set(id, asset);
            }
          }
          return next;
        });
      }
      for (const id of missingAssetIds) {
        resolvedAssetIdsRef.current.add(id);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [detail, assetsById]);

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
  const activeFilters = hasActiveIssueFilters(filters);
  const group = STOCK_ISSUE_CARDS.find((card) => card.status === filters.status)?.label ?? null;
  const listName = group ? `Salidas: ${group}` : 'Salidas';
  // Solo con el estado de la tarjeta puesto se puede decir que el grupo está vacío.
  const emptyGroup = group !== null && !filters.type && !filters.search?.trim();

  function openCreateMode() {
    createKeyRef.current = null;
    setIsCreating(false);
    setActionError(null);
    setDetailOpen(false);
    setDetail(null);
    setEditingIssue(null);
    setWorkspaceMode('create');
  }

  const openedDeliveryRef = useRef<string | null>(null);
  useEffect(() => {
    if (!deliverToUnitId || !canManage || openedDeliveryRef.current === deliverToUnitId) return;
    openedDeliveryRef.current = deliverToUnitId;
    openCreateMode();
  }, [canManage, deliverToUnitId]);

  function openEditMode(issue: StockIssueDetailRecord) {
    setDetailOpen(false);
    setDetail(null);
    setEditingIssue(issue);
    setWorkspaceMode('edit');
  }

  async function closeComposerMode(force = false) {
    if (!force && composerDirty) {
      const confirmed = await confirm({
        title: 'Descartar cambios',
        description:
          workspaceMode === 'edit'
            ? 'Volverás al listado y se perderán los cambios sin guardar en esta salida.'
            : 'Volverás al listado y se perderá el borrador de esta salida.',
        confirmLabel: 'Descartar cambios',
        cancelLabel: 'Seguir editando',
      });
      if (!confirmed) {
        return;
      }
    }

    // Un intento sin respuesta o rechazado con 409 puede haber dejado la salida registrada.
    if (createKeyRef.current) {
      createKeyRef.current = null;
      setActionError(null);
      void loadPage({ soft: true });
    }

    if (!force) returnFocusTo(createButtonRef);
    setWorkspaceMode('inbox');
    setEditingIssue(null);
    setComposerDirty(false);
    if (deliverToUnitId) onDeliveryClosed?.();
    setDraftLineCount(0);
  }

  const createAction = canManage ? (
    <Button
      ref={createButtonRef}
      type="button"
      variant="primary"
      className="scroll-mt-24"
      onClick={openCreateMode}
      disabled={isLoading}
    >
      Crear salida
    </Button>
  ) : null;

  function handleStatusKpiChange(status: StockIssueStatus) {
    if (filters.status === status) {
      const next = { ...filters };
      delete next.status;
      setFilters(next);
      return;
    }
    setFilters({ ...filters, status });
  }

  async function handleToolbarRefresh() {
    await onRefresh();
    await loadPage();
  }

  async function openDetail(issueId: string) {
    setDetailError(null);
    setActionError(null);
    try {
      const loaded = await onOpenDetail(issueId);
      setDetail(loaded);
      setDetailOpen(true);
    } catch (err) {
      setDetail(null);
      setDetailOpen(false);
      setDetailError(err instanceof Error ? err.message : 'No fue posible abrir la salida.');
    }
  }

  async function handleCreate(dto: CreateStockIssueDto) {
    setActionError(null);
    setIsCreating(true);
    const key = ensureIdempotencyKey(createKeyRef);
    // Quien sale mientras se crea y abre otro formulario ya trabaja con otra clave.
    const isCurrentForm = () => createKeyRef.current === key;
    try {
      await onCreate({ ...dto, idempotencyKey: key });
      if (isCurrentForm()) {
        createKeyRef.current = null;
        setIsCreating(false);
        await closeComposerMode(true);
      }
      await loadPageRef.current({ soft: true });
    } catch (err) {
      if (isCurrentForm()) {
        setIsCreating(false);
        setActionError(err instanceof Error ? err.message : 'No fue posible crear la salida.');
      } else {
        void loadPageRef.current({ soft: true });
      }
      throw err instanceof Error ? err : new Error('No fue posible crear la salida.');
    }
  }

  async function handleUpdate(issueId: string, dto: UpdateStockIssueDto) {
    setActionError(null);
    try {
      await onUpdate(issueId, dto);
      await closeComposerMode(true);
      await loadPage({ soft: true });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No fue posible guardar la salida.');
      throw err instanceof Error ? err : new Error('No fue posible guardar la salida.');
    }
  }

  const composer = (
    <StockIssueComposer
      mode={workspaceMode === 'edit' ? 'edit' : 'create'}
      editIssue={workspaceMode === 'edit' ? editingIssue : null}
      initialDestinationId={workspaceMode === 'create' ? deliverToUnitId : null}
      isSubmitting={Boolean(isSubmitting) || isCreating}
      error={actionError}
      onDirtyChange={setComposerDirty}
      onDraftLineCountChange={setDraftLineCount}
      onSubmit={handleCreate}
      onUpdate={handleUpdate}
    />
  );

  return (
    <div className="space-y-6">
      {confirmation}
      {error || listError ? (
        <Alert variant="error">
          <AlertTitle>No fue posible cargar salidas</AlertTitle>
          <AlertDescription>{listError ?? error}</AlertDescription>
        </Alert>
      ) : null}
      {outOfRangeNotice ? (
        <Alert variant="warning" live="polite">
          <AlertTitle>Página fuera de rango</AlertTitle>
          <AlertDescription>{outOfRangeNotice}</AlertDescription>
        </Alert>
      ) : null}
      {detailError ? (
        <Alert variant="warning">
          <AlertTitle>No fue posible abrir la salida</AlertTitle>
          <AlertDescription>{detailError}</AlertDescription>
        </Alert>
      ) : null}
      {workspaceMode === 'inbox' && actionError ? (
        <Alert variant="error">
          <AlertTitle>No fue posible completar la acción</AlertTitle>
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      ) : null}

      {workspaceMode === 'inbox' ? (
        <>
          <StockIssuesSummary
            summary={summary}
            failed={summaryFailed}
            onRetry={() => void reloadSummary()}
            activeStatus={filters.status}
            onStatusFilterChange={handleStatusKpiChange}
          />

          <InventoryListAnnouncement
            resource={ISSUES_RESOURCE}
            group={group}
            total={meta.total}
            isLoading={isLoading}
            isRefreshing={isRefreshing}
            listFailed={listError !== null}
            summary={{ data: summary, failed: summaryFailed }}
          />

          <Panel
            title="Salidas"
            description="Registra salidas desde bodega principal hacia custodias, oficinas, nodos, venta o consumo interno."
            actions={createAction}
          >
            <div className="space-y-4">
              <StockIssuesToolbar
                filters={filters}
                resultCount={issues.length}
                totalCount={meta.total}
                isRefreshing={isRefreshing}
                onFiltersChange={setFilters}
                onRefresh={() => void handleToolbarRefresh()}
                onClearFilters={() => setFilters({})}
                hideResultsLabel
              />
              <Card ref={tableShellRef} padding="none" className="overflow-hidden">
                {/* Sin grupo, la región ya es el panel «Salidas»: no se repite su nombre. */}
                <div {...(group ? { role: 'region', 'aria-label': listName } : {})}>
                  <StockIssuesTable
                    issues={issues}
                    caption={listName}
                    emptyGroup={emptyGroup}
                    locationMap={locationMap}
                    isLoading={isLoading}
                    isRefreshing={isRefreshing}
                    hasActiveFilters={activeFilters}
                    issuesIsEmpty={meta.total === 0 && !activeFilters}
                    onOpenDetail={(issueId) => void openDetail(issueId)}
                    emptyAction={createAction}
                    onClearFilters={() => setFilters({})}
                  />
                </div>
                {showPager && randomAccess ? (
                  <TablePager
                    page={effectivePage}
                    pageCount={Math.max(1, pageCount)}
                    onPageChange={setPage}
                    from={from}
                    to={to}
                    total={meta.total}
                    resource={ISSUES_RESOURCE}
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
                    resourceLabel="salidas"
                    shown={issues.length}
                    total={meta.total}
                  />
                ) : null}
              </Card>
            </div>
          </Panel>
        </>
      ) : workspaceMode === 'create' ? (
        <PurchaseCreateModeShell
          header={
            <StockIssueCreateModeHeader
              draftLineCount={draftLineCount}
              onBack={() => void closeComposerMode()}
            />
          }
        >
          {composer}
        </PurchaseCreateModeShell>
      ) : (
        <PurchaseCreateModeShell
          header={
            <StockIssueCreateModeHeader
              draftLineCount={draftLineCount}
              eyebrow="Edición"
              title="Editar salida"
              description="Ajusta líneas y contexto mientras la salida siga en estado solicitada."
              {...(editingIssue
                ? {
                    referenceLabel: editingIssue.id.slice(0, 8).toUpperCase(),
                    statusLabel: getStockIssueStatusLabel(editingIssue.status),
                  }
                : {})}
              onBack={() => void closeComposerMode()}
            />
          }
        >
          {composer}
        </PurchaseCreateModeShell>
      )}

      <StockIssueDetailDrawer
        open={workspaceMode === 'inbox' && detailOpen}
        issue={detail}
        itemsById={itemMap}
        assetsById={assetsById}
        locationsById={locationMap}
        onClose={() => {
          setDetailOpen(false);
          setDetail(null);
        }}
        {...(canManage
          ? {
              onEdit: (issue: StockIssueDetailRecord) => openEditMode(issue),
              onCancel: async (issueId: string) => {
                setActionError(null);
                try {
                  await onCancel(issueId);
                  setDetailOpen(false);
                  setDetail(null);
                  await loadPage({ soft: true });
                } catch (err) {
                  setActionError(
                    err instanceof Error ? err.message : 'No fue posible cancelar la salida.',
                  );
                  throw err instanceof Error
                    ? err
                    : new Error('No fue posible cancelar la salida.');
                }
              },
              onDispatch: async (issueId: string, dto: DispatchStockIssueDto) => {
                setActionError(null);
                try {
                  await onDispatch(issueId, dto);
                  const refreshed = await onOpenDetail(issueId);
                  setDetail(refreshed);
                  await loadPage({ soft: true });
                } catch (err) {
                  setActionError(
                    err instanceof Error ? err.message : 'No fue posible despachar la salida.',
                  );
                  throw err instanceof Error
                    ? err
                    : new Error('No fue posible despachar la salida.');
                }
              },
            }
          : {})}
      />
    </div>
  );
}

export function StockIssuesWorkspace(props: StockIssuesWorkspaceProps) {
  return (
    <Suspense fallback={<SkeletonBlock className="h-96" />}>
      <StockIssuesWorkspaceInner {...props} />
    </Suspense>
  );
}
