'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PurchaseOrderStatus,
  type ListMeta,
  type PurchaseRequestLineAwardInput as ContractAwardInput,
} from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Card,
  Panel,
  SkeletonBlock,
  TablePageSizeSelect,
  TablePager,
} from '@iwana/ui';
import type {
  AddSupplierQuoteDto,
  CancelPurchaseOrderDto,
  ClosePurchaseOrderDto,
  CancelPurchaseRequestDto,
  CreatePurchaseOrderDto,
  CreatePurchaseRequestDto,
  CreatePurchaseRequestLineDto,
  GoodsReceiptResultRecord,
  InventoryCatalogOptionRecord,
  InventoryItemRecord,
  PurchaseOrderLineRecord,
  PurchaseTaxPresetRecord,
  PurchaseOrderRecord,
  PurchaseRequestDetailRecord,
  PurchaseRequestRecord,
  ReceivePurchaseOrderDto,
  RejectPurchaseRequestDto,
  StockLocationRecord,
  StockMovementResultRecord,
  SupplierSummaryRecord,
  UpdatePurchaseRequestDto,
  UpdateSupplierQuoteDto,
  CreateCounterPurchaseDto,
} from '@/lib/api-client';
import { usePortalConfirmation } from '@/components/shared/use-portal-confirmation';
import { ApiError, purchasingApi } from '@/lib/api-client';
import { EMPTY_LIST_META, listPageWindow, normalizeListMeta } from '@/lib/list-meta';
import { loadListView } from './inventory-list-pagination';
import { useItemsById } from './use-missing-names';
import { PORTAL_DEFAULT_PAGE_SIZE } from '@/lib/portal-page-size';
import { useTableQueryState } from '@/lib/use-table-query-state';
import { useLatestRequest } from './use-latest-request';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import type { PurchaseComposerInitialValues } from './PurchaseRequestComposer';
import { PurchaseCreateModeHeader } from './PurchaseCreateModeHeader';
import { PurchaseCreateModeShell } from './PurchaseCreateModeShell';
import { PurchaseOrderDrawer } from './PurchaseOrderDrawer';
import { PurchaseRequestComposer } from './PurchaseRequestComposer';
import { PurchaseRequestWorkbenchDrawer } from './PurchaseRequestWorkbenchDrawer';
import { PurchaseRequestsTable } from './PurchaseRequestsTable';
import { PurchaseRequestsToolbar } from './PurchaseRequestsToolbar';
import { PurchaseWorkspaceSummary } from './PurchaseWorkspaceSummary';
import { CounterPurchasePanel } from './CounterPurchasePanel';
import {
  buildPurchaseRequestsListParams,
  filtersFromTableQuery,
  hasActivePurchaseFilters,
  PURCHASE_REQUESTS_FILTER_KEYS,
  PURCHASE_REQUESTS_NAMESPACE,
  tableQueryFromFilters,
} from './purchase-requests-list-query';
import {
  findFirstRequestForKpiWorkbench,
  kpiPresetToFilters,
  type PurchaseKpiPreset,
  type PurchaseRequestFilters,
} from './purchase-filters';
import {
  collectPurchaseDetailSupplierIds,
  resolveMissingSupplierLabels,
  seedSupplierLabelsFromDetail,
} from './purchase-supplier-labels';
import {
  getPurchaseNextAction,
  normalizePurchaseWorkbenchTab,
  type PurchaseWorkbenchTab,
} from './purchase-workbench';
import { useReturnFocusOnInbox } from './use-create-mode-focus';
import { useServerSummary } from './use-server-summary';

type PurchaseWorkspaceMode = 'inbox' | 'create' | 'counter-purchase';

interface PurchaseCreateRequestResult {
  ok: boolean;
  requestId?: string;
}

const REQUESTS_RESOURCE = { singular: 'solicitud', plural: 'solicitudes' } as const;
const PAGE_OUT_OF_RANGE_NOTICE = 'Esa página ya no existe. Mostrando la última página disponible.';

function mapPurchaseListError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Tu sesión expiró. Inicia sesión de nuevo para continuar.';
    if (error.status === 403) return 'No tienes permisos para consultar solicitudes de compra.';
    if (error.status === 404) return 'El recurso solicitado ya no está disponible.';
    return error.message;
  }
  return 'No fue posible cargar las solicitudes de compra.';
}

const fetchRequestSummary = () => purchasingApi.getRequestSummary();

interface PurchaseWorkspaceProps {
  currentUserId?: string;
  items: InventoryItemRecord[];
  catalogOptions: InventoryCatalogOptionRecord[];
  supplierLabels?: Record<string, string>;
  isCatalogSearching?: boolean;
  locations: StockLocationRecord[];
  latestOrder: PurchaseOrderRecord | null;
  latestOrderLines: PurchaseOrderLineRecord[];
  orderLoadError?: string | null;
  latestReceipt: GoodsReceiptResultRecord | null;
  /** Incrementar tras mutaciones del padre para recargar el listado. */
  listRevision?: number;
  isSubmittingRequest: boolean;
  isSubmittingQuote: boolean;
  isSubmittingApprove: boolean;
  isSubmittingAwards: boolean;
  isSubmittingReject: boolean;
  isSubmittingCancel: boolean;
  isSubmittingOrder: boolean;
  isSubmittingReceipt: boolean;
  isSubmittingUpdateRequest: boolean;
  isSubmittingApproveOrder: boolean;
  isSubmittingCancelOrder: boolean;
  isSubmittingCloseOrder: boolean;
  createError: string | null;
  quoteError: string | null;
  approveError: string | null;
  awardsError: string | null;
  rejectError: string | null;
  cancelError: string | null;
  orderError: string | null;
  receiptError: string | null;
  updateRequestError: string | null;
  approveOrderError: string | null;
  cancelOrderError: string | null;
  closeOrderError: string | null;
  counterPurchaseError?: string | null;
  latestCounterPurchase?: StockMovementResultRecord | null;
  isSubmittingCounterPurchase?: boolean;
  onCreateRequest: (payload: CreatePurchaseRequestDto) => Promise<PurchaseCreateRequestResult>;
  onAddQuote: (requestId: string, payload: AddSupplierQuoteDto) => Promise<boolean>;
  onUpdateQuote: (
    requestId: string,
    quoteId: string,
    payload: UpdateSupplierQuoteDto,
  ) => Promise<boolean>;
  onApproveRequest: (
    requestId: string,
    payload?: { exceptionReason?: string; notes?: string },
  ) => Promise<void>;
  /** Awards en el modelo del contrato (cantidades string); el cliente mapea a número. */
  onCreateAwards: (requestId: string, awards: ContractAwardInput[]) => Promise<boolean>;
  onRevokeAward: (requestId: string, awardId: string) => Promise<boolean>;
  onRejectRequest: (requestId: string, payload: RejectPurchaseRequestDto) => Promise<void>;
  onCancelRequest: (requestId: string, payload: CancelPurchaseRequestDto) => Promise<void>;
  onUpdateRequest: (requestId: string, payload: UpdatePurchaseRequestDto) => Promise<void>;
  /** Devuelve las órdenes creadas: habilita la descarga inmediata del PDF (Fase 31). */
  onCreateOrder: (payload: CreatePurchaseOrderDto) => Promise<PurchaseOrderRecord[]>;
  /** Descarga el PDF de una orden (Fase 31); resuelve el éxito para que la vista decida. */
  onDownloadOrderPdf: (orderId: string) => Promise<boolean>;
  onReceiveOrder: (purchaseOrderId: string, payload: ReceivePurchaseOrderDto) => Promise<boolean>;
  onApproveOrder: (orderId: string) => Promise<void>;
  onCancelOrder: (orderId: string, payload: CancelPurchaseOrderDto) => Promise<void>;
  onCloseOrder: (orderId: string, dto?: ClosePurchaseOrderDto) => Promise<void>;
  onCounterPurchase?: (payload: CreateCounterPurchaseDto) => Promise<void>;
  /** `inventory.purchasing.manage`: sin él las solicitudes se consultan, no se cambian (B7). */
  canManage?: boolean | undefined;
  onDismissCounterPurchaseSuccess?: () => void;
  onPrepareOrderDrawer: (requestId: string) => Promise<void>;
  onSelectOrder: (orderId: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onCatalogSearch?: (search: string) => Promise<InventoryCatalogOptionRecord[]>;
  createInitialValues?: PurchaseComposerInitialValues | null;
  onCreateInitialValuesConsumed?: () => void;
  /**
   * Presets PURCHASE inyectables (Fase 26, tests). En runtime el workspace los
   * carga al abrir el modo counter-purchase; la prop tiene precedencia.
   */
  counterPurchaseTaxPresets?: PurchaseTaxPresetRecord[] | undefined;
}

function PurchaseWorkspaceInner({
  items,
  catalogOptions,
  supplierLabels = {},
  isCatalogSearching = false,
  locations,
  latestOrder,
  latestOrderLines,
  orderLoadError = null,
  latestReceipt,
  listRevision = 0,
  isSubmittingRequest,
  isSubmittingQuote,
  isSubmittingApprove,
  isSubmittingAwards,
  isSubmittingReject,
  isSubmittingCancel,
  isSubmittingOrder,
  isSubmittingReceipt,
  isSubmittingUpdateRequest,
  isSubmittingApproveOrder,
  isSubmittingCancelOrder,
  isSubmittingCloseOrder,
  createError,
  quoteError,
  approveError,
  awardsError,
  rejectError,
  cancelError,
  orderError,
  receiptError,
  updateRequestError,
  approveOrderError,
  cancelOrderError,
  closeOrderError,
  counterPurchaseError = null,
  latestCounterPurchase = null,
  isSubmittingCounterPurchase = false,
  onCreateRequest,
  onAddQuote,
  onUpdateQuote,
  onApproveRequest,
  onCreateAwards,
  onRevokeAward,
  onRejectRequest,
  onCancelRequest,
  onUpdateRequest,
  onCreateOrder,
  onDownloadOrderPdf,
  onReceiveOrder,
  currentUserId,
  onApproveOrder,
  onCancelOrder,
  onCloseOrder,
  onCounterPurchase,
  canManage = true,
  onDismissCounterPurchaseSuccess,
  onPrepareOrderDrawer,
  onSelectOrder,
  onRefresh,
  onCatalogSearch,
  createInitialValues = null,
  onCreateInitialValuesConsumed,
  counterPurchaseTaxPresets,
}: PurchaseWorkspaceProps) {
  const { confirm, confirmation } = usePortalConfirmation();
  const outOfRangeShownRef = useRef(false);
  const hasLoadedOnceRef = useRef(false);
  const tableShellRef = useRef<HTMLDivElement | null>(null);
  // Destino del foco al cerrar el panel de trabajo si la fila de la solicitud ya se volvió a pintar.
  const requestsTitleRef = useRef<HTMLHeadingElement | null>(null);

  const {
    page,
    pageSize,
    filters: urlFilters,
    setPage,
    setPageSize,
    setFilters: setUrlFilters,
    setQuery,
  } = useTableQueryState({
    namespace: PURCHASE_REQUESTS_NAMESPACE,
    filterKeys: PURCHASE_REQUESTS_FILTER_KEYS,
    defaultPageSize: PORTAL_DEFAULT_PAGE_SIZE,
  });

  const filters = useMemo(() => filtersFromTableQuery(urlFilters), [urlFilters]);
  const setFilters = useCallback(
    (next: PurchaseRequestFilters) => {
      setUrlFilters(tableQueryFromFilters(next));
    },
    [setUrlFilters],
  );

  const [requests, setRequests] = useState<PurchaseRequestRecord[]>([]);
  const [meta, setMeta] = useState<ListMeta>(EMPTY_LIST_META);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [outOfRangeNotice, setOutOfRangeNotice] = useState<string | null>(null);

  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [detail, setDetail] = useState<PurchaseRequestDetailRecord | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const selectedRequestRef = useRef(selectedRequestId);
  /** La referencia sigue a la selección sin esperar al render: descarta lo que llega tarde. */
  function selectRequest(requestId: string | null) {
    selectedRequestRef.current = requestId;
    setSelectedRequestId(requestId);
  }
  const listRequest = useLatestRequest();
  const detailRequest = useLatestRequest();
  const supplierRequest = useLatestRequest();
  const [supplierSummary, setSupplierSummary] = useState<SupplierSummaryRecord | null>(null);
  const [supplierLoading, setSupplierLoading] = useState(false);
  const [supplierError, setSupplierError] = useState<string | null>(null);
  const [detailSupplierLabels, setDetailSupplierLabels] = useState<Record<string, string>>({});
  const [orderDrawerOpen, setOrderDrawerOpen] = useState(false);
  const [workspaceMode, setWorkspaceMode] = useState<PurchaseWorkspaceMode>('inbox');
  const [composerDirty, setComposerDirty] = useState(false);
  const [draftLineCount, setDraftLineCount] = useState(0);
  const [workbenchTab, setWorkbenchTab] = useState<PurchaseWorkbenchTab>('summary');
  const [editingDetail, setEditingDetail] = useState<PurchaseRequestDetailRecord | null>(null);
  const [prefillValues, setPrefillValues] = useState<PurchaseComposerInitialValues | null>(null);
  const [prefillKey, setPrefillKey] = useState<string | null>(null);
  // Las líneas del detalle y de la orden solo traen el identificador del producto. Sin él no hay
  // nombre ni se piden los seriales al recibir.
  const { records: detailItems } = useItemsById(
    [
      ...(detail?.lines ?? []).map((line) => line.inventoryItemId),
      ...latestOrderLines.map((line) => line.itemId),
    ],
    items,
  );

  const composerButtonRef = useRef<HTMLButtonElement>(null);
  const counterPurchaseButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusTo = useReturnFocusOnInbox(workspaceMode === 'inbox');
  const {
    data: summary,
    failed: summaryFailed,
    reload: reloadSummary,
  } = useServerSummary(fetchRequestSummary);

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
      // atajo: se pide en toda recarga del listado, también al filtrar o paginar; separar si pesa.
      void reloadSummary();

      try {
        const response = await loadListView(
          (next) =>
            purchasingApi.listRequests(buildPurchaseRequestsListParams(filters, next, pageSize)),
          page,
          pageSize,
        );
        if (!load.isCurrent()) return;
        const nextMeta = normalizeListMeta(response.meta, {
          dataLength: response.data.length,
          limit: pageSize,
        });
        // No inventar sortableFields — el servidor emite [].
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

        setRequests(response.data);
        setMeta(nextMeta);
        hasLoadedOnceRef.current = true;
      } catch (loadError: unknown) {
        if (!load.isCurrent()) return;
        setListError(mapPurchaseListError(loadError));
        if (!soft) {
          setRequests([]);
          setMeta(EMPTY_LIST_META);
        }
      } finally {
        if (load.end()) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [filters, listRequest, page, pageSize, reloadSummary, setQuery],
  );

  useEffect(() => {
    void loadPage({ soft: true });
  }, [loadPage, listRevision]);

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
  const showPageSize = showPager && randomAccess && meta.total > Math.min(...[10, 20, 50]);
  const activeFilters = hasActivePurchaseFilters(filters);
  const resultsLabel =
    meta.total === 0 && !activeFilters
      ? '0 solicitudes'
      : requests.length === 0
        ? 'Sin resultados con estos filtros'
        : `${from}–${to} de ${meta.total} solicitud${meta.total === 1 ? '' : 'es'}`;

  const resolvedSupplierLabels = useMemo(
    () => ({ ...supplierLabels, ...detailSupplierLabels }),
    [supplierLabels, detailSupplierLabels],
  );

  async function enrichSupplierLabels(detailRecord: PurchaseRequestDetailRecord) {
    const seeded = seedSupplierLabelsFromDetail(detailRecord);
    if (Object.keys(seeded).length > 0) {
      setDetailSupplierLabels((previous) => ({ ...previous, ...seeded }));
    }

    const resolved = await resolveMissingSupplierLabels(
      collectPurchaseDetailSupplierIds(detailRecord),
      { ...supplierLabels, ...seeded },
    );
    if (Object.keys(resolved).length > 0) {
      setDetailSupplierLabels((previous) => ({ ...previous, ...resolved }));
    }
  }

  useEffect(() => {
    if (!detail?.orders.length) {
      return;
    }
    const selectedBelongs =
      latestOrder && detail.orders.some((order) => order.id === latestOrder.id);
    if (selectedBelongs) {
      return;
    }
    const receivable =
      detail.orders.find((order) =>
        [PurchaseOrderStatus.APPROVED, PurchaseOrderStatus.PARTIALLY_RECEIVED].includes(
          order.status,
        ),
      ) ?? detail.orders[0];
    if (receivable) {
      void onSelectOrder(receivable.id);
    }
  }, [detail?.orders, latestOrder, onSelectOrder]);

  /** `undefined`: ya se trabaja otra solicitud y la respuesta no se aplica. */
  async function loadDetail(
    requestId: string,
  ): Promise<PurchaseRequestDetailRecord | null | undefined> {
    if (requestId !== selectedRequestRef.current) return undefined;
    const load = detailRequest.begin();
    setDetailLoading(true);
    setDetailError(null);
    try {
      const response = await purchasingApi.getRequestDetail(requestId);
      if (!load.isCurrent()) return undefined;
      setDetail(response);
      void enrichSupplierLabels(response);
      return response;
    } catch {
      if (!load.isCurrent()) return undefined;
      setDetailError('No fue posible cargar el detalle de la solicitud.');
      // Si era una actualización, la solicitud abierta y sus borradores se conservan.
      setDetail((current) => (current?.request.id === requestId ? current : null));
      return null;
    } finally {
      if (load.end()) setDetailLoading(false);
    }
  }

  async function openWorkbench(requestId: string, initialTab?: PurchaseWorkbenchTab) {
    selectRequest(requestId);
    setSupplierSummary(null);
    setSupplierError(null);
    setDetailSupplierLabels({});
    const response = await loadDetail(requestId);
    if (response === undefined) return;
    const resolvedTab = initialTab ?? getPurchaseNextAction(response)?.suggestedTab ?? 'summary';
    setWorkbenchTab(normalizePurchaseWorkbenchTab(resolvedTab));
  }

  async function handleLoadSupplier(partyRefId: string) {
    if (!partyRefId.trim()) {
      return;
    }

    const load = supplierRequest.begin();
    setSupplierLoading(true);
    setSupplierError(null);
    try {
      const summary = await purchasingApi.getProviderSummary(partyRefId.trim());
      if (!load.isCurrent()) return;
      setSupplierSummary(summary);
      setDetailSupplierLabels((previous) => ({
        ...previous,
        [partyRefId.trim()]: summary.displayName,
      }));
    } catch {
      if (!load.isCurrent()) return;
      setSupplierError('No fue posible cargar la ficha del proveedor.');
      setSupplierSummary(null);
    } finally {
      if (load.end()) setSupplierLoading(false);
    }
  }

  function handleKpiFilterChange(preset: PurchaseKpiPreset) {
    const isToggleOff = filters.kpiPreset === preset;

    if (isToggleOff) {
      setFilters({});
    } else {
      setFilters(kpiPresetToFilters(preset));
    }

    if (!isToggleOff) {
      const workbenchTarget = findFirstRequestForKpiWorkbench(preset, requests);
      if (workbenchTarget) {
        void openWorkbench(workbenchTarget.id, 'receipts');
      } else if (preset === 'pendingReceipt') {
        void openFirstPendingReceipt();
      }
    }
  }

  /** La página cargada puede no traer ninguna por recibir: se le pide al servidor. */
  async function openFirstPendingReceipt() {
    const previous = selectedRequestRef.current;
    try {
      const response = await purchasingApi.listRequests(
        buildPurchaseRequestsListParams(kpiPresetToFilters('pendingReceipt'), 1, 1),
      );
      const first = response.data[0];
      // Si entretanto se abrió otra, no se pisa.
      if (first && selectedRequestRef.current === previous) {
        void openWorkbench(first.id, 'receipts');
      }
    } catch {
      // La lista filtrada ya muestra su propio error.
    }
  }

  async function handleToolbarRefresh() {
    await onRefresh();
    await loadPage();
  }

  function openCreateMode() {
    selectRequest(null);
    setDetail(null);
    setDetailError(null);
    setSupplierSummary(null);
    setSupplierError(null);
    setEditingDetail(null);
    setWorkspaceMode('create');
  }

  useEffect(() => {
    if (!createInitialValues) {
      return;
    }

    setPrefillValues(createInitialValues);
    if (createInitialValues.supplierLabels) {
      setDetailSupplierLabels((previous) => ({
        ...previous,
        ...createInitialValues.supplierLabels,
      }));
    }
    setPrefillKey(`prefill-${Date.now()}`);
    openCreateMode();
    onCreateInitialValuesConsumed?.();

    // Spec §4: foco al abrir el composer tras generar desde Reposición
    const focusTimer = window.setTimeout(() => {
      document.getElementById('purchase-title')?.focus();
    }, 0);

    return () => window.clearTimeout(focusTimer);
  }, [createInitialValues, onCreateInitialValuesConsumed]);

  function openEditMode(requestDetail: PurchaseRequestDetailRecord) {
    setEditingDetail(requestDetail);
    setComposerDirty(false);
    setDraftLineCount(requestDetail.lines.length);
    setPrefillValues(null);
    setPrefillKey(null);
    setWorkspaceMode('create');
  }

  async function closeCreateMode(force = false) {
    if (!force && composerDirty) {
      const confirmed = await confirm({
        title: 'Descartar cambios',
        description: 'Volverás al listado y se perderán los cambios sin guardar en esta solicitud.',
        confirmLabel: 'Descartar cambios',
        cancelLabel: 'Seguir editando',
      });
      if (!confirmed) {
        return;
      }
    }

    if (!force) returnFocusTo(composerButtonRef);
    setWorkspaceMode('inbox');
    setComposerDirty(false);
    setDraftLineCount(0);
    setEditingDetail(null);
    setPrefillValues(null);
    setPrefillKey(null);
  }

  const [fetchedCounterPurchaseTaxPresets, setFetchedCounterPurchaseTaxPresets] = useState<
    PurchaseTaxPresetRecord[] | undefined
  >(undefined);
  const effectiveCounterPurchaseTaxPresets =
    counterPurchaseTaxPresets ?? fetchedCounterPurchaseTaxPresets;

  async function loadCounterPurchaseTaxPresets() {
    // Presets efectivos ya cargados (prop inyectada o fetch previo): no refetch.
    if (counterPurchaseTaxPresets || fetchedCounterPurchaseTaxPresets) {
      return;
    }
    try {
      const presets = await purchasingApi.getTaxPresets();
      setFetchedCounterPurchaseTaxPresets(presets);
    } catch {
      setFetchedCounterPurchaseTaxPresets(undefined);
    }
  }

  function openCounterPurchaseMode() {
    selectRequest(null);
    setDetail(null);
    setDetailError(null);
    setSupplierSummary(null);
    setSupplierError(null);
    setWorkspaceMode('counter-purchase');
    void loadCounterPurchaseTaxPresets();
  }

  function closeCounterPurchaseMode() {
    returnFocusTo(counterPurchaseButtonRef);
    setWorkspaceMode('inbox');
  }

  async function handleCreateRequest(
    payload: CreatePurchaseRequestDto,
  ): Promise<PurchaseCreateRequestResult> {
    const result = await onCreateRequest(payload);
    if (result.ok) {
      await closeCreateMode(true);
      await loadPage({ soft: true });
      if (result.requestId) {
        await openWorkbench(result.requestId);
      }
    }
    return result;
  }

  async function handleUpdateRequest(payload: UpdatePurchaseRequestDto): Promise<{ ok: boolean }> {
    if (!editingDetail) return { ok: false };
    const requestId = editingDetail.request.id;
    try {
      await onUpdateRequest(requestId, payload);
      await closeCreateMode(true);
      selectRequest(requestId);
      await loadDetail(requestId);
      await onRefresh();
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  async function handleUpdateLines(payload: {
    lines: CreatePurchaseRequestLineDto[];
  }): Promise<{ ok: boolean }> {
    if (!selectedRequestId) return { ok: false };
    try {
      await onUpdateRequest(selectedRequestId, payload);
      await loadDetail(selectedRequestId);
      await onRefresh();
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  const composerInitialValues: PurchaseComposerInitialValues | undefined = editingDetail
    ? {
        title: editingDetail.request.title,
        requestType: editingDetail.request.requestType,
        priority: editingDetail.request.priority,
        requestingArea: editingDetail.request.requestingArea,
        justification: editingDetail.request.justification,
        neededByDate: editingDetail.request.neededByDate,
        lines: editingDetail.lines,
      }
    : (prefillValues ?? undefined);

  return (
    <div className="space-y-6">
      {confirmation}
      {listError ? (
        <Alert variant="error">
          <AlertTitle>No fue posible cargar solicitudes</AlertTitle>
          <AlertDescription>{listError}</AlertDescription>
        </Alert>
      ) : null}
      {outOfRangeNotice ? (
        <Alert variant="warning" live="polite">
          <AlertTitle>Página fuera de rango</AlertTitle>
          <AlertDescription>{outOfRangeNotice}</AlertDescription>
        </Alert>
      ) : null}

      {workspaceMode === 'inbox' ? (
        <PurchaseWorkspaceSummary
          summary={summary}
          failed={summaryFailed}
          onRetry={() => void reloadSummary()}
          filters={filters}
          onKpiFilterChange={handleKpiFilterChange}
        />
      ) : null}

      {workspaceMode === 'inbox' ? (
        <Panel
          titleRef={requestsTitleRef}
          title="Listado de solicitudes"
          description="Busca y filtra las solicitudes, y abre una para ver su detalle y continuar."
        >
          <div className="space-y-4">
            <PurchaseRequestsToolbar
              filters={filters}
              resultCount={requests.length}
              totalCount={meta.total}
              isRefreshing={isRefreshing}
              hideResultsLabel
              onFiltersChange={setFilters}
              onRefresh={() => void handleToolbarRefresh()}
              onClearFilters={() => setFilters({})}
              {...(canManage ? { onOpenComposer: openCreateMode } : {})}
              composerButtonRef={composerButtonRef}
              counterPurchaseButtonRef={counterPurchaseButtonRef}
              {...(onCounterPurchase ? { onOpenCounterPurchase: openCounterPurchaseMode } : {})}
            />
            {requests.length === 0 ? (
              <p
                role="status"
                className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
              >
                {resultsLabel}
              </p>
            ) : null}
            <Card
              ref={tableShellRef}
              padding="none"
              busy={isRefreshing}
              className="overflow-hidden"
            >
              <PurchaseRequestsTable
                requests={requests}
                hasActiveFilters={activeFilters}
                selectedRequestId={selectedRequestId}
                isLoading={isLoading}
                onSelectRequest={(requestId) => void openWorkbench(requestId)}
                {...(canManage ? { onCreateRequest: openCreateMode } : {})}
              />
              {showPager && randomAccess ? (
                <TablePager
                  page={effectivePage}
                  pageCount={Math.max(1, pageCount)}
                  onPageChange={setPage}
                  from={from}
                  to={to}
                  total={meta.total}
                  resource={REQUESTS_RESOURCE}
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
                  resourceLabel="solicitudes"
                  shown={requests.length}
                  total={meta.total}
                />
              ) : null}
            </Card>
          </div>
        </Panel>
      ) : workspaceMode === 'create' ? (
        <PurchaseCreateModeShell
          header={
            <PurchaseCreateModeHeader
              draftLineCount={draftLineCount}
              onBack={() => void closeCreateMode()}
            />
          }
        >
          <PurchaseRequestComposer
            key={editingDetail?.request.id ?? prefillKey ?? 'create'}
            catalogOptions={catalogOptions}
            supplierLabels={resolvedSupplierLabels}
            isCatalogSearching={isCatalogSearching}
            isSubmitting={editingDetail ? isSubmittingUpdateRequest : isSubmittingRequest}
            error={editingDetail ? updateRequestError : createError}
            layout="embedded"
            presentation="create-mode"
            {...(composerInitialValues ? { initialValues: composerInitialValues } : {})}
            onDirtyChange={setComposerDirty}
            onDraftLineCountChange={setDraftLineCount}
            {...(onCatalogSearch ? { onCatalogSearch } : {})}
            {...(editingDetail ? { onUpdate: handleUpdateRequest } : {})}
            onSubmit={handleCreateRequest}
          />
        </PurchaseCreateModeShell>
      ) : onCounterPurchase ? (
        <CounterPurchasePanel
          items={items}
          catalogOptions={catalogOptions}
          isSubmitting={isSubmittingCounterPurchase}
          error={counterPurchaseError}
          lastResult={latestCounterPurchase}
          isCatalogSearching={isCatalogSearching}
          supplierLabels={resolvedSupplierLabels}
          onBack={closeCounterPurchaseMode}
          onSubmit={onCounterPurchase}
          taxPresets={effectiveCounterPurchaseTaxPresets}
          {...(onCatalogSearch ? { onCatalogSearch } : {})}
          {...(onDismissCounterPurchaseSuccess
            ? { onDismissSuccess: onDismissCounterPurchaseSuccess }
            : {})}
        />
      ) : null}

      <PurchaseRequestWorkbenchDrawer
        canManage={canManage}
        open={workspaceMode === 'inbox' && Boolean(selectedRequestId) && !orderDrawerOpen}
        returnFocusFallbackRef={requestsTitleRef}
        detail={detail}
        {...(currentUserId ? { currentUserId } : {})}
        items={detailItems}
        catalogOptions={catalogOptions}
        isCatalogSearching={isCatalogSearching}
        {...(onCatalogSearch ? { onCatalogSearch } : {})}
        isSubmittingUpdateLines={isSubmittingUpdateRequest}
        updateLinesError={updateRequestError}
        onUpdateLines={handleUpdateLines}
        locations={locations}
        latestOrder={latestOrder}
        latestOrderLines={latestOrderLines}
        orderLoadError={orderLoadError}
        latestReceipt={latestReceipt}
        activeTab={workbenchTab}
        onActiveTabChange={(tab) => setWorkbenchTab(normalizePurchaseWorkbenchTab(tab))}
        isLoading={detailLoading && detail?.request.id !== selectedRequestId}
        error={detailError}
        supplierSummary={supplierSummary}
        supplierLoading={supplierLoading}
        supplierError={supplierError}
        supplierLabels={resolvedSupplierLabels}
        isSubmittingQuote={isSubmittingQuote}
        isSubmittingApprove={isSubmittingApprove}
        isSubmittingAwards={isSubmittingAwards}
        isSubmittingReject={isSubmittingReject}
        isSubmittingCancel={isSubmittingCancel}
        isSubmittingReceipt={isSubmittingReceipt}
        isSubmittingApproveOrder={isSubmittingApproveOrder}
        isSubmittingCancelOrder={isSubmittingCancelOrder}
        isSubmittingCloseOrder={isSubmittingCloseOrder}
        quoteError={quoteError}
        approveError={approveError}
        awardsError={awardsError}
        rejectError={rejectError}
        cancelError={cancelError}
        receiptError={receiptError}
        approveOrderError={approveOrderError}
        cancelOrderError={cancelOrderError}
        closeOrderError={closeOrderError}
        onClose={() => selectRequest(null)}
        onAddQuote={async (payload) => {
          if (!selectedRequestId) return false;
          if (!(await onAddQuote(selectedRequestId, payload))) return false;
          await loadDetail(selectedRequestId);
          await onRefresh();
          return true;
        }}
        onUpdateQuote={async (quoteId, payload) => {
          if (!selectedRequestId) return false;
          const updated = await onUpdateQuote(selectedRequestId, quoteId, payload);
          if (updated) {
            await loadDetail(selectedRequestId);
            await onRefresh();
          }
          return updated;
        }}
        onApprove={async (payload) => {
          if (!selectedRequestId) return;
          await onApproveRequest(selectedRequestId, payload);
          await loadDetail(selectedRequestId);
          await onRefresh();
        }}
        onCreateAwards={async (awards) => {
          if (!selectedRequestId) return false;
          if (!(await onCreateAwards(selectedRequestId, awards))) return false;
          await loadDetail(selectedRequestId);
          await onRefresh();
          return true;
        }}
        onRevokeAward={async (awardId) => {
          if (!selectedRequestId) return false;
          const ok = await onRevokeAward(selectedRequestId, awardId);
          await loadDetail(selectedRequestId);
          await onRefresh();
          return ok;
        }}
        onReject={async (payload) => {
          if (!selectedRequestId) return;
          await onRejectRequest(selectedRequestId, payload);
          await loadDetail(selectedRequestId);
          await onRefresh();
        }}
        onCancel={async (payload) => {
          if (!selectedRequestId) return;
          await onCancelRequest(selectedRequestId, payload);
          await loadDetail(selectedRequestId);
          await onRefresh();
        }}
        onEditRequest={() => {
          if (!detail) return;
          openEditMode(detail);
        }}
        onApproveOrder={async (orderId) => {
          await onApproveOrder(orderId);
          if (selectedRequestId) await loadDetail(selectedRequestId);
          await onRefresh();
        }}
        onCancelOrder={async (orderId, payload) => {
          await onCancelOrder(orderId, payload);
          if (selectedRequestId) await loadDetail(selectedRequestId);
          await onRefresh();
        }}
        onCloseOrder={async (orderId, dto) => {
          await onCloseOrder(orderId, dto);
          if (selectedRequestId) await loadDetail(selectedRequestId);
          await onRefresh();
        }}
        onDownloadOrderPdf={onDownloadOrderPdf}
        onLoadSupplier={(partyRefId) => void handleLoadSupplier(partyRefId)}
        onOpenOrderFlow={async () => {
          if (!selectedRequestId) return;
          await onPrepareOrderDrawer(selectedRequestId);
          if (selectedRequestRef.current !== selectedRequestId) return;
          setOrderDrawerOpen(true);
        }}
        onReceiveOrder={async (purchaseOrderId, payload) => {
          // Sin recepción guardada no se recarga: borraría lo que se está escribiendo.
          if (!(await onReceiveOrder(purchaseOrderId, payload))) return false;
          if (selectedRequestId) {
            await loadDetail(selectedRequestId);
          }
          await onRefresh();
          return true;
        }}
        onSelectOrder={async (orderId) => {
          await onSelectOrder(orderId);
        }}
        onRefreshDetail={async () => {
          if (!selectedRequestId) {
            return;
          }
          await loadDetail(selectedRequestId);
          await onRefresh();
        }}
      />

      <PurchaseOrderDrawer
        open={orderDrawerOpen}
        request={detail?.request ?? null}
        detail={detail}
        items={detailItems}
        supplierLabels={resolvedSupplierLabels}
        latestOrder={latestOrder}
        createError={orderError}
        isSubmittingOrder={isSubmittingOrder}
        onClose={() => {
          setOrderDrawerOpen(false);
          setWorkbenchTab('orders');
        }}
        onCreateOrder={async (payload) => {
          const created = await onCreateOrder(payload);
          if (selectedRequestId) {
            await loadDetail(selectedRequestId);
          }
          await onRefresh();
          await loadPage({ soft: true });
          return created;
        }}
        onOrderCreated={() => {
          setOrderDrawerOpen(false);
          setWorkbenchTab('receipts');
        }}
      />
    </div>
  );
}

export function PurchaseWorkspace(props: PurchaseWorkspaceProps) {
  return (
    <Suspense fallback={<SkeletonBlock className="h-96" />}>
      <PurchaseWorkspaceInner {...props} />
    </Suspense>
  );
}
