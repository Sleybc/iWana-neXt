'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, CircleAlert, Pencil, Plus } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  cn,
  Badge,
  Button,
  DataList,
  DataListItem,
  EmptyState,
  Money,
  OperationalSidePeek,
  Panel,
  ProgressMeter,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableResultsStrip,
  TableRow,
} from '@iwana/ui';
import { CatalogItemType, DiscountType, PromotionScope } from '@iwana/shared';
import {
  ApiError,
  COMMERCIAL_LIST_PAGE_SIZE,
  COMMERCIAL_PICKER_LIMIT,
  commercialApi,
  type AdditionalProduct,
  type AdditionalService,
  type CommercialBundle,
  type CommercialListMeta,
  type CommercialListParams,
  type CommercialPromotion,
  type CreatePromotionDto,
  type PlanCatalogItem,
  type UpdatePromotionDto,
} from '@/lib/api-client';
import { EMPTY_LIST_META } from '@/lib/list-meta';
import { CompanyZoneScope, useCompanyZoneState } from '@/components/shared/company-zone';
import { isNearUseLimit, deriveValidity } from '@/components/commercial/commercial-validity';
import { OfferDeactivateDialog } from '@/components/commercial/OfferDeactivateDialog';
import { OfferFilterBar } from '@/components/commercial/OfferFilterBar';
import { OfferStateButton } from '@/components/commercial/OfferStateButton';
import { ValidityBadge } from '@/components/commercial/ValidityBadge';
import { useOfferActivation } from '@/components/commercial/useOfferActivation';
import { useOfferFilters } from '@/components/commercial/useOfferFilters';
import {
  CreatePromotionForm,
  type PromotionTargetItem,
} from '@/components/commercial/CreatePromotionForm';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import { useCommercialFocusConsume } from '@/components/commercial/useCommercialFocusConsume';

interface PromotionsManagerProps {
  canEdit: boolean;
  focusId?: string | null | undefined;
  onFocusConsumed?: (() => void) | undefined;
}

const PROMOTION_FORM_ID = 'promotion-form';

const PROMOTION_RESOURCE = { singular: 'promoción', plural: 'promociones' } as const;

function renderDiscount(type: DiscountType, value: string) {
  if (type === DiscountType.PERCENTAGE) {
    return `${Number(value)}%`;
  }

  if (type === DiscountType.FREE_MONTHS) {
    return `${Number(value)} mes(es)`;
  }

  return <Money value={Number(value)} />;
}

function formatScope(scope: PromotionScope): string {
  if (scope === PromotionScope.ALL) return 'Todo';
  if (scope === PromotionScope.ITEM) return 'Ítem';
  if (scope === PromotionScope.BUNDLE) return 'Combo';
  return 'Instalación';
}

function mapLoadError(error: unknown): string {
  if (error instanceof ApiError && error.status === 403) {
    return 'No tienes acceso para consultar promociones.';
  }

  return 'Revisa la conexión e inténtalo de nuevo. Si el problema sigue, avisa al equipo de sistemas.';
}

/** Una sola lectura de la zona de la empresa para el listado y el formulario de vigencia. */
export function PromotionsManager(props: PromotionsManagerProps) {
  return (
    <CompanyZoneScope>
      <PromotionsManagerContent {...props} />
    </CompanyZoneScope>
  );
}

function PromotionsManagerContent({
  canEdit,
  focusId = null,
  onFocusConsumed,
}: PromotionsManagerProps) {
  const zoneState = useCompanyZoneState();
  const timeZone = zoneState.status === 'ready' ? zoneState.timeZone : null;
  const { offerState, atRisk, setOfferState, setAtRisk, clearFilters } = useOfferFilters();

  const [promotions, setPromotions] = useState<CommercialPromotion[]>([]);
  const [bundles, setBundles] = useState<CommercialBundle[]>([]);
  const [targetItems, setTargetItems] = useState<PromotionTargetItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isPeekOpen, setIsPeekOpen] = useState(false);
  const [editingPromotion, setEditingPromotion] = useState<CommercialPromotion | null>(null);
  const panelTitleRef = useRef<HTMLHeadingElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const [focusFirstChip, setFocusFirstChip] = useState(false);

  const isEditMode = editingPromotion !== null;

  const visiblePromotions = promotions;

  const [meta, setMeta] = useState<CommercialListMeta | null>(null);
  const [listParams, setListParams] = useState<CommercialListParams>({
    limit: COMMERCIAL_LIST_PAGE_SIZE,
  });

  function buildPromotionListParams(): CommercialListParams {
    const params: CommercialListParams = { limit: COMMERCIAL_LIST_PAGE_SIZE, offerState };
    if (atRisk) {
      params.offerStatus = 'expiring';
    }
    return params;
  }

  const loadContext = useCallback(
    async (params: CommercialListParams, mode: 'replace' | 'append' | 'refresh' = 'replace') => {
      // `append` carga solo la página siguiente; `replace` también trae los combos y los ítems del formulario.
      const append = mode !== 'replace';
      // En append solo se marca loadingMore: la tabla permanece visible durante la paginación.
      // En refresh (tras activar o desactivar) la tabla no se vacía, para no perder el foco.
      if (mode === 'append') {
        setLoadingMore(true);
      } else if (mode === 'replace') {
        setIsLoading(true);
        // El filtro de ofertas cambia la ventana; el cursor solo vive en memoria.
        setPromotions([]);
        setMeta(null);
      }
      setLoadError(null);

      try {
        const picker = { limit: COMMERCIAL_PICKER_LIMIT };
        const [promotionResult, bundleResult, plans, products, services] = await Promise.all([
          commercialApi.getPromotions(params),
          append
            ? Promise.resolve(null)
            : commercialApi.getBundles({ limit: COMMERCIAL_PICKER_LIMIT }),
          append ? Promise.resolve(null) : commercialApi.getPlans(picker),
          append ? Promise.resolve(null) : commercialApi.getAdditionalProducts(picker),
          append ? Promise.resolve(null) : commercialApi.getAdditionalServices(picker),
        ]);

        setPromotions((prev) => {
          const page = promotionResult.data ?? [];
          return mode === 'append' ? [...prev, ...page] : page;
        });
        setMeta(
          promotionResult.meta ?? {
            ...EMPTY_LIST_META,
            nextCursor: null,
            total: promotionResult.data?.length ?? 0,
          },
        );
        setListParams(params);

        if (!append && bundleResult && plans && products && services) {
          setBundles(bundleResult.data ?? []);
          const allItems: PromotionTargetItem[] = [
            ...(plans.data ?? []).map((item: PlanCatalogItem) => ({
              id: item.id,
              name: item.name,
              type: CatalogItemType.PLAN,
            })),
            ...(products.data ?? []).map((item: AdditionalProduct) => ({
              id: item.id,
              name: item.name,
              type: CatalogItemType.PRODUCT,
            })),
            ...(services.data ?? []).map((item: AdditionalService) => ({
              id: item.id,
              name: item.name,
              type: CatalogItemType.SERVICE,
            })),
          ];
          setTargetItems(allItems);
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
      void loadContext({ ...listParams, cursor: meta.nextCursor }, 'append');
    }
  };

  useEffect(() => {
    void loadContext(buildPromotionListParams());
  }, [loadContext, offerState, atRisk]);

  // «Quitar filtros» devuelve el foco al chip «Todas» (el pulsado del grupo de estado).
  useEffect(() => {
    if (!focusFirstChip || isLoading || offerState !== 'all' || atRisk) return;
    setFocusFirstChip(false);
    toolbarRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
  }, [focusFirstChip, isLoading, offerState, atRisk]);

  const activation = useOfferActivation({
    feminine: true,
    noun: 'promoción',
    setActive: (id, isActive) => commercialApi.setPromotionActive(id, isActive),
    refresh: () => loadContext(buildPromotionListParams(), 'refresh'),
    onSuccess: setSuccessMessage,
    fallbackFocusRef: panelTitleRef,
  });

  function openCreatePeek() {
    setEditingPromotion(null);
    setFormError(null);
    setSuccessMessage(null);
    setIsPeekOpen(true);
  }

  function openEditPeek(promotion: CommercialPromotion) {
    setEditingPromotion(promotion);
    setFormError(null);
    setSuccessMessage(null);
    setIsPeekOpen(true);
  }

  function handlePeekClose() {
    setIsPeekOpen(false);
    setEditingPromotion(null);
    setFormError(null);
  }

  useCommercialFocusConsume({
    focusId,
    isLoading,
    items: promotions,
    getId: (item) => item.id,
    onMatch: (promotion) => {
      if (canEdit) {
        openEditPeek(promotion);
      }
      const row = document.querySelector(`[data-commercial-focus="${promotion.id}"]`);
      if (row instanceof HTMLElement && typeof row.scrollIntoView === 'function') {
        row.scrollIntoView({ block: 'nearest' });
      }
    },
    onFocusConsumed,
  });

  const handleSubmitPromotion = async (dto: CreatePromotionDto | UpdatePromotionDto) => {
    setIsSubmitting(true);
    setFormError(null);

    try {
      if (editingPromotion) {
        await commercialApi.updatePromotion(editingPromotion.id, dto as UpdatePromotionDto);
        handlePeekClose();
        setSuccessMessage(`Cambios guardados en «${editingPromotion.name}».`);
        void loadContext(buildPromotionListParams());
        return;
      }

      await commercialApi.createPromotion(dto as CreatePromotionDto);
      handlePeekClose();
      setSuccessMessage(`Promoción creada: ${(dto as CreatePromotionDto).name}.`);
      void loadContext(buildPromotionListParams());
    } catch {
      setFormError(
        isEditMode
          ? 'No pudimos guardar la promoción. Revisa los datos e inténtalo de nuevo.'
          : 'No pudimos crear la promoción. Revisa los datos e inténtalo de nuevo.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const hasMore = meta?.nextCursor != null;
  const totalPromotions = meta?.total ?? promotions.length;

  const showLoadErrorOnly = Boolean(loadError) && promotions.length === 0 && !isLoading;

  const successAlert = successMessage ? (
    <Alert variant="success" icon={<CheckCircle2 />} onClose={() => setSuccessMessage(null)}>
      <AlertDescription>{successMessage}</AlertDescription>
    </Alert>
  ) : null;

  function renderUses(promotion: CommercialPromotion) {
    const { maxUses, currentUses } = promotion;
    if (maxUses == null) return <span>{`${currentUses} usos, sin límite`}</span>;

    const { state } = deriveValidity({
      isActive: promotion.isActive,
      validFrom: promotion.validFrom,
      validTo: promotion.validTo,
      timeZone,
    });
    const near = isNearUseLimit(promotion, state);
    const text = `${currentUses} de ${maxUses} usos`;
    return (
      // En tarjeta (bajo md) la barra cabe en su columna; en tabla pide 160 px para leerse.
      <div className="flex w-full min-w-0 flex-col items-start gap-1 md:min-w-40">
        <span className="tabular-nums">{text}</span>
        <ProgressMeter
          compact
          // El umbral cambia el relleno a `--chart-2`; el texto y la insignia lo dicen, el color solo no.
          className={cn('w-full', near && '[--chart-1:var(--chart-2)]')}
          value={maxUses > 0 ? Math.round((currentUses / maxUses) * 100) : 0}
          ariaLabel={`Uso de la promoción ${promotion.name}`}
          valueText={near ? `${text}, cerca del límite` : text}
        />
        {near ? <Badge variant="warning">Cerca del límite</Badge> : null}
      </div>
    );
  }

  const renderValidity = (promotion: CommercialPromotion) => (
    <ValidityBadge
      feminine
      isActive={promotion.isActive}
      validFrom={promotion.validFrom}
      validTo={promotion.validTo}
      timeZone={timeZone}
    />
  );

  function renderRowActions(promotion: CommercialPromotion) {
    return (
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => openEditPeek(promotion)}
          aria-label={`Editar promoción ${promotion.name}`}
        >
          <Pencil aria-hidden="true" />
          Editar
        </Button>
        <OfferStateButton
          id={promotion.id}
          noun="promoción"
          name={promotion.name}
          isActive={promotion.isActive}
          loading={activation.busyId === promotion.id}
          onDeactivate={() => activation.requestDeactivate(promotion.id, promotion.name)}
          onActivate={() => activation.activate(promotion.id, promotion.name)}
        />
      </div>
    );
  }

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
      <EmptyState
        variant="embedded"
        message="Ninguna promoción está por vencer ni cerca de su límite de usos."
        action={quitFilters}
      />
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
        title="Sin promociones creadas"
        message='Usa "Crear promoción" para iniciar una campaña.'
        icon={<CheckCircle2 />}
        {...(canEdit
          ? {
              action: (
                <Button variant="primary" onClick={openCreatePeek}>
                  <Plus aria-hidden="true" />
                  Crear promoción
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
      title="Promociones"
      description="Administra promociones temporales con códigos y límites de uso."
      actions={
        canEdit ? (
          <Button variant="primary" onClick={openCreatePeek}>
            <Plus aria-hidden="true" />
            Crear promoción
          </Button>
        ) : undefined
      }
    >
      <div ref={toolbarRef}>
        <OfferFilterBar
          feminine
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
                onClick={() => void loadContext(buildPromotionListParams())}
              >
                Volver a cargar
              </Button>
            }
          >
            <AlertTitle>No pudimos cargar los datos</AlertTitle>
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        </div>
      ) : promotions.length === 0 ? (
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
              shown: hasMore ? visiblePromotions.length : totalPromotions,
              total: totalPromotions,
              resource: PROMOTION_RESOURCE,
            }}
          />

          <Table caption="Promociones del catálogo" className="max-md:hidden">
            <TableHeader>
              <TableRow>
                <TableHead fixed>Promoción</TableHead>
                <TableHead>Beneficio</TableHead>
                <TableHead>Uso</TableHead>
                <TableHead>Vigencia</TableHead>
                {canEdit && <TableHead>Acciones</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visiblePromotions.map((promotion) => (
                <TableRow
                  key={promotion.id}
                  data-commercial-focus={promotion.id}
                  data-focused={focusId === promotion.id ? 'true' : undefined}
                  selected={focusId === promotion.id}
                >
                  <TableCell fixed>
                    <p className="font-medium">{promotion.name}</p>
                    <Badge variant="neutral" mono className="mt-1">
                      {promotion.code}
                    </Badge>
                    {promotion.description && (
                      <p className="mt-1 max-w-md text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        {promotion.description}
                      </p>
                    )}
                  </TableCell>
                  <TableCell>
                    <p className="font-medium tabular-nums">
                      {renderDiscount(promotion.discountType, promotion.discountValue)}
                    </p>
                    <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                      {formatScope(promotion.appliesTo)}
                    </p>
                  </TableCell>
                  <TableCell>{renderUses(promotion)}</TableCell>
                  <TableCell>{renderValidity(promotion)}</TableCell>
                  {canEdit && <TableCell>{renderRowActions(promotion)}</TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <DataList label="Promociones del catálogo">
            {visiblePromotions.map((promotion) => (
              <DataListItem
                key={promotion.id}
                title={promotion.name}
                subtitle={promotion.description ?? undefined}
                selected={focusId === promotion.id}
                // Las acciones van bajo el nombre y el código, no a su lado: el nombre se lee completo.
                meta={
                  <>
                    <Badge variant="neutral" mono>
                      {promotion.code}
                    </Badge>
                    {canEdit ? (
                      <div className="basis-full">{renderRowActions(promotion)}</div>
                    ) : null}
                  </>
                }
                fields={[
                  {
                    label: 'Descuento',
                    value: renderDiscount(promotion.discountType, promotion.discountValue),
                  },
                  { label: 'Alcance', value: formatScope(promotion.appliesTo) },
                  { label: 'Uso', value: renderUses(promotion) },
                  { label: 'Vigencia', value: renderValidity(promotion) },
                ]}
              />
            ))}
          </DataList>

          <OperationsLoadMore
            hasMore={hasMore}
            onLoadMore={handleLoadMore}
            loading={loadingMore}
            resourceLabel="promociones"
            shown={visiblePromotions.length}
            total={totalPromotions}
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
        title={isEditMode ? 'Editar promoción' : 'Crear promoción'}
        description={
          isEditMode
            ? 'Actualiza el nombre, la descripción y la vigencia. El código no se modifica.'
            : 'Configura un incentivo temporal con alcance, vigencia y límite de uso opcional.'
        }
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" disabled={isSubmitting} onClick={handlePeekClose}>
              Cancelar
            </Button>
            <Button
              type="submit"
              form={PROMOTION_FORM_ID}
              disabled={!canEdit || !timeZone}
              loading={isSubmitting}
            >
              {isEditMode ? 'Guardar' : 'Crear promoción'}
            </Button>
          </div>
        }
      >
        <CreatePromotionForm
          formId={PROMOTION_FORM_ID}
          open={isPeekOpen}
          canEdit={canEdit}
          isSubmitting={isSubmitting}
          serverError={formError}
          bundles={bundles}
          items={targetItems}
          mode={isEditMode ? 'edit' : 'create'}
          initialPromotion={editingPromotion}
          onSubmit={handleSubmitPromotion}
        />
      </OperationalSidePeek>

      <OfferDeactivateDialog
        target={activation.target}
        noun="promoción"
        feminine
        loading={activation.busyId !== null}
        error={activation.error}
        onCancel={activation.cancelDeactivate}
        onConfirm={activation.confirmDeactivate}
        fallbackFocusRef={panelTitleRef}
      />
    </Panel>
  );
}
