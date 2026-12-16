'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { CheckCircle2, CircleAlert, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  ConfirmDialog,
  DataList,
  DataListItem,
  EmptyState,
  Money,
  OperationalSidePeek,
  Panel,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableResultsStrip,
  TableRow,
} from '@iwana/ui';
import { CatalogItemType, DiscountType } from '@iwana/shared';
import {
  ApiError,
  COMMERCIAL_LIST_PAGE_SIZE,
  COMMERCIAL_PICKER_LIMIT,
  commercialApi,
  type CommercialBundle,
  type CommercialListMeta,
  type CommercialListParams,
  type CreateBundleDto,
  type PlanCatalogItem,
  type AdditionalProduct,
  type AdditionalService,
  type UpdateBundleDto,
} from '@/lib/api-client';
import { EMPTY_LIST_META } from '@/lib/list-meta';
import {
  CreateBundleForm,
  type BundleCatalogSelectableItem,
} from '@/components/commercial/CreateBundleForm';
import {
  applyCommercialOfferStatusToSearchParams,
  parseCommercialOfferStatusFromSearchParams,
} from '@/components/commercial/commercial-tab-params';
import { portalActiveCountBadgeVariant } from '@/lib/portal-status-badge-rules';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import { CompanyZoneScope, useCompanyZoneState } from '@/components/shared/company-zone';
import { formatValidityRange } from '@/components/commercial/commercial-validity';
import { CatalogStatusBadge } from '@/components/commercial/catalog/CatalogStatusBadge';
import { useCommercialFocusConsume } from '@/components/commercial/useCommercialFocusConsume';

interface BundlesManagerProps {
  canEdit: boolean;
  focusId?: string | null | undefined;
  onFocusConsumed?: (() => void) | undefined;
}

const BUNDLE_FORM_ID = 'bundle-form';

const BUNDLE_RESOURCE = { singular: 'combo', plural: 'combos' } as const;

function renderDiscount(bundle: CommercialBundle) {
  if (bundle.discountType === DiscountType.PERCENTAGE) {
    return `${Number(bundle.discountValue)}%`;
  }

  return <Money value={Number(bundle.discountValue)} />;
}

function mapLoadError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) {
      return 'No tienes acceso para consultar los combos.';
    }

    return error.message;
  }

  return 'No fue posible cargar los combos de la empresa.';
}

function mapActionError(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }

  return 'No fue posible desactivar el combo. Intenta de nuevo.';
}

/** Una sola lectura de la zona de la empresa para el listado y el formulario de vigencia. */
export function BundlesManager(props: BundlesManagerProps) {
  return (
    <CompanyZoneScope>
      <BundlesManagerContent {...props} />
    </CompanyZoneScope>
  );
}

function BundlesManagerContent({ canEdit, focusId = null, onFocusConsumed }: BundlesManagerProps) {
  const zoneState = useCompanyZoneState();
  const timeZone = zoneState.status === 'ready' ? zoneState.timeZone : null;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const offerStatusFilter = parseCommercialOfferStatusFromSearchParams(searchParams);

  const [bundles, setBundles] = useState<CommercialBundle[]>([]);
  const [availableItems, setAvailableItems] = useState<BundleCatalogSelectableItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isPeekOpen, setIsPeekOpen] = useState(false);
  const [editingBundle, setEditingBundle] = useState<CommercialBundle | null>(null);
  const [deletingBundleId, setDeletingBundleId] = useState<string | null>(null);
  const panelTitleRef = useRef<HTMLHeadingElement | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<{
    id: string;
    name: string;
  } | null>(null);

  const isEditMode = editingBundle !== null;

  const activeBundles = useMemo(() => bundles.filter((bundle) => bundle.isActive), [bundles]);

  const visibleBundles = bundles;

  const clearExpiringFilter = () => {
    const nextSearchParams = new URLSearchParams(searchParams.toString());
    applyCommercialOfferStatusToSearchParams(nextSearchParams, null);
    const nextQuery = nextSearchParams.toString();
    router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
  };

  const [meta, setMeta] = useState<CommercialListMeta | null>(null);
  const [listParams, setListParams] = useState<CommercialListParams>({
    limit: COMMERCIAL_LIST_PAGE_SIZE,
  });

  function buildBundleListParams(): CommercialListParams {
    const params: CommercialListParams = { limit: COMMERCIAL_LIST_PAGE_SIZE };
    if (offerStatusFilter === 'expiring') {
      params.offerStatus = 'expiring';
    }
    return params;
  }

  const loadOfferCatalog = async () => {
    const picker = { limit: COMMERCIAL_PICKER_LIMIT, isActive: true as const };
    const [plans, products, services] = await Promise.all([
      commercialApi.getPlans(picker),
      commercialApi.getAdditionalProducts(picker),
      commercialApi.getAdditionalServices(picker),
    ]);

    const normalizedItems: BundleCatalogSelectableItem[] = [
      ...plans.data.map((item: PlanCatalogItem) => ({
        id: item.id,
        name: item.name,
        type: CatalogItemType.PLAN,
        isActive: item.isActive,
      })),
      ...products.data.map((item: AdditionalProduct) => ({
        id: item.id,
        name: item.name,
        type: CatalogItemType.PRODUCT,
        isActive: item.isActive,
      })),
      ...services.data.map((item: AdditionalService) => ({
        id: item.id,
        name: item.name,
        type: CatalogItemType.SERVICE,
        isActive: item.isActive,
      })),
    ].filter((item) => item.isActive);

    setAvailableItems(normalizedItems);
  };

  const loadBundles = useCallback(async (params: CommercialListParams, append = false) => {
    // En append solo se marca loadingMore: la tabla permanece visible durante la paginación.
    if (append) {
      setLoadingMore(true);
    } else {
      setIsLoading(true);
      // El filtro de ofertas cambia la ventana; el cursor solo vive en memoria.
      setBundles([]);
      setMeta(null);
    }
    setLoadError(null);
    setActionError(null);

    try {
      const result = await commercialApi.getBundles(params);
      const page = result.data ?? [];
      setBundles((prev) => (append ? [...prev, ...page] : page));
      setMeta(result.meta ?? { ...EMPTY_LIST_META, nextCursor: null, total: page.length });
      setListParams(params);
      if (!append) {
        await loadOfferCatalog();
      }
    } catch (error) {
      setLoadError(mapLoadError(error));
    } finally {
      setIsLoading(false);
      setLoadingMore(false);
    }
  }, []);

  const handleLoadMore = () => {
    if (meta?.nextCursor) {
      void loadBundles({ ...listParams, cursor: meta.nextCursor }, true);
    }
  };

  useEffect(() => {
    void loadBundles(buildBundleListParams());
  }, [loadBundles, offerStatusFilter]);

  function openCreatePeek() {
    setEditingBundle(null);
    setFormError(null);
    setActionError(null);
    setSuccessMessage(null);
    setIsPeekOpen(true);
  }

  function openEditPeek(bundle: CommercialBundle) {
    setEditingBundle(bundle);
    setFormError(null);
    setActionError(null);
    setSuccessMessage(null);
    setIsPeekOpen(true);
  }

  function handlePeekClose() {
    setIsPeekOpen(false);
    setEditingBundle(null);
    setFormError(null);
  }

  useCommercialFocusConsume({
    focusId,
    isLoading,
    items: bundles,
    getId: (item) => item.id,
    onMatch: (bundle) => {
      if (canEdit) {
        openEditPeek(bundle);
      }
      const row = document.querySelector(`[data-commercial-focus="${bundle.id}"]`);
      if (row instanceof HTMLElement && typeof row.scrollIntoView === 'function') {
        row.scrollIntoView({ block: 'nearest' });
      }
    },
    onFocusConsumed,
  });

  const handleSubmitBundle = async (dto: CreateBundleDto | UpdateBundleDto) => {
    setIsSubmitting(true);
    setFormError(null);

    try {
      if (editingBundle) {
        await commercialApi.updateBundle(editingBundle.id, dto as UpdateBundleDto);
        handlePeekClose();
        setSuccessMessage('Combo actualizado.');
        void loadBundles(buildBundleListParams());
        return;
      }

      await commercialApi.createBundle(dto as CreateBundleDto);
      handlePeekClose();
      setSuccessMessage('Combo creado.');
      void loadBundles(buildBundleListParams());
    } catch (error) {
      if (error instanceof ApiError) {
        setFormError(error.message);
      } else {
        setFormError(
          isEditMode
            ? 'No fue posible guardar el combo. Intenta de nuevo.'
            : 'No fue posible crear el combo. Intenta de nuevo.',
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeactivateBundle = async () => {
    if (!deactivateTarget) return;

    setDeletingBundleId(deactivateTarget.id);
    setActionError(null);

    try {
      await commercialApi.deactivateBundle(deactivateTarget.id);
      setDeactivateTarget(null);
      setSuccessMessage('Combo desactivado.');
      void loadBundles(buildBundleListParams());
    } catch (error) {
      setActionError(mapActionError(error));
    } finally {
      setDeletingBundleId(null);
    }
  };

  const hasMore = meta?.nextCursor != null;
  const totalBundles = meta?.total ?? bundles.length;

  const showLoadErrorOnly = Boolean(loadError) && bundles.length === 0 && !isLoading;

  // El control del filtro vive fuera de la lista: un error no debe esconderlo.
  const expiringFilterBanner =
    offerStatusFilter === 'expiring' ? (
      <Alert
        variant="info"
        action={
          <Button type="button" variant="ghost" size="sm" onClick={clearExpiringFilter}>
            Quitar filtro
          </Button>
        }
      >
        <AlertTitle>Filtro activo</AlertTitle>
        <AlertDescription>Mostrando combos que vencen en los próximos 7 días.</AlertDescription>
      </Alert>
    ) : null;

  const successAlert = successMessage ? (
    <Alert variant="success" icon={<CheckCircle2 />} onClose={() => setSuccessMessage(null)}>
      <AlertTitle>Operación completada</AlertTitle>
      <AlertDescription>{successMessage}</AlertDescription>
    </Alert>
  ) : null;

  function renderRowActions(bundle: CommercialBundle) {
    return (
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => openEditPeek(bundle)}
          aria-label={`Editar combo ${bundle.name}`}
        >
          <Pencil aria-hidden="true" />
          Editar
        </Button>
        <Button
          type="button"
          variant="softDestructive"
          size="sm"
          disabled={deletingBundleId === bundle.id || !bundle.isActive}
          loading={deletingBundleId === bundle.id}
          onClick={() => {
            setActionError(null);
            setDeactivateTarget({ id: bundle.id, name: bundle.name });
          }}
        >
          <Trash2 aria-hidden="true" />
          Desactivar
        </Button>
      </div>
    );
  }

  return (
    <Panel
      padding="none"
      titleRef={panelTitleRef}
      title="Combos"
      description="Administra combos compuestos con descuentos y vigencia."
      actions={
        <>
          <Badge variant={portalActiveCountBadgeVariant}>
            {activeBundles.length} activo{activeBundles.length === 1 ? '' : 's'}
          </Badge>
          {canEdit && (
            <Button onClick={openCreatePeek}>
              <Plus aria-hidden="true" />
              Crear combo
            </Button>
          )}
        </>
      }
    >
      {isLoading ? (
        <div className="space-y-2 p-4 md:p-5" aria-busy="true">
          <SkeletonBlock className="h-10 rounded-xl" />
          <SkeletonBlock className="h-12 rounded-xl" />
          <SkeletonBlock className="h-12 rounded-xl" />
          <SkeletonBlock className="h-12 rounded-xl" />
        </div>
      ) : showLoadErrorOnly ? (
        <div className="space-y-4 p-4 md:p-5">
          {expiringFilterBanner}
          <Alert
            variant="error"
            icon={<CircleAlert />}
            action={
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void loadBundles(buildBundleListParams())}
              >
                Reintentar
              </Button>
            }
          >
            <AlertTitle>No fue posible cargar combos</AlertTitle>
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        </div>
      ) : offerStatusFilter === 'expiring' && bundles.length === 0 ? (
        <div className="space-y-4 p-4 md:p-5">
          {successAlert}
          <EmptyState
            variant="embedded"
            title="Sin combos que vencen pronto"
            message="No hay combos con vigencia en los próximos 7 días."
            action={
              <Button type="button" variant="secondary" size="sm" onClick={clearExpiringFilter}>
                Quitar filtro
              </Button>
            }
          />
        </div>
      ) : bundles.length === 0 ? (
        <EmptyState
          variant="block"
          title="Sin combos creados"
          message='Usa "Crear combo" para iniciar tu oferta compuesta.'
          icon={<CheckCircle2 />}
          {...(canEdit
            ? {
                action: (
                  <Button onClick={openCreatePeek}>
                    <Plus aria-hidden="true" />
                    Crear combo
                  </Button>
                ),
              }
            : {})}
        />
      ) : (
        <>
          {successAlert || (actionError && !deactivateTarget) || expiringFilterBanner ? (
            <div className="space-y-3 px-4 pt-4 md:px-5">
              {successAlert}

              {actionError && !deactivateTarget && (
                <Alert variant="error" icon={<CircleAlert />} onClose={() => setActionError(null)}>
                  <AlertTitle>No fue posible completar la acción</AlertTitle>
                  <AlertDescription>{actionError}</AlertDescription>
                </Alert>
              )}

              {expiringFilterBanner}
            </div>
          ) : null}

          <TableResultsStrip
            loadMoreCount={{
              shown: hasMore ? visibleBundles.length : totalBundles,
              total: totalBundles,
              resource: BUNDLE_RESOURCE,
            }}
          />

          <Table caption="Combos del catálogo" fixedColumn="wide" className="max-md:hidden">
            <TableHeader>
              <TableRow>
                <TableHead fixed>Combo</TableHead>
                <TableHead align="right">Ítems</TableHead>
                <TableHead align="right">Descuento</TableHead>
                <TableHead>Vigencia</TableHead>
                <TableHead>Estado</TableHead>
                {canEdit && <TableHead>Acciones</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleBundles.map((bundle) => (
                <TableRow
                  key={bundle.id}
                  data-commercial-focus={bundle.id}
                  data-focused={focusId === bundle.id ? 'true' : undefined}
                  inactive={!bundle.isActive}
                  selected={focusId === bundle.id}
                >
                  <TableCell fixed>
                    <p className="font-medium">{bundle.name}</p>
                    {bundle.description && (
                      <p className="mt-1 max-w-md text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        {bundle.description}
                      </p>
                    )}
                  </TableCell>
                  <TableCell numeric>{bundle.itemCount ?? 0}</TableCell>
                  <TableCell numeric>{renderDiscount(bundle)}</TableCell>
                  <TableCell>
                    {formatValidityRange(bundle.validFrom, bundle.validTo, timeZone)}
                  </TableCell>
                  <TableCell>
                    <CatalogStatusBadge isActive={bundle.isActive} />
                  </TableCell>
                  {canEdit && <TableCell>{renderRowActions(bundle)}</TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <DataList label="Combos del catálogo">
            {visibleBundles.map((bundle) => (
              <DataListItem
                key={bundle.id}
                title={bundle.name}
                subtitle={bundle.description ?? undefined}
                selected={focusId === bundle.id}
                actions={canEdit ? renderRowActions(bundle) : null}
                meta={<CatalogStatusBadge isActive={bundle.isActive} />}
                fields={[
                  { label: 'Ítems', value: String(bundle.itemCount ?? 0) },
                  { label: 'Descuento', value: renderDiscount(bundle) },
                  {
                    label: 'Vigencia',
                    value: formatValidityRange(bundle.validFrom, bundle.validTo, timeZone),
                  },
                ]}
              />
            ))}
          </DataList>

          <OperationsLoadMore
            hasMore={hasMore}
            onLoadMore={handleLoadMore}
            loading={loadingMore}
            resourceLabel="combos"
            shown={visibleBundles.length}
            total={totalBundles}
          />
        </>
      )}

      <OperationalSidePeek
        open={isPeekOpen}
        onOpenChange={(next) => {
          if (!next) handlePeekClose();
        }}
        busy={isSubmitting}
        returnFocusFallbackRef={panelTitleRef}
        eyebrow="Ofertas"
        title={isEditMode ? 'Editar combo' : 'Crear combo'}
        description={
          isEditMode
            ? 'Actualiza el descuento y la vigencia del combo. La composición de ítems no se modifica aquí.'
            : 'Define una oferta compuesta con descuento y vigencia para el catálogo comercial.'
        }
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" disabled={isSubmitting} onClick={handlePeekClose}>
              Cancelar
            </Button>
            <Button
              type="submit"
              form={BUNDLE_FORM_ID}
              disabled={!canEdit || !timeZone}
              loading={isSubmitting}
            >
              {isEditMode ? 'Guardar' : 'Crear combo'}
            </Button>
          </div>
        }
      >
        <CreateBundleForm
          formId={BUNDLE_FORM_ID}
          open={isPeekOpen}
          canEdit={canEdit}
          isSubmitting={isSubmitting}
          serverError={formError}
          availableItems={availableItems}
          mode={isEditMode ? 'edit' : 'create'}
          initialBundle={editingBundle}
          onSubmit={handleSubmitBundle}
        />
      </OperationalSidePeek>

      <ConfirmDialog
        open={!!deactivateTarget}
        onOpenChange={(open) => {
          if (!open) {
            setDeactivateTarget(null);
            setActionError(null);
          }
        }}
        title="Desactivar combo"
        description={
          <>
            ¿Desactivar <strong>{deactivateTarget?.name}</strong>? Podrás reactivarlo más adelante
            si el catálogo lo permite.
          </>
        }
        confirmLabel="Desactivar"
        tone="destructive"
        loading={!!deletingBundleId}
        onConfirm={() => void handleDeactivateBundle()}
      >
        {actionError ? (
          <Alert variant="error" icon={<CircleAlert />}>
            <AlertTitle>No fue posible desactivar</AlertTitle>
            <AlertDescription>{actionError}</AlertDescription>
          </Alert>
        ) : null}
      </ConfirmDialog>
    </Panel>
  );
}
