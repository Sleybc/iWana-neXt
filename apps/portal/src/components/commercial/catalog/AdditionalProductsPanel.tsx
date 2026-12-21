'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import Link from 'next/link';
import { CheckCircle2, CircleAlert, ExternalLink, Pause, Play, Plus } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  CheckboxCard,
  DataList,
  DataListItem,
  DescriptionItem,
  DescriptionList,
  EmptyState,
  FilterChip,
  Input,
  ListToolbar,
  Money,
  OperationalSidePeek,
  Panel,
  Select,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableResultsStrip,
  TableRow,
  Textarea,
  Tooltip,
  formatMoney,
  useLeaveGuard,
} from '@iwana/ui';
import {
  COMMERCIAL_LIST_PAGE_SIZE,
  commercialApi,
  type AdditionalProduct,
  type CommercialListMeta,
  type CommercialListParams,
  type CreateAdditionalProductDto,
  type UpdateAdditionalProductDto,
} from '@/lib/api-client';
import { EMPTY_LIST_META } from '@/lib/list-meta';
import { ProductCategory, PRODUCT_CATEGORY_LABELS, VatConcept } from '@iwana/shared';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import { CatalogStatusBadge } from '@/components/commercial/catalog/CatalogStatusBadge';
import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import {
  CatalogPeekHeaderMeta,
  CatalogReadOnlyPeek,
  CatalogRowLink,
} from '@/components/commercial/catalog/CatalogPanelParts';
import {
  CatalogPriceBlock,
  CatalogPriceHistory,
} from '@/components/commercial/catalog/CatalogPriceSection';
import { catalogMessages } from '@/components/commercial/catalog/catalog-copy';
import { useCatalogItemActions } from '@/components/commercial/catalog/useCatalogItemActions';
import { restrictCatalogUpdate } from '@/components/commercial/catalog/catalog-access';
import {
  hasMissingCurrentPrice,
  MissingCurrentPriceBadge,
} from '@/components/commercial/catalog/MissingCurrentPriceBadge';
import { useCommercialFocusConsume } from '@/components/commercial/useCommercialFocusConsume';
import {
  applyProductCatalogFilters,
  parseProductCatalogFilters,
  type CatalogStatusFilter,
  type ProductCatalogFilters,
  type ProductCommercialModelFilter,
  type ProductSortMode,
} from '@/components/commercial/catalog/catalog-filter-params';
import { VAT_CONCEPT_OPTIONS, vatConceptNotice } from './catalog-tax-options';
import {
  catalogVatFormSchema,
  catalogVatPayload,
  catalogVatTreatmentLabel,
  toCatalogVatFormValue,
} from './catalog-item-vat';
import { CatalogVatTreatmentField } from './CatalogVatTreatmentField';

const PRODUCT_CATEGORY_VALUES = [
  ProductCategory.ENTERTAINMENT,
  ProductCategory.SECURITY,
  ProductCategory.CONNECTIVITY,
  ProductCategory.BUSINESS,
  ProductCategory.NETWORKING,
  ProductCategory.CPE,
] as const;

const productFormSchema = z.object({
  name: z.string().trim().min(2, 'Mínimo 2 caracteres.').max(100, 'Máximo 100 caracteres.'),
  description: z.string().trim().max(240, 'Máximo 240 caracteres.').optional(),
  category: z.enum(PRODUCT_CATEGORY_VALUES),
  basePrice: z.coerce.number<number>().min(0, 'No puede ser negativo.'),
  isLoan: z.boolean(),
  requiresInventory: z.boolean(),
  isActive: z.boolean(),
  vatConcept: z.union([z.nativeEnum(VatConcept), z.literal('')]),
  vat: catalogVatFormSchema,
});

type ProductFormValues = z.infer<typeof productFormSchema>;

const CATEGORY_ORDER = [
  ProductCategory.ENTERTAINMENT,
  ProductCategory.SECURITY,
  ProductCategory.CONNECTIVITY,
  ProductCategory.BUSINESS,
  ProductCategory.NETWORKING,
  ProductCategory.CPE,
];

interface AdditionalProductsPanelProps {
  /** Estructura (`commercial.catalog.manage`). */
  canEdit: boolean;
  /** Precio (`commercial.pricing.manage`); por defecto sigue a `canEdit`. */
  canEditPrice?: boolean | undefined;
  /** Historial de precios (`commercial.prices.read`); con ella sola el panel es de solo lectura. */
  canReadPrices?: boolean | undefined;
  focusId?: string | null | undefined;
  onFocusConsumed?: (() => void) | undefined;
}

function getDefaultProductFormValues(): ProductFormValues {
  return {
    name: '',
    description: '',
    category: ProductCategory.CONNECTIVITY,
    basePrice: 0,
    isLoan: false,
    requiresInventory: false,
    isActive: true,
    vatConcept: '',
    vat: toCatalogVatFormValue(null, null),
  };
}

function toProductFormValues(product: AdditionalProduct): ProductFormValues {
  return {
    name: product.name,
    description: product.description ?? '',
    category: product.category,
    basePrice: product.basePrice ?? 0,
    isLoan: product.isLoan,
    requiresInventory: product.requiresInventory,
    isActive: product.isActive,
    vatConcept: product.vatConcept ?? '',
    vat: toCatalogVatFormValue(product.vatTreatment, product.vatLegalBasis),
  };
}

function normalizeSearchValue(value: string): string {
  return value.trim().toLowerCase();
}

const STATUS_FILTER_OPTIONS = [
  { value: 'ALL', label: 'Todos' },
  { value: 'ACTIVE', label: 'Activos' },
  { value: 'INACTIVE', label: 'Inactivos' },
] as const;

const PRODUCT_RESOURCE = { singular: 'producto', plural: 'productos' } as const;

export function AdditionalProductsPanel({
  canEdit,
  canEditPrice = canEdit,
  canReadPrices = false,
  focusId = null,
  onFocusConsumed,
}: AdditionalProductsPanelProps) {
  // Crear registra estructura y precio: pide los dos permisos.
  const canCreate = canEdit && canEditPrice;
  const canOpen = canEdit || canEditPrice || canReadPrices;
  const readOnly = !canEdit && !canEditPrice;
  const timeZone = useOptionalCompanyTimeZone();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchParamsKey = searchParams.toString();

  // searchParamsKey captura cambios de query (back/forward / replace).
  const filtersFromUrl = useMemo(
    () => parseProductCatalogFilters(searchParams),
    [searchParams, searchParamsKey],
  );

  const [products, setProducts] = useState<AdditionalProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [currentSince, setCurrentSince] = useState<string | null>(null);
  const panelTitleRef = useRef<HTMLHeadingElement | null>(null);
  const [searchValue, setSearchValue] = useState(filtersFromUrl.q);
  const [categoryFilter, setCategoryFilter] = useState(filtersFromUrl.category);
  const [statusFilter, setStatusFilter] = useState<CatalogStatusFilter>(filtersFromUrl.status);
  const [commercialModelFilter, setCommercialModelFilter] = useState<ProductCommercialModelFilter>(
    filtersFromUrl.model,
  );
  const [sortMode, setSortMode] = useState<ProductSortMode>(filtersFromUrl.sort);
  const [missingVatConceptFilter, setMissingVatConceptFilter] = useState(
    filtersFromUrl.missingVatConcept ?? false,
  );

  const {
    control,
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<ProductFormValues>({
    resolver: zodResolver(productFormSchema),
    defaultValues: getDefaultProductFormValues(),
  });

  // Ecos de la URL: `router.replace` se aplica un instante después. Sin ignorarlos, el efecto
  // devolvía el campo al valor anterior mientras el usuario seguía escribiendo.
  const pendingUrlQueriesRef = useRef(new Set<string>());

  useEffect(() => {
    if (pendingUrlQueriesRef.current.delete(searchParamsKey)) {
      return;
    }
    setSearchValue(filtersFromUrl.q);
    setCategoryFilter(filtersFromUrl.category);
    setStatusFilter(filtersFromUrl.status);
    setCommercialModelFilter(filtersFromUrl.model);
    setSortMode(filtersFromUrl.sort);
    setMissingVatConceptFilter(filtersFromUrl.missingVatConcept ?? false);
  }, [filtersFromUrl, searchParamsKey]);

  function syncFiltersToUrl(next: ProductCatalogFilters) {
    const params = new URLSearchParams(searchParams.toString());
    applyProductCatalogFilters(params, next);
    const query = params.toString();
    if (query !== searchParamsKey) {
      pendingUrlQueriesRef.current.add(query);
    }
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  function updateFilters(patch: Partial<ProductCatalogFilters>) {
    setSuccessMessage(null);
    setActionError(null);

    const next: ProductCatalogFilters = {
      q: patch.q ?? searchValue,
      category: patch.category ?? categoryFilter,
      status: patch.status ?? statusFilter,
      model: patch.model ?? commercialModelFilter,
      sort: patch.sort ?? sortMode,
      missingVatConcept: patch.missingVatConcept ?? missingVatConceptFilter,
    };

    if (patch.q !== undefined) setSearchValue(patch.q);
    if (patch.category !== undefined) setCategoryFilter(patch.category);
    if (patch.status !== undefined) setStatusFilter(patch.status);
    if (patch.model !== undefined) setCommercialModelFilter(patch.model);
    if (patch.sort !== undefined) setSortMode(patch.sort);
    if (patch.missingVatConcept !== undefined) setMissingVatConceptFilter(patch.missingVatConcept);

    syncFiltersToUrl(next);
  }

  const [meta, setMeta] = useState<CommercialListMeta | null>(null);
  const [listParams, setListParams] = useState<CommercialListParams>({
    limit: COMMERCIAL_LIST_PAGE_SIZE,
  });
  // El buscador (`ListToolbar`) ya confirma tras 200 ms sin teclear: no hay segundo debounce.
  const debouncedSearch = searchValue;

  function buildProductListParams(filters: {
    q: string;
    status: CatalogStatusFilter;
    category: ProductCatalogFilters['category'];
    model: ProductCommercialModelFilter;
    sort: ProductSortMode;
    missingVatConcept?: boolean;
  }): CommercialListParams {
    const params: CommercialListParams = {
      limit: COMMERCIAL_LIST_PAGE_SIZE,
      sort: filters.sort,
    };
    const q = filters.q.trim();
    if (q) params.name = q;
    if (filters.status === 'ACTIVE') params.isActive = true;
    else if (filters.status === 'INACTIVE') params.isActive = false;
    if (filters.category !== 'ALL') params.category = filters.category as ProductCategory;
    if (filters.model === 'LOAN' || filters.model === 'SALE') params.model = filters.model;
    if (filters.missingVatConcept) params.missingVatConcept = true;
    return params;
  }

  const loadProducts = useCallback(async (params: CommercialListParams, append = false) => {
    // En append solo se marca loadingMore: la tabla permanece visible durante la paginación.
    if (append) {
      setLoadingMore(true);
    } else {
      setLoading(true);
      // Un cambio de filtro inicia una nueva ventana; el cursor anterior no se reutiliza.
      setProducts([]);
      setMeta(null);
    }
    setLoadError(null);
    setActionError(null);
    try {
      const result = await commercialApi.getAdditionalProducts(params);
      const page = result.data ?? [];
      setProducts((prev) => (append ? [...prev, ...page] : page));
      setMeta(result.meta ?? { ...EMPTY_LIST_META, nextCursor: null, total: page.length });
      setListParams(params);
    } catch {
      setLoadError('No se pudieron cargar los productos adicionales.');
    } finally {
      setLoading(false);
      setHasLoaded(true);
      setLoadingMore(false);
    }
  }, []);

  const handleLoadMore = () => {
    if (meta?.nextCursor) {
      void loadProducts({ ...listParams, cursor: meta.nextCursor }, true);
    }
  };

  useEffect(() => {
    void loadProducts(
      buildProductListParams({
        q: debouncedSearch,
        status: statusFilter,
        category: categoryFilter,
        model: commercialModelFilter,
        sort: sortMode,
        ...(missingVatConceptFilter ? { missingVatConcept: true } : {}),
      }),
    );
  }, [
    categoryFilter,
    commercialModelFilter,
    debouncedSearch,
    loadProducts,
    sortMode,
    statusFilter,
    missingVatConceptFilter,
  ]);

  function reloadProducts() {
    void loadProducts(
      buildProductListParams({
        q: debouncedSearch,
        status: statusFilter,
        category: categoryFilter,
        model: commercialModelFilter,
        sort: sortMode,
        ...(missingVatConceptFilter ? { missingVatConcept: true } : {}),
      }),
    );
  }

  const editingProduct = useMemo(
    () => products.find((product) => product.id === editingProductId) ?? null,
    [products, editingProductId],
  );
  const catalogActions = useCatalogItemActions<AdditionalProduct>({
    kind: 'product',
    getItem: (id) => products.find((product) => product.id === id),
    setActive: (product, isActive) =>
      commercialApi.setAdditionalProductActive(product.id, isActive),
    // El cargo guardado viaja siempre: el POST de precios lo pondría en cero si se omitiera.
    setPrice: (product, price) =>
      commercialApi.setAdditionalProductPrice(product.id, {
        basePrice: price,
        installationFee: product.installationFee,
      }),
    allowZeroPrice: (product) => product.isLoan,
    timeZone,
    reload: reloadProducts,
    onSuccess: setSuccessMessage,
    onError: setActionError,
  });
  const { guarded, dialog: leaveDialog } = useLeaveGuard(isDialogOpen && isDirty);

  function openCreateDialog() {
    setEditingProductId(null);
    setFormError(null);
    setActionError(null);
    setSuccessMessage(null);
    reset(getDefaultProductFormValues());
    setIsDialogOpen(true);
  }

  function openEditDialog(product: AdditionalProduct) {
    setEditingProductId(product.id);
    setFormError(null);
    setActionError(null);
    setSuccessMessage(null);
    reset(toProductFormValues(product));
    setIsDialogOpen(true);
  }

  useCommercialFocusConsume({
    focusId,
    isLoading: loading,
    items: products,
    getId: (item) => item.id,
    onMatch: (product) => {
      openEditDialog(product);
    },
    onFocusConsumed,
  });

  function handleDialogOpenChange(nextOpen: boolean) {
    setIsDialogOpen(nextOpen);

    if (!nextOpen) {
      setEditingProductId(null);
      setFormError(null);
      reset(getDefaultProductFormValues());
    }
  }

  async function onSubmit(values: ProductFormValues) {
    if (!editingProductId && !canCreate) return;

    setSaving(true);
    setFormError(null);

    if (!editingProductId && !values.vatConcept) {
      setFormError('Selecciona el concepto de cobro para crear el producto.');
      setSaving(false);
      return;
    }

    const normalizedDescription = values.description?.trim()
      ? values.description.trim()
      : undefined;
    const vat = catalogVatPayload(values.vat);

    try {
      if (editingProductId) {
        const dto: UpdateAdditionalProductDto = {
          name: values.name.trim(),
          description: normalizedDescription,
          category: values.category,
          isLoan: values.isLoan,
          requiresInventory: values.requiresInventory,
          ...(values.vatConcept ? { vatConcept: values.vatConcept } : {}),
          vatTreatment: vat.treatment,
          vatLegalBasis: vat.legalBasis,
        };
        // El estado y el precio se cambian aparte («Desactivar» y «Cambiar precio»).
        await commercialApi.updateAdditionalProduct(
          editingProductId,
          restrictCatalogUpdate(dto, { structure: canEdit, price: false }),
        );
        setSuccessMessage(catalogMessages.saved(values.name.trim()));
      } else {
        const dto: CreateAdditionalProductDto = {
          name: values.name.trim(),
          description: normalizedDescription,
          category: values.category,
          isLoan: values.isLoan,
          requiresInventory: values.requiresInventory,
          isActive: values.isActive,
          vatConcept: values.vatConcept as VatConcept,
          vatTreatment: vat.treatment,
          vatLegalBasis: vat.legalBasis,
          basePrice: values.basePrice,
        };
        await commercialApi.createAdditionalProduct(dto);
        setSuccessMessage('Producto creado.');
      }

      reloadProducts();

      handleDialogOpenChange(false);
    } catch {
      setFormError('No se pudo guardar el producto.');
    } finally {
      setSaving(false);
    }
  }

  const hasMore = meta?.nextCursor != null;
  const totalProducts = meta?.total ?? products.length;
  const categoryTotals = useMemo(() => {
    return CATEGORY_ORDER.map((category) => ({
      category,
      count: products.filter((product) => product.category === category).length,
    })).filter((item) => item.count > 0);
  }, [products]);

  const hasActiveFilters =
    Boolean(searchValue.trim()) ||
    categoryFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    commercialModelFilter !== 'ALL' ||
    missingVatConceptFilter;

  function clearFilters() {
    updateFilters({
      q: '',
      category: 'ALL',
      status: 'ALL',
      model: 'ALL',
      missingVatConcept: false,
    });
  }

  const resourceWord = totalProducts === 1 ? 'producto' : 'productos';
  const resultsLabel = hasMore
    ? `${products.length} de ${totalProducts} ${resourceWord}`
    : `${totalProducts} ${resourceWord}`;

  // Con la primera carga hecha, recargar no desmonta los filtros: solo la lista muestra su esqueleto.
  const loadingSkeleton = (
    <div className="space-y-2 p-4 md:p-5" aria-busy="true">
      <SkeletonBlock className="h-10 rounded-xl" />
      <SkeletonBlock className="h-12 rounded-xl" />
      <SkeletonBlock className="h-12 rounded-xl" />
      <SkeletonBlock className="h-12 rounded-xl" />
    </div>
  );

  function renderInventoryLink(product: AdditionalProduct) {
    return product.requiresInventory ? (
      <Tooltip label="Ver artículos de inventario vinculados" side="top">
        <Button
          asChild
          variant="link"
          size="lg"
          className="flex-wrap gap-1"
          aria-label="Ver artículos de inventario vinculados"
        >
          <Link href={`/dashboard/inventory?tab=catalog&commercialRef=${product.id}`}>
            <Badge variant="lime">
              Requiere inventario
              <ExternalLink className="size-3" aria-hidden="true" />
            </Badge>
            <span
              aria-hidden="true"
              className="hidden text-xs font-medium [@media(hover:none)]:inline"
            >
              Ver artículos
            </span>
          </Link>
        </Button>
      </Tooltip>
    ) : (
      <Badge variant="neutral">Sin control de inventario</Badge>
    );
  }

  function renderProductLink(product: AdditionalProduct) {
    return (
      <CatalogRowLink
        kind="product"
        name={product.name}
        openable={canOpen}
        readOnly={readOnly}
        onOpen={() => openEditDialog(product)}
      />
    );
  }

  const priceValue = (product: AdditionalProduct) =>
    hasMissingCurrentPrice(product) ? (
      <MissingCurrentPriceBadge />
    ) : (
      <Money value={product.basePrice ?? 0} bold />
    );

  // El error vive en la zona de la lista: los filtros siguen montados para corregir el que lo causó.
  const loadErrorAlert = loadError ? (
    <Alert
      variant="error"
      icon={<CircleAlert />}
      action={
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => {
            if (products.length > 0) handleLoadMore();
            else reloadProducts();
          }}
        >
          Reintentar
        </Button>
      }
    >
      <AlertTitle>No fue posible cargar productos adicionales</AlertTitle>
      <AlertDescription>{loadError}</AlertDescription>
    </Alert>
  ) : null;

  return (
    <Panel
      padding="none"
      titleRef={panelTitleRef}
      title="Productos"
      description="Consulta, filtra y administra productos complementarios al plan principal."
      actions={
        <>
          {canCreate && (
            <Button variant="primary" onClick={openCreateDialog}>
              <Plus aria-hidden="true" />
              Agregar producto
            </Button>
          )}
        </>
      }
    >
      {loading && !hasLoaded ? (
        loadingSkeleton
      ) : products.length === 0 && !hasActiveFilters && !loading && !loadError ? (
        <EmptyState
          variant="block"
          title="Aún no hay productos"
          message="Crea el primero para complementar los planes de tu oferta."
          icon={<CheckCircle2 />}
          {...(canCreate
            ? {
                action: (
                  <Button variant="primary" onClick={openCreateDialog}>
                    <Plus aria-hidden="true" />
                    Agregar producto
                  </Button>
                ),
              }
            : {})}
        />
      ) : (
        <>
          {successMessage || actionError ? (
            <div className="space-y-3 px-4 pt-4 md:px-5">
              {successMessage ? (
                <Alert
                  variant="success"
                  icon={<CheckCircle2 />}
                  onClose={() => setSuccessMessage(null)}
                >
                  <AlertTitle>Operación completada</AlertTitle>
                  <AlertDescription>{successMessage}</AlertDescription>
                </Alert>
              ) : null}

              {actionError ? (
                <Alert variant="error" icon={<CircleAlert />} onClose={() => setActionError(null)}>
                  <AlertTitle>No fue posible completar la acción</AlertTitle>
                  <AlertDescription>{actionError}</AlertDescription>
                </Alert>
              ) : null}
            </div>
          ) : null}

          <ListToolbar
            busy={loading}
            search={{
              label: 'Buscar producto',
              placeholder: 'Buscar por nombre, descripción o categoría',
              value: searchValue,
              onSearchChange: (value) => updateFilters({ q: value }),
            }}
            statusFilter={{
              label: 'Filtrar por estado',
              options: STATUS_FILTER_OPTIONS,
              value: statusFilter,
              onValueChange: (value) => updateFilters({ status: value as CatalogStatusFilter }),
            }}
            toggleFilters={{
              label: 'Filtrar por datos pendientes',
              options: [{ value: 'missingVatConcept', label: 'Sin concepto fiscal' }],
              value: missingVatConceptFilter ? ['missingVatConcept'] : [],
              onValueChange: (next) =>
                updateFilters({ missingVatConcept: next.includes('missingVatConcept') }),
            }}
          />

          <div className="flex flex-wrap items-end gap-3 px-4 pb-4 md:px-5">
            <Select
              id="product-model-filter"
              label="Modelo comercial"
              value={commercialModelFilter}
              onChange={(event) =>
                updateFilters({
                  model: event.target.value as ProductCommercialModelFilter,
                })
              }
              className="w-52"
            >
              <option value="ALL">Todos</option>
              <option value="SALE">Venta</option>
              <option value="LOAN">Comodato</option>
            </Select>

            <Select
              id="product-sort-mode"
              label="Orden"
              value={sortMode}
              onChange={(event) => updateFilters({ sort: event.target.value as ProductSortMode })}
              className="w-52"
            >
              <option value="ACTIVE_NAME">Activos primero</option>
              <option value="CATEGORY_NAME">Por categoría</option>
              <option value="RECENTLY_UPDATED">Recientes primero</option>
            </Select>

            {hasActiveFilters ? (
              <Button type="button" variant="secondary" size="sm" onClick={clearFilters}>
                Limpiar filtros
              </Button>
            ) : null}
          </div>

          {!loading && !loadError && categoryTotals.length > 0 ? (
            <div
              role="group"
              aria-label="Filtrar por categoría"
              className="flex flex-wrap gap-2 px-4 pb-4 md:px-5"
            >
              <FilterChip
                pressed={categoryFilter === 'ALL'}
                onClick={() => updateFilters({ category: 'ALL' })}
              >
                Todas
              </FilterChip>

              {categoryTotals.map((item) => (
                <FilterChip
                  key={item.category}
                  pressed={categoryFilter === item.category}
                  onClick={() => updateFilters({ category: item.category })}
                >
                  {PRODUCT_CATEGORY_LABELS[item.category]}
                </FilterChip>
              ))}
            </div>
          ) : null}

          {loading || loadError ? null : (
            <TableResultsStrip
              loadMoreCount={{
                shown: hasMore ? products.length : totalProducts,
                total: totalProducts,
                resource: PRODUCT_RESOURCE,
              }}
            />
          )}

          {loading ? null : loadError ? (
            <div className="px-4 pb-4 md:px-5">{loadErrorAlert}</div>
          ) : null}

          {loading ? (
            loadingSkeleton
          ) : products.length === 0 && loadError ? null : products.length === 0 ? (
            <EmptyState
              variant="embedded"
              title="No hay productos para los filtros seleccionados"
              message="Ajusta búsqueda, categoría, estado o modelo comercial para recuperar resultados."
              icon={<CircleAlert />}
              action={
                <Button type="button" variant="secondary" size="sm" onClick={clearFilters}>
                  Limpiar filtros
                </Button>
              }
            />
          ) : (
            <>
              <Table caption="Productos del catálogo" fixedColumn="wide" className="max-md:hidden">
                <TableHeader>
                  <TableRow>
                    <TableHead fixed>Producto</TableHead>
                    <TableHead>Categoría</TableHead>
                    <TableHead>Modelo comercial</TableHead>
                    <TableHead align="right">Precio vigente</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead>Señales</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {products.map((product) => (
                    <TableRow key={product.id} inactive={!product.isActive}>
                      <TableCell fixed>
                        <p>{renderProductLink(product)}</p>
                        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          {product.description?.trim() || 'Sin descripción operativa.'}
                        </p>
                      </TableCell>
                      <TableCell>
                        <Badge variant="neutral">{PRODUCT_CATEGORY_LABELS[product.category]}</Badge>
                      </TableCell>
                      <TableCell>{product.isLoan ? 'Comodato' : 'Venta'}</TableCell>
                      <TableCell className="text-right">
                        {priceValue(product)}
                        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          {catalogVatTreatmentLabel(product.vatTreatment)}
                        </p>
                      </TableCell>
                      <TableCell>
                        <CatalogStatusBadge isActive={product.isActive} />
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-2">{renderInventoryLink(product)}</div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              <DataList label="Productos del catálogo">
                {products.map((product) => (
                  <DataListItem
                    key={product.id}
                    title={renderProductLink(product)}
                    subtitle={product.description?.trim() || 'Sin descripción operativa.'}
                    meta={
                      <>
                        <CatalogStatusBadge isActive={product.isActive} />
                        <Badge variant="neutral">{PRODUCT_CATEGORY_LABELS[product.category]}</Badge>
                      </>
                    }
                    fields={[
                      { label: 'Modelo comercial', value: product.isLoan ? 'Comodato' : 'Venta' },
                      {
                        label: 'Precio vigente',
                        value: (
                          <>
                            {priceValue(product)}
                            <span className="block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                              {catalogVatTreatmentLabel(product.vatTreatment)}
                            </span>
                          </>
                        ),
                      },
                      { label: 'Señales', value: renderInventoryLink(product) },
                    ]}
                  />
                ))}
              </DataList>

              <OperationsLoadMore
                hasMore={hasMore}
                onLoadMore={handleLoadMore}
                loading={loadingMore}
                resourceLabel="productos"
                shown={products.length}
                total={totalProducts}
              />
            </>
          )}
        </>
      )}

      {isDialogOpen && editingProduct && readOnly ? (
        <CatalogReadOnlyPeek
          open
          onClose={() => handleDialogOpenChange(false)}
          returnFocusFallbackRef={panelTitleRef}
          title={editingProduct.name}
          headerMeta={<CatalogPeekHeaderMeta kind="product" item={editingProduct} readOnly />}
        >
          <DescriptionList>
            <DescriptionItem label="Nombre">{editingProduct.name}</DescriptionItem>
            <DescriptionItem
              label="Descripción"
              empty={!editingProduct.description?.trim()}
              emptyLabel="Sin descripción"
            >
              {editingProduct.description}
            </DescriptionItem>
            <DescriptionItem label="Categoría">
              {PRODUCT_CATEGORY_LABELS[editingProduct.category]}
            </DescriptionItem>
            <DescriptionItem
              label="Precio vigente"
              numeric
              empty={editingProduct.basePrice == null}
              emptyLabel="Sin precio vigente"
            >
              {editingProduct.basePrice == null ? null : formatMoney(editingProduct.basePrice)}
            </DescriptionItem>
            <DescriptionItem label="IVA">
              {catalogVatTreatmentLabel(editingProduct.vatTreatment)}
            </DescriptionItem>
          </DescriptionList>
          {canReadPrices ? (
            <CatalogPriceHistory
              itemId={editingProduct.id}
              name={editingProduct.name}
              kind="product"
              timeZone={timeZone}
              refreshKey={catalogActions.priceRefreshKey}
            />
          ) : null}
        </CatalogReadOnlyPeek>
      ) : (
        <OperationalSidePeek
          open={isDialogOpen}
          onOpenChange={(next) => {
            if (!next) handleDialogOpenChange(false);
          }}
          onBeforeClose={() => {
            if (!isDirty) return true;
            guarded(() => handleDialogOpenChange(false));
            return false;
          }}
          busy={saving}
          returnFocusFallbackRef={panelTitleRef}
          eyebrow="Catálogo comercial"
          title={editingProduct ? editingProduct.name : 'Crear producto adicional'}
          description={
            editingProduct ? (
              <CatalogPeekHeaderMeta kind="product" item={editingProduct} />
            ) : (
              'Agrega un producto adicional a la oferta comercial con los datos mínimos de operación.'
            )
          }
          footer={
            <div className="flex flex-wrap items-center gap-2 max-sm:[&_button]:flex-1 max-sm:[&_button]:px-3 sm:justify-between">
              <div className="contents sm:block">
                {editingProduct && canEdit ? (
                  <Button
                    ref={catalogActions.statusButtonRef}
                    type="button"
                    variant={editingProduct.isActive ? 'softDestructive' : 'secondary'}
                    disabled={saving}
                    loading={catalogActions.statusBusy}
                    onClick={() => void catalogActions.toggleActive(editingProduct)}
                  >
                    {editingProduct.isActive ? (
                      <Pause aria-hidden="true" className="max-sm:hidden" />
                    ) : (
                      <Play aria-hidden="true" className="max-sm:hidden" />
                    )}
                    {editingProduct.isActive ? 'Desactivar' : 'Activar'}
                  </Button>
                ) : null}
              </div>
              <div className="contents sm:flex sm:flex-wrap sm:justify-end sm:gap-2">
                <Button
                  type="button"
                  variant={editingProduct ? 'secondary' : 'ghost'}
                  disabled={saving}
                  onClick={() => guarded(() => handleDialogOpenChange(false))}
                >
                  {editingProduct ? 'Cerrar' : 'Cancelar'}
                </Button>
                <Button
                  type="submit"
                  form="additional-product-form"
                  disabled={!isDirty && !!editingProductId}
                  loading={saving}
                >
                  {editingProduct ? 'Guardar cambios' : 'Crear producto'}
                </Button>
              </div>
            </div>
          }
        >
          <form
            id="additional-product-form"
            onSubmit={handleSubmit(onSubmit)}
            className="space-y-5"
            noValidate
          >
            <fieldset disabled={!canEdit} className="m-0 min-w-0 space-y-4 border-0 p-0">
              <div>
                <p className="portal-eyebrow">Información básica</p>
                <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  Identifica el producto dentro del catálogo sin mezclar información propia de
                  inventario físico.
                </p>
              </div>

              <div className="space-y-4">
                <Input
                  label="Nombre"
                  {...register('name')}
                  placeholder="Ej. TvBox, Cámara IP interior"
                  aria-invalid={errors.name ? 'true' : 'false'}
                  error={errors.name?.message}
                />

                <Controller
                  name="category"
                  control={control}
                  render={({ field }) => (
                    <Select
                      label="Categoría"
                      name={field.name}
                      value={field.value}
                      onChange={(event) => field.onChange(event.target.value)}
                      onBlur={field.onBlur}
                      ref={field.ref}
                    >
                      {CATEGORY_ORDER.map((cat) => (
                        <option key={cat} value={cat}>
                          {PRODUCT_CATEGORY_LABELS[cat]}
                        </option>
                      ))}
                    </Select>
                  )}
                />

                <Controller
                  name="vatConcept"
                  control={control}
                  render={({ field }) => (
                    <div className="space-y-2">
                      <Select
                        label="Concepto de cobro"
                        helperText="Selecciona qué estás cobrando; esta opción define cómo se calcula el IVA."
                        required={!editingProductId}
                        name={field.name}
                        value={field.value}
                        onChange={(event) => field.onChange(event.target.value)}
                        onBlur={field.onBlur}
                        ref={field.ref}
                        {...(errors.vatConcept?.message
                          ? { error: errors.vatConcept.message }
                          : {})}
                      >
                        <option value="">Selecciona un concepto</option>
                        {VAT_CONCEPT_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </Select>
                      {vatConceptNotice(field.value) ? (
                        <Alert variant="warning" live="off">
                          <AlertTitle>{vatConceptNotice(field.value)}</AlertTitle>
                        </Alert>
                      ) : null}
                      {editingProductId && !field.value ? (
                        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          Este producto no tiene un concepto de cobro registrado. Puedes asignarlo
                          aquí; los demás cambios se guardan sin inventar uno.
                        </p>
                      ) : null}
                    </div>
                  )}
                />

                <Textarea
                  label="Descripción corta"
                  {...register('description')}
                  rows={4}
                  placeholder="Describe brevemente el uso comercial del producto o cómo se diferencia dentro del catálogo."
                  error={errors.description?.message}
                />
              </div>
            </fieldset>

            <section className="space-y-4">
              <div>
                <p className="portal-eyebrow">Configuración comercial</p>
                <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  Define cómo se comercializa el producto y si se mantiene disponible para nuevas
                  operaciones.
                </p>
              </div>

              {editingProduct ? (
                <CatalogPriceBlock
                  kind="product"
                  amount={editingProduct.basePrice}
                  since={currentSince}
                  timeZone={timeZone}
                  canChange={canEditPrice}
                  onChange={() => catalogActions.openPrice(editingProduct)}
                />
              ) : (
                <Input
                  label="Precio base (COP)"
                  disabled={!canEditPrice || saving}
                  type="number"
                  min={0}
                  step={1000}
                  {...register('basePrice', { valueAsNumber: true })}
                  aria-invalid={errors.basePrice ? 'true' : 'false'}
                  error={errors.basePrice?.message}
                  helperText="Sin IVA. El IVA se suma al facturar. En comodato puedes registrar 0 si no hay cargo recurrente."
                />
              )}

              <fieldset disabled={!canEdit} className="m-0 min-w-0 space-y-4 border-0 p-0">
                <div className="grid gap-3 md:grid-cols-2">
                  <Controller
                    name="isLoan"
                    control={control}
                    render={({ field }) => (
                      <CheckboxCard
                        label="Comodato"
                        checked={field.value}
                        onChange={(event) => field.onChange(event.target.checked)}
                        onBlur={field.onBlur}
                        ref={field.ref}
                        name={field.name}
                      />
                    )}
                  />

                  <Controller
                    name="requiresInventory"
                    control={control}
                    render={({ field }) => (
                      <CheckboxCard
                        label="Requiere control de inventario"
                        description="Al vender o entregar, debe registrarse salida en Inventario."
                        checked={field.value}
                        onChange={(event) => field.onChange(event.target.checked)}
                        onBlur={field.onBlur}
                        ref={field.ref}
                        name={field.name}
                      />
                    )}
                  />
                </div>

                <Controller
                  name="vat"
                  control={control}
                  render={({ field }) => (
                    <CatalogVatTreatmentField
                      label="IVA del producto"
                      helperText="Se aplica al facturar este producto; por defecto, IVA general."
                      value={field.value}
                      error={errors.vat?.legalBasis?.message}
                      onChange={field.onChange}
                    />
                  )}
                />

                {editingProduct ? null : (
                  <Controller
                    name="isActive"
                    control={control}
                    render={({ field }) => (
                      <CheckboxCard
                        label="Activo"
                        description="Disponible para nuevas operaciones comerciales."
                        checked={field.value}
                        onChange={(event) => field.onChange(event.target.checked)}
                        onBlur={field.onBlur}
                        ref={field.ref}
                        name={field.name}
                      />
                    )}
                  />
                )}
              </fieldset>
            </section>

            {formError && (
              <Alert variant="error" icon={<CircleAlert />}>
                <AlertTitle>No fue posible guardar el producto</AlertTitle>
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}
          </form>
          {editingProduct && canReadPrices ? (
            <div className="mt-6">
              <CatalogPriceHistory
                itemId={editingProduct.id}
                name={editingProduct.name}
                kind="product"
                timeZone={timeZone}
                refreshKey={catalogActions.priceRefreshKey}
                onCurrentSince={setCurrentSince}
              />
            </div>
          ) : null}
        </OperationalSidePeek>
      )}

      {catalogActions.dialogs}
      {leaveDialog}
    </Panel>
  );
}
