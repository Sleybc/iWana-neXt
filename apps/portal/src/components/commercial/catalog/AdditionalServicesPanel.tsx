'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { CheckCircle2, CircleAlert, Pause, Play, Plus } from 'lucide-react';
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
  formatMoney,
  useLeaveGuard,
} from '@iwana/ui';
import {
  COMMERCIAL_LIST_PAGE_SIZE,
  commercialApi,
  type AdditionalService,
  type CommercialListMeta,
  type CommercialListParams,
  type CreateAdditionalServiceDto,
  type UpdateAdditionalServiceDto,
} from '@/lib/api-client';
import { EMPTY_LIST_META } from '@/lib/list-meta';
import { ChargeType, VatConcept } from '@iwana/shared';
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
import {
  hasMissingCurrentPrice,
  MissingCurrentPriceBadge,
} from '@/components/commercial/catalog/MissingCurrentPriceBadge';
import { useCommercialFocusConsume } from '@/components/commercial/useCommercialFocusConsume';
import {
  applyServiceCatalogFilters,
  parseServiceCatalogFilters,
  type CatalogStatusFilter,
  type ServiceCatalogFilters,
} from '@/components/commercial/catalog/catalog-filter-params';
import { VAT_CONCEPT_OPTIONS, vatConceptNotice } from './catalog-tax-options';
import {
  catalogVatFormSchema,
  catalogVatPayload,
  catalogVatTreatmentLabel,
  toCatalogVatFormValue,
} from './catalog-item-vat';
import { restrictCatalogUpdate } from './catalog-access';
import { CatalogVatTreatmentField } from './CatalogVatTreatmentField';
const SERVICE_CHARGE_TYPES = [
  ChargeType.ONE_TIME,
  ChargeType.ON_DEMAND,
  ChargeType.RECURRING,
] as const;

const serviceFormSchema = z.object({
  name: z.string().trim().min(2, 'Mínimo 2 caracteres.').max(100, 'Máximo 100 caracteres.'),
  description: z.string().trim().max(240, 'Máximo 240 caracteres.').optional(),
  chargeType: z.enum(SERVICE_CHARGE_TYPES),
  basePrice: z.coerce.number<number>().min(0, 'No puede ser negativo.'),
  installationFee: z.coerce.number<number>().min(0, 'No puede ser negativo.'),
  isActive: z.boolean(),
  vatConcept: z.union([z.nativeEnum(VatConcept), z.literal('')]),
  vat: catalogVatFormSchema,
});

type ServiceFormValues = z.infer<typeof serviceFormSchema>;

interface AdditionalServicesPanelProps {
  /** Estructura (`commercial.catalog.manage`). */
  canEdit: boolean;
  /** Precio (`commercial.pricing.manage`); por defecto sigue a `canEdit`. */
  canEditPrice?: boolean | undefined;
  /** Historial de precios (`commercial.prices.read`); con ella sola el panel es de solo lectura. */
  canReadPrices?: boolean | undefined;
  focusId?: string | null | undefined;
  onFocusConsumed?: (() => void) | undefined;
}

function getDefaultServiceFormValues(): ServiceFormValues {
  return {
    name: '',
    description: '',
    chargeType: ChargeType.ONE_TIME,
    basePrice: 0,
    installationFee: 0,
    isActive: true,
    vatConcept: '',
    vat: toCatalogVatFormValue(null, null),
  };
}

function toServiceFormValues(service: AdditionalService): ServiceFormValues {
  return {
    name: service.name,
    description: service.description ?? '',
    chargeType: service.chargeType,
    basePrice: service.basePrice ?? 0,
    installationFee: service.installationFee,
    isActive: service.isActive,
    vatConcept: service.vatConcept ?? '',
    vat: toCatalogVatFormValue(service.vatTreatment, service.vatLegalBasis),
  };
}

function normalizeSearchValue(value: string): string {
  return value.trim().toLowerCase();
}

function chargeTypeLabel(chargeType: ChargeType): string {
  if (chargeType === ChargeType.ONE_TIME) {
    return 'Única vez';
  }

  if (chargeType === ChargeType.ON_DEMAND) {
    return 'Bajo demanda';
  }

  return 'Recurrente';
}

const STATUS_FILTER_OPTIONS = [
  { value: 'ALL', label: 'Todos' },
  { value: 'ACTIVE', label: 'Activos' },
  { value: 'INACTIVE', label: 'Inactivos' },
] as const;

const SERVICE_RESOURCE = { singular: 'servicio', plural: 'servicios' } as const;

export function AdditionalServicesPanel({
  canEdit,
  canEditPrice = canEdit,
  canReadPrices = false,
  focusId = null,
  onFocusConsumed,
}: AdditionalServicesPanelProps) {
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
    () => parseServiceCatalogFilters(searchParams),
    [searchParams, searchParamsKey],
  );

  const [services, setServices] = useState<AdditionalService[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [editingServiceId, setEditingServiceId] = useState<string | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [currentSince, setCurrentSince] = useState<string | null>(null);
  const panelTitleRef = useRef<HTMLHeadingElement | null>(null);
  const [searchValue, setSearchValue] = useState(filtersFromUrl.q);
  const [statusFilter, setStatusFilter] = useState<CatalogStatusFilter>(filtersFromUrl.status);
  const [chargeTypeFilter, setChargeTypeFilter] = useState(filtersFromUrl.charge);
  const [missingVatConceptFilter, setMissingVatConceptFilter] = useState(
    filtersFromUrl.missingVatConcept ?? false,
  );

  const {
    control,
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<ServiceFormValues>({
    resolver: zodResolver(serviceFormSchema),
    defaultValues: getDefaultServiceFormValues(),
  });

  // Ecos de la URL: `router.replace` se aplica un instante después. Sin ignorarlos, el efecto
  // devolvía el campo al valor anterior mientras el usuario seguía escribiendo.
  const pendingUrlQueriesRef = useRef(new Set<string>());

  useEffect(() => {
    if (pendingUrlQueriesRef.current.delete(searchParamsKey)) {
      return;
    }
    setSearchValue(filtersFromUrl.q);
    setStatusFilter(filtersFromUrl.status);
    setChargeTypeFilter(filtersFromUrl.charge);
    setMissingVatConceptFilter(filtersFromUrl.missingVatConcept ?? false);
  }, [filtersFromUrl, searchParamsKey]);

  function syncFiltersToUrl(next: ServiceCatalogFilters) {
    const params = new URLSearchParams(searchParams.toString());
    applyServiceCatalogFilters(params, next);
    const query = params.toString();
    if (query !== searchParamsKey) {
      pendingUrlQueriesRef.current.add(query);
    }
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  function updateFilters(patch: Partial<ServiceCatalogFilters>) {
    setSuccessMessage(null);
    setActionError(null);

    const next: ServiceCatalogFilters = {
      q: patch.q ?? searchValue,
      status: patch.status ?? statusFilter,
      charge: patch.charge ?? chargeTypeFilter,
      missingVatConcept: patch.missingVatConcept ?? missingVatConceptFilter,
    };

    if (patch.q !== undefined) setSearchValue(patch.q);
    if (patch.status !== undefined) setStatusFilter(patch.status);
    if (patch.charge !== undefined) setChargeTypeFilter(patch.charge);
    if (patch.missingVatConcept !== undefined) setMissingVatConceptFilter(patch.missingVatConcept);

    syncFiltersToUrl(next);
  }

  const [meta, setMeta] = useState<CommercialListMeta | null>(null);
  const [listParams, setListParams] = useState<CommercialListParams>({
    limit: COMMERCIAL_LIST_PAGE_SIZE,
  });
  // El buscador (`ListToolbar`) ya confirma tras 200 ms sin teclear: no hay segundo debounce.
  const debouncedSearch = searchValue;

  function buildServiceListParams(filters: {
    q: string;
    status: CatalogStatusFilter;
    charge: ServiceCatalogFilters['charge'];
    missingVatConcept?: boolean;
  }): CommercialListParams {
    const params: CommercialListParams = { limit: COMMERCIAL_LIST_PAGE_SIZE };
    const q = filters.q.trim();
    if (q) params.name = q;
    if (filters.status === 'ACTIVE') params.isActive = true;
    else if (filters.status === 'INACTIVE') params.isActive = false;
    if (filters.charge !== 'ALL') params.charge = filters.charge as ChargeType;
    if (filters.missingVatConcept) params.missingVatConcept = true;
    return params;
  }

  const loadServices = useCallback(async (params: CommercialListParams, append = false) => {
    // En append solo se marca loadingMore: la tabla permanece visible durante la paginación.
    if (append) {
      setLoadingMore(true);
    } else {
      setLoading(true);
      // Un cambio de filtro inicia una nueva ventana; el cursor anterior no se reutiliza.
      setServices([]);
      setMeta(null);
    }
    setLoadError(null);
    setActionError(null);
    try {
      const result = await commercialApi.getAdditionalServices(params);
      const page = result.data ?? [];
      setServices((prev) => (append ? [...prev, ...page] : page));
      setMeta(result.meta ?? { ...EMPTY_LIST_META, nextCursor: null, total: page.length });
      setListParams(params);
    } catch {
      setLoadError('No se pudieron cargar los servicios adicionales.');
    } finally {
      setLoading(false);
      setHasLoaded(true);
      setLoadingMore(false);
    }
  }, []);

  const handleLoadMore = () => {
    if (meta?.nextCursor) {
      void loadServices({ ...listParams, cursor: meta.nextCursor }, true);
    }
  };

  useEffect(() => {
    void loadServices(
      buildServiceListParams({
        q: debouncedSearch,
        status: statusFilter,
        charge: chargeTypeFilter,
        ...(missingVatConceptFilter ? { missingVatConcept: true } : {}),
      }),
    );
  }, [chargeTypeFilter, debouncedSearch, loadServices, statusFilter, missingVatConceptFilter]);

  function reloadServices() {
    void loadServices(
      buildServiceListParams({
        q: debouncedSearch,
        status: statusFilter,
        charge: chargeTypeFilter,
        ...(missingVatConceptFilter ? { missingVatConcept: true } : {}),
      }),
    );
  }

  const editingService = useMemo(
    () => services.find((service) => service.id === editingServiceId) ?? null,
    [services, editingServiceId],
  );
  const catalogActions = useCatalogItemActions<AdditionalService>({
    kind: 'service',
    getItem: (id) => services.find((service) => service.id === id),
    setActive: (service, isActive) =>
      commercialApi.setAdditionalServiceActive(service.id, isActive),
    // Fijar el precio envía siempre el cobro y la instalación juntos: aquí cambia el cobro.
    setPrice: (service, price) =>
      commercialApi.setAdditionalServicePrice(service.id, {
        basePrice: price,
        installationFee: service.installationFee,
      }),
    timeZone,
    reload: reloadServices,
    onSuccess: setSuccessMessage,
    onError: setActionError,
  });
  const { guarded, dialog: leaveDialog } = useLeaveGuard(isFormOpen && isDirty);

  function openCreateForm() {
    setEditingServiceId(null);
    setFormError(null);
    setActionError(null);
    setSuccessMessage(null);
    reset(getDefaultServiceFormValues());
    setIsFormOpen(true);
  }

  function openEditForm(service: AdditionalService) {
    setEditingServiceId(service.id);
    setFormError(null);
    setActionError(null);
    setSuccessMessage(null);
    reset(toServiceFormValues(service));
    setIsFormOpen(true);
  }

  useCommercialFocusConsume({
    focusId,
    isLoading: loading,
    items: services,
    getId: (item) => item.id,
    onMatch: (service) => {
      openEditForm(service);
    },
    onFocusConsumed,
  });

  function handleFormOpenChange(nextOpen: boolean) {
    setIsFormOpen(nextOpen);

    if (!nextOpen) {
      setEditingServiceId(null);
      setFormError(null);
      reset(getDefaultServiceFormValues());
    }
  }

  async function onSubmit(values: ServiceFormValues) {
    if (!editingServiceId && !canCreate) return;

    setSaving(true);
    setFormError(null);

    if (!editingServiceId && !values.vatConcept) {
      setFormError('Selecciona el concepto de cobro para crear el servicio.');
      setSaving(false);
      return;
    }

    const normalizedDescription = values.description?.trim()
      ? values.description.trim()
      : undefined;
    const vat = catalogVatPayload(values.vat);

    try {
      if (editingServiceId) {
        const dto: UpdateAdditionalServiceDto = {
          name: values.name.trim(),
          description: normalizedDescription,
          chargeType: values.chargeType,
          ...(values.vatConcept ? { vatConcept: values.vatConcept } : {}),
          vatTreatment: vat.treatment,
          vatLegalBasis: vat.legalBasis,
        };
        // Estado y precio se cambian aparte; la instalación va con el cobro vigente, nunca con cero.
        await commercialApi.updateAdditionalService(
          editingServiceId,
          restrictCatalogUpdate(dto, { structure: canEdit, price: false }),
        );
        if (
          canEditPrice &&
          editingService?.basePrice != null &&
          values.installationFee !== editingService.installationFee
        ) {
          await commercialApi.setAdditionalServicePrice(editingServiceId, {
            basePrice: editingService.basePrice,
            installationFee: values.installationFee,
          });
        }
        setSuccessMessage(catalogMessages.saved(values.name.trim()));
      } else {
        const dto: CreateAdditionalServiceDto = {
          name: values.name.trim(),
          description: normalizedDescription,
          chargeType: values.chargeType,
          basePrice: values.basePrice,
          installationFee: values.installationFee,
          isActive: values.isActive,
          vatConcept: values.vatConcept as VatConcept,
          vatTreatment: vat.treatment,
          vatLegalBasis: vat.legalBasis,
        };
        await commercialApi.createAdditionalService(dto);
        setSuccessMessage('Servicio creado.');
      }

      reloadServices();
      handleFormOpenChange(false);
    } catch {
      setFormError('No se pudo guardar el servicio.');
    } finally {
      setSaving(false);
    }
  }

  const hasMore = meta?.nextCursor != null;
  const totalServices = meta?.total ?? services.length;

  const filteredServices = services;

  const hasActiveFilters =
    Boolean(searchValue.trim()) ||
    statusFilter !== 'ALL' ||
    chargeTypeFilter !== 'ALL' ||
    missingVatConceptFilter;

  function clearFilters() {
    updateFilters({
      q: '',
      status: 'ALL',
      charge: 'ALL',
      missingVatConcept: false,
    });
  }

  // Con la primera carga hecha, recargar no desmonta los filtros: solo la lista muestra su esqueleto.
  const loadingSkeleton = (
    <div className="space-y-2 p-4 md:p-5" aria-busy="true">
      <SkeletonBlock className="h-10 rounded-xl" />
      <SkeletonBlock className="h-12 rounded-xl" />
      <SkeletonBlock className="h-12 rounded-xl" />
      <SkeletonBlock className="h-12 rounded-xl" />
    </div>
  );

  function renderServiceLink(service: AdditionalService) {
    return (
      <CatalogRowLink
        kind="service"
        name={service.name}
        openable={canOpen}
        readOnly={readOnly}
        onOpen={() => openEditForm(service)}
      />
    );
  }

  const priceValue = (service: AdditionalService) =>
    hasMissingCurrentPrice(service) ? (
      <MissingCurrentPriceBadge />
    ) : (
      <Money value={service.basePrice ?? 0} bold />
    );

  const priceDetails = (service: AdditionalService) => (
    <>
      <span className="block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
        Instalación: <Money value={service.installationFee} />
      </span>
      <span className="block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
        {catalogVatTreatmentLabel(service.vatTreatment)}
      </span>
    </>
  );

  const updatedAt = (service: AdditionalService) =>
    new Date(service.updatedAt).toLocaleDateString('es-CO', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });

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
            if (services.length > 0) handleLoadMore();
            else reloadServices();
          }}
        >
          Reintentar
        </Button>
      }
    >
      <AlertTitle>No fue posible cargar servicios</AlertTitle>
      <AlertDescription>{loadError}</AlertDescription>
    </Alert>
  ) : null;

  return (
    <Panel
      padding="none"
      titleRef={panelTitleRef}
      title="Servicios"
      description="Administra servicios complementarios, tipos de cobro y tarifas."
      actions={
        <>
          {canCreate && (
            <Button variant="primary" onClick={openCreateForm}>
              <Plus aria-hidden="true" />
              Agregar servicio
            </Button>
          )}
        </>
      }
    >
      {loading && !hasLoaded ? (
        loadingSkeleton
      ) : services.length === 0 && !hasActiveFilters && !loading && !loadError ? (
        <EmptyState
          variant="block"
          title="Aún no hay servicios"
          message="Crea el primero para definir cobros únicos, recurrentes o bajo demanda."
          icon={<CheckCircle2 />}
          {...(canCreate
            ? {
                action: (
                  <Button variant="primary" onClick={openCreateForm}>
                    <Plus aria-hidden="true" />
                    Agregar servicio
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
              label: 'Buscar servicio',
              placeholder: 'Buscar por nombre, descripción o tipo de cobro',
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
              id="service-charge-filter"
              label="Tipo de cobro"
              value={chargeTypeFilter}
              onChange={(event) => updateFilters({ charge: event.target.value })}
              className="w-52"
            >
              <option value="ALL">Todos</option>
              {SERVICE_CHARGE_TYPES.map((chargeType) => (
                <option key={chargeType} value={chargeType}>
                  {chargeTypeLabel(chargeType)}
                </option>
              ))}
            </Select>

            {hasActiveFilters ? (
              <Button type="button" variant="secondary" size="sm" onClick={clearFilters}>
                Limpiar filtros
              </Button>
            ) : null}
          </div>

          {loading || loadError ? null : (
            <TableResultsStrip
              loadMoreCount={{
                shown: hasMore ? filteredServices.length : totalServices,
                total: totalServices,
                resource: SERVICE_RESOURCE,
              }}
            />
          )}

          {loading ? null : loadError ? (
            <div className="px-4 pb-4 md:px-5">{loadErrorAlert}</div>
          ) : null}

          {loading ? (
            loadingSkeleton
          ) : services.length === 0 && loadError ? null : filteredServices.length === 0 ? (
            <EmptyState
              variant="embedded"
              title="No hay servicios para los filtros seleccionados"
              message="Ajusta la búsqueda, estado o tipo de cobro para recuperar resultados."
              icon={<CircleAlert />}
              action={
                <Button type="button" variant="secondary" size="sm" onClick={clearFilters}>
                  Limpiar filtros
                </Button>
              }
            />
          ) : (
            <>
              <Table caption="Servicios del catálogo" fixedColumn="wide" className="max-md:hidden">
                <TableHeader>
                  <TableRow>
                    <TableHead fixed>Servicio</TableHead>
                    <TableHead>Tipo de cobro</TableHead>
                    <TableHead align="right">Precio vigente</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead>Actualización</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredServices.map((service) => (
                    <TableRow key={service.id} inactive={!service.isActive}>
                      <TableCell fixed>
                        <p>{renderServiceLink(service)}</p>
                        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          {service.description?.trim() || 'Sin descripción operativa.'}
                        </p>
                      </TableCell>
                      <TableCell>{chargeTypeLabel(service.chargeType)}</TableCell>
                      <TableCell className="text-right">
                        {priceValue(service)}
                        {priceDetails(service)}
                      </TableCell>
                      <TableCell>
                        <CatalogStatusBadge isActive={service.isActive} />
                      </TableCell>
                      <TableCell>{updatedAt(service)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              <DataList label="Servicios del catálogo">
                {filteredServices.map((service) => (
                  <DataListItem
                    key={service.id}
                    title={renderServiceLink(service)}
                    subtitle={service.description?.trim() || 'Sin descripción operativa.'}
                    meta={<CatalogStatusBadge isActive={service.isActive} />}
                    fields={[
                      { label: 'Tipo de cobro', value: chargeTypeLabel(service.chargeType) },
                      {
                        label: 'Precio vigente',
                        value: (
                          <>
                            {priceValue(service)}
                            {priceDetails(service)}
                          </>
                        ),
                      },
                      { label: 'Actualización', value: updatedAt(service) },
                    ]}
                  />
                ))}
              </DataList>

              <OperationsLoadMore
                hasMore={hasMore}
                onLoadMore={handleLoadMore}
                loading={loadingMore}
                resourceLabel="servicios"
                shown={filteredServices.length}
                total={totalServices}
              />
            </>
          )}
        </>
      )}

      {isFormOpen && editingService && readOnly ? (
        <CatalogReadOnlyPeek
          open
          onClose={() => handleFormOpenChange(false)}
          returnFocusFallbackRef={panelTitleRef}
          title={editingService.name}
          headerMeta={<CatalogPeekHeaderMeta kind="service" item={editingService} readOnly />}
        >
          <DescriptionList>
            <DescriptionItem label="Nombre">{editingService.name}</DescriptionItem>
            <DescriptionItem
              label="Descripción"
              empty={!editingService.description?.trim()}
              emptyLabel="Sin descripción"
            >
              {editingService.description}
            </DescriptionItem>
            <DescriptionItem label="Tipo de cobro">
              {chargeTypeLabel(editingService.chargeType)}
            </DescriptionItem>
            <DescriptionItem
              label="Precio vigente"
              numeric
              empty={editingService.basePrice == null}
              emptyLabel="Sin precio vigente"
            >
              {editingService.basePrice == null ? null : formatMoney(editingService.basePrice)}
            </DescriptionItem>
            <DescriptionItem label="Instalación" numeric>
              {editingService.installationFee > 0
                ? formatMoney(editingService.installationFee)
                : 'Sin cargo'}
            </DescriptionItem>
            <DescriptionItem label="IVA">
              {catalogVatTreatmentLabel(editingService.vatTreatment)}
            </DescriptionItem>
          </DescriptionList>
          {canReadPrices ? (
            <CatalogPriceHistory
              itemId={editingService.id}
              name={editingService.name}
              kind="service"
              timeZone={timeZone}
              refreshKey={catalogActions.priceRefreshKey}
            />
          ) : null}
        </CatalogReadOnlyPeek>
      ) : (
        <OperationalSidePeek
          open={isFormOpen}
          onOpenChange={(next) => {
            if (!next) handleFormOpenChange(false);
          }}
          onBeforeClose={() => {
            if (!isDirty) return true;
            guarded(() => handleFormOpenChange(false));
            return false;
          }}
          busy={saving}
          returnFocusFallbackRef={panelTitleRef}
          eyebrow="Catálogo comercial"
          title={editingService ? editingService.name : 'Crear servicio'}
          description={
            editingService ? (
              <CatalogPeekHeaderMeta kind="service" item={editingService} />
            ) : (
              'Agrega un servicio comercial al catálogo maestro de la empresa.'
            )
          }
          footer={
            <div className="flex flex-wrap items-center gap-2 max-sm:[&_button]:flex-1 max-sm:[&_button]:px-3 sm:justify-between">
              <div className="contents sm:block">
                {editingService && canEdit ? (
                  <Button
                    ref={catalogActions.statusButtonRef}
                    type="button"
                    variant={editingService.isActive ? 'softDestructive' : 'secondary'}
                    disabled={saving}
                    loading={catalogActions.statusBusy}
                    onClick={() => void catalogActions.toggleActive(editingService)}
                  >
                    {editingService.isActive ? (
                      <Pause aria-hidden="true" className="max-sm:hidden" />
                    ) : (
                      <Play aria-hidden="true" className="max-sm:hidden" />
                    )}
                    {editingService.isActive ? 'Desactivar' : 'Activar'}
                  </Button>
                ) : null}
              </div>
              <div className="contents sm:flex sm:flex-wrap sm:justify-end sm:gap-2">
                <Button
                  type="button"
                  variant={editingService ? 'secondary' : 'ghost'}
                  disabled={saving}
                  onClick={() => guarded(() => handleFormOpenChange(false))}
                >
                  {editingService ? 'Cerrar' : 'Cancelar'}
                </Button>
                <Button
                  type="submit"
                  form="additional-service-form"
                  disabled={!isDirty && !!editingServiceId}
                  loading={saving}
                >
                  {editingService ? 'Guardar cambios' : 'Crear servicio'}
                </Button>
              </div>
            </div>
          }
        >
          <form
            id="additional-service-form"
            onSubmit={handleSubmit(onSubmit)}
            className="space-y-5"
            noValidate
          >
            <fieldset disabled={!canEdit} className="m-0 min-w-0 space-y-4 border-0 p-0">
              <div>
                <p className="portal-eyebrow">Información básica</p>
                <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  Define el servicio y su alcance comercial sin mezclar facturación ni inventario.
                </p>
              </div>

              <div className="space-y-4">
                <Input
                  label="Nombre"
                  {...register('name')}
                  placeholder="Ej. Instalación adicional, IP pública fija"
                  aria-invalid={errors.name ? 'true' : 'false'}
                  error={errors.name?.message}
                />

                <Controller
                  name="chargeType"
                  control={control}
                  render={({ field }) => (
                    <Select
                      label="Tipo de cobro"
                      name={field.name}
                      value={field.value}
                      onChange={(event) => field.onChange(event.target.value)}
                      onBlur={field.onBlur}
                      ref={field.ref}
                    >
                      {SERVICE_CHARGE_TYPES.map((chargeType) => (
                        <option key={chargeType} value={chargeType}>
                          {chargeTypeLabel(chargeType)}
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
                        required={!editingServiceId}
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
                      {editingServiceId && !field.value ? (
                        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          Este servicio no tiene un concepto de cobro registrado. Puedes asignarlo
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
                  placeholder="Describe el servicio y cuándo debe aplicarse en la operación comercial."
                  error={errors.description?.message}
                />
              </div>
            </fieldset>

            <section className="space-y-4">
              <div>
                <p className="portal-eyebrow">Configuración comercial</p>
                <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  Define precio vigente para cotización y disponibilidad en nuevas operaciones de la
                  empresa.
                </p>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                {editingService ? (
                  <CatalogPriceBlock
                    kind="service"
                    amount={editingService.basePrice}
                    since={currentSince}
                    timeZone={timeZone}
                    canChange={canEditPrice}
                    onChange={() => catalogActions.openPrice(editingService)}
                  />
                ) : (
                  <Input
                    label="Precio base (COP)"
                    helperText="Sin IVA. El IVA se suma al facturar."
                    disabled={!canEditPrice || saving}
                    type="number"
                    min={0}
                    step="100"
                    {...register('basePrice', { valueAsNumber: true })}
                    placeholder="0"
                    aria-invalid={errors.basePrice ? 'true' : 'false'}
                    error={errors.basePrice?.message}
                  />
                )}

                <Input
                  label="Cargo de instalación (COP)"
                  disabled={
                    !canEditPrice ||
                    saving ||
                    (!!editingService && editingService.basePrice == null)
                  }
                  helperText={
                    editingService && editingService.basePrice == null
                      ? 'Define el precio antes de cambiar la instalación.'
                      : 'Sin IVA. El IVA se suma al facturar.'
                  }
                  type="number"
                  min={0}
                  step="100"
                  {...register('installationFee', { valueAsNumber: true })}
                  placeholder="0"
                  aria-invalid={errors.installationFee ? 'true' : 'false'}
                  error={errors.installationFee?.message}
                />
              </div>

              <fieldset disabled={!canEdit} className="m-0 min-w-0 space-y-4 border-0 p-0">
                <Controller
                  name="vat"
                  control={control}
                  render={({ field }) => (
                    <CatalogVatTreatmentField
                      label="IVA del servicio"
                      helperText="Se aplica al facturar este servicio; por defecto, IVA general."
                      value={field.value}
                      error={errors.vat?.legalBasis?.message}
                      onChange={field.onChange}
                    />
                  )}
                />

                {editingService ? null : (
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
                <AlertTitle>No fue posible guardar el servicio</AlertTitle>
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}
          </form>
          {editingService && canReadPrices ? (
            <div className="mt-6">
              <CatalogPriceHistory
                itemId={editingService.id}
                name={editingService.name}
                kind="service"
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
