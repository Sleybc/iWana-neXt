'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, CircleAlert, Pencil, Plus } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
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
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import { CompanyZoneScope, useCompanyZoneState } from '@/components/shared/company-zone';
import { OfferDeactivateDialog } from '@/components/commercial/OfferDeactivateDialog';
import { OfferFilterBar } from '@/components/commercial/OfferFilterBar';
import { OfferStateButton } from '@/components/commercial/OfferStateButton';
import { ValidityBadge } from '@/components/commercial/ValidityBadge';
import { useOfferActivation } from '@/components/commercial/useOfferActivation';
import { useOfferFilters } from '@/components/commercial/useOfferFilters';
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
  if (error instanceof ApiError && error.status === 403) {
    return 'No tienes acceso para consultar los combos.';
  }

  return 'Revisa la conexión e inténtalo de nuevo. Si el problema sigue, avisa al equipo de sistemas.';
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
  const { offerState, atRisk, setOfferState, setAtRisk, clearFilters } = useOfferFilters();

  const [bundles, setBundles] = useState<CommercialBundle[]>([]);
  const [availableItems, setAvailableItems] = useState<BundleCatalogSelectableItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isPeekOpen, setIsPeekOpen] = useState(false);
  const [editingBundle, setEditingBundle] = useState<CommercialBundle | null>(null);
  const panelTitleRef = useRef<HTMLHeadingElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const [focusFirstChip, setFocusFirstChip] = useState(false);

  const isEditMode = editingBundle !== null;

  const visibleBundles = bundles;

  const [meta, setMeta] = useState<CommercialListMeta | null>(null);
  const [listParams, setListParams] = useState<CommercialListParams>({
    limit: COMMERCIAL_LIST_PAGE_SIZE,
  });

  function buildBundleListParams(): CommercialListParams {
    const params: CommercialListParams = { limit: COMMERCIAL_LIST_PAGE_SIZE, offerState };
    if (atRisk) {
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

  const loadBundles = useCallback(
    async (params: CommercialListParams, mode: 'replace' | 'append' | 'refresh' = 'replace') => {
      const append = mode === 'append';
      // En append solo se marca loadingMore: la tabla permanece visible durante la paginación.
      // En refresh (tras activar o desactivar) la tabla no se vacía, para no perder el foco.
      if (append) {
        setLoadingMore(true);
      } else if (mode === 'replace') {
        setIsLoading(true);
        // El filtro de ofertas cambia la ventana; el cursor solo vive en memoria.
        setBundles([]);
        setMeta(null);
      }
      setLoadError(null);

      try {
        const result = await commercialApi.getBundles(params);
        const page = result.data ?? [];
        setBundles((prev) => (append ? [...prev, ...page] : page));
        setMeta(result.meta ?? { ...EMPTY_LIST_META, nextCursor: null, total: page.length });
        setListParams(params);
        if (mode === 'replace') {
          await loadOfferCatalog();
        }
      } catch (error) {
        setLoadError(mapLoadError(error));
      } finally {
        setIsLoading(false);
        setLoadingMore(false);
      }
    },
    [],
  );

  const handleLoadMore = () => {
    if (meta?.nextCursor) {
      void loadBundles({ ...listParams, cursor: meta.nextCursor }, 'append');
    }
  };

  useEffect(() => {
    void loadBundles(buildBundleListParams());
  }, [loadBundles, offerState, atRisk]);

  // «Quitar filtros» devuelve el foco al chip «Todos» (el pulsado del grupo de estado).
  useEffect(() => {
    if (!focusFirstChip || isLoading || offerState !== 'all' || atRisk) return;
    setFocusFirstChip(false);
    toolbarRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
  }, [focusFirstChip, isLoading, offerState, atRisk]);

  const activation = useOfferActivation({
    feminine: false,
    noun: 'combo',
    setActive: (id, isActive) => commercialApi.setBundleActive(id, isActive),
    refresh: () => loadBundles(buildBundleListParams(), 'refresh'),
    onSuccess: setSuccessMessage,
    fallbackFocusRef: panelTitleRef,
  });

  function openCreatePeek() {
    setEditingBundle(null);
    setFormError(null);
    setSuccessMessage(null);
    setIsPeekOpen(true);
  }

  function openEditPeek(bundle: CommercialBundle) {
    setEditingBundle(bundle);
    setFormError(null);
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
        setSuccessMessage(`Cambios guardados en «${editingBundle.name}».`);
        void loadBundles(buildBundleListParams());
        return;
      }

      await commercialApi.createBundle(dto as CreateBundleDto);
      handlePeekClose();
      setSuccessMessage(`Combo creado: ${(dto as CreateBundleDto).name}.`);
      void loadBundles(buildBundleListParams());
    } catch {
      setFormError(
        isEditMode
          ? 'No pudimos guardar el combo. Revisa los datos e inténtalo de nuevo.'
          : 'No pudimos crear el combo. Revisa los datos e inténtalo de nuevo.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const hasMore = meta?.nextCursor != null;
  const totalBundles = meta?.total ?? bundles.length;

  const showLoadErrorOnly = Boolean(loadError) && bundles.length === 0 && !isLoading;

  const successAlert = successMessage ? (
    <Alert variant="success" icon={<CheckCircle2 />} onClose={() => setSuccessMessage(null)}>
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
        <OfferStateButton
          id={bundle.id}
          noun="combo"
          name={bundle.name}
          isActive={bundle.isActive}
          loading={activation.busyId === bundle.id}
          onDeactivate={() => activation.requestDeactivate(bundle.id, bundle.name)}
          onActivate={() => activation.activate(bundle.id, bundle.name)}
        />
      </div>
    );
  }

  const renderValidity = (bundle: CommercialBundle) => (
    <ValidityBadge
      isActive={bundle.isActive}
      validFrom={bundle.validFrom}
      validTo={bundle.validTo}
      timeZone={timeZone}
    />
  );

  const filtersOn = offerState !== 'all' || atRisk;
  const quitFilters = (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      onClick={() => {
        setFocusFirstChip(true);
        clearFilters();
      }}
    >
      Quitar filtros
    </Button>
  );
  const emptyList =
    atRisk && offerState === 'all' ? (
      <EmptyState variant="embedded" message="Ningún combo está por vencer." action={quitFilters} />
    ) : filtersOn ? (
      <EmptyState
        variant="embedded"
        title="Sin resultados"
        message="Ningún elemento coincide con la búsqueda o el filtro. Prueba con otro nombre."
        action={quitFilters}
      />
    ) : (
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
    );

  return (
    <Panel
      padding="none"
      titleRef={panelTitleRef}
      title="Combos"
      description="Administra combos compuestos con descuentos y vigencia."
      actions={
        canEdit ? (
          <Button onClick={openCreatePeek}>
            <Plus aria-hidden="true" />
            Crear combo
          </Button>
        ) : undefined
      }
    >
      <div ref={toolbarRef}>
        <OfferFilterBar
          offerState={offerState}
          atRisk={atRisk}
          onStateChange={setOfferState}
          onAtRiskChange={setAtRisk}
          busy={isLoading}
        />
      </div>

      {isLoading ? (
        <div className="space-y-2 p-4 md:p-5" aria-busy="true">
          <SkeletonBlock className="h-10 rounded-xl" />
          <SkeletonBlock className="h-12 rounded-xl" />
          <SkeletonBlock className="h-12 rounded-xl" />
          <SkeletonBlock className="h-12 rounded-xl" />
        </div>
      ) : showLoadErrorOnly ? (
        <div className="space-y-4 p-4 md:p-5">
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
                Volver a cargar
              </Button>
            }
          >
            <AlertTitle>No pudimos cargar los datos</AlertTitle>
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        </div>
      ) : bundles.length === 0 ? (
        <>
          {successAlert ? <div className="px-4 pt-2 md:px-5">{successAlert}</div> : null}
          {emptyList}
        </>
      ) : (
        <>
          {successAlert || (activation.error && !activation.target) ? (
            <div className="space-y-3 px-4 pt-2 md:px-5">
              {successAlert}

              {activation.error && !activation.target && (
                <Alert variant="error" icon={<CircleAlert />} onClose={activation.clearError}>
                  <AlertDescription>{activation.error}</AlertDescription>
                </Alert>
              )}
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
                {canEdit && <TableHead>Acciones</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleBundles.map((bundle) => (
                <TableRow
                  key={bundle.id}
                  data-commercial-focus={bundle.id}
                  data-focused={focusId === bundle.id ? 'true' : undefined}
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
                  <TableCell>{renderValidity(bundle)}</TableCell>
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
                // Las acciones van bajo el nombre, no a su lado: el nombre se lee completo.
                {...(canEdit ? { meta: renderRowActions(bundle) } : {})}
                fields={[
                  { label: 'Ítems', value: String(bundle.itemCount ?? 0) },
                  { label: 'Descuento', value: renderDiscount(bundle) },
                  { label: 'Vigencia', value: renderValidity(bundle) },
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

      <OfferDeactivateDialog
        target={activation.target}
        noun="combo"
        feminine={false}
        loading={activation.busyId !== null}
        error={activation.error}
        onCancel={activation.cancelDeactivate}
        onConfirm={activation.confirmDeactivate}
        fallbackFocusRef={panelTitleRef}
      />
    </Panel>
  );
}
