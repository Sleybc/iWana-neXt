'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  ConfirmDialog,
  EmptyState,
  Input,
  ListRow,
  ModuleSubnav,
  Panel,
  SkeletonBlock,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  PageHeader,
  useToast,
} from '@iwana/ui';
import {
  AccessPermissionKey,
  InventoryCategoryStatus,
  PurchaseOrderStatus,
  SerializedAssetStatus,
  SupplierProfileStatus,
  WriteOffReason,
  WriteOffStatus,
  StockMovementOrigin,
  type PurchaseRequestLineAwardInput as ContractAwardInput,
} from '@iwana/shared';
import { mapContractAwardsToApiDto } from './purchase-award-submit';
import { Lock, Package, Tags } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { usePermissions } from '@/components/access-control/permissions-context';
import {
  ApiError,
  type AddSupplierQuoteDto,
  type CancelPurchaseOrderDto,
  type ClosePurchaseOrderDto,
  type CancelPurchaseRequestDto,
  type UpdatePurchaseRequestDto,
  type UpdateSupplierQuoteDto,
  type CreateInventoryItemDto,
  type CreateInventoryCategoryDto,
  type CreatePurchaseOrderDto,
  type CreatePurchaseRequestDto,
  type CreateSupplierDto,
  type CreateCounterPurchaseDto,
  type GoodsReceiptResultRecord,
  type InventoryDashboardSummary,
  type InventoryCatalogOptionRecord,
  type InventoryCategoryRecord,
  type InventoryItemRecord,
  type InventoryListMeta,
  type InternalUser,
  inventoryApi,
  commercialApi,
  type StockIssueRecord,
  type StockIssueDetailRecord,
  type CreateStockIssueDto,
  type UpdateStockIssueDto,
  type DispatchStockIssueDto,
  type StockCountDetailRecord,
  type CreateStockCountDto,
  type UpdateStockCountDto,
  type CreateStockLocationDto,
  type ListInventoryItemsParams,
  purchasingApi,
  type PurchaseOrderLineRecord,
  type PurchaseOrderRecord,
  type PurchaseRequestRecord,
  type ReceivePurchaseOrderDto,
  type RejectPurchaseRequestDto,
  type SerializedAssetDetailRecord,
  type SerializedAssetRecord,
  type StockBalanceRecord,
  type StockLocationRecord,
  type StockMovementResultRecord,
  type InventoryWriteOffRecord,
  type SupplierProfileRecord,
  type UpdateStockLocationDto,
  type UpdateInventoryItemDto,
  type UpdateInventoryCategoryDto,
  type UpdateSupplierDto,
} from '@/lib/api-client';
import { triggerBlobDownload } from '@/lib/blob-download';
import { EMPTY_LIST_META } from '@/lib/list-meta';
import { mergeUrlSearchParams, withSearchParams } from '@/lib/merge-url-search-params';
import { buildUserLabelMap, loadTenantUsers } from '@/lib/portal-user-options';
import { InventoryDashboard } from './InventoryDashboard';
import { InventoryCreateProductDialog } from './InventoryCreateProductDialog';
import { InventoryCatalogDrawer } from './InventoryCatalogDrawer';
import { InventoryCategoryDrawer } from './InventoryCategoryDrawer';
import { InventoryCatalogCategoriesPanel } from './InventoryCatalogCategoriesPanel';
import { InventoryCatalogProductsPanel } from './InventoryCatalogProductsPanel';
import { PurchaseWorkspace } from './PurchaseWorkspace';
import type { PurchaseComposerInitialValues } from './PurchaseRequestComposer';
import { SuppliersPanel } from './SuppliersPanel';
import { SupplierFormDrawer } from './SupplierFormDrawer';
import { SerializedAssetDetailDrawer } from './SerializedAssetDetailDrawer';
import {
  AssetReviewDialog,
  getAssetReviewAction,
  type AssetReviewTarget,
} from './AssetReviewDialog';
import { useLatestRequest } from './use-latest-request';
import { useSerializedAssetDetail } from './use-serialized-asset-detail';
import { AssetsWorkspace, type AssetsSubview } from './AssetsWorkspace';
import { StockLocationFormDialog } from './StockLocationFormDialog';
import {
  EMPTY_LOCATION_LIST_FILTERS,
  locationListFiltersToParams,
  type LocationListFilters,
} from './location-list-filters';
import { StockLocationsPanel } from './StockLocationsPanel';
import { StockWorkspace } from './StockWorkspace';
import { STOCK_CUSTODY_LOCATION, STOCK_NAMESPACE } from './stock-existences';
import { LowStockList } from './LowStockList';

import { StockIssuesWorkspace } from './StockIssuesWorkspace';
import { StockCountsWorkspace } from './StockCountsWorkspace';
import { MobileUnitsWorkspace } from './mobile-units/MobileUnitsWorkspace';
import { MOBILE_UNITS_MANAGE } from './mobile-units/mobile-unit-utils';
import { findOnlyMainWarehouse, StockTransfer } from './StockTransfer';
import { MovementsWorkspace, type ReturnFormState, type SaleFormState } from './MovementsWorkspace';
import { WriteOffsPanel, type WriteOffRequestFormState } from './WriteOffsPanel';
import {
  buildTakenCodePrefixSet,
  isValidCategoryCodePrefix,
  resolveCategoryCreateValues,
  sanitizeAlnumUpper,
  suggestCategoryCodePrefix,
  suggestNextCategorySortOrder,
} from './inventory-category-code';
import { formatInventoryDate, getSerializedAssetStatusLabel } from './inventory-labels';
import { createMovementAttempt } from './movement-attempt';
import { serialValues, useSerialControl } from './use-serial-control';
import { type CatalogFilters, EMPTY_CATALOG_FILTERS } from './catalog-filters';
import {
  resolveInventoryTab,
  shouldOpenLocationCreateFromUrl,
  type InventoryTab,
} from './inventory-tab-params';
import {
  fetchSupplierSummary,
  restrictedSupplierName,
  restrictedPurchaseMessage,
  RESTRICTED_SUPPLIER_NAME,
} from './purchase-supplier-labels';
import {
  INVENTORY_FEDERATED_EYEBROW,
  INVENTORY_FEDERATED_NAV_GROUPS,
  INVENTORY_NAV_GROUPS,
  filterInventoryNavGroups,
  isFederatedInventoryTab,
} from './inventory-nav';
import {
  EMPTY_INVENTORY_LIST_META,
  loadListView,
  INVENTORY_LIST_PAGE_SIZE,
  INVENTORY_SOFT_CAP_PAGE_SIZE,
  drainInventoryBalances,
  drainInventoryLocations,
  inventoryHasMore,
  mergeById,
} from './inventory-list-pagination';
import { PICKER_SOFT_CAP } from '@/lib/picker-soft-cap';
import { privacyErrorMessage } from '@/lib/privacy-error-message';
import { trackEvent } from '@/lib/analytics';
import { parseTypedNumber } from './decimal-cents';

/** Estados de «Activos a vigilar», en el formato de lista de `GET /inventory/assets`. */
const MONITORED_ASSET_STATUSES = [
  SerializedAssetStatus.IN_REPAIR,
  SerializedAssetStatus.IN_TESTING,
  SerializedAssetStatus.LOST,
].join(',');

export type { InventoryTab };

/**
 * Etiquetas accesibles de los tabpanels exteriores (a11y): fuente única
 * INVENTORY_NAV_GROUPS, sin duplicar literales. Los TabsTrigger exteriores se
 * retiraron (navegación por subnav) y la primitiva TabsContent genera un
 * `aria-labelledby` colgando; se sustituye por `aria-label` derivado.
 * Cubre `catalog, purchasing, suppliers, stock, locations, issues, counts,
 * assets, movements, writeoffs` (`overview` no renderiza TabsContent).
 */
const INVENTORY_TAB_PANEL_LABELS: Record<string, string> = Object.fromEntries(
  INVENTORY_NAV_GROUPS.flatMap((group) => group.items.map((item) => [item.id, item.label])),
);

type CatalogSubView = 'products' | 'categories';

function mapValidationDetails(details: unknown): string | null {
  if (!details || typeof details !== 'object') {
    return null;
  }

  const fieldErrors = (details as { fieldErrors?: Record<string, string[] | undefined> })
    .fieldErrors;
  if (!fieldErrors || typeof fieldErrors !== 'object') {
    return null;
  }

  const messages = Object.values(fieldErrors)
    .flatMap((entries) => entries ?? [])
    .map((message) => message.trim())
    .filter((message) => message.length > 0);

  if (messages.length === 0) {
    return null;
  }

  return messages.slice(0, 3).join(' ');
}

// El único 404 que la persona puede corregir en el formulario.
// atajo: se reconoce por el texto de la API; pasar a un `code` cuando lo envíe.
const SERIAL_NOT_FOUND_MESSAGE =
  'No encontramos un equipo con ese serial. Revisa cómo está escrito.';

function mapInventoryError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Tu sesión expiró. Inicia sesión de nuevo para continuar.';
    // En un 403 la API explica por qué: falta un permiso o se es parte del hecho (ADR-123).
    if (error.status === 404 && error.message !== SERIAL_NOT_FOUND_MESSAGE) {
      return 'El recurso solicitado ya no está disponible.';
    }
    if (error.code === 'VALIDATION_ERROR') {
      const detailMessage = mapValidationDetails(error.details);
      if (detailMessage) {
        return detailMessage;
      }
    }
    return error.message;
  }

  return 'No fue posible completar la operación. Intenta nuevamente.';
}

/**
 * El error proviene de una sesión expirada: solo el drawer de proveedores usa
 * esta distinción para ofrecer re-autenticación en sitio; los demás
 * consumidores de `mapInventoryError` quedan como están y el resto de la app
 * se cubre con el modal global por evento.
 */
function isSessionError(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.code === 'SESSION_EXPIRED');
}

/** Parámetros que pertenecen a una sección y no deben acompañar a la siguiente. */
const SECTION_PARAMS = [
  'custody',
  'serializedAssetId',
  'action',
  'commercialRef',
  'abrir',
  'unit',
  'units.page',
  'units.size',
  'units.search',
  'deliverTo',
];

function buildSectionQuery(
  current: URLSearchParams,
  tab: InventoryTab,
  sectionParams: Record<string, string>,
): string {
  const next = new URLSearchParams(current.toString());
  for (const key of Array.from(next.keys())) {
    if (
      SECTION_PARAMS.includes(key) ||
      key.startsWith(`${STOCK_NAMESPACE}.`) ||
      key.startsWith('kardex.')
    ) {
      next.delete(key);
    }
  }
  if (tab === 'overview') {
    next.delete('tab');
  } else {
    next.set('tab', tab);
  }
  for (const [key, value] of Object.entries(sectionParams)) {
    next.set(key, value);
  }
  return next.toString();
}

interface InventoryClientProps {
  initialTab?: string;
  federatedMode?: boolean;
}

export function InventoryClient({ initialTab, federatedMode = false }: InventoryClientProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const kardexAssetIdFromUrl = useMemo(
    () => searchParams.get('serializedAssetId')?.trim() ?? '',
    [searchParams],
  );
  const { user } = useAuth();
  const {
    status: permissionsStatus,
    effectivePermissions,
    hasPermission,
    hasAnyPermission,
  } = usePermissions();
  // ADR-120 D-1: ajustar, cerrar conteos y aprobar bajas dependen de `inventory.stock.adjust`.
  const canAdjustStock = hasPermission(AccessPermissionKey.INVENTORY_STOCK_ADJUST);
  const canManageStock = hasPermission(AccessPermissionKey.INVENTORY_STOCK_MANAGE);
  const canManagePurchasing = hasPermission(AccessPermissionKey.INVENTORY_PURCHASING_MANAGE);
  const canManageUnits = hasPermission(MOBILE_UNITS_MANAGE);
  // Contrato: no reutilizar canAdjustStock para bajas — flag de aprobación independiente.
  // Hasta que haya una clave de aprobación propia (backlog ola 3), usa la misma que el API.
  const canApproveWriteOff = hasPermission(AccessPermissionKey.INVENTORY_STOCK_ADJUST);
  const [activeTab, setActiveTab] = useState<InventoryTab>(() => {
    const resolved = resolveInventoryTab(initialTab);
    if (federatedMode && !isFederatedInventoryTab(resolved)) {
      return 'catalog';
    }
    return resolved;
  });
  const [summary, setSummary] = useState<InventoryDashboardSummary | null>(null);
  const [summaryFailed, setSummaryFailed] = useState(false);
  const [items, setItems] = useState<InventoryItemRecord[]>([]);
  const [locations, setLocations] = useState<StockLocationRecord[]>([]);
  const [issues, setIssues] = useState<StockIssueRecord[]>([]);
  const [tenantUsers, setTenantUsers] = useState<InternalUser[]>([]);
  const [usersLoadError, setUsersLoadError] = useState<string | null>(null);
  const [assets, setAssets] = useState<SerializedAssetRecord[]>([]);
  // Total del servidor; `null` = no se pudo consultar.
  const [monitoredAssets, setMonitoredAssets] = useState<{
    data: SerializedAssetRecord[];
    total: number;
  } | null>(null);
  const [balances, setBalances] = useState<StockBalanceRecord[]>([]);
  const [requests, setRequests] = useState<PurchaseRequestRecord[]>([]);
  const [itemsMeta, setItemsMeta] = useState<InventoryListMeta>(EMPTY_INVENTORY_LIST_META);
  const [balancesMeta, setBalancesMeta] = useState<InventoryListMeta>(EMPTY_INVENTORY_LIST_META);
  const [locationsMeta, setLocationsMeta] = useState<InventoryListMeta>(EMPTY_INVENTORY_LIST_META);
  const [issuesMeta, setIssuesMeta] = useState<InventoryListMeta>(EMPTY_INVENTORY_LIST_META);
  const [requestsMeta, setRequestsMeta] = useState<InventoryListMeta>(EMPTY_INVENTORY_LIST_META);
  const [catalogMeta, setCatalogMeta] = useState<InventoryListMeta>(EMPTY_INVENTORY_LIST_META);
  const [isLoadingMoreCatalog, setIsLoadingMoreCatalog] = useState(false);
  const [isLoadingMoreLocations, setIsLoadingMoreLocations] = useState(false);
  const [isLoadingMoreBalances, setIsLoadingMoreBalances] = useState(false);
  const [isLoadingMoreIssues, setIsLoadingMoreIssues] = useState(false);
  const [isLoadingMoreRequests, setIsLoadingMoreRequests] = useState(false);
  const [isLoadingTabLists, setIsLoadingTabLists] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [locationDialogOpen, setLocationDialogOpen] = useState(false);
  const [locationEditItem, setLocationEditItem] = useState<StockLocationRecord | null>(null);
  const [locationSubmitError, setLocationSubmitError] = useState<string | null>(null);
  const [isSubmittingLocation, setIsSubmittingLocation] = useState(false);

  const assetDetail = useSerializedAssetDetail(mapInventoryError);
  // Enlace de la búsqueda global (ADR-119, DEC-2): `?abrir={id}` abre la ficha del equipo y se quita de la URL.
  const assetToOpen = searchParams.get('abrir')?.trim() ?? '';
  const openAsset = assetDetail.open;
  useEffect(() => {
    if (!assetToOpen) {
      return;
    }

    const rest = new URLSearchParams(searchParams.toString());
    rest.delete('abrir');
    const restQuery = rest.toString();
    router.replace(restQuery ? `${pathname}?${restQuery}` : pathname, { scroll: false });
    void openAsset(assetToOpen);
  }, [assetToOpen, openAsset, pathname, router, searchParams]);
  const [assetsSubview, setAssetsSubview] = useState<AssetsSubview>('list');
  const [createRequestError, setCreateRequestError] = useState<string | null>(null);
  const [pendingComposerPrefill, setPendingComposerPrefill] =
    useState<PurchaseComposerInitialValues | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [approveError, setApproveError] = useState<string | null>(null);
  const [awardsError, setAwardsError] = useState<string | null>(null);
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [updateRequestError, setUpdateRequestError] = useState<string | null>(null);
  const [approveOrderError, setApproveOrderError] = useState<string | null>(null);
  const [cancelOrderError, setCancelOrderError] = useState<string | null>(null);
  const [closeOrderError, setCloseOrderError] = useState<string | null>(null);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [latestQuoteAmount, setLatestQuoteAmount] = useState<string | null>(null);
  const [latestOrder, setLatestOrder] = useState<PurchaseOrderRecord | null>(null);
  const [latestOrderLines, setLatestOrderLines] = useState<PurchaseOrderLineRecord[]>([]);
  const [orderLoadError, setOrderLoadError] = useState<string | null>(null);
  const [latestReceipt, setLatestReceipt] = useState<GoodsReceiptResultRecord | null>(null);
  const [latestCounterPurchase, setLatestCounterPurchase] =
    useState<StockMovementResultRecord | null>(null);
  const [counterPurchaseError, setCounterPurchaseError] = useState<string | null>(null);
  const [movementNotice, setMovementNotice] = useState<string | null>(null);
  const [isSubmittingRequest, setIsSubmittingRequest] = useState(false);
  const [isSubmittingQuote, setIsSubmittingQuote] = useState(false);
  const [isSubmittingApprove, setIsSubmittingApprove] = useState(false);
  const [isSubmittingAwards, setIsSubmittingAwards] = useState(false);
  const [isSubmittingReject, setIsSubmittingReject] = useState(false);
  const [isSubmittingCancel, setIsSubmittingCancel] = useState(false);
  const [isSubmittingUpdateRequest, setIsSubmittingUpdateRequest] = useState(false);
  const [isSubmittingApproveOrder, setIsSubmittingApproveOrder] = useState(false);
  const [isSubmittingCancelOrder, setIsSubmittingCancelOrder] = useState(false);
  const [isSubmittingCloseOrder, setIsSubmittingCloseOrder] = useState(false);
  const [isSubmittingOrder, setIsSubmittingOrder] = useState(false);
  const [isSubmittingReceipt, setIsSubmittingReceipt] = useState(false);
  const [isSubmittingCounterPurchase, setIsSubmittingCounterPurchase] = useState(false);
  const [isSubmittingMovement, setIsSubmittingMovement] = useState(false);
  const [isSubmittingWriteOff, setIsSubmittingWriteOff] = useState(false);
  const [saleForm, setSaleForm] = useState<SaleFormState>({
    itemId: '',
    locationId: '',
    quantity: '1',
    commercialRefId: '',
    serialNumber: '',
    notes: '',
  });
  const [returnForm, setReturnForm] = useState<ReturnFormState>({
    itemId: '',
    sourceLocationId: '',
    destinationLocationId: '',
    quantity: '1',
    serialNumber: '',
    targetStatus: SerializedAssetStatus.IN_TRANSIT,
    notes: '',
  });
  const [writeOffForm, setWriteOffForm] = useState<WriteOffRequestFormState>({
    itemId: '',
    serializedAssetId: '',
    locationId: '',
    quantity: '1',
    reason: WriteOffReason.DAMAGED,
    notes: '',
  });
  const [movementError, setMovementError] = useState<{
    form: 'sale' | 'return';
    message: string;
  } | null>(null);
  const saleSerialControl = useSerialControl(saleForm.itemId);
  const returnSerialControl = useSerialControl(returnForm.itemId);
  const writeOffSerialControl = useSerialControl(writeOffForm.itemId);
  const [saleAttempt] = useState(createMovementAttempt);
  const [returnAttempt] = useState(createMovementAttempt);
  const [writeOffAttempt] = useState(createMovementAttempt);
  const [writeOffError, setWriteOffError] = useState<string | null>(null);
  const [writeOffSuccess, setWriteOffSuccess] = useState<string | null>(null);
  const [pendingWriteOffs, setPendingWriteOffs] = useState<InventoryWriteOffRecord[]>([]);
  const [pendingWriteOffsMeta, setPendingWriteOffsMeta] =
    useState<InventoryListMeta>(EMPTY_INVENTORY_LIST_META);
  const [writeOffHistoryRevision, setWriteOffHistoryRevision] = useState(0);
  const [purchaseListRevision, setPurchaseListRevision] = useState(0);
  const [issuesListRevision, setIssuesListRevision] = useState(0);
  const [countsListRevision, setCountsListRevision] = useState(0);
  const [suppliersListRevision, setSuppliersListRevision] = useState(0);
  const [assetsListRevision, setAssetsListRevision] = useState(0);
  const [reviewTarget, setReviewTarget] = useState<AssetReviewTarget | null>(null);
  const { toast } = useToast();
  const [locationListFilters, setLocationListFilters] = useState<LocationListFilters>(
    EMPTY_LOCATION_LIST_FILTERS,
  );
  // Sube tras cada recarga: la tabla, el desglose, la custodia y el resumen vuelven a leer.
  const [stockRevision, setStockRevision] = useState(0);
  const [isLoadingPendingWriteOffs, setIsLoadingPendingWriteOffs] = useState(false);
  const [pendingWriteOffsError, setPendingWriteOffsError] = useState<string | null>(null);
  const [writeOffActionError, setWriteOffActionError] = useState<string | null>(null);
  const [processingWriteOffId, setProcessingWriteOffId] = useState<string | null>(null);
  const [catalogOptions, setCatalogOptions] = useState<InventoryCatalogOptionRecord[]>([]);
  const [catalogOptionsError, setCatalogOptionsError] = useState<string | null>(null);
  const [catalogItems, setCatalogItems] = useState<InventoryItemRecord[]>([]);
  const [catalogFilters, setCatalogFilters] = useState<CatalogFilters>(EMPTY_CATALOG_FILTERS);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [isRefreshingCatalog, setIsRefreshingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [createProductOpen, setCreateProductOpen] = useState(false);
  const [catalogDrawerOpen, setCatalogDrawerOpen] = useState(false);
  const [catalogEditItem, setCatalogEditItem] = useState<InventoryItemRecord | null>(null);
  const [catalogSubmitError, setCatalogSubmitError] = useState<string | null>(null);
  const [catalogFeedback, setCatalogFeedback] = useState<string | null>(null);
  const [isSubmittingCatalogItem, setIsSubmittingCatalogItem] = useState(false);
  const [deletingCatalogItemId, setDeletingCatalogItemId] = useState<string | null>(null);
  const [deleteConfirmItem, setDeleteConfirmItem] = useState<InventoryItemRecord | null>(null);
  const [deleteConfirmError, setDeleteConfirmError] = useState<string | null>(null);
  const [createCategoryInlineOpen, setCreateCategoryInlineOpen] = useState(false);
  const [createCategoryInlineName, setCreateCategoryInlineName] = useState('');
  const [createCategoryInlineCodePrefix, setCreateCategoryInlineCodePrefix] = useState('');
  const [createCategoryInlineDescription, setCreateCategoryInlineDescription] = useState('');
  const [createCategoryInlinePrefixTouched, setCreateCategoryInlinePrefixTouched] = useState(false);
  const [createCategoryInlineError, setCreateCategoryInlineError] = useState<string | null>(null);
  const [createCategoryInlineApiError, setCreateCategoryInlineApiError] = useState<string | null>(
    null,
  );
  const [createCategorySelectionOverride, setCreateCategorySelectionOverride] = useState<
    string | null
  >(null);
  const [createCategorySuggestedSortOrder, setCreateCategorySuggestedSortOrder] = useState<
    number | null
  >(null);
  const [isSubmittingInlineCategory, setIsSubmittingInlineCategory] = useState(false);
  const [catalogSubView, setCatalogSubView] = useState<CatalogSubView>('categories');
  const [categories, setCategories] = useState<InventoryCategoryRecord[]>([]);
  const [categoriesMeta, setCategoriesMeta] =
    useState<InventoryListMeta>(EMPTY_INVENTORY_LIST_META);
  const [categoriesSearch, setCategoriesSearch] = useState('');
  const [isLoadingCategories, setIsLoadingCategories] = useState(false);
  const [isRefreshingCategories, setIsRefreshingCategories] = useState(false);
  const [isLoadingMoreCategories, setIsLoadingMoreCategories] = useState(false);
  const [categoriesError, setCategoriesError] = useState<string | null>(null);
  const [categoryDrawerOpen, setCategoryDrawerOpen] = useState(false);
  const [categoryEditItem, setCategoryEditItem] = useState<InventoryCategoryRecord | null>(null);
  const [categorySubmitError, setCategorySubmitError] = useState<string | null>(null);
  const [isSubmittingCategory, setIsSubmittingCategory] = useState(false);
  const [supplierDrawerOpen, setSupplierDrawerOpen] = useState(false);
  const [supplierEditItem, setSupplierEditItem] = useState<SupplierProfileRecord | null>(null);
  const [supplierSubmitError, setSupplierSubmitError] = useState<string | null>(null);
  // El fallo del guardado fue por sesión expirada: activa los CTA de
  // recuperación en sitio de SupplierFormDrawer (re-autenticación sin recarga).
  const [supplierSessionExpired, setSupplierSessionExpired] = useState(false);
  const [isSubmittingSupplier, setIsSubmittingSupplier] = useState(false);
  const [supplierLabels, setSupplierLabels] = useState<Record<string, string>>({});
  const [isCatalogSearching, setIsCatalogSearching] = useState(false);
  const [commercialProductOptions, setCommercialProductOptions] = useState<
    Array<{ id: string; name: string }>
  >([]);
  // F1 drawer de catálogo: opciones del selector de proveedor preferido.
  // Solo se cargan con INVENTORY_PURCHASING_READ efectivo (nunca sin permiso: sin 403).
  const [supplierOptions, setSupplierOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [isLoadingSupplierOptions, setIsLoadingSupplierOptions] = useState(false);
  const [supplierOptionsError, setSupplierOptionsError] = useState<string | null>(null);

  const activeCategoryOptions = useMemo(
    () =>
      categories.map((category) => ({
        value: category.id,
        label: category.name,
      })),
    [categories],
  );

  const takenCategoryCodePrefixes = useMemo(
    () => buildTakenCodePrefixSet(categories),
    [categories],
  );

  const itemMap = useMemo(() => new Map((items ?? []).map((item) => [item.id, item])), [items]);
  const locationMap = useMemo(
    () => new Map((locations ?? []).map((location) => [location.id, location])),
    [locations],
  );
  const userLabelById = useMemo(() => buildUserLabelMap(tenantUsers), [tenantUsers]);
  // Un orden por dato, no por cargador: Resumen, Existencias y Bodegas escriben los mismos.
  const itemsRequest = useLatestRequest();
  const locationsRequest = useLatestRequest();
  const balancesRequest = useLatestRequest();
  const categoriesRequest = useLatestRequest();
  const catalogRequest = useLatestRequest();
  const catalogOptionsRequest = useLatestRequest();
  const itemDetailRequest = useLatestRequest();
  const categoryDetailRequest = useLatestRequest();
  const supplierDetailRequest = useLatestRequest();
  const orderDetailRequest = useLatestRequest();

  const loadBootstrap = useCallback(
    async (silent = false) => {
      const itemsLoad = itemsRequest.begin();
      if (!silent) {
        setIsLoading(true);
      }

      setError(null);

      try {
        const [dashboardResponse, usersResult, previewItems, previewAssets, watchedAssets] =
          await Promise.all([
            inventoryApi.dashboard(),
            loadTenantUsers()
              .then((users) => ({ users, error: null as string | null }))
              .catch(() => ({
                users: [] as InternalUser[],
                error: 'No fue posible cargar la lista de usuarios.',
              })),
            inventoryApi.listItems({ limit: 6 }),
            inventoryApi.listAssets({ limit: INVENTORY_LIST_PAGE_SIZE }),
            inventoryApi
              .listAssets({ status: MONITORED_ASSET_STATUSES, page: 1, limit: 6 })
              .catch(() => null),
          ]);

        setSummary(dashboardResponse);
        setSummaryFailed(false);
        if (itemsLoad.isCurrent()) {
          setItems(previewItems.data);
          setItemsMeta(
            previewItems.meta ?? {
              ...EMPTY_LIST_META,
              nextCursor: null,
              total: previewItems.data.length,
            },
          );
        }
        setAssets(previewAssets.data);
        setMonitoredAssets(
          watchedAssets ? { data: watchedAssets.data, total: watchedAssets.meta.total } : null,
        );
        setTenantUsers(usersResult.users);
        setUsersLoadError(usersResult.error);
      } catch (loadError) {
        setError(mapInventoryError(loadError));
        setSummaryFailed(true);
      } finally {
        itemsLoad.end();
        setIsLoading(false);
      }
    },
    [itemsRequest],
  );

  /** Existencias pide todas las ubicaciones: el filtro y el traslado las necesitan completas. */
  const loadStockLocations = useCallback(async () => {
    const load = locationsRequest.begin();
    try {
      const collected = await drainInventoryLocations((params) =>
        inventoryApi.listLocations(params),
      );
      if (!load.isCurrent()) return;
      setLocations(collected);
      setLocationsMeta({ ...EMPTY_INVENTORY_LIST_META, total: collected.length });
    } catch (loadError) {
      if (load.isCurrent()) setError(mapInventoryError(loadError));
    } finally {
      if (load.end()) setIsLoadingMoreLocations(false);
    }
  }, [locationsRequest]);

  const loadMoreBalances = useCallback(async () => {
    if (!balancesMeta.nextCursor || isLoadingMoreBalances) {
      return;
    }
    setIsLoadingMoreBalances(true);
    try {
      const drain = await drainInventoryBalances((params) => inventoryApi.listBalances(params), {
        initialCursor: balancesMeta.nextCursor,
      });
      setBalances((prev) => mergeById(prev, drain.data));
      setBalancesMeta(drain.meta);
    } catch (loadError) {
      setError(mapInventoryError(loadError));
    } finally {
      setIsLoadingMoreBalances(false);
    }
  }, [balancesMeta.nextCursor, isLoadingMoreBalances]);

  const loadLocationsTab = useCallback(
    async (append = false, cursor?: string | null) => {
      if (append) {
        if (!cursor || locationsRequest.isPending()) return;
        setIsLoadingMoreLocations(true);
      }

      const locationsLoad = locationsRequest.begin();
      const balancesLoad = append ? null : balancesRequest.begin();
      let currentLoad = locationsLoad;

      try {
        const locationsResponse = await inventoryApi.listLocations({
          limit: INVENTORY_LIST_PAGE_SIZE,
          ...locationListFiltersToParams(locationListFilters),
          ...(append && cursor ? { cursor } : {}),
        });

        if (locationsLoad.end()) {
          setLocations((prev) =>
            append ? mergeById(prev, locationsResponse.data) : locationsResponse.data,
          );
          setLocationsMeta(locationsResponse.meta);
        }

        if (balancesLoad?.isCurrent()) {
          currentLoad = balancesLoad;
          const balancesDrain = await drainInventoryBalances((params) =>
            inventoryApi.listBalances(params),
          );
          if (!balancesLoad.isCurrent()) return;
          setBalances(balancesDrain.data);
          setBalancesMeta(balancesDrain.meta);
        }
      } catch (loadError) {
        if (currentLoad.isCurrent()) setError(mapInventoryError(loadError));
      } finally {
        if (locationsLoad.end()) setIsLoadingMoreLocations(false);
        balancesLoad?.end();
      }
    },
    [balancesRequest, locationListFilters, locationsRequest],
  );

  const loadIssuesList = useCallback(
    async (append = false) => {
      if (append) {
        if (!issuesMeta.nextCursor || isLoadingMoreIssues) return;
        setIsLoadingMoreIssues(true);
      }

      try {
        const issuesResponse = await inventoryApi.listIssues({
          limit: INVENTORY_LIST_PAGE_SIZE,
          ...(append && issuesMeta.nextCursor ? { cursor: issuesMeta.nextCursor } : {}),
        });

        setIssues((prev) => (append ? mergeById(prev, issuesResponse.data) : issuesResponse.data));
        setIssuesMeta(issuesResponse.meta);
      } catch (loadError) {
        setError(mapInventoryError(loadError));
      } finally {
        setIsLoadingMoreIssues(false);
      }
    },
    [isLoadingMoreIssues, issuesMeta.nextCursor],
  );

  const loadRequestsList = useCallback(
    async (append = false) => {
      if (append) {
        if (!requestsMeta.nextCursor || isLoadingMoreRequests) return;
        setIsLoadingMoreRequests(true);
      }

      try {
        const requestsResponse = await purchasingApi.listRequests({
          limit: INVENTORY_LIST_PAGE_SIZE,
          ...(append && requestsMeta.nextCursor ? { cursor: requestsMeta.nextCursor } : {}),
        });
        setRequests((prev) =>
          append ? mergeById(prev, requestsResponse.data) : requestsResponse.data,
        );
        setRequestsMeta(requestsResponse.meta);
      } catch (loadError) {
        setError(mapInventoryError(loadError));
      } finally {
        setIsLoadingMoreRequests(false);
      }
    },
    [isLoadingMoreRequests, requestsMeta.nextCursor],
  );

  const loadTabData = useCallback(
    async (tab: InventoryTab) => {
      setIsLoadingTabLists(true);
      try {
        switch (tab) {
          case 'stock':
            await loadStockLocations();
            break;
          case 'locations':
            await loadLocationsTab(false);
            break;
          case 'assets':
            // Listado self-fetch en AssetsWorkspace (Ola 6 pager).
            break;
          case 'issues':
            // Listado self-fetch en StockIssuesWorkspace (Ola 6 pager).
            break;
          case 'counts':
            // Listado self-fetch en StockCountsWorkspace (Ola 6 pager).
            break;
          case 'purchasing':
            // Listado self-fetch en PurchaseWorkspace (Ola 6 pager).
            break;
          case 'suppliers':
            // Listado self-fetch en SuppliersPanel (Ola 6 pager).
            break;
          case 'writeoffs':
            // Pickers E-4: sin prefetch soft-cap de entidades.
            break;
          default:
            break;
        }
      } finally {
        setIsLoadingTabLists(false);
      }
    },
    [loadLocationsTab, loadStockLocations],
  );

  /** Unidad móvil desde la que se está recibiendo de vuelta. */
  const [receiveFrom, setReceiveFrom] = useState<string | null>(null);
  const receiveOpenerRef = useRef<HTMLElement | null>(null);
  const openReceive = async (unitId: string) => {
    receiveOpenerRef.current = document.activeElement as HTMLElement | null;
    // El traslado necesita todas las ubicaciones antes de abrirse.
    await loadStockLocations();
    setReceiveFrom(unitId);
  };
  const closeReceive = () => {
    setReceiveFrom(null);
    window.requestAnimationFrame(() => receiveOpenerRef.current?.focus());
  };

  // Destino del foco al cerrar una capa cuya fila de origen ya se volvió a pintar (§3.16, req. 4).
  const catalogTitleRef = useRef<HTMLHeadingElement | null>(null);
  const suppliersTitleRef = useRef<HTMLHeadingElement | null>(null);
  const stockTitleRef = useRef<HTMLHeadingElement | null>(null);

  // La pestaña o los filtros pueden cambiar mientras termina la operación que recarga.
  const reloadTabRef = useRef(() => loadTabData(activeTab));
  reloadTabRef.current = () => loadTabData(activeTab);

  const loadData = useCallback(
    async (silent = false) => {
      await loadBootstrap(silent);
      setStockRevision((current) => current + 1);
      await reloadTabRef.current();
    },
    [loadBootstrap],
  );

  // Páginas de pendientes ya pedidas: al aprobar o actualizar se vuelven a leer las mismas.
  const pendingWriteOffsPageRef = useRef(1);
  const loadPendingWriteOffs = useCallback(async () => {
    setIsLoadingPendingWriteOffs(true);
    setPendingWriteOffsError(null);
    try {
      const response = await loadListView(
        (page) =>
          inventoryApi.writeOffs.list({
            status: WriteOffStatus.PENDING_APPROVAL,
            page,
            limit: INVENTORY_SOFT_CAP_PAGE_SIZE,
          }),
        pendingWriteOffsPageRef.current,
        INVENTORY_SOFT_CAP_PAGE_SIZE,
      );
      setPendingWriteOffs(response.data);
      setPendingWriteOffsMeta(response.meta);
    } catch (loadError) {
      setPendingWriteOffsError(mapInventoryError(loadError));
      setPendingWriteOffs([]);
      setPendingWriteOffsMeta(EMPTY_INVENTORY_LIST_META);
    } finally {
      setIsLoadingPendingWriteOffs(false);
    }
  }, []);

  const bumpWriteOffHistory = useCallback(() => {
    setWriteOffHistoryRevision((current) => current + 1);
  }, []);

  const loadWriteOffs = useCallback(async () => {
    await loadPendingWriteOffs();
    bumpWriteOffHistory();
  }, [bumpWriteOffHistory, loadPendingWriteOffs]);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    void loadTabData(activeTab);
  }, [activeTab, loadTabData]);

  useEffect(() => {
    if (activeTab !== 'writeoffs') {
      return;
    }

    void loadPendingWriteOffs();
  }, [activeTab, loadPendingWriteOffs]);

  // Al volver con Atrás a una URL sin pestaña hay que volver a la de partida.
  const hadTabParamRef = useRef(false);
  useEffect(() => {
    const tabFromUrl = searchParams.get('tab');

    if (!tabFromUrl) {
      if (!initialTab || hadTabParamRef.current) {
        const fallback: InventoryTab = federatedMode ? 'catalog' : 'overview';
        setActiveTab((current) => (current === fallback ? current : fallback));
      }
      return;
    }

    hadTabParamRef.current = true;
    const nextTab = resolveInventoryTab(tabFromUrl);
    if (federatedMode && !isFederatedInventoryTab(nextTab)) {
      const params = new URLSearchParams(searchParams.toString());
      params.set('tab', nextTab);
      router.replace(`/dashboard/inventory?${params.toString()}`);
      return;
    }
    setActiveTab((current) => (current === nextTab ? current : nextTab));
  }, [federatedMode, initialTab, router, searchParams]);

  useEffect(() => {
    const commercialRefFromUrl = searchParams.get('commercialRef')?.trim();
    if (!commercialRefFromUrl) {
      return;
    }

    setActiveTab('catalog');
    setCatalogSubView('products');
    setCatalogFilters((current) =>
      current.commercialReferenceId === commercialRefFromUrl
        ? current
        : { ...current, commercialReferenceId: commercialRefFromUrl },
    );
  }, [searchParams]);

  useEffect(() => {
    if (!kardexAssetIdFromUrl) {
      return;
    }

    setActiveTab('stock');
  }, [kardexAssetIdFromUrl]);

  // Enlace antiguo «custodia móvil»: abre Existencias filtrada «Con técnicos».
  useEffect(() => {
    const tabFromUrl = searchParams.get('tab');
    if (
      searchParams.get('custody') !== 'mobile' ||
      (tabFromUrl !== 'locations' && tabFromUrl !== 'stock')
    ) {
      return;
    }

    setActiveTab('stock');
    const nextSearchParams = new URLSearchParams(searchParams.toString());
    nextSearchParams.set('tab', 'stock');
    nextSearchParams.delete('custody');
    nextSearchParams.set(`${STOCK_NAMESPACE}.location`, STOCK_CUSTODY_LOCATION);
    const nextQuery = nextSearchParams.toString();
    router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
  }, [pathname, router, searchParams]);

  const loadCommercialProductOptions = useCallback(async () => {
    try {
      const products = await commercialApi.getAdditionalProducts({
        // Residual E-4: sin lookup commercial embebido en drawer; soft-cap con aviso pendiente.
        limit: PICKER_SOFT_CAP,
        isActive: true,
      });
      setCommercialProductOptions(
        products.data.map((product) => ({ id: product.id, name: product.name })),
      );
    } catch {
      setCommercialProductOptions([]);
    }
  }, []);

  useEffect(() => {
    if (activeTab !== 'catalog' && !catalogDrawerOpen) {
      return;
    }

    void loadCommercialProductOptions();
  }, [activeTab, catalogDrawerOpen, loadCommercialProductOptions]);

  const loadSupplierOptions = useCallback(async () => {
    setIsLoadingSupplierOptions(true);
    setSupplierOptionsError(null);
    try {
      const response = await purchasingApi.listSuppliers({ limit: PICKER_SOFT_CAP });
      setSupplierOptions(
        (response.data ?? []).map((supplier) => ({
          id: supplier.partyRefId,
          name: supplier.party?.privacyRestricted
            ? restrictedSupplierName(
                supplier.partyRefId,
                supplier.party.displayName,
                supplier.supplierCode,
              )
            : supplier.party?.displayName?.trim() || 'Proveedor asignado',
        })),
      );
    } catch (loadError) {
      setSupplierOptions([]);
      setSupplierOptionsError(mapInventoryError(loadError));
    } finally {
      setIsLoadingSupplierOptions(false);
    }
  }, []);

  const openLocationCreateDialog = useCallback(() => {
    setLocationEditItem(null);
    setLocationSubmitError(null);
    setLocationDialogOpen(true);

    const nextSearchParams = new URLSearchParams(searchParams.toString());
    nextSearchParams.set('tab', 'locations');
    nextSearchParams.set('action', 'create');
    const nextQuery = nextSearchParams.toString();
    router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
  }, [pathname, router, searchParams]);

  const closeLocationDialog = useCallback(() => {
    setLocationDialogOpen(false);
    setLocationEditItem(null);
    setLocationSubmitError(null);

    const nextSearchParams = new URLSearchParams(searchParams.toString());
    nextSearchParams.delete('action');
    const tabParam = nextSearchParams.get('tab');
    if (tabParam?.includes('/')) {
      nextSearchParams.set('tab', 'locations');
    }
    const nextQuery = nextSearchParams.toString();
    router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
  }, [pathname, router, searchParams]);

  useEffect(() => {
    const tabFromUrl = searchParams.get('tab');
    const actionFromUrl = searchParams.get('action');

    if (shouldOpenLocationCreateFromUrl(tabFromUrl, actionFromUrl)) {
      setLocationEditItem(null);
      setLocationSubmitError(null);
      setLocationDialogOpen(true);
      return;
    }

    if (actionFromUrl === 'create' && resolveInventoryTab(tabFromUrl) !== 'locations') {
      setLocationDialogOpen(false);
    }
  }, [searchParams]);

  /** Cambiar de sección crea entrada en el historial; los parámetros de la anterior no viajan. */
  const handleTabChange = useCallback(
    (value: string, sectionParams: Record<string, string> = {}) => {
      const nextTab = resolveInventoryTab(value);
      if (federatedMode && !isFederatedInventoryTab(nextTab)) {
        const params = new URLSearchParams(searchParams.toString());
        params.set('tab', nextTab);
        router.replace(`/dashboard/inventory?${params.toString()}`);
        return;
      }
      setActiveTab(nextTab);
      trackEvent('inventory.tab.view', { tab: nextTab });

      const nextQuery = buildSectionQuery(searchParams, nextTab, sectionParams);
      if (nextQuery !== searchParams.toString()) {
        router.push(withSearchParams(pathname, nextQuery), { scroll: false });
      }
    },
    [federatedMode, pathname, router, searchParams],
  );

  const navigateToReplenishment = useCallback(
    () => handleTabChange('stock', { [`${STOCK_NAMESPACE}.view`]: 'replenishment' }),
    [handleTabChange],
  );

  const loadSupplierLabels = useCallback(async (supplierIds: string[]) => {
    const uniqueIds = [...new Set(supplierIds.filter(Boolean))];

    if (uniqueIds.length === 0) {
      return;
    }

    const entries = await Promise.all(
      uniqueIds.map(async (partyRefId) => {
        try {
          const summary = await fetchSupplierSummary(partyRefId);
          return [partyRefId, summary.displayName] as const;
        } catch {
          return [partyRefId, 'Proveedor asignado'] as const;
        }
      }),
    );

    setSupplierLabels((previous) => ({ ...previous, ...Object.fromEntries(entries) }));
  }, []);

  /**
   * Devuelve lo que encontró. La búsqueda vigente fija el catálogo compartido y, si falla, rechaza
   * (el buscador muestra «Reintentar»); una búsqueda que otra ya reemplazó no lo pisa ni rechaza.
   */
  const loadCatalogOptions = useCallback(
    async (search?: string): Promise<InventoryCatalogOptionRecord[]> => {
      const optionsLoad = catalogOptionsRequest.begin();
      setCatalogOptionsError(null);
      setIsCatalogSearching(Boolean(search?.trim()));

      try {
        const options = await inventoryApi.listCatalogOptions(
          search?.trim() ? { search: search.trim() } : undefined,
        );
        if (optionsLoad.isCurrent()) {
          setCatalogOptions(options);
          // El catálogo trae a un bloqueado sin código: se resuelve como en el resto de la compra.
          void loadSupplierLabels(
            options
              .filter((option) => option.preferredSupplierName === RESTRICTED_SUPPLIER_NAME)
              .map((option) => option.preferredSupplierRefId ?? ''),
          );
        }
        return options;
      } catch (loadError) {
        if (!optionsLoad.isCurrent()) return [];
        setCatalogOptionsError(mapInventoryError(loadError));
        throw loadError;
      } finally {
        if (optionsLoad.end()) setIsCatalogSearching(false);
      }
    },
    [catalogOptionsRequest, loadSupplierLabels],
  );

  const handleCatalogSearch = loadCatalogOptions;

  // El cursor llega por argumento: si fuera dependencia, cada página relanzaría el
  // efecto de filtros y la primera página pisaría lo recién agregado.
  const loadCatalogItems = useCallback(
    async (
      filters: CatalogFilters,
      options?: { silent?: boolean; append?: boolean; cursor?: string | null },
    ) => {
      const silent = options?.silent === true;
      const append = options?.append === true;
      const cursor = options?.cursor;

      if (append) {
        // Agregar depende de la lista base: no desplaza una carga en vuelo.
        if (!cursor || catalogRequest.isPending()) {
          return;
        }
        setIsLoadingMoreCatalog(true);
      } else if (silent) {
        setIsRefreshingCatalog(true);
      } else {
        setIsLoadingCatalog(true);
      }

      setCatalogError(null);
      const catalogLoad = catalogRequest.begin();

      try {
        const listParams: ListInventoryItemsParams = {
          limit: INVENTORY_LIST_PAGE_SIZE,
          ...(append && cursor ? { cursor } : {}),
        };
        const trimmedSearch = filters.search?.trim();
        if (trimmedSearch) {
          listParams.search = trimmedSearch;
        }
        if (filters.categoryId) {
          listParams.categoryId = filters.categoryId;
        }
        if (filters.itemKind) {
          listParams.itemKind = filters.itemKind;
        }
        if (filters.trackingMode) {
          listParams.trackingMode = filters.trackingMode;
        }
        if (filters.status) {
          listParams.status = filters.status;
        }
        if (filters.purchasable !== undefined) {
          listParams.purchasable = filters.purchasable;
        }
        if (filters.commercialReferenceId) {
          listParams.commercialReferenceId = filters.commercialReferenceId;
        }

        const response = await inventoryApi.listItems(listParams);
        if (!catalogLoad.isCurrent()) return;
        const page = response.data ?? [];
        setCatalogItems((prev) => (append ? mergeById(prev, page) : page));
        setCatalogMeta(
          response.meta ?? { ...EMPTY_LIST_META, nextCursor: null, total: page.length },
        );
        await loadSupplierLabels(
          page.map((item) => item.preferredSupplierRefId).filter((id): id is string => Boolean(id)),
        );
      } catch (loadError) {
        if (!catalogLoad.isCurrent()) return;
        setCatalogError(mapInventoryError(loadError));
      } finally {
        if (catalogLoad.end()) {
          setIsLoadingCatalog(false);
          setIsRefreshingCatalog(false);
          setIsLoadingMoreCatalog(false);
        }
      }
    },
    [catalogRequest, loadSupplierLabels],
  );

  const loadCategories = useCallback(
    async (options?: {
      silent?: boolean;
      append?: boolean;
      search?: string;
      cursor?: string | null;
    }) => {
      const silent = options?.silent === true;
      const append = options?.append === true;
      const cursor = options?.cursor;
      const onCategoriesPanel = activeTab === 'catalog' && catalogSubView === 'categories';
      const search = onCategoriesPanel ? (options?.search ?? categoriesSearch) : '';
      // Residual E-4: no hay GET /inventory/categories/search; soft-cap solo para Select de categoría.
      const limit = onCategoriesPanel ? INVENTORY_LIST_PAGE_SIZE : PICKER_SOFT_CAP;

      if (append) {
        if (!cursor || categoriesRequest.isPending()) {
          return;
        }
        setIsLoadingMoreCategories(true);
      } else if (silent) {
        setIsRefreshingCategories(true);
      } else {
        setIsLoadingCategories(true);
      }

      setCategoriesError(null);
      const categoriesLoad = categoriesRequest.begin();

      try {
        const response = await inventoryApi.listCategories({
          limit,
          ...(search.trim() ? { search: search.trim() } : {}),
          ...(append && cursor ? { cursor } : {}),
        });
        if (!categoriesLoad.isCurrent()) return;
        const page = response.data ?? [];
        setCategories((prev) => (append ? mergeById(prev, page) : page));
        setCategoriesMeta(
          response.meta ?? { ...EMPTY_LIST_META, nextCursor: null, total: page.length },
        );
      } catch (loadError) {
        if (!categoriesLoad.isCurrent()) return;
        setCategoriesError(mapInventoryError(loadError));
      } finally {
        if (categoriesLoad.end()) {
          setIsLoadingCategories(false);
          setIsRefreshingCategories(false);
          setIsLoadingMoreCategories(false);
        }
      }
    },
    [activeTab, catalogSubView, categoriesRequest, categoriesSearch],
  );

  useEffect(() => {
    if (activeTab !== 'catalog') {
      return;
    }

    const handle = window.setTimeout(
      () => {
        void loadCatalogItems(catalogFilters);
      },
      catalogFilters.search ? 300 : 0,
    );

    return () => window.clearTimeout(handle);
  }, [activeTab, catalogFilters, loadCatalogItems]);

  useEffect(() => {
    if (activeTab !== 'catalog' && activeTab !== 'counts') {
      return;
    }

    const onCategoriesPanel = activeTab === 'catalog' && catalogSubView === 'categories';
    const handle = window.setTimeout(
      () => {
        void loadCategories({ search: onCategoriesPanel ? categoriesSearch : '' });
      },
      onCategoriesPanel && categoriesSearch.trim() ? 300 : 0,
    );

    return () => window.clearTimeout(handle);
  }, [activeTab, catalogSubView, categoriesSearch, loadCategories]);

  // CA-GATE-06 (v1.3): el grupo Abastecimiento (Compras + Proveedores) se
  // oculta solo con permisos efectivos resueltos. En loading/degradado o
  // tripwire (set vacío) queda visible — mismo criterio del Sidebar; la
  // barrera real sigue siendo el backend (PermissionsGuard).
  const canReadPurchasing =
    federatedMode ||
    permissionsStatus !== 'ready' ||
    effectivePermissions.size === 0 ||
    hasAnyPermission([AccessPermissionKey.INVENTORY_PURCHASING_READ]);
  const navGroups = federatedMode
    ? INVENTORY_FEDERATED_NAV_GROUPS
    : filterInventoryNavGroups(canReadPurchasing);

  // Estado restringido inline (spec subnav Inventario v1.3 §2.4): deep-link a
  // una pestaña del grupo Abastecimiento sin llave efectiva. La negación de
  // canReadPurchasing implica contexto resuelto, set no vacío, rol no-ADMIN y
  // ausencia de la llave (y no-federado). No redirige: la URL se conserva.
  // Declarado antes de los efectos de precarga: lo consulta el fetch de
  // opciones de catálogo de Compras (SEC-P3-01).
  const showTabRestrictedGate =
    !canReadPurchasing && (activeTab === 'purchasing' || activeTab === 'suppliers');

  useEffect(() => {
    if (activeTab !== 'purchasing') {
      return;
    }

    // SEC-P3-01: con el estado restringido inline el workspace no se monta y
    // el fetch de opciones de catálogo se descartaría; no se dispara.
    if (showTabRestrictedGate) {
      return;
    }

    // El error ya queda en `catalogOptionsError`.
    loadCatalogOptions().catch(() => undefined);
  }, [activeTab, loadCatalogOptions, showTabRestrictedGate]);

  // F1 drawer de catálogo (spec §7): el fetch de proveedores solo se dispara
  // con permiso efectivo de compras. Sin permiso el drawer degrada con
  // explicación y el 403 nunca puede existir.
  useEffect(() => {
    if (!catalogDrawerOpen || !canReadPurchasing) {
      return;
    }

    void loadSupplierOptions();
  }, [catalogDrawerOpen, canReadPurchasing, loadSupplierOptions]);

  // Solo el prefijo escrito a mano viaja a la API: depender de `createCategoryInlineCodePrefix`
  // volvía a pedir la sugerencia cada vez que la respuesta anterior cambiaba el prefijo.
  const typedInlineCodePrefix = createCategoryInlinePrefixTouched
    ? createCategoryInlineCodePrefix.trim()
    : '';

  useEffect(() => {
    if (!createProductOpen || !createCategoryInlineOpen || !createCategoryInlineName.trim()) {
      return;
    }

    // Una sugerencia pedida con datos anteriores no pisa el formulario vigente.
    let cancelled = false;
    const timeout = window.setTimeout(() => {
      const trimmedName = createCategoryInlineName.trim();

      void inventoryApi
        .suggestCategoryPrefix({
          name: trimmedName,
          ...(typedInlineCodePrefix ? { codePrefix: typedInlineCodePrefix } : {}),
        })
        .then((suggestion) => {
          if (cancelled) return;
          setCreateCategorySuggestedSortOrder(suggestion.sortOrder);
          if (!createCategoryInlinePrefixTouched) {
            setCreateCategoryInlineCodePrefix(suggestion.codePrefix);
          }
        })
        .catch(() => {
          if (cancelled) return;
          setCreateCategorySuggestedSortOrder(suggestNextCategorySortOrder(categories));
          if (!createCategoryInlinePrefixTouched) {
            setCreateCategoryInlineCodePrefix(
              suggestCategoryCodePrefix(trimmedName, takenCategoryCodePrefixes),
            );
          }
        });
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [
    categories,
    createCategoryInlineName,
    createCategoryInlineOpen,
    createCategoryInlinePrefixTouched,
    createProductOpen,
    takenCategoryCodePrefixes,
    typedInlineCodePrefix,
  ]);

  function resetInlineCategoryState() {
    setCreateCategoryInlineOpen(false);
    setCreateCategoryInlineName('');
    setCreateCategoryInlineCodePrefix('');
    setCreateCategoryInlineDescription('');
    setCreateCategoryInlinePrefixTouched(false);
    setCreateCategoryInlineError(null);
    setCreateCategoryInlineApiError(null);
    setCreateCategorySelectionOverride(null);
    setCreateCategorySuggestedSortOrder(null);
  }

  function openCreateProductDialog() {
    setCatalogFeedback(null);
    setCatalogSubmitError(null);
    resetInlineCategoryState();
    setCreateProductOpen(true);
  }

  function openCatalogDrawer(item: InventoryItemRecord) {
    setCatalogFeedback(null);
    setCatalogSubmitError(null);
    setCatalogEditItem(item);
    setCatalogDrawerOpen(true);
  }

  async function handleCreateCatalogItem(payload: CreateInventoryItemDto) {
    setIsSubmittingCatalogItem(true);
    setCatalogSubmitError(null);
    try {
      await inventoryApi.createItem(payload);
      setCreateProductOpen(false);
      setCatalogFeedback(
        'Producto creado. Ya puedes usarlo en el catálogo y completar su configuración después.',
      );
      resetInlineCategoryState();
      await Promise.all([
        loadData(true),
        loadCatalogItems(catalogFilters, { silent: true }),
        loadCategories({ silent: true }),
      ]);
    } catch (submitError) {
      setCatalogSubmitError(mapInventoryError(submitError));
    } finally {
      setIsSubmittingCatalogItem(false);
    }
  }

  async function handleUpdateCatalogItem(id: string, payload: UpdateInventoryItemDto) {
    setIsSubmittingCatalogItem(true);
    setCatalogSubmitError(null);
    try {
      await inventoryApi.updateItem(id, payload);
      setCatalogDrawerOpen(false);
      setCatalogEditItem(null);
      await Promise.all([
        loadData(true),
        loadCatalogItems(catalogFilters, { silent: true }),
        loadCategories({ silent: true }),
      ]);
      setCatalogFeedback('Producto actualizado.');
    } catch (submitError) {
      setCatalogSubmitError(mapInventoryError(submitError));
    } finally {
      setIsSubmittingCatalogItem(false);
    }
  }

  function handleDeleteCatalogItem(item: InventoryItemRecord) {
    setDeleteConfirmError(null);
    setDeleteConfirmItem(item);
  }

  async function confirmDeleteCatalogItem() {
    if (!deleteConfirmItem) {
      return;
    }

    const item = deleteConfirmItem;
    setDeletingCatalogItemId(item.id);
    setDeleteConfirmError(null);
    try {
      await inventoryApi.deleteItem(item.id);
      if (catalogEditItem?.id === item.id) {
        setCatalogDrawerOpen(false);
        setCatalogEditItem(null);
      }
      setDeleteConfirmItem(null);
      setCatalogFeedback(`Producto "${item.name}" eliminado.`);
      await Promise.all([
        loadData(true),
        loadCatalogItems(catalogFilters, { silent: true }),
        loadCategories({ silent: true }),
        loadCatalogOptions().catch(() => undefined),
      ]);
    } catch (deleteError) {
      setDeleteConfirmError(mapInventoryError(deleteError));
    } finally {
      setDeletingCatalogItemId(null);
    }
  }

  async function openCatalogItemDetail(item: Pick<InventoryItemRecord, 'id'>) {
    const detailLoad = itemDetailRequest.begin();
    setCatalogSubmitError(null);
    try {
      const detail = await inventoryApi.getItem(item.id);
      if (!detailLoad.isCurrent()) return;
      openCatalogDrawer(detail);
    } catch (detailError) {
      if (!detailLoad.isCurrent()) return;
      setCatalogError(mapInventoryError(detailError));
    }
  }

  function openCategoryDrawer(category?: InventoryCategoryRecord) {
    // También el alta: un detalle pedido antes no la reemplaza.
    categoryDetailRequest.begin();
    setCategorySubmitError(null);
    setCategoryEditItem(category ?? null);
    setCategoryDrawerOpen(true);
  }

  function openSupplierDrawer(supplier?: SupplierProfileRecord) {
    // También el alta: un detalle pedido antes no la reemplaza.
    supplierDetailRequest.begin();
    setSupplierSubmitError(null);
    setSupplierEditItem(supplier ?? null);
    setSupplierDrawerOpen(true);
  }

  async function openSupplierDetail(supplier: SupplierProfileRecord) {
    const detailLoad = supplierDetailRequest.begin();
    setSupplierSubmitError(null);
    setSupplierSessionExpired(false);
    try {
      const detail = await purchasingApi.getSupplier(supplier.partyRefId);
      if (!detailLoad.isCurrent()) return;
      openSupplierDrawer(detail);
    } catch (detailError) {
      if (!detailLoad.isCurrent()) return;
      setSupplierSessionExpired(isSessionError(detailError));
      setSupplierSubmitError(mapInventoryError(detailError));
    }
  }

  async function handleCreateSupplier(payload: CreateSupplierDto) {
    setIsSubmittingSupplier(true);
    setSupplierSubmitError(null);
    setSupplierSessionExpired(false);
    try {
      await purchasingApi.createSupplier(payload);
      setSupplierDrawerOpen(false);
      setSupplierEditItem(null);
      setMovementNotice('Proveedor registrado.');
      setSuppliersListRevision((value) => value + 1);
    } catch (submitError) {
      setSupplierSessionExpired(isSessionError(submitError));
      setSupplierSubmitError(
        privacyErrorMessage(
          submitError,
          'No se creó el proveedor: los datos de esta persona o empresa están bloqueados.',
          'No se creó el proveedor: los datos de esta persona o empresa fueron anonimizados.',
        ) ?? mapInventoryError(submitError),
      );
    } finally {
      setIsSubmittingSupplier(false);
    }
  }

  async function handleUpdateSupplier(partyRefId: string, payload: UpdateSupplierDto) {
    setIsSubmittingSupplier(true);
    setSupplierSubmitError(null);
    setSupplierSessionExpired(false);
    try {
      const updated = await purchasingApi.updateSupplier(partyRefId, payload);
      setSupplierEditItem(updated);
      setMovementNotice('Proveedor actualizado.');
      setSuppliersListRevision((value) => value + 1);
    } catch (submitError) {
      setSupplierSessionExpired(isSessionError(submitError));
      setSupplierSubmitError(
        privacyErrorMessage(
          submitError,
          'No se guardaron los cambios: los datos de este proveedor están bloqueados. Cierra la ficha y ábrela de nuevo.',
          'No se guardaron los cambios: los datos de este proveedor fueron anonimizados.',
        ) ?? mapInventoryError(submitError),
      );
    } finally {
      setIsSubmittingSupplier(false);
    }
  }

  async function handleSetSupplierStatus(partyRefId: string, status: SupplierProfileStatus) {
    setIsSubmittingSupplier(true);
    setSupplierSubmitError(null);
    setSupplierSessionExpired(false);
    try {
      const updated = await purchasingApi.setSupplierStatus(partyRefId, { status });
      setSupplierEditItem(updated);
      setMovementNotice('Estado del proveedor actualizado.');
      setSuppliersListRevision((value) => value + 1);
    } catch (submitError) {
      setSupplierSessionExpired(isSessionError(submitError));
      setSupplierSubmitError(mapInventoryError(submitError));
    } finally {
      setIsSubmittingSupplier(false);
    }
  }

  async function handleCreateCategory(payload: CreateInventoryCategoryDto) {
    setIsSubmittingCategory(true);
    setCategorySubmitError(null);
    try {
      await inventoryApi.createCategory(payload);
      setCategoryDrawerOpen(false);
      setCategoryEditItem(null);
      setCatalogFeedback('Categoría creada.');
      await loadCategories({ silent: true });
    } catch (submitError) {
      setCategorySubmitError(mapInventoryError(submitError));
    } finally {
      setIsSubmittingCategory(false);
    }
  }

  async function handleCreateInlineCategory(
    payload: CreateInventoryCategoryDto,
  ): Promise<InventoryCategoryRecord> {
    setCategorySubmitError(null);

    try {
      const createdCategory = await inventoryApi.createCategory(payload);
      await loadCategories({ silent: true });
      return createdCategory;
    } catch (submitError) {
      throw submitError instanceof Error ? submitError : new Error(mapInventoryError(submitError));
    }
  }

  async function handleSubmitInlineCategory() {
    if (!createCategoryInlineName.trim()) {
      setCreateCategoryInlineError('Completa el nombre de la categoría.');
      return;
    }

    const sanitizedPrefix = sanitizeAlnumUpper(createCategoryInlineCodePrefix).slice(0, 3);
    if (sanitizedPrefix && !isValidCategoryCodePrefix(sanitizedPrefix)) {
      setCreateCategoryInlineError(
        'El prefijo de producto debe tener entre 2 y 3 caracteres alfanuméricos en mayúscula.',
      );
      return;
    }

    const { code, codePrefix } = resolveCategoryCreateValues(
      createCategoryInlineName,
      sanitizedPrefix,
      takenCategoryCodePrefixes,
      !sanitizedPrefix,
    );

    if (!isValidCategoryCodePrefix(codePrefix)) {
      setCreateCategoryInlineError(
        'El prefijo de producto debe tener entre 2 y 3 caracteres alfanuméricos en mayúscula.',
      );
      return;
    }

    setCreateCategoryInlineError(null);
    setCreateCategoryInlineApiError(null);
    setIsSubmittingInlineCategory(true);

    try {
      const createdCategory = await handleCreateInlineCategory({
        code,
        codePrefix,
        name: createCategoryInlineName.trim(),
        description: createCategoryInlineDescription.trim() || null,
        status: InventoryCategoryStatus.ACTIVE,
        sortOrder: createCategorySuggestedSortOrder ?? suggestNextCategorySortOrder(categories),
      });
      setCreateCategorySelectionOverride(createdCategory.id);
      setCreateCategoryInlineName('');
      setCreateCategoryInlineCodePrefix('');
      setCreateCategoryInlineDescription('');
      setCreateCategoryInlinePrefixTouched(false);
      setCreateCategoryInlineError(null);
      setCreateCategoryInlineApiError(null);
      setCreateCategoryInlineOpen(false);
      setCreateCategorySuggestedSortOrder(null);
    } catch (submitError) {
      setCreateCategoryInlineApiError(mapInventoryError(submitError));
    } finally {
      setIsSubmittingInlineCategory(false);
    }
  }

  async function handleUpdateCategory(id: string, payload: UpdateInventoryCategoryDto) {
    setIsSubmittingCategory(true);
    setCategorySubmitError(null);
    try {
      await inventoryApi.updateCategory(id, payload);
      setCategoryDrawerOpen(false);
      setCategoryEditItem(null);
      setCatalogFeedback('Categoría actualizada.');
      await Promise.all([
        loadCategories({ silent: true }),
        loadCatalogItems(catalogFilters, { silent: true }),
      ]);
    } catch (submitError) {
      setCategorySubmitError(mapInventoryError(submitError));
    } finally {
      setIsSubmittingCategory(false);
    }
  }

  async function openCategoryDetail(category: InventoryCategoryRecord) {
    const detailLoad = categoryDetailRequest.begin();
    setCategorySubmitError(null);
    try {
      const detail = await inventoryApi.getCategory(category.id);
      if (!detailLoad.isCurrent()) return;
      openCategoryDrawer(detail);
    } catch (detailError) {
      if (!detailLoad.isCurrent()) return;
      setCategoriesError(mapInventoryError(detailError));
    }
  }

  const closeAssetDetail = assetDetail.close;
  const handleOpenAssetKardex = useCallback(
    (assetId: string) => {
      closeAssetDetail();
      handleTabChange('stock', {
        [`${STOCK_NAMESPACE}.view`]: 'kardex',
        serializedAssetId: assetId,
      });
    },
    [closeAssetDetail, handleTabChange],
  );

  /** Abre Bajas con el equipo perdido en tránsito ya elegido. */
  function openInTransitWriteOff(asset: SerializedAssetDetailRecord) {
    closeAssetDetail();
    setWriteOffError(null);
    setWriteOffSuccess(null);
    setWriteOffForm({
      itemId: asset.inventoryItemId,
      itemLabel: asset.item ? `${asset.item.sku} · ${asset.item.name}` : null,
      serializedAssetId: asset.id,
      assetLabel: asset.serialNumber ?? asset.assetTag ?? 'sin serial',
      locationId: '',
      quantity: '1',
      reason: WriteOffReason.LOST,
      notes: '',
    });
    handleTabChange('writeoffs');
  }

  /** Desde la ficha llega con la ubicación; desde la fila, el diálogo la consulta. */
  function openAssetReview(
    asset: SerializedAssetRecord | SerializedAssetDetailRecord,
    action = getAssetReviewAction(asset.currentStatus),
  ) {
    if (!action) return;
    setReviewTarget({
      assetId: asset.id,
      serial: asset.serialNumber ?? asset.assetTag ?? 'sin serial',
      action,
      ...('currentLocation' in asset ? { location: asset.currentLocation } : {}),
    });
  }

  /** Ficha con su historial, lista, existencias y resumen. */
  async function reloadAfterAssetReview(assetId: string) {
    setAssetsListRevision((value) => value + 1);
    if (assetDetail.targetId === assetId) void assetDetail.open(assetId);
    await loadData(true);
  }

  async function handleCreateRequest(payload: CreatePurchaseRequestDto) {
    setIsSubmittingRequest(true);
    setCreateRequestError(null);
    try {
      const request = await purchasingApi.createRequest(payload);
      await loadData(true);
      return { ok: true as const, requestId: request.id };
    } catch (submitError) {
      setCreateRequestError(mapInventoryError(submitError));
      return { ok: false as const };
    } finally {
      setIsSubmittingRequest(false);
    }
  }

  async function handleAddQuote(requestId: string, payload: AddSupplierQuoteDto) {
    setIsSubmittingQuote(true);
    setQuoteError(null);
    try {
      const quote = await purchasingApi.addQuote(requestId, payload);
      setLatestQuoteAmount(quote.amount);
      await loadData(true);
      return true;
    } catch (submitError) {
      setQuoteError(restrictedPurchaseMessage(submitError) ?? mapInventoryError(submitError));
      return false;
    } finally {
      setIsSubmittingQuote(false);
    }
  }

  async function handleUpdateQuote(
    requestId: string,
    quoteId: string,
    payload: UpdateSupplierQuoteDto,
  ): Promise<boolean> {
    setIsSubmittingQuote(true);
    setQuoteError(null);
    try {
      const quote = await purchasingApi.updateQuote(requestId, quoteId, payload);
      setLatestQuoteAmount(quote.amount);
      await loadData(true);
      return true;
    } catch (submitError) {
      setQuoteError(mapInventoryError(submitError));
      return false;
    } finally {
      setIsSubmittingQuote(false);
    }
  }

  async function handleApproveRequest(
    requestId: string,
    payload?: { exceptionReason?: string; notes?: string },
  ) {
    setIsSubmittingApprove(true);
    setApproveError(null);
    try {
      await purchasingApi.approveRequest(requestId, {
        notes: payload?.notes?.trim() || 'Aprobada desde Compras en el portal.',
        exceptionReason: payload?.exceptionReason ?? null,
      });
      await loadData(true);
    } catch (submitError) {
      setApproveError(mapInventoryError(submitError));
    } finally {
      setIsSubmittingApprove(false);
    }
  }

  /**
   * Punto de integración FE-3: recibe drafts en el modelo del contrato
   * congelado (cantidades string, `toCreateAwardsDto`) y los mapea a número
   * antes de publicar (`purchase-award-submit.ts`). Incluye el costo aportado
   * de la escotilla §7; el servidor valida `UNIT_COST_MISMATCH`.
   */
  async function handleCreateAwards(requestId: string, awards: ContractAwardInput[]) {
    setIsSubmittingAwards(true);
    setAwardsError(null);
    try {
      await purchasingApi.createAwards(requestId, mapContractAwardsToApiDto(awards));
      await loadData(true);
      return true;
    } catch (submitError) {
      setAwardsError(restrictedPurchaseMessage(submitError) ?? mapInventoryError(submitError));
      return false;
    } finally {
      setIsSubmittingAwards(false);
    }
  }

  /**
   * Revocación con confirmación previa en el diálogo del panel (spec §6.5) y
   * refresco de listado + detalle (el detalle lo recarga el workspace tras
   * resolver). Devuelve el éxito para que el panel decida cerrar o mostrar
   * el error sin duplicar la confirmación aquí.
   */
  async function handleRevokeAward(requestId: string, awardId: string): Promise<boolean> {
    setIsSubmittingAwards(true);
    setAwardsError(null);
    try {
      await purchasingApi.revokeAward(requestId, awardId);
      await loadData(true);
      return true;
    } catch (submitError) {
      setAwardsError(mapInventoryError(submitError));
      return false;
    } finally {
      setIsSubmittingAwards(false);
    }
  }

  async function handleRejectRequest(requestId: string, payload: RejectPurchaseRequestDto) {
    setIsSubmittingReject(true);
    setRejectError(null);
    try {
      await purchasingApi.rejectRequest(requestId, payload);
      await loadData(true);
    } catch (submitError) {
      setRejectError(mapInventoryError(submitError));
    } finally {
      setIsSubmittingReject(false);
    }
  }

  async function handleCancelRequest(requestId: string, payload: CancelPurchaseRequestDto) {
    setIsSubmittingCancel(true);
    setCancelError(null);
    try {
      await purchasingApi.cancelRequest(requestId, payload);
      await loadData(true);
    } catch (submitError) {
      setCancelError(mapInventoryError(submitError));
    } finally {
      setIsSubmittingCancel(false);
    }
  }

  async function handleUpdateRequest(requestId: string, payload: UpdatePurchaseRequestDto) {
    setIsSubmittingUpdateRequest(true);
    setUpdateRequestError(null);
    try {
      await purchasingApi.updateRequest(requestId, payload);
      await loadData(true);
    } catch (submitError) {
      setUpdateRequestError(mapInventoryError(submitError));
      throw submitError;
    } finally {
      setIsSubmittingUpdateRequest(false);
    }
  }

  async function handleApproveOrder(orderId: string) {
    setIsSubmittingApproveOrder(true);
    setApproveOrderError(null);
    try {
      await purchasingApi.approveOrder(orderId);
      await loadData(true);
    } catch (submitError) {
      setApproveOrderError(mapInventoryError(submitError));
    } finally {
      setIsSubmittingApproveOrder(false);
    }
  }

  async function handleCancelOrder(orderId: string, payload: CancelPurchaseOrderDto) {
    setIsSubmittingCancelOrder(true);
    setCancelOrderError(null);
    try {
      await purchasingApi.cancelOrder(orderId, payload);
      await loadData(true);
    } catch (submitError) {
      setCancelOrderError(mapInventoryError(submitError));
    } finally {
      setIsSubmittingCancelOrder(false);
    }
  }

  async function handleCloseOrder(orderId: string, payload?: ClosePurchaseOrderDto) {
    setIsSubmittingCloseOrder(true);
    setCloseOrderError(null);
    try {
      await purchasingApi.closeOrder(orderId, payload);
      await loadData(true);
    } catch (submitError) {
      setCloseOrderError(mapInventoryError(submitError));
    } finally {
      setIsSubmittingCloseOrder(false);
    }
  }

  const loadOrderDetail = useCallback(
    async (orderId: string) => {
      const detailLoad = orderDetailRequest.begin();
      setOrderLoadError(null);
      try {
        const detail = await purchasingApi.getOrder(orderId);
        if (!detailLoad.isCurrent()) return;
        setLatestOrder(detail);
        setLatestOrderLines(detail.lines);
      } catch (loadError) {
        if (!detailLoad.isCurrent()) return;
        setOrderLoadError(mapInventoryError(loadError));
        setLatestOrder(null);
        setLatestOrderLines([]);
      }
    },
    [orderDetailRequest],
  );

  const loadOrderDetailForRequest = useCallback(
    async (requestId: string) => {
      const detailLoad = orderDetailRequest.begin();
      try {
        const ordersResponse = await purchasingApi.listOrders({
          purchaseRequestId: requestId,
          page: 1,
          limit: 100,
        });
        if (!detailLoad.isCurrent()) return;
        const orders = ordersResponse.data;
        const receivable =
          orders.find((order) =>
            [PurchaseOrderStatus.APPROVED, PurchaseOrderStatus.PARTIALLY_RECEIVED].includes(
              order.status,
            ),
          ) ?? orders[0];

        if (!receivable) {
          setLatestOrder(null);
          setLatestOrderLines([]);
          return;
        }

        await loadOrderDetail(receivable.id);
      } catch (loadError) {
        if (!detailLoad.isCurrent()) return;
        setOrderLoadError(mapInventoryError(loadError));
        setLatestOrder(null);
        setLatestOrderLines([]);
      }
    },
    [loadOrderDetail, orderDetailRequest],
  );

  async function handleCreateOrder(
    payload: CreatePurchaseOrderDto,
  ): Promise<PurchaseOrderRecord[]> {
    setIsSubmittingOrder(true);
    setOrderError(null);
    try {
      const result = await purchasingApi.createOrder(payload);
      const createdOrders =
        'orders' in result && Array.isArray(result.orders)
          ? result.orders
          : 'id' in result
            ? [result]
            : [];

      const primaryOrder =
        createdOrders.find((order) =>
          [PurchaseOrderStatus.APPROVED, PurchaseOrderStatus.PARTIALLY_RECEIVED].includes(
            order.status,
          ),
        ) ??
        createdOrders[0] ??
        null;

      if (primaryOrder) {
        await loadOrderDetail(primaryOrder.id);
      } else {
        orderDetailRequest.begin();
        setLatestOrder(null);
        setLatestOrderLines([]);
      }
      await loadData(true);
      return createdOrders;
    } catch (submitError) {
      setOrderError(restrictedPurchaseMessage(submitError) ?? mapInventoryError(submitError));
      throw submitError;
    } finally {
      setIsSubmittingOrder(false);
    }
  }

  /**
   * PDF de una orden de compra (Fase 31): descarga en el navegador; el
   * operador lo envía al proveedor por su canal habitual.
   */
  async function handleDownloadOrderPdf(orderId: string): Promise<boolean> {
    try {
      const { blob, filename } = await purchasingApi.downloadPurchaseOrderPdf(orderId);
      triggerBlobDownload(blob, filename);
      return true;
    } catch (downloadError) {
      setOrderError(mapInventoryError(downloadError));
      return false;
    }
  }

  /** `true` si la recepción quedó guardada, aunque después falle la recarga. */
  async function handleReceiveOrder(purchaseOrderId: string, payload: ReceivePurchaseOrderDto) {
    const detailLoad = orderDetailRequest.begin();
    setIsSubmittingReceipt(true);
    setReceiptError(null);
    setLatestReceipt(null);
    try {
      try {
        setLatestReceipt(await purchasingApi.receiveOrder(purchaseOrderId, payload));
      } catch (submitError) {
        setReceiptError(mapInventoryError(submitError));
        return false;
      }
      try {
        const detail = await purchasingApi.getOrder(purchaseOrderId);
        if (detailLoad.isCurrent()) {
          setLatestOrder(detail);
          setLatestOrderLines(detail.lines);
        }
        await loadData(true);
      } catch {
        setReceiptError(
          'La vista no se pudo actualizar. Cierra la solicitud y vuelve a abrirla antes de registrar otra recepción.',
        );
      }
      return true;
    } finally {
      setIsSubmittingReceipt(false);
    }
  }

  async function handleCounterPurchase(payload: CreateCounterPurchaseDto) {
    setIsSubmittingCounterPurchase(true);
    setCounterPurchaseError(null);
    try {
      const result = await inventoryApi.createCounterPurchase(payload);
      setLatestCounterPurchase(result);
      await loadData(true);
    } catch (submitError) {
      setCounterPurchaseError(
        restrictedPurchaseMessage(submitError) ?? mapInventoryError(submitError),
      );
    } finally {
      setIsSubmittingCounterPurchase(false);
    }
  }

  async function handleCreateIssue(payload: CreateStockIssueDto) {
    setMovementNotice(null);
    setError(null);
    try {
      await inventoryApi.createIssue(payload);
    } catch (submitError) {
      // Lo muestra el formulario; `error` es el aviso de carga de la pantalla.
      throw new Error(mapInventoryError(submitError));
    }
    setMovementNotice('Salida creada. Puedes despacharla cuando esté lista.');
    setIssuesListRevision((value) => value + 1);
    await loadData(true);
  }

  // Salidas y Conteos muestran sus propios errores: `error` es el aviso de carga de toda la pantalla
  // y, escrito aquí, seguiría visible en las otras secciones.
  async function handleDispatchIssue(issueId: string, payload: DispatchStockIssueDto) {
    setMovementNotice(null);
    try {
      const result = await inventoryApi.dispatchIssue(issueId, payload);
      setMovementNotice('Salida despachada y registrada en el historial.');
      await loadData(true);
    } catch (submitError) {
      throw new Error(mapInventoryError(submitError));
    }
  }

  async function handleOpenIssueDetail(issueId: string): Promise<StockIssueDetailRecord> {
    return inventoryApi.getIssue(issueId);
  }

  async function handleUpdateIssue(issueId: string, payload: UpdateStockIssueDto) {
    setMovementNotice(null);
    try {
      await inventoryApi.updateIssue(issueId, payload);
      setMovementNotice('Salida actualizada.');
      await loadData(true);
    } catch (submitError) {
      throw new Error(mapInventoryError(submitError));
    }
  }

  async function handleCancelIssue(issueId: string) {
    setMovementNotice(null);
    try {
      await inventoryApi.cancelIssue(issueId);
      setMovementNotice('Salida cancelada.');
      await loadData(true);
    } catch (submitError) {
      throw new Error(mapInventoryError(submitError));
    }
  }

  async function handleCreateCount(payload: CreateStockCountDto): Promise<StockCountDetailRecord> {
    setMovementNotice(null);
    try {
      const created = await inventoryApi.createCount(payload);
      setMovementNotice(`Conteo ${created.countNumber} creado.`);
      await loadData(true);
      return created;
    } catch (submitError) {
      throw new Error(mapInventoryError(submitError));
    }
  }

  async function handleUpdateCount(
    countId: string,
    payload: UpdateStockCountDto,
  ): Promise<StockCountDetailRecord> {
    try {
      return await inventoryApi.updateCount(countId, payload);
    } catch (submitError) {
      throw new Error(mapInventoryError(submitError));
    }
  }

  async function handleCloseCount(countId: string) {
    setMovementNotice(null);
    try {
      await inventoryApi.closeCount(countId);
      setMovementNotice('Conteo cerrado y ajuste aplicado al inventario.');
      await loadData(true);
    } catch (submitError) {
      // El rechazo por quién cierra o por faltantes lo explica la API (ADR-123 D11).
      if (submitError instanceof ApiError && [403, 409].includes(submitError.status)) {
        throw submitError;
      }
      throw new Error(mapInventoryError(submitError));
    }
  }

  async function handleCancelCount(countId: string) {
    setMovementNotice(null);
    try {
      await inventoryApi.cancelCount(countId);
      setMovementNotice('Conteo cancelado.');
      await loadData(true);
    } catch (submitError) {
      throw new Error(mapInventoryError(submitError));
    }
  }

  async function handleOpenCountDetail(countId: string): Promise<StockCountDetailRecord> {
    return inventoryApi.getCount(countId);
  }

  async function handleCreateLocation(payload: CreateStockLocationDto) {
    setIsSubmittingLocation(true);
    setLocationSubmitError(null);
    try {
      await inventoryApi.createLocation(payload);
      closeLocationDialog();
      await loadData(true);
    } catch (submitError) {
      setLocationSubmitError(mapInventoryError(submitError));
    } finally {
      setIsSubmittingLocation(false);
    }
  }

  async function handleUpdateLocation(id: string, payload: UpdateStockLocationDto) {
    setIsSubmittingLocation(true);
    setLocationSubmitError(null);
    try {
      await inventoryApi.updateLocation(id, payload);
      closeLocationDialog();
      await loadData(true);
    } catch (submitError) {
      setLocationSubmitError(mapInventoryError(submitError));
    } finally {
      setIsSubmittingLocation(false);
    }
  }

  async function submitMovement<T extends object>({
    form,
    attempt,
    payload,
    register,
    notices,
    resetForm,
  }: {
    form: 'sale' | 'return';
    attempt: ReturnType<typeof createMovementAttempt>;
    payload: T;
    register: (dto: T & { idempotencyKey: string }) => Promise<StockMovementResultRecord>;
    notices: { done: string; repeated: string };
    resetForm: () => void;
  }) {
    if (attempt.inFlight) return;
    attempt.inFlight = true;
    setIsSubmittingMovement(true);
    setMovementError(null);
    try {
      const result = await register({ ...payload, idempotencyKey: attempt.keyFor(payload) });
      attempt.forget();
      const { movementNumber } = result.movement;
      setMovementNotice(
        result.created === false
          ? `${notices.repeated}: ${movementNumber}.`
          : `${notices.done}. Número de movimiento: ${movementNumber}.`,
      );
      resetForm();
      await loadData(true);
    } catch (submitError) {
      if (submitError instanceof ApiError && submitError.status === 409) attempt.conflict();
      setMovementError({ form, message: mapInventoryError(submitError) });
    } finally {
      attempt.inFlight = false;
      setIsSubmittingMovement(false);
    }
  }

  function handleSale() {
    return submitMovement({
      form: 'sale',
      attempt: saleAttempt,
      payload: {
        itemId: saleForm.itemId,
        locationId: saleForm.locationId,
        ...serialValues(saleSerialControl, saleForm.serialNumber, saleForm.quantity),
        commercialRefId: saleForm.commercialRefId,
        notes: saleForm.notes.trim() || null,
      },
      register: (dto) => inventoryApi.sale(dto),
      notices: { done: 'Venta registrada', repeated: 'Esta venta ya estaba registrada' },
      resetForm: () =>
        setSaleForm({
          itemId: '',
          locationId: '',
          quantity: '1',
          commercialRefId: '',
          serialNumber: '',
          notes: '',
        }),
    });
  }

  function handleReturn() {
    const { serialNumber, quantity } = serialValues(
      returnSerialControl,
      returnForm.serialNumber,
      returnForm.quantity,
    );
    return submitMovement({
      form: 'return',
      attempt: returnAttempt,
      payload: {
        itemId: returnForm.itemId,
        sourceLocationId: returnForm.sourceLocationId,
        destinationLocationId: returnForm.destinationLocationId,
        quantity,
        serialNumber,
        // El estado de llegada es del equipo: sin serial no se pide.
        ...(serialNumber ? { targetStatus: returnForm.targetStatus } : {}),
        notes: returnForm.notes.trim() || null,
      },
      register: (dto) => inventoryApi.registerReturn(dto),
      notices: {
        done: 'Devolución registrada',
        repeated: 'Esta devolución ya estaba registrada',
      },
      resetForm: () =>
        setReturnForm({
          itemId: '',
          sourceLocationId: '',
          destinationLocationId: '',
          quantity: '1',
          serialNumber: '',
          targetStatus: SerializedAssetStatus.IN_TRANSIT,
          notes: '',
        }),
    });
  }

  async function handleWriteOff() {
    if (writeOffAttempt.inFlight) return;
    writeOffAttempt.inFlight = true;
    setIsSubmittingWriteOff(true);
    setWriteOffError(null);
    setWriteOffSuccess(null);
    const serializedAssetId =
      writeOffSerialControl === 'none' ? null : writeOffForm.serializedAssetId || null;
    const payload = {
      itemId: writeOffForm.itemId || null,
      serializedAssetId,
      locationId: writeOffForm.locationId || null,
      quantity: serializedAssetId ? 1 : parseTypedNumber(writeOffForm.quantity),
      reason: writeOffForm.reason,
      notes: writeOffForm.notes.trim() || null,
      // Sin ubicación ni equipo no hay hecho que fechar: no viaja lo que quedó escrito.
      ...(writeOffForm.locationId || serializedAssetId
        ? {
            ...(writeOffForm.occurredOn ? { occurredOn: writeOffForm.occurredOn } : {}),
            ...(writeOffForm.occurredTime ? { occurredTime: writeOffForm.occurredTime } : {}),
            ...(writeOffForm.side ? { side: writeOffForm.side } : {}),
          }
        : {}),
    };
    try {
      const record = await inventoryApi.writeOff({
        ...payload,
        idempotencyKey: writeOffAttempt.keyFor(payload),
      });
      writeOffAttempt.forget();
      // Un reintento devuelve la solicitud que ya existía, quizá aprobada entre tanto.
      setWriteOffSuccess(
        record?.status === WriteOffStatus.COMPLETED
          ? 'Esta baja ya estaba registrada y aprobada'
          : 'Solicitud registrada — pendiente de aprobación',
      );
      setWriteOffForm({
        itemId: '',
        serializedAssetId: '',
        locationId: '',
        quantity: '1',
        reason: WriteOffReason.DAMAGED,
        notes: '',
      });
      await loadWriteOffs();
    } catch (submitError) {
      setWriteOffError(mapInventoryError(submitError));
      if (submitError instanceof ApiError && submitError.status === 409) {
        writeOffAttempt.conflict();
        // El aviso manda a revisar la lista: se trae la solicitud que ya existe.
        await loadWriteOffs();
      }
    } finally {
      writeOffAttempt.inFlight = false;
      setIsSubmittingWriteOff(false);
    }
  }

  async function handleApproveWriteOff(writeOffId: string) {
    setProcessingWriteOffId(writeOffId);
    setWriteOffActionError(null);
    try {
      const result = await inventoryApi.writeOffs.approve(writeOffId);
      setMovementNotice(
        result.movementNumber
          ? `Baja aprobada. Número de movimiento: ${result.movementNumber}.`
          : 'Baja aprobada y aplicada al inventario.',
      );
      await Promise.all([loadWriteOffs(), loadData(true)]);
    } catch (submitError) {
      setWriteOffActionError(mapInventoryError(submitError));
    } finally {
      setProcessingWriteOffId(null);
    }
  }

  async function handleRejectWriteOff(writeOffId: string, notes?: string | null) {
    setProcessingWriteOffId(writeOffId);
    setWriteOffActionError(null);
    try {
      await inventoryApi.writeOffs.reject(writeOffId, { notes: notes ?? null });
      setMovementNotice('Solicitud de baja rechazada.');
      await loadWriteOffs();
    } catch (submitError) {
      setWriteOffActionError(mapInventoryError(submitError));
    } finally {
      setProcessingWriteOffId(null);
    }
  }

  const handleOpenWriteOffMovement = useCallback(
    async (stockMovementId: string) => {
      try {
        const movement = await inventoryApi.getMovement(stockMovementId);
        handleTabChange('stock', {
          [`${STOCK_NAMESPACE}.view`]: 'kardex',
          'kardex.search': movement.movementNumber,
          'kardex.origin': StockMovementOrigin.WRITE_OFF,
        });
      } catch (submitError) {
        setWriteOffActionError(mapInventoryError(submitError));
      }
    },
    [handleTabChange],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={federatedMode ? 'Inventario — Maestros' : 'Inventario'}
        description={
          federatedMode
            ? 'Catálogo, proveedores y bodegas. Configuración operativa federada en Ajustes.'
            : 'Compras, bodegas, activos y movimientos en un solo lugar.'
        }
      />
      {federatedMode ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="portal-eyebrow">{INVENTORY_FEDERATED_EYEBROW}</p>
          <Button asChild variant="secondary" size="lg">
            <Link href="/dashboard/inventory">Ir a Inventario completo</Link>
          </Button>
        </div>
      ) : null}

      {error && (
        <Alert variant="error">
          <AlertTitle>No fue posible cargar Inventario</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {movementNotice && (
        <Alert variant="success">
          <AlertTitle>Operación registrada</AlertTitle>
          <AlertDescription>{movementNotice}</AlertDescription>
        </Alert>
      )}
      {assetDetail.error && (
        <Alert variant="warning">
          <AlertTitle>No fue posible abrir el activo</AlertTitle>
          <AlertDescription>{assetDetail.error}</AlertDescription>
        </Alert>
      )}

      <ModuleSubnav
        groups={navGroups}
        value={activeTab}
        onValueChange={handleTabChange}
        ariaLabel={
          federatedMode ? 'Secciones de maestros de inventario' : 'Secciones de inventario'
        }
      />

      {showTabRestrictedGate ? (
        <Card role="region" aria-labelledby="inventory-tab-restricted-title">
          <CardContent className="flex flex-col items-start gap-4">
            <Badge variant="warning" className="gap-1.5">
              <Lock className="h-3.5 w-3.5" aria-hidden={true} />
              Acceso restringido
            </Badge>
            <h2
              id="inventory-tab-restricted-title"
              className="text-xl font-semibold text-iwana-primary dark:text-white/90 md:text-2xl"
            >
              No tienes acceso a esta sección
            </h2>
            <p className="max-w-2xl text-sm leading-6 text-iwana-neutral-700 dark:text-iwana-neutral-400">
              Tu tipo de usuario y sus perfiles asignados no incluyen el acceso necesario para usar
              esta sección.
            </p>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <Button type="button" variant="primary" onClick={() => handleTabChange('overview')}>
                Volver a Vista general
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {activeTab === 'overview' && !federatedMode ? (
        <div className="space-y-6 mb-6">
          <InventoryDashboard
            summary={summary}
            isLoading={isLoading}
            failed={summaryFailed}
            onRetry={() => void loadData(true)}
            belowMinimumHref={withSearchParams(
              pathname,
              buildSectionQuery(searchParams, 'stock', {
                [`${STOCK_NAMESPACE}.level`]: 'below-minimum',
              }),
            )}
            onFollowBelowMinimum={() => trackEvent('inventory.tab.view', { tab: 'stock' })}
          />

          {isLoading ? (
            <SkeletonBlock className="min-h-56" />
          ) : summary && summary.itemsCount === 0 ? (
            <Panel
              title="Atención ahora"
              description="Excepciones de reposición y seriales que requieren seguimiento."
            >
              <EmptyState
                variant="block"
                title="Aún no hay inventario"
                message="Crea el primer producto para empezar a operar compras y existencias."
                action={
                  <Button type="button" onClick={() => handleTabChange('catalog')}>
                    Ir al catálogo
                  </Button>
                }
              />
            </Panel>
          ) : summary ? (
            <Panel
              title="Atención ahora"
              description="Excepciones de reposición y seriales que requieren seguimiento."
            >
              <div className="grid gap-6 xl:grid-cols-2">
                <LowStockList
                  refreshKey={stockRevision}
                  onViewReplenishment={navigateToReplenishment}
                />

                <section className="space-y-3" aria-labelledby="overview-watch-assets-heading">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3
                      id="overview-watch-assets-heading"
                      className="text-sm font-semibold text-iwana-primary dark:text-white/90"
                    >
                      Activos a vigilar
                    </h3>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => handleTabChange('assets')}
                      data-testid="summary-assets-cta"
                    >
                      Ver activos
                    </Button>
                  </div>
                  {!monitoredAssets ? (
                    <EmptyState
                      variant="block"
                      title="Activos no disponibles"
                      message="No pudimos consultar los activos a vigilar. Recarga la página para intentar de nuevo."
                    />
                  ) : monitoredAssets.data.length === 0 ? (
                    <EmptyState
                      variant="block"
                      title="Sin activos críticos"
                      message="No hay activos en estados que demanden seguimiento inmediato."
                    />
                  ) : (
                    <div className="space-y-2">
                      {monitoredAssets.data.map((asset) => (
                        <ListRow key={asset.id} onClick={() => void assetDetail.open(asset.id)}>
                          <span className="font-medium text-iwana-primary dark:text-white/90">
                            {asset.serialNumber ?? asset.assetTag ?? 'Sin código'}
                          </span>
                          <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                            {getSerializedAssetStatusLabel(asset.currentStatus)}
                          </span>
                        </ListRow>
                      ))}
                      {monitoredAssets.total > monitoredAssets.data.length ? (
                        <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          Mostrando {monitoredAssets.data.length} de {monitoredAssets.total}.
                        </p>
                      ) : null}
                    </div>
                  )}
                </section>
              </div>
            </Panel>
          ) : null}
        </div>
      ) : null}

      {activeTab !== 'overview' && !showTabRestrictedGate ? (
        <Tabs value={activeTab} onValueChange={handleTabChange}>
          <TabsContent
            value="catalog"
            aria-label={INVENTORY_TAB_PANEL_LABELS.catalog}
            aria-labelledby={undefined}
            className="space-y-6"
          >
            {catalogFeedback ? (
              <Alert variant="success">
                <AlertTitle>Catálogo actualizado</AlertTitle>
                <AlertDescription>{catalogFeedback}</AlertDescription>
              </Alert>
            ) : null}

            <Panel
              titleRef={catalogTitleRef}
              title={
                catalogSubView === 'products' ? 'Catálogo de productos' : 'Categorías del catálogo'
              }
              description={
                catalogSubView === 'products'
                  ? 'Consulta, filtra y administra productos para compras e inventario. Maestro operativo: SKU, stock y trazabilidad.'
                  : 'Administra las categorías usadas por los productos del catálogo.'
              }
              actions={
                catalogSubView === 'products' ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      loading={isRefreshingCatalog}
                      onClick={() => void loadCatalogItems(catalogFilters, { silent: true })}
                    >
                      Actualizar
                    </Button>
                    {canManageStock ? (
                      <Button type="button" variant="primary" onClick={openCreateProductDialog}>
                        Nuevo producto
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      loading={isRefreshingCategories}
                      onClick={() => void loadCategories({ silent: true })}
                    >
                      Actualizar
                    </Button>
                    {canManageStock ? (
                      <Button type="button" variant="primary" onClick={() => openCategoryDrawer()}>
                        Nueva categoría
                      </Button>
                    ) : null}
                  </div>
                )
              }
            >
              <Tabs
                variant="underline"
                value={catalogSubView}
                onValueChange={(value) => setCatalogSubView(value as CatalogSubView)}
              >
                <TabsList aria-label="Vista del catálogo">
                  <TabsTrigger value="categories">
                    <Tags className="size-4" aria-hidden="true" />
                    Categorías
                  </TabsTrigger>
                  <TabsTrigger value="products">
                    <Package className="size-4" aria-hidden="true" />
                    Productos
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="products" className="mt-4">
                  {catalogError ? (
                    <Alert variant="error">
                      <AlertTitle>No fue posible cargar el catálogo</AlertTitle>
                      <AlertDescription>{catalogError}</AlertDescription>
                    </Alert>
                  ) : null}

                  <InventoryCatalogProductsPanel
                    filters={catalogFilters}
                    items={catalogItems}
                    totalCount={catalogMeta.total}
                    hasMore={inventoryHasMore(catalogMeta)}
                    isLoadingMore={isLoadingMoreCatalog}
                    onLoadMore={() =>
                      void loadCatalogItems(catalogFilters, {
                        append: true,
                        cursor: catalogMeta.nextCursor,
                      })
                    }
                    categoryOptions={activeCategoryOptions}
                    supplierLabels={supplierLabels}
                    isLoading={isLoadingCatalog}
                    isRefreshing={isRefreshingCatalog}
                    onFiltersChange={setCatalogFilters}
                    onClearFilters={() => setCatalogFilters(EMPTY_CATALOG_FILTERS)}
                    onRowClick={(item) => void openCatalogItemDetail(item)}
                    deletingItemId={deletingCatalogItemId}
                    {...(canManageStock
                      ? {
                          onCreateProduct: openCreateProductDialog,
                          onDelete: handleDeleteCatalogItem,
                          createAction: (
                            <Button
                              type="button"
                              variant="primary"
                              onClick={openCreateProductDialog}
                            >
                              Nuevo producto
                            </Button>
                          ),
                        }
                      : {})}
                  />
                </TabsContent>

                <TabsContent value="categories" className="mt-4">
                  {categoriesError ? (
                    <Alert variant="error">
                      <AlertTitle>No fue posible cargar las categorías</AlertTitle>
                      <AlertDescription>{categoriesError}</AlertDescription>
                    </Alert>
                  ) : null}

                  <InventoryCatalogCategoriesPanel
                    categories={categories}
                    totalCount={categoriesMeta.total}
                    hasMore={inventoryHasMore(categoriesMeta)}
                    isLoadingMore={isLoadingMoreCategories}
                    onLoadMore={() =>
                      void loadCategories({ append: true, cursor: categoriesMeta.nextCursor })
                    }
                    search={categoriesSearch}
                    onSearchChange={setCategoriesSearch}
                    isLoading={isLoadingCategories}
                    isRefreshing={isRefreshingCategories}
                    onRowClick={(category) => void openCategoryDetail(category)}
                    {...(canManageStock
                      ? {
                          onCreateCategory: () => openCategoryDrawer(),
                          createAction: (
                            <Button
                              type="button"
                              variant="primary"
                              onClick={() => openCategoryDrawer()}
                            >
                              Nueva categoría
                            </Button>
                          ),
                        }
                      : {})}
                  />
                </TabsContent>
              </Tabs>
            </Panel>
          </TabsContent>

          <TabsContent
            value="purchasing"
            aria-label={INVENTORY_TAB_PANEL_LABELS.purchasing}
            aria-labelledby={undefined}
            className="space-y-6"
          >
            {catalogOptionsError ? (
              <Alert variant="error">
                <AlertTitle>No fue posible cargar el catálogo de compras</AlertTitle>
                <AlertDescription>{catalogOptionsError}</AlertDescription>
              </Alert>
            ) : null}
            <PurchaseWorkspace
              {...(user?.id ? { currentUserId: user.id } : {})}
              items={items}
              catalogOptions={catalogOptions}
              supplierLabels={supplierLabels}
              isCatalogSearching={isCatalogSearching}
              locations={locations}
              latestOrder={latestOrder}
              latestOrderLines={latestOrderLines}
              orderLoadError={orderLoadError}
              latestReceipt={latestReceipt}
              listRevision={purchaseListRevision}
              isSubmittingRequest={isSubmittingRequest}
              isSubmittingQuote={isSubmittingQuote}
              isSubmittingApprove={isSubmittingApprove}
              isSubmittingAwards={isSubmittingAwards}
              isSubmittingReject={isSubmittingReject}
              isSubmittingCancel={isSubmittingCancel}
              isSubmittingOrder={isSubmittingOrder}
              isSubmittingReceipt={isSubmittingReceipt}
              isSubmittingUpdateRequest={isSubmittingUpdateRequest}
              isSubmittingApproveOrder={isSubmittingApproveOrder}
              isSubmittingCancelOrder={isSubmittingCancelOrder}
              isSubmittingCloseOrder={isSubmittingCloseOrder}
              createError={createRequestError}
              quoteError={quoteError}
              approveError={approveError}
              awardsError={awardsError}
              rejectError={rejectError}
              cancelError={cancelError}
              orderError={orderError}
              receiptError={receiptError}
              updateRequestError={updateRequestError}
              approveOrderError={approveOrderError}
              cancelOrderError={cancelOrderError}
              closeOrderError={closeOrderError}
              counterPurchaseError={counterPurchaseError}
              latestCounterPurchase={latestCounterPurchase}
              isSubmittingCounterPurchase={isSubmittingCounterPurchase}
              onCreateRequest={handleCreateRequest}
              onAddQuote={handleAddQuote}
              onUpdateQuote={handleUpdateQuote}
              onApproveRequest={handleApproveRequest}
              onCreateAwards={handleCreateAwards}
              onRevokeAward={handleRevokeAward}
              onRejectRequest={handleRejectRequest}
              onCancelRequest={handleCancelRequest}
              onUpdateRequest={handleUpdateRequest}
              onCreateOrder={handleCreateOrder}
              onDownloadOrderPdf={handleDownloadOrderPdf}
              onReceiveOrder={handleReceiveOrder}
              onApproveOrder={handleApproveOrder}
              onCancelOrder={handleCancelOrder}
              onCloseOrder={handleCloseOrder}
              canManage={canManagePurchasing}
              {...(canManageStock ? { onCounterPurchase: handleCounterPurchase } : {})}
              onDismissCounterPurchaseSuccess={() => {
                setLatestCounterPurchase(null);
                setCounterPurchaseError(null);
              }}
              onPrepareOrderDrawer={loadOrderDetailForRequest}
              onSelectOrder={loadOrderDetail}
              onRefresh={async () => {
                setPurchaseListRevision((value) => value + 1);
                await loadData(true);
              }}
              onCatalogSearch={handleCatalogSearch}
              createInitialValues={pendingComposerPrefill}
              onCreateInitialValuesConsumed={() => setPendingComposerPrefill(null)}
            />
          </TabsContent>

          <TabsContent
            value="suppliers"
            aria-label={INVENTORY_TAB_PANEL_LABELS.suppliers}
            aria-labelledby={undefined}
            className="space-y-6"
          >
            <Panel
              titleRef={suppliersTitleRef}
              title="Proveedores"
              description="Administra la ficha comercial de los proveedores vinculados a compras."
              actions={
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setSuppliersListRevision((value) => value + 1)}
                  >
                    Actualizar
                  </Button>
                  {canManagePurchasing ? (
                    <Button type="button" variant="primary" onClick={() => openSupplierDrawer()}>
                      Nuevo proveedor
                    </Button>
                  ) : null}
                </div>
              }
            >
              <SuppliersPanel
                canManage={canManagePurchasing}
                listRevision={suppliersListRevision}
                onCreate={() => openSupplierDrawer()}
                onRowClick={(supplier) => void openSupplierDetail(supplier)}
                createAction={
                  <Button type="button" variant="primary" onClick={() => openSupplierDrawer()}>
                    Nuevo proveedor
                  </Button>
                }
              />
            </Panel>
          </TabsContent>

          <TabsContent
            value="stock"
            aria-label={INVENTORY_TAB_PANEL_LABELS.stock}
            aria-labelledby={undefined}
            className="space-y-6"
          >
            <StockWorkspace
              titleRef={stockTitleRef}
              returnFocusFallbackRef={stockTitleRef}
              locations={locations}
              userLabelById={userLabelById}
              indicators={summary?.stockIndicators ?? null}
              refreshKey={stockRevision}
              canManage={canManageStock}
              canAdjust={canAdjustStock}
              canPurchase={canManagePurchasing}
              kardexAssetId={kardexAssetIdFromUrl || null}
              mapError={mapInventoryError}
              onOpenAsset={assetDetail.open}
              onStockChanged={(notice) => {
                setMovementNotice(notice ?? null);
                void loadData(true);
              }}
              onGeneratePurchaseRequest={(values) => {
                setPendingComposerPrefill(values);
                handleTabChange('purchasing');
              }}
              {...(canManageStock
                ? {
                    onEditItem: (itemId: string) => {
                      handleTabChange('catalog');
                      void openCatalogItemDetail({ id: itemId });
                    },
                  }
                : {})}
            />
          </TabsContent>

          <TabsContent
            value="locations"
            aria-label={INVENTORY_TAB_PANEL_LABELS.locations}
            aria-labelledby={undefined}
            className="space-y-6"
          >
            <Panel
              title="Bodegas"
              description="Administra bodegas, capacidad y responsables. Las existencias viven en la pestaña Existencias."
              actions={
                <Button type="button" variant="secondary" onClick={() => handleTabChange('stock')}>
                  Ir a existencias
                </Button>
              }
            >
              <StockLocationsPanel
                locations={locations}
                balances={balances}
                userLabelById={userLabelById}
                filters={locationListFilters}
                onFiltersChange={setLocationListFilters}
                onViewStock={(locationId) =>
                  handleTabChange('stock', { [`${STOCK_NAMESPACE}.location`]: locationId })
                }
                totalCount={locationsMeta.total}
                hasMore={inventoryHasMore(locationsMeta)}
                isLoadingMore={isLoadingMoreLocations}
                onLoadMore={() => void loadLocationsTab(true, locationsMeta.nextCursor)}
                balancesHasMore={inventoryHasMore(balancesMeta)}
                isLoadingMoreBalances={isLoadingMoreBalances}
                onLoadMoreBalances={() => void loadMoreBalances()}
                {...(canManageStock
                  ? {
                      onCreateLocation: openLocationCreateDialog,
                      onEditLocation: (location: StockLocationRecord) => {
                        setLocationEditItem(location);
                        setLocationSubmitError(null);
                        setLocationDialogOpen(true);
                      },
                    }
                  : {})}
              />
            </Panel>
          </TabsContent>

          <TabsContent
            value="mobile-units"
            aria-label={INVENTORY_TAB_PANEL_LABELS['mobile-units']}
            aria-labelledby={undefined}
            className="space-y-6"
          >
            <MobileUnitsWorkspace
              canManage={canManageUnits}
              canDeliver={canManageStock}
              onDeliver={(unitId) => handleTabChange('issues', { deliverTo: unitId })}
              onReceive={(unitId) => void openReceive(unitId)}
              refreshKey={stockRevision}
            />
          </TabsContent>

          <TabsContent
            value="issues"
            aria-label={INVENTORY_TAB_PANEL_LABELS.issues}
            aria-labelledby={undefined}
            className="space-y-6"
          >
            <StockIssuesWorkspace
              canManage={canManageStock}
              deliverToUnitId={searchParams.get('deliverTo')}
              onDeliveryClosed={() =>
                router.replace(
                  withSearchParams(
                    pathname,
                    mergeUrlSearchParams(searchParams, { deliverTo: null }),
                  ),
                  { scroll: false },
                )
              }
              items={items}
              assets={assets}
              locations={locations}
              error={error}
              listRevision={issuesListRevision}
              onCreate={handleCreateIssue}
              onUpdate={handleUpdateIssue}
              onCancel={handleCancelIssue}
              onDispatch={handleDispatchIssue}
              onOpenDetail={handleOpenIssueDetail}
              onRefresh={async () => {
                setIssuesListRevision((value) => value + 1);
                await loadData(true);
              }}
            />
          </TabsContent>

          <TabsContent
            value="counts"
            aria-label={INVENTORY_TAB_PANEL_LABELS.counts}
            aria-labelledby={undefined}
            className="space-y-6"
          >
            <StockCountsWorkspace
              locations={locations}
              categories={categories}
              canManage={canManageStock}
              canClose={canAdjustStock}
              listRevision={countsListRevision}
              error={error}
              onCreate={handleCreateCount}
              onUpdate={handleUpdateCount}
              onClose={handleCloseCount}
              onOpenWriteOffs={canManageStock ? () => handleTabChange('writeoffs') : undefined}
              onCancel={handleCancelCount}
              onOpenDetail={handleOpenCountDetail}
              onRefresh={async () => {
                setCountsListRevision((value) => value + 1);
                await loadData(true);
              }}
            />
          </TabsContent>

          <TabsContent
            value="assets"
            aria-label={INVENTORY_TAB_PANEL_LABELS.assets}
            aria-labelledby={undefined}
            className="space-y-6"
          >
            <AssetsWorkspace
              items={items}
              locations={locations}
              enrichmentAssets={assets}
              listRevision={assetsListRevision}
              initialSubview={assetsSubview}
              onSubviewChange={setAssetsSubview}
              onOpenAssetDetail={(assetId) => void assetDetail.open(assetId)}
              {...(canManageStock ? { onFinishReview: openAssetReview } : {})}
              onNavigateToReplenishment={navigateToReplenishment}
            />
          </TabsContent>

          <TabsContent
            value="movements"
            aria-label={INVENTORY_TAB_PANEL_LABELS.movements}
            aria-labelledby={undefined}
            className="space-y-6"
          >
            <MovementsWorkspace
              canManage={canManageStock}
              saleForm={saleForm}
              onSaleFormChange={setSaleForm}
              returnForm={returnForm}
              onReturnFormChange={setReturnForm}
              saleSerialControl={saleSerialControl}
              returnSerialControl={returnSerialControl}
              isSubmittingMovement={isSubmittingMovement}
              movementError={movementError}
              onSale={() => void handleSale()}
              onReturn={() => void handleReturn()}
            />
          </TabsContent>

          <TabsContent
            value="writeoffs"
            aria-label={INVENTORY_TAB_PANEL_LABELS.writeoffs}
            aria-labelledby={undefined}
            className="space-y-6"
          >
            <WriteOffsPanel
              canRequest={canManageStock}
              pending={pendingWriteOffs}
              pendingTotal={pendingWriteOffsMeta.total}
              pendingHasMore={inventoryHasMore(pendingWriteOffsMeta)}
              onLoadMorePending={() => {
                pendingWriteOffsPageRef.current += 1;
                void loadPendingWriteOffs();
              }}
              requestForm={writeOffForm}
              serialControl={writeOffSerialControl}
              onRequestFormChange={setWriteOffForm}
              isSubmittingRequest={isSubmittingWriteOff}
              requestError={writeOffError}
              requestSuccess={writeOffSuccess}
              onSubmitRequest={() => void handleWriteOff()}
              userLabelById={userLabelById}
              {...(user?.id ? { currentUserId: user.id } : {})}
              isLoadingPending={isLoadingPendingWriteOffs}
              pendingError={pendingWriteOffsError}
              actionError={writeOffActionError}
              processingWriteOffId={processingWriteOffId}
              canApprove={canApproveWriteOff}
              onRefreshPending={() => void loadPendingWriteOffs()}
              historyRevision={writeOffHistoryRevision}
              onApprove={(writeOffId) => void handleApproveWriteOff(writeOffId)}
              onReject={(writeOffId, rejectionNotes) =>
                void handleRejectWriteOff(writeOffId, rejectionNotes)
              }
              onOpenMovement={(stockMovementId) => void handleOpenWriteOffMovement(stockMovementId)}
            />
          </TabsContent>
        </Tabs>
      ) : null}

      {receiveFrom ? (
        <StockTransfer
          request={{
            id: 1,
            sourceLocationId: receiveFrom,
            destinationLocationId: findOnlyMainWarehouse(locations),
          }}
          locations={locations}
          userLabelById={userLabelById}
          mapError={mapInventoryError}
          onClose={(attempted) => {
            closeReceive();
            if (attempted) void loadData(true);
          }}
          onTransferred={(movementNumber, repeated) => {
            closeReceive();
            setMovementNotice(
              `${repeated ? 'Este traslado ya estaba registrado' : 'Traslado registrado'}: ${movementNumber}`,
            );
            void loadData(true);
          }}
        />
      ) : null}

      <StockLocationFormDialog
        onOpenUnit={(unitId) => {
          setLocationDialogOpen(false);
          setLocationEditItem(null);
          handleTabChange('mobile-units', { unit: unitId });
        }}
        open={locationDialogOpen && canManageStock}
        location={locationEditItem}
        existingLocations={locations}
        operationalUsers={tenantUsers}
        isLoadingUsers={isLoading}
        usersLoadError={usersLoadError}
        isSubmitting={isSubmittingLocation}
        error={locationSubmitError}
        onClose={closeLocationDialog}
        onCreate={handleCreateLocation}
        onUpdate={handleUpdateLocation}
      />

      <SerializedAssetDetailDrawer
        open={Boolean(assetDetail.targetId)}
        detail={assetDetail.detail}
        isLoading={assetDetail.isLoading}
        isLoadingMoreLifecycle={assetDetail.isLoadingMoreLifecycle}
        isLoadingMoreMovements={assetDetail.isLoadingMoreMovements}
        onClose={assetDetail.close}
        onLoadMoreLifecycle={() => void assetDetail.loadMoreLifecycle()}
        onLoadMoreMovements={() => void assetDetail.loadMoreMovements()}
        onOpenKardex={handleOpenAssetKardex}
        {...(canManageStock
          ? { onFinishReview: openAssetReview, onWriteOffInTransit: openInTransitWriteOff }
          : {})}
      />

      {reviewTarget ? (
        <AssetReviewDialog
          key={reviewTarget.assetId}
          target={reviewTarget}
          mapError={mapInventoryError}
          onClose={() => setReviewTarget(null)}
          onDone={(assetId, message) => {
            setReviewTarget(null);
            toast({ title: message });
            void reloadAfterAssetReview(assetId);
          }}
          onStale={(assetId) => void reloadAfterAssetReview(assetId)}
        />
      ) : null}

      <InventoryCreateProductDialog
        open={createProductOpen && canManageStock}
        returnFocusFallbackRef={catalogTitleRef}
        categories={categories}
        isSubmitting={isSubmittingCatalogItem}
        error={catalogSubmitError}
        onCreateCategoryClick={() => {
          setCreateCategoryInlineError(null);
          setCreateCategoryInlineApiError(null);
          setCreateCategoryInlineOpen((current) => !current);
        }}
        categorySelectionOverride={createCategorySelectionOverride}
        categoryInlineContent={
          createCategoryInlineOpen ? (
            <div className="space-y-4">
              {createCategoryInlineError ? (
                <Alert variant="warning">
                  <AlertTitle>Revisa la categoría</AlertTitle>
                  <AlertDescription>{createCategoryInlineError}</AlertDescription>
                </Alert>
              ) : null}
              {createCategoryInlineApiError ? (
                <Alert variant="error">
                  <AlertTitle>No fue posible crear la categoría</AlertTitle>
                  <AlertDescription>{createCategoryInlineApiError}</AlertDescription>
                </Alert>
              ) : null}

              <Input
                label="Nombre de la categoría"
                value={createCategoryInlineName}
                onChange={(event) => {
                  const nextName = event.target.value;
                  setCreateCategoryInlineName(nextName);

                  if (!createCategoryInlinePrefixTouched && nextName.trim()) {
                    setCreateCategoryInlineCodePrefix(
                      suggestCategoryCodePrefix(nextName.trim(), takenCategoryCodePrefixes),
                    );
                  }
                }}
              />
              <Input
                label="Prefijo de código"
                value={createCategoryInlineCodePrefix}
                onChange={(event) => {
                  setCreateCategoryInlinePrefixTouched(true);
                  setCreateCategoryInlineCodePrefix(
                    sanitizeAlnumUpper(event.target.value).slice(0, 3),
                  );
                }}
                helperText="Se usa para generar el código del producto automáticamente."
              />
              <Textarea
                label="Descripción corta"
                value={createCategoryInlineDescription}
                onChange={(event) => setCreateCategoryInlineDescription(event.target.value)}
              />

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={resetInlineCategoryState}
                >
                  Cancelar categoría
                </Button>
                <Button
                  type="button"
                  size="sm"
                  loading={isSubmittingInlineCategory}
                  onClick={() => void handleSubmitInlineCategory()}
                >
                  Guardar categoría
                </Button>
              </div>
            </div>
          ) : null
        }
        onClose={() => {
          setCreateProductOpen(false);
          setCatalogSubmitError(null);
          resetInlineCategoryState();
        }}
        onSubmit={handleCreateCatalogItem}
      />

      {catalogEditItem ? (
        <InventoryCatalogDrawer
          open={catalogDrawerOpen}
          canManage={canManageStock}
          returnFocusFallbackRef={catalogTitleRef}
          item={catalogEditItem}
          categories={categories}
          commercialProductOptions={commercialProductOptions}
          supplierOptions={supplierOptions}
          supplierOptionsLoading={isLoadingSupplierOptions}
          supplierOptionsError={supplierOptionsError}
          canReadPurchasing={canReadPurchasing}
          preferredSupplierName={
            catalogEditItem.preferredSupplierRefId
              ? (supplierLabels[catalogEditItem.preferredSupplierRefId] ?? null)
              : null
          }
          isSubmitting={isSubmittingCatalogItem}
          error={catalogSubmitError}
          onClose={() => {
            setCatalogDrawerOpen(false);
            setCatalogEditItem(null);
            setCatalogSubmitError(null);
          }}
          onUpdate={handleUpdateCatalogItem}
        />
      ) : null}

      <InventoryCategoryDrawer
        open={categoryDrawerOpen}
        canManage={canManageStock}
        category={categoryEditItem}
        existingCategories={categories}
        isSubmitting={isSubmittingCategory}
        error={categorySubmitError}
        onClose={() => {
          setCategoryDrawerOpen(false);
          setCategoryEditItem(null);
          setCategorySubmitError(null);
        }}
        onCreate={handleCreateCategory}
        onUpdate={handleUpdateCategory}
      />

      <SupplierFormDrawer
        canManage={canManagePurchasing}
        open={supplierDrawerOpen}
        returnFocusFallbackRef={suppliersTitleRef}
        supplier={supplierEditItem}
        isSubmitting={isSubmittingSupplier}
        error={supplierSubmitError}
        isSessionError={supplierSessionExpired}
        onClose={() => {
          setSupplierDrawerOpen(false);
          setSupplierEditItem(null);
          setSupplierSubmitError(null);
          setSupplierSessionExpired(false);
        }}
        onCreate={handleCreateSupplier}
        onUpdate={handleUpdateSupplier}
        onSetStatus={handleSetSupplierStatus}
      />

      <ConfirmDialog
        open={deleteConfirmItem !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setDeleteConfirmItem(null);
            setDeleteConfirmError(null);
          }
        }}
        title={
          deleteConfirmItem
            ? `¿Eliminar el producto "${deleteConfirmItem.name}"?`
            : 'Eliminar producto'
        }
        description={
          deleteConfirmItem
            ? `Se eliminará el producto ${deleteConfirmItem.sku} y dejará de estar disponible en compras, material y activos. Esta acción no se puede deshacer.`
            : ''
        }
        confirmLabel="Eliminar"
        tone="destructive"
        loading={deletingCatalogItemId !== null}
        onConfirm={() => void confirmDeleteCatalogItem()}
      >
        {deleteConfirmError ? (
          <Alert variant="error">
            <AlertTitle>No fue posible eliminar el producto</AlertTitle>
            <AlertDescription>{deleteConfirmError}</AlertDescription>
          </Alert>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
