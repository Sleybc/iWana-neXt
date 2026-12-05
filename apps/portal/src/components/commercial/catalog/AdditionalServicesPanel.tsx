'use client';

import { PortalActionHintButton } from '@/components/shared/PortalActionHintButton';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { CheckCircle2, CircleAlert, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  Badge,
  Button,
  CheckboxCard,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  cn,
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
import {
  getPortalActiveBadgeVariant,
  portalActiveCountBadgeVariant,
} from '@/lib/portal-status-badge-rules';
import {
  hasMissingCurrentPrice,
  MissingCurrentPriceBadge,
} from '@/components/commercial/catalog/MissingCurrentPriceBadge';
import {
  PortalAlert,
  PortalDataTableHead,
  PortalEmptyState,
  PortalFilterChip,
  PortalPanel,
  PortalResultsStrip,
  PortalSearchField,
  PortalSidePeek,
  PortalSkeletonBlock,
  PortalSuccessAlert,
  PortalTablePagination,
  portalDataTableBodyClassName,
  portalDataTableCellClassName,
  portalDataTableHeadRowClassName,
  portalDataTableInactiveRowClassName,
  portalDataTableShellClassName,
  portalTableRowHoverClassName,
  portalTextareaClassName,
} from '@/components/shared/portal-ui';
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

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(value);
}

export function AdditionalServicesPanel({
  canEdit,
  canEditPrice = canEdit,
  focusId = null,
  onFocusConsumed,
}: AdditionalServicesPanelProps) {
  // Crear registra estructura y precio: pide los dos permisos.
  const canCreate = canEdit && canEditPrice;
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
  const [deleting, setDeleting] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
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
  const [debouncedSearch, setDebouncedSearch] = useState(filtersFromUrl.q);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(() => setDebouncedSearch(searchValue), 300);
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, [searchValue]);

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
          basePrice: values.basePrice,
          installationFee: values.installationFee,
          isActive: values.isActive,
          ...(values.vatConcept ? { vatConcept: values.vatConcept } : {}),
          vatTreatment: vat.treatment,
          vatLegalBasis: vat.legalBasis,
        };
        await commercialApi.updateAdditionalService(
          editingServiceId,
          restrictCatalogUpdate(dto, { structure: canEdit, price: canEditPrice }),
        );
        setSuccessMessage('Servicio actualizado.');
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

      void loadServices(
        buildServiceListParams({
          q: debouncedSearch,
          status: statusFilter,
          charge: chargeTypeFilter,
          ...(missingVatConceptFilter ? { missingVatConcept: true } : {}),
        }),
      );
      handleFormOpenChange(false);
    } catch {
      setFormError('No se pudo guardar el servicio.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;

    setDeleting(deleteTarget.id);
    setActionError(null);

    try {
      await commercialApi.deleteAdditionalService(deleteTarget.id);
      setDeleteTarget(null);
      setSuccessMessage('Servicio eliminado.');
      void loadServices(
        buildServiceListParams({
          q: debouncedSearch,
          status: statusFilter,
          charge: chargeTypeFilter,
          ...(missingVatConceptFilter ? { missingVatConcept: true } : {}),
        }),
      );
    } catch {
      setActionError('No se pudo eliminar el servicio.');
    } finally {
      setDeleting(null);
    }
  }

  const hasMore = meta?.nextCursor != null;
  const totalServices = meta?.total ?? services.length;
  const activeServicesCount = services.filter((service) => service.isActive).length;
  const inactiveServicesCount = totalServices - activeServicesCount;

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

  const resourceWord = totalServices === 1 ? 'servicio' : 'servicios';
  const resultsLabel = hasMore
    ? `${filteredServices.length} de ${totalServices} ${resourceWord}`
    : `${totalServices} ${resourceWord}`;

  // Con la primera carga hecha, recargar no desmonta los filtros: solo la lista muestra su esqueleto.
  const loadingSkeleton = (
    <div className="space-y-2" aria-busy="true">
      <PortalSkeletonBlock className="h-10 rounded-xl" />
      <PortalSkeletonBlock className="h-12 rounded-xl" />
      <PortalSkeletonBlock className="h-12 rounded-xl" />
      <PortalSkeletonBlock className="h-12 rounded-xl" />
    </div>
  );

  // El error vive en la zona de la lista: los filtros siguen montados para corregir el que lo causó.
  const loadErrorAlert = loadError ? (
    <PortalAlert
      variant="error"
      title="No fue posible cargar servicios"
      description={loadError}
      icon={CircleAlert}
      action={
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => {
            if (services.length > 0) handleLoadMore();
            else
              void loadServices(
                buildServiceListParams({
                  q: debouncedSearch,
                  status: statusFilter,
                  charge: chargeTypeFilter,
                  ...(missingVatConceptFilter ? { missingVatConcept: true } : {}),
                }),
              );
          }}
        >
          Reintentar
        </Button>
      }
    />
  ) : null;

  return (
    <PortalPanel
      eyebrow="Catálogo"
      title="Servicios"
      description="Administra servicios complementarios, tipos de cobro y tarifas."
      actions={
        <>
          <Badge variant={portalActiveCountBadgeVariant}>
            {activeServicesCount} activo{activeServicesCount === 1 ? '' : 's'}
          </Badge>
          <Badge variant="neutral">
            {inactiveServicesCount} inactivo{inactiveServicesCount === 1 ? '' : 's'}
          </Badge>
          {canCreate && (
            <Button variant="primary" onClick={openCreateForm}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Agregar servicio
            </Button>
          )}
        </>
      }
      contentClassName="space-y-4"
    >
      {loading && !hasLoaded ? (
        loadingSkeleton
      ) : services.length === 0 && !hasActiveFilters && !loading && !loadError ? (
        <PortalEmptyState
          title="Aún no hay servicios"
          description="Crea el primero para definir cobros únicos, recurrentes o bajo demanda."
          icon={CheckCircle2}
          {...(canCreate
            ? {
                action: (
                  <Button variant="primary" onClick={openCreateForm}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Agregar servicio
                  </Button>
                ),
              }
            : {})}
        />
      ) : (
        <div className="space-y-6">
          {successMessage ? (
            <PortalSuccessAlert
              message={successMessage}
              onDismiss={() => setSuccessMessage(null)}
            />
          ) : null}

          {actionError && !deleteTarget && (
            <PortalAlert
              variant="error"
              title="No fue posible completar la acción"
              description={actionError}
              icon={CircleAlert}
              action={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setActionError(null)}
                >
                  Cerrar
                </Button>
              }
            />
          )}

          <div className="grid gap-3 lg:grid-cols-[minmax(0,1.8fr)_220px_220px_220px_auto] lg:items-end">
            <PortalSearchField
              id="service-search"
              label="Buscar servicio"
              placeholder="Buscar por nombre, descripción o tipo de cobro"
              value={searchValue}
              onChange={(value) => updateFilters({ q: value })}
            />

            <Select
              id="service-status-filter"
              label="Estado"
              value={statusFilter}
              onChange={(event) =>
                updateFilters({ status: event.target.value as CatalogStatusFilter })
              }
              className="h-12"
            >
              <option value="ALL">Todos</option>
              <option value="ACTIVE">Activos</option>
              <option value="INACTIVE">Inactivos</option>
            </Select>

            <PortalFilterChip
              active={missingVatConceptFilter}
              onClick={() => updateFilters({ missingVatConcept: !missingVatConceptFilter })}
              className="min-h-12 px-4"
            >
              Sin concepto fiscal
            </PortalFilterChip>

            <Select
              id="service-charge-filter"
              label="Tipo de cobro"
              value={chargeTypeFilter}
              onChange={(event) => updateFilters({ charge: event.target.value })}
              className="h-12"
            >
              <option value="ALL">Todos</option>
              {SERVICE_CHARGE_TYPES.map((chargeType) => (
                <option key={chargeType} value={chargeType}>
                  {chargeTypeLabel(chargeType)}
                </option>
              ))}
            </Select>

            {hasActiveFilters && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={clearFilters}
                className="h-12 px-4"
              >
                Limpiar filtros
              </Button>
            )}
          </div>

          {loading || loadError ? null : (
            <PortalResultsStrip badge={<Badge variant="neutral">{resultsLabel}</Badge>} />
          )}

          {loading ? null : loadErrorAlert}

          {loading ? (
            loadingSkeleton
          ) : services.length === 0 && loadError ? null : filteredServices.length === 0 ? (
            <PortalEmptyState
              title="No hay servicios para los filtros seleccionados"
              description="Ajusta la búsqueda, estado o tipo de cobro para recuperar resultados."
              icon={CircleAlert}
              action={
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={clearFilters}
                  className="h-12 px-4"
                >
                  Limpiar filtros
                </Button>
              }
            />
          ) : (
            <div className={portalDataTableShellClassName}>
              <div className="overflow-x-auto">
                <table className="min-w-full">
                  <thead className={portalDataTableHeadRowClassName}>
                    <tr>
                      <PortalDataTableHead>Servicio</PortalDataTableHead>
                      <PortalDataTableHead>Tipo de cobro</PortalDataTableHead>
                      <PortalDataTableHead>Precio vigente</PortalDataTableHead>
                      <PortalDataTableHead>Estado</PortalDataTableHead>
                      <PortalDataTableHead>Actualización</PortalDataTableHead>
                      {(canEdit || canEditPrice) && (
                        <PortalDataTableHead className="w-40">Acciones</PortalDataTableHead>
                      )}
                    </tr>
                  </thead>
                  <tbody className={portalDataTableBodyClassName}>
                    {filteredServices.map((service) => (
                      <tr
                        key={service.id}
                        className={cn(
                          portalTableRowHoverClassName,
                          !service.isActive && portalDataTableInactiveRowClassName,
                        )}
                      >
                        <td className={portalDataTableCellClassName}>
                          <div className="space-y-1">
                            <p className="font-semibold text-gray-900 dark:text-white">
                              {service.name}
                            </p>
                            <p className="text-xs text-gray-500 dark:text-gray-400">
                              {service.description?.trim() || 'Sin descripción operativa.'}
                            </p>
                          </div>
                        </td>
                        <td className={portalDataTableCellClassName}>
                          {chargeTypeLabel(service.chargeType)}
                        </td>
                        <td className={portalDataTableCellClassName}>
                          <div className="space-y-1">
                            <p className="font-mono font-medium tabular-nums text-gray-900 dark:text-white">
                              {hasMissingCurrentPrice(service) ? (
                                <MissingCurrentPriceBadge />
                              ) : (
                                formatCurrency(service.basePrice ?? 0)
                              )}
                            </p>
                            <p className="font-mono text-xs tabular-nums text-gray-500 dark:text-gray-400">
                              Instalación: {formatCurrency(service.installationFee)}
                            </p>
                            <p className="text-xs text-gray-500 dark:text-gray-400">
                              {catalogVatTreatmentLabel(service.vatTreatment)}
                            </p>
                          </div>
                        </td>
                        <td className={portalDataTableCellClassName}>
                          <Badge
                            variant={getPortalActiveBadgeVariant(service.isActive)}
                            className="text-xs"
                          >
                            {service.isActive ? 'Activo' : 'Inactivo'}
                          </Badge>
                        </td>
                        <td className={portalDataTableCellClassName}>
                          {new Date(service.updatedAt).toLocaleDateString('es-CO', {
                            year: 'numeric',
                            month: '2-digit',
                            day: '2-digit',
                          })}
                        </td>
                        {(canEdit || canEditPrice) && (
                          <td className={portalDataTableCellClassName}>
                            <div className="flex flex-wrap items-center gap-2">
                              <PortalActionHintButton
                                variant="secondary"
                                aria-label={`Editar servicio ${service.name}`}
                                hint="Editar"
                                onClick={() => openEditForm(service)}
                              >
                                <Pencil className="h-4 w-4" aria-hidden="true" />
                              </PortalActionHintButton>
                              {canEdit && (
                                <PortalActionHintButton
                                  variant="softDestructive"
                                  aria-label={`Eliminar servicio ${service.name}`}
                                  hint="Eliminar"
                                  onClick={() => {
                                    setActionError(null);
                                    setDeleteTarget({ id: service.id, name: service.name });
                                  }}
                                  disabled={deleting === service.id}
                                  loading={deleting === service.id}
                                >
                                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                                </PortalActionHintButton>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PortalTablePagination
                hasMore={hasMore}
                onLoadMore={handleLoadMore}
                loading={loadingMore}
                resourceLabel="servicios"
                shown={filteredServices.length}
                total={totalServices}
              />
            </div>
          )}
        </div>
      )}

      <PortalSidePeek
        open={isFormOpen}
        onClose={() => handleFormOpenChange(false)}
        eyebrow="Catálogo comercial"
        title={editingServiceId ? 'Editar servicio' : 'Crear servicio'}
        description={
          editingServiceId
            ? 'Actualiza la información básica y la configuración comercial del servicio.'
            : 'Agrega un servicio comercial al catálogo maestro de la empresa.'
        }
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={() => handleFormOpenChange(false)}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              form="additional-service-form"
              disabled={!isDirty && !!editingServiceId}
              loading={saving}
            >
              Guardar
            </Button>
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
              <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                Define el servicio y su alcance comercial sin mezclar facturación ni inventario.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <Input
                  label="Nombre"
                  {...register('name')}
                  placeholder="Ej. Instalación adicional, IP pública fija"
                  aria-invalid={errors.name ? 'true' : 'false'}
                />
                {errors.name && (
                  <p className="mt-1 text-sm text-error-600">{errors.name.message}</p>
                )}
              </div>

              <Controller
                name="chargeType"
                control={control}
                render={({ field }) => (
                  <Select
                    label="Tipo de cobro"
                    className="h-11"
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
                      className="h-11"
                      name={field.name}
                      value={field.value}
                      onChange={(event) => field.onChange(event.target.value)}
                      onBlur={field.onBlur}
                      ref={field.ref}
                      {...(errors.vatConcept?.message ? { error: errors.vatConcept.message } : {})}
                    >
                      <option value="">Selecciona un concepto</option>
                      {VAT_CONCEPT_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                    {vatConceptNotice(field.value) ? (
                      <PortalAlert
                        variant="warning"
                        title={vatConceptNotice(field.value)!}
                        live="off"
                      />
                    ) : null}
                    {editingServiceId && !field.value ? (
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        Este servicio no tiene un concepto de cobro registrado. Puedes asignarlo
                        aquí; los demás cambios se guardan sin inventar uno.
                      </p>
                    ) : null}
                  </div>
                )}
              />

              <div>
                <label htmlFor="service-description" className="portal-eyebrow-muted">
                  Descripción corta
                </label>
                <textarea
                  id="service-description"
                  {...register('description')}
                  rows={4}
                  placeholder="Describe el servicio y cuándo debe aplicarse en la operación comercial."
                  className={`mt-2 ${portalTextareaClassName}`}
                />
                {errors.description && (
                  <p className="mt-1 text-sm text-error-600">{errors.description.message}</p>
                )}
              </div>
            </div>
          </fieldset>

          <section className="space-y-4">
            <div>
              <p className="portal-eyebrow">Configuración comercial</p>
              <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                Define precio vigente para cotización y disponibilidad en nuevas operaciones de la
                empresa.
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <Input
                  label="Precio base (COP)"
                  disabled={!canEditPrice || saving}
                  type="number"
                  min={0}
                  step="100"
                  {...register('basePrice', { valueAsNumber: true })}
                  placeholder="0"
                  aria-invalid={errors.basePrice ? 'true' : 'false'}
                />
                {errors.basePrice && (
                  <p className="mt-1 text-sm text-error-600">{errors.basePrice.message}</p>
                )}
              </div>

              <div>
                <Input
                  label="Cargo de instalación (COP)"
                  disabled={!canEditPrice || saving}
                  type="number"
                  min={0}
                  step="100"
                  {...register('installationFee', { valueAsNumber: true })}
                  placeholder="0"
                  aria-invalid={errors.installationFee ? 'true' : 'false'}
                />
                {errors.installationFee && (
                  <p className="mt-1 text-sm text-error-600">{errors.installationFee.message}</p>
                )}
              </div>
            </div>

            <fieldset disabled={!canEdit} className="m-0 min-w-0 space-y-4 border-0 p-0">
              <Controller
                name="vat"
                control={control}
                render={({ field }) => (
                  <CatalogVatTreatmentField
                    label="IVA del servicio"
                    helperText="Se aplica al facturar este servicio; por defecto, IVA general del 19 %."
                    value={field.value}
                    error={errors.vat?.legalBasis?.message}
                    onChange={field.onChange}
                  />
                )}
              />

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
            </fieldset>
          </section>

          {formError && (
            <PortalAlert
              variant="error"
              title="No fue posible guardar el servicio"
              description={formError}
              icon={CircleAlert}
            />
          )}
        </form>
      </PortalSidePeek>

      <Dialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
            setActionError(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Eliminar servicio</DialogTitle>
            <DialogDescription>
              ¿Eliminar <strong>{deleteTarget?.name}</strong>? Esta acción es irreversible.
            </DialogDescription>
          </DialogHeader>
          {actionError && (
            <PortalAlert
              variant="error"
              title="No fue posible eliminar"
              description={actionError}
              icon={CircleAlert}
              className="mt-3"
            />
          )}
          <div className="mt-4 flex justify-end gap-2">
            <Button
              variant="ghost"
              disabled={!!deleting}
              onClick={() => {
                setDeleteTarget(null);
                setActionError(null);
              }}
            >
              Cancelar
            </Button>
            <Button variant="destructive" onClick={() => void handleDelete()} loading={!!deleting}>
              Eliminar
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </PortalPanel>
  );
}
