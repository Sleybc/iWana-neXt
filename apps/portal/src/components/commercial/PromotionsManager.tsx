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
import { formatValidityRange } from '@/components/commercial/commercial-validity';
import {
  CreatePromotionForm,
  type PromotionTargetItem,
} from '@/components/commercial/CreatePromotionForm';
import {
  applyCommercialOfferStatusToSearchParams,
  parseCommercialOfferStatusFromSearchParams,
} from '@/components/commercial/commercial-tab-params';
import { portalActiveCountBadgeVariant } from '@/lib/portal-status-badge-rules';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import { CatalogStatusBadge } from '@/components/commercial/catalog/CatalogStatusBadge';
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
  if (error instanceof ApiError) {
    if (error.status === 403) {
      return 'No tienes acceso para consultar promociones.';
    }

    return error.message;
  }

  return 'No fue posible cargar las promociones de la empresa.';
}

function mapActionError(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }

  return 'No fue posible desactivar la promoción. Intenta de nuevo.';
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
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const offerStatusFilter = parseCommercialOfferStatusFromSearchParams(searchParams);

  const [promotions, setPromotions] = useState<CommercialPromotion[]>([]);
  const [bundles, setBundles] = useState<CommercialBundle[]>([]);
  const [targetItems, setTargetItems] = useState<PromotionTargetItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isPeekOpen, setIsPeekOpen] = useState(false);
  const [editingPromotion, setEditingPromotion] = useState<CommercialPromotion | null>(null);
  const [deletingPromotionId, setDeletingPromotionId] = useState<string | null>(null);
  const panelTitleRef = useRef<HTMLHeadingElement | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<{
    id: string;
    name: string;
  } | null>(null);

  const isEditMode = editingPromotion !== null;

  const activePromotions = useMemo(
    () => promotions.filter((promotion) => promotion.isActive),
    [promotions],
  );

  const visiblePromotions = promotions;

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

  function buildPromotionListParams(): CommercialListParams {
    const params: CommercialListParams = { limit: COMMERCIAL_LIST_PAGE_SIZE };
    if (offerStatusFilter === 'expiring') {
      params.offerStatus = 'expiring';
    }
    return params;
  }

  const loadContext = useCallback(async (params: CommercialListParams, append = false) => {
    // En append solo se marca loadingMore: la tabla permanece visible durante la paginación.
    if (append) {
      setLoadingMore(true);
    } else {
      setIsLoading(true);
      // El filtro de ofertas cambia la ventana; el cursor solo vive en memoria.
      setPromotions([]);
      setMeta(null);
    }
    setLoadError(null);
    setActionError(null);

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
        return append ? [...prev, ...page] : page;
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
  }, []);

  const handleLoadMore = () => {
    if (meta?.nextCursor) {
      void loadContext({ ...listParams, cursor: meta.nextCursor }, true);
    }
  };

  useEffect(() => {
    void loadContext(buildPromotionListParams());
  }, [loadContext, offerStatusFilter]);

  function openCreatePeek() {
    setEditingPromotion(null);
    setFormError(null);
    setActionError(null);
    setSuccessMessage(null);
    setIsPeekOpen(true);
  }

  function openEditPeek(promotion: CommercialPromotion) {
    setEditingPromotion(promotion);
    setFormError(null);
    setActionError(null);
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
        setSuccessMessage('Promoción actualizada.');
        void loadContext(buildPromotionListParams());
        return;
      }

      await commercialApi.createPromotion(dto as CreatePromotionDto);
      handlePeekClose();
      setSuccessMessage('Promoción creada.');
      void loadContext(buildPromotionListParams());
    } catch (error) {
      if (error instanceof ApiError) {
        setFormError(error.message);
      } else {
        setFormError(
          isEditMode
            ? 'No fue posible guardar la promoción. Intenta de nuevo.'
            : 'No fue posible crear la promoción. Intenta de nuevo.',
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeactivatePromotion = async () => {
    if (!deactivateTarget) return;

    setDeletingPromotionId(deactivateTarget.id);
    setActionError(null);

    try {
      await commercialApi.deactivatePromotion(deactivateTarget.id);
      setDeactivateTarget(null);
      setSuccessMessage('Promoción desactivada.');
      void loadContext(buildPromotionListParams());
    } catch (error) {
      setActionError(mapActionError(error));
    } finally {
      setDeletingPromotionId(null);
    }
  };

  const hasMore = meta?.nextCursor != null;
  const totalPromotions = meta?.total ?? promotions.length;

  const showLoadErrorOnly = Boolean(loadError) && promotions.length === 0 && !isLoading;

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
        <AlertDescription>
          Mostrando promociones que vencen pronto o están cerca del límite de usos.
        </AlertDescription>
      </Alert>
    ) : null;

  const successAlert = successMessage ? (
    <Alert variant="success" icon={<CheckCircle2 />} onClose={() => setSuccessMessage(null)}>
      <AlertTitle>Operación completada</AlertTitle>
      <AlertDescription>{successMessage}</AlertDescription>
    </Alert>
  ) : null;

  const usesLabel = (promotion: CommercialPromotion) =>
    `${promotion.currentUses} / ${promotion.maxUses ?? 'Sin límite'}`;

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
        <Button
          type="button"
          variant="softDestructive"
          size="sm"
          disabled={deletingPromotionId === promotion.id || !promotion.isActive}
          loading={deletingPromotionId === promotion.id}
          onClick={() => {
            setActionError(null);
            setDeactivateTarget({ id: promotion.id, name: promotion.name });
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
      title="Promociones"
      description="Administra promociones temporales con códigos y límites de uso."
      actions={
        <>
          <Badge variant={portalActiveCountBadgeVariant}>
            {activePromotions.length} activa{activePromotions.length === 1 ? '' : 's'}
          </Badge>
          {canEdit && (
            <Button variant="primary" onClick={openCreatePeek}>
              <Plus aria-hidden="true" />
              Crear promoción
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
                onClick={() => void loadContext(buildPromotionListParams())}
              >
                Reintentar
              </Button>
            }
          >
            <AlertTitle>No fue posible cargar promociones</AlertTitle>
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        </div>
      ) : offerStatusFilter === 'expiring' && promotions.length === 0 ? (
        <div className="space-y-4 p-4 md:p-5">
          {successAlert}
          <EmptyState
            variant="embedded"
            title="Sin promociones en riesgo"
            message="No hay promociones que venzan en los próximos 7 días ni cerca del límite de usos."
            action={
              <Button type="button" variant="secondary" size="sm" onClick={clearExpiringFilter}>
                Quitar filtro
              </Button>
            }
          />
        </div>
      ) : promotions.length === 0 ? (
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
              shown: hasMore ? visiblePromotions.length : totalPromotions,
              total: totalPromotions,
              resource: PROMOTION_RESOURCE,
            }}
          />

          <Table caption="Promociones del catálogo" fixedColumn="wide" className="max-md:hidden">
            <TableHeader>
              <TableRow>
                <TableHead fixed>Promoción</TableHead>
                <TableHead>Código</TableHead>
                <TableHead align="right">Descuento</TableHead>
                <TableHead>Alcance</TableHead>
                <TableHead align="right">Usos</TableHead>
                <TableHead>Vigencia</TableHead>
                <TableHead>Estado</TableHead>
                {canEdit && <TableHead>Acciones</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visiblePromotions.map((promotion) => (
                <TableRow
                  key={promotion.id}
                  data-commercial-focus={promotion.id}
                  data-focused={focusId === promotion.id ? 'true' : undefined}
                  inactive={!promotion.isActive}
                  selected={focusId === promotion.id}
                >
                  <TableCell fixed>
                    <p className="font-medium">{promotion.name}</p>
                    {promotion.description && (
                      <p className="mt-1 max-w-md text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        {promotion.description}
                      </p>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant="neutral" mono>
                      {promotion.code}
                    </Badge>
                  </TableCell>
                  <TableCell numeric>
                    {renderDiscount(promotion.discountType, promotion.discountValue)}
                  </TableCell>
                  <TableCell>{formatScope(promotion.appliesTo)}</TableCell>
                  <TableCell numeric>{usesLabel(promotion)}</TableCell>
                  <TableCell>
                    {formatValidityRange(promotion.validFrom, promotion.validTo, timeZone)}
                  </TableCell>
                  <TableCell>
                    <CatalogStatusBadge isActive={promotion.isActive} feminine />
                  </TableCell>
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
                actions={canEdit ? renderRowActions(promotion) : null}
                meta={
                  <>
                    <CatalogStatusBadge isActive={promotion.isActive} feminine />
                    <Badge variant="neutral" mono>
                      {promotion.code}
                    </Badge>
                  </>
                }
                fields={[
                  {
                    label: 'Descuento',
                    value: renderDiscount(promotion.discountType, promotion.discountValue),
                  },
                  { label: 'Alcance', value: formatScope(promotion.appliesTo) },
                  { label: 'Usos', value: usesLabel(promotion) },
                  {
                    label: 'Vigencia',
                    value: formatValidityRange(promotion.validFrom, promotion.validTo, timeZone),
                  },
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

      <ConfirmDialog
        open={!!deactivateTarget}
        onOpenChange={(open) => {
          if (!open) {
            setDeactivateTarget(null);
            setActionError(null);
          }
        }}
        title="Desactivar promoción"
        description={
          <>
            ¿Desactivar <strong>{deactivateTarget?.name}</strong>? La promoción dejará de aplicarse
            en nuevas ventas.
          </>
        }
        confirmLabel="Desactivar"
        tone="destructive"
        loading={!!deletingPromotionId}
        onConfirm={() => void handleDeactivatePromotion()}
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
