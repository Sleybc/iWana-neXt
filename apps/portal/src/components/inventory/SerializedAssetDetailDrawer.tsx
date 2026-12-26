'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRightLeft,
  Building2,
  CircleDot,
  Home,
  LogOut,
  Receipt,
  Trash2,
  User,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardTitle,
  DescriptionItem,
  DescriptionList,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  EmptyState,
  LifecycleTimeline,
  LifecycleTimelineItem,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iwana/ui';
import {
  AssetLifecycleEventType,
  InventoryResponsibleType,
  SerializedAssetStatus,
  StockBalanceCondition,
  StockLocationType,
} from '@iwana/shared';
import {
  type AssetLifecycleEventRecord,
  type AssetLoanRecord,
  type SerializedAssetDetailRecord,
  type StockMovementKardexRecord,
} from '@/lib/api-client';
import {
  formatInventoryCostOrNone,
  formatInventoryDate,
  formatInventoryDateOnly,
  formatInventoryDateTime,
  formatInventoryOpaqueRef,
  formatInventoryQuantity,
  getAssetLifecycleEventTypeLabel,
  getAssetLoanStatusLabel,
  getInventoryResponsibleTypeLabel,
  getSerializedAssetStatusLabel,
  getStockBalanceConditionLabel,
  getStockMovementOriginLabel,
  getUsefulLifeStatusBadgeVariant,
  getUsefulLifeStatusLabel,
  getWarrantyCoverageLabel,
  INVENTORY_UNIT_COST_LABEL,
} from './inventory-labels';
import { useCanReadInventoryCosts } from './inventory-cost-access';

interface SerializedAssetDetailDrawerProps {
  open: boolean;
  detail: SerializedAssetDetailRecord | null;
  isLoading?: boolean;
  isLoadingMoreLifecycle?: boolean;
  isLoadingMoreMovements?: boolean;
  onClose: () => void;
  onLoadMoreLifecycle?: () => void;
  onLoadMoreMovements?: () => void;
  onOpenKardex?: (assetId: string) => void;
  /** Cierra la revisión o envía a reparación un equipo dañado; sin él no se ofrece. */
  onFinishReview?: (detail: SerializedAssetDetailRecord, action: AssetReviewAction) => void;
  /** Baja de un equipo perdido en tránsito; sin él no se ofrece. */
  onWriteOffInTransit?: (detail: SerializedAssetDetailRecord) => void;
}

import { supplierNameLabel, useCanReadSupplierNames } from './supplier-name-access';
import {
  ASSET_REVIEW_ACTION_LABELS,
  getAssetReviewAction,
  type AssetReviewAction,
} from './AssetReviewDialog';

const REPAIRABLE_STATUSES = [
  SerializedAssetStatus.AVAILABLE,
  SerializedAssetStatus.AVAILABLE_REFURBISHED,
];

function renderOptionalValue(value: string | null | undefined): string {
  return value?.trim() ? value : 'Sin dato';
}

function formatLifecycleTransition(event: AssetLifecycleEventRecord): string | null {
  if (!event.fromStatus && !event.toStatus) {
    return null;
  }

  const fromLabel = event.fromStatus ? getSerializedAssetStatusLabel(event.fromStatus) : '—';
  const toLabel = event.toStatus ? getSerializedAssetStatusLabel(event.toStatus) : '—';
  return `${fromLabel} → ${toLabel}`;
}

function resolveMovementQuantityForAsset(
  movement: StockMovementKardexRecord,
  assetId: string,
): string {
  const assetLines = movement.lines.filter((line) => line.serializedAssetId === assetId);
  if (assetLines.length === 0) {
    return formatInventoryQuantity(movement.lines[0]?.quantity ?? '0');
  }

  const quantities = assetLines.map((line) => Number.parseFloat(line.quantity));
  // Un traslado sale de un lado y entra en otro: se movió lo que entró, no la suma.
  if (quantities.some((value) => value < 0) && quantities.some((value) => value > 0)) {
    return formatInventoryQuantity(
      quantities.filter((value) => value > 0).reduce((sum, value) => sum + value, 0),
    );
  }
  const total = quantities.reduce((sum, value) => sum + value, 0);
  const formatted = formatInventoryQuantity(total);
  return total > 0 ? `+${formatted}` : formatted;
}

function resolveMovementUnitCostForAsset(
  movement: StockMovementKardexRecord,
  assetId: string,
): string {
  const assetLine = movement.lines.find((line) => line.serializedAssetId === assetId);
  return formatInventoryCostOrNone(assetLine?.unitCost ?? movement.lines[0]?.unitCost ?? null);
}

function formatCustodian(detail: SerializedAssetDetailRecord): string {
  const typeLabel = getInventoryResponsibleTypeLabel(detail.currentResponsibleType);
  if (
    detail.currentResponsibleType === InventoryResponsibleType.NONE ||
    !detail.currentResponsibleRefId?.trim()
  ) {
    return typeLabel;
  }

  const refType =
    detail.currentResponsibleType === InventoryResponsibleType.TECHNICIAN
      ? 'technician'
      : detail.currentResponsibleType === InventoryResponsibleType.CUSTOMER
        ? 'subscriber'
        : 'technician';

  const opaque = formatInventoryOpaqueRef(refType, detail.currentResponsibleRefId);
  const [, abbreviatedRef] = opaque.split(' · ');
  return abbreviatedRef ? `${typeLabel} · ${abbreviatedRef}` : typeLabel;
}

/** Icono por tipo de evento (§3.21 `LifecycleTimeline`): una sola receta, el icono lo pone quien la usa. */
const LIFECYCLE_ICONS: Record<AssetLifecycleEventType, LucideIcon> = {
  [AssetLifecycleEventType.RECEIVED]: Receipt,
  [AssetLifecycleEventType.TRANSFERRED]: ArrowRightLeft,
  [AssetLifecycleEventType.INSTALLED]: Home,
  [AssetLifecycleEventType.RETURNED]: User,
  [AssetLifecycleEventType.REPAIRED]: Wrench,
  [AssetLifecycleEventType.REFURBISHED]: Building2,
  [AssetLifecycleEventType.SOLD]: LogOut,
  [AssetLifecycleEventType.CONSUMED]: LogOut,
  [AssetLifecycleEventType.WRITTEN_OFF]: Trash2,
  [AssetLifecycleEventType.STATUS_CHANGED]: CircleDot,
};

function SectionCard({
  eyebrow,
  title,
  children,
  testId,
}: {
  eyebrow: string;
  title: string;
  children: ReactNode;
  testId: string;
}) {
  return (
    <Card
      data-testid={testId}
      density="compact"
      role="group"
      aria-label={title}
      className="@container"
    >
      <CardContent>
        <p className="portal-eyebrow">{eyebrow}</p>
        <CardTitle className="mt-1">{title}</CardTitle>
        <div className="mt-3">{children}</div>
      </CardContent>
    </Card>
  );
}

export function SerializedAssetDetailDrawer({
  open,
  detail,
  isLoading = false,
  isLoadingMoreLifecycle = false,
  isLoadingMoreMovements = false,
  onClose,
  onLoadMoreLifecycle,
  onLoadMoreMovements,
  onOpenKardex,
  onFinishReview,
  onWriteOffInTransit,
}: SerializedAssetDetailDrawerProps) {
  const [highlightedMovementId, setHighlightedMovementId] = useState<string | null>(null);
  const canReadCosts = useCanReadInventoryCosts();
  const canReadSupplierNames = useCanReadSupplierNames();

  const handleGoToMovement = useCallback(
    (movementId: string, detailRecord: SerializedAssetDetailRecord) => {
      const isLoaded = detailRecord.movements.data.some((movement) => movement.id === movementId);
      if (!isLoaded) {
        onOpenKardex?.(detailRecord.id);
        return;
      }

      setHighlightedMovementId(movementId);
      const row = document.querySelector(`[data-movement-id="${movementId}"]`);
      if (typeof row?.scrollIntoView === 'function') {
        row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    },
    [onOpenKardex],
  );

  // Al cerrar una revisión la ficha se relee y el botón usado desaparece: el foco no queda suelto.
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const content = contentRef.current;
    if (!content || isLoading || document.activeElement !== document.body) return;
    (content.querySelector<HTMLElement>('[data-review-action]') ?? content).focus();
  }, [isLoading, detail?.currentStatus]);

  if (!open && !isLoading) {
    return null;
  }

  const assetId = detail?.id ?? '';
  const reviewAction =
    detail && onFinishReview
      ? (getAssetReviewAction(detail.currentStatus) ??
        (REPAIRABLE_STATUSES.includes(detail.currentStatus) ? 'sendToRepair' : null))
      : null;
  // Enviar a reparación un equipo sano es la excepción: no compite como acción principal.
  const reviewVariant =
    reviewAction === 'sendToRepair' && detail?.condition !== StockBalanceCondition.DAMAGED
      ? 'secondary'
      : 'primary';
  const isCustomerSite = detail?.currentLocation?.type === StockLocationType.CUSTOMER_SITE;
  const hasMoreLifecycle = detail != null && detail.lifecycle.data.length < detail.lifecycle.total;
  const hasMoreMovements = detail != null && detail.movements.data.length < detail.movements.total;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="lg" data-testid="serialized-asset-detail-drawer">
        <DialogHeader>
          <DialogTitle>Ficha 360 del activo</DialogTitle>
        </DialogHeader>
        <DialogBody>
          {isLoading ? (
            <div data-testid="asset-detail-loading">
              <SkeletonBlock className="h-64" />
            </div>
          ) : null}

          {!isLoading && detail ? (
            <div ref={contentRef} tabIndex={-1} className="space-y-4 focus:outline-none">
              <SectionCard
                eyebrow="Identificación"
                title="Cabecera"
                testId="asset-detail-section-header"
              >
                <DescriptionList>
                  <DescriptionItem label="Producto">
                    {detail.item
                      ? `${detail.item.sku} · ${detail.item.name}`
                      : 'Producto no encontrado'}
                  </DescriptionItem>
                  <DescriptionItem label="Estado">
                    {getSerializedAssetStatusLabel(detail.currentStatus)}
                  </DescriptionItem>
                  <DescriptionItem label="Condición">
                    {detail.condition
                      ? getStockBalanceConditionLabel(detail.condition)
                      : 'Sin registrar'}
                  </DescriptionItem>
                  <DescriptionItem label="Serial">
                    {renderOptionalValue(detail.serialNumber)}
                  </DescriptionItem>
                  <DescriptionItem label="MAC">
                    {renderOptionalValue(detail.macAddress)}
                  </DescriptionItem>
                  <DescriptionItem label="Etiqueta de activo">
                    {renderOptionalValue(detail.assetTag)}
                  </DescriptionItem>
                </DescriptionList>
                {reviewAction ? (
                  <Button
                    type="button"
                    className="mt-3"
                    variant={reviewVariant}
                    data-review-action
                    onClick={() => onFinishReview?.(detail, reviewAction)}
                  >
                    {ASSET_REVIEW_ACTION_LABELS[reviewAction]}
                  </Button>
                ) : null}
                {onWriteOffInTransit &&
                detail.currentStatus === SerializedAssetStatus.IN_TRANSIT &&
                !detail.currentLocation ? (
                  <Button
                    type="button"
                    className="mt-3"
                    variant="secondary"
                    onClick={() => onWriteOffInTransit(detail)}
                  >
                    Registrar pérdida o robo
                  </Button>
                ) : null}
              </SectionCard>

              <SectionCard
                eyebrow="Custodia"
                title="Dónde y quién"
                testId="asset-detail-section-location"
              >
                {detail.currentLocation ? (
                  <DescriptionList columns={1}>
                    <DescriptionItem label="Ubicación actual">
                      {detail.currentLocation.code} · {detail.currentLocation.name}
                    </DescriptionItem>
                    {isCustomerSite && detail.subscriberRefId ? (
                      <DescriptionItem label="Sitio del cliente">
                        En sitio de cliente ·{' '}
                        {formatInventoryOpaqueRef('subscriber', detail.subscriberRefId)}
                      </DescriptionItem>
                    ) : null}
                    <DescriptionItem label="Custodio">{formatCustodian(detail)}</DescriptionItem>
                    {detail.contractRefId ? (
                      <DescriptionItem label="Contrato">
                        {formatInventoryOpaqueRef('contract', detail.contractRefId)}
                      </DescriptionItem>
                    ) : null}
                  </DescriptionList>
                ) : (
                  <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                    Sin ubicación registrada.
                  </p>
                )}
              </SectionCard>

              <SectionCard
                eyebrow="Abastecimiento"
                title="Origen de compra"
                testId="asset-detail-section-purchase-origin"
              >
                {detail.purchaseOrigin ? (
                  <DescriptionList>
                    <DescriptionItem label="Orden de compra">
                      {detail.purchaseOrigin.purchaseOrderNumber ??
                        renderOptionalValue(detail.purchaseOrderRef)}
                    </DescriptionItem>
                    <DescriptionItem label="Fecha de recepción">
                      {detail.purchaseOrigin.receivedAt
                        ? formatInventoryDate(detail.purchaseOrigin.receivedAt)
                        : formatInventoryDateOnly(detail.purchaseDate)}
                    </DescriptionItem>
                    <DescriptionItem label="Proveedor">
                      {supplierNameLabel(
                        detail.purchaseOrigin.supplierDisplayName,
                        Boolean(detail.purchaseOrigin.supplierPartyRefId),
                        canReadSupplierNames,
                      )}
                    </DescriptionItem>
                    {canReadCosts ? (
                      <DescriptionItem label="Costo unitario">
                        {formatInventoryCostOrNone(detail.purchaseOrigin.unitCost)}
                      </DescriptionItem>
                    ) : null}
                  </DescriptionList>
                ) : (
                  <EmptyState
                    variant="block"
                    title="Sin origen de compra registrado"
                    message="Este activo no tiene una recepción de compra asociada en el sistema."
                  />
                )}
              </SectionCard>

              <SectionCard
                eyebrow="Depreciación"
                title="Vida útil y garantía"
                testId="asset-detail-section-useful-life"
              >
                {detail.usefulLife.status === 'sin-dato' ? (
                  <EmptyState
                    variant="block"
                    title="Sin datos de vida útil"
                    message="El producto no tiene meses de vida útil o fecha de compra registrados."
                  />
                ) : (
                  <DescriptionList>
                    <DescriptionItem label="Estado de vida útil">
                      <Badge variant={getUsefulLifeStatusBadgeVariant(detail.usefulLife.status)}>
                        {getUsefulLifeStatusLabel(detail.usefulLife.status)}
                      </Badge>
                    </DescriptionItem>
                    <DescriptionItem label="Meses transcurridos">
                      {detail.usefulLife.monthsElapsed ?? '—'}
                    </DescriptionItem>
                    <DescriptionItem label="Meses restantes">
                      {detail.usefulLife.monthsRemaining ?? '—'}
                    </DescriptionItem>
                    <DescriptionItem label="Garantía">
                      {formatInventoryDateOnly(
                        detail.usefulLife.warrantyUntil ?? detail.warrantyUntil,
                      )}{' '}
                      ·{' '}
                      {getWarrantyCoverageLabel(
                        detail.usefulLife.warrantyUntil ?? detail.warrantyUntil,
                      )}
                    </DescriptionItem>
                  </DescriptionList>
                )}
              </SectionCard>

              <SectionCard
                eyebrow="Trazabilidad"
                title="Ciclo de vida"
                testId="asset-detail-section-lifecycle"
              >
                {detail.lifecycle.total === 0 ? (
                  <EmptyState
                    variant="block"
                    title="Sin eventos de ciclo de vida"
                    message="Este activo aún no registra movimientos en su historial operativo."
                  />
                ) : (
                  <LifecycleTimeline
                    aria-label={`Historia del equipo ${renderOptionalValue(detail.serialNumber)}, del evento más reciente al más antiguo`}
                  >
                    {detail.lifecycle.data.map((event, index) => {
                      const transition = formatLifecycleTransition(event);
                      const EventIcon = LIFECYCLE_ICONS[event.eventType] ?? CircleDot;
                      return (
                        <LifecycleTimelineItem
                          key={event.id}
                          icon={<EventIcon />}
                          current={index === 0}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                              {getAssetLifecycleEventTypeLabel(event.eventType)}
                            </p>
                            <p className="font-mono text-xs tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400">
                              {formatInventoryDateTime(event.occurredAt)}
                            </p>
                          </div>
                          {transition ? (
                            <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                              {transition}
                            </p>
                          ) : null}
                          {event.locationName ? (
                            <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                              Ubicación: {event.locationName}
                            </p>
                          ) : null}
                          {/* En bodega el responsable es la propia ubicación, ya nombrada arriba. */}
                          {event.responsibleRefId && event.responsibleRefId !== event.locationId ? (
                            <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                              {formatInventoryOpaqueRef('technician', event.responsibleRefId)}
                            </p>
                          ) : null}
                          {event.notes ? (
                            <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                              {event.notes}
                            </p>
                          ) : null}
                          {event.stockMovementId ? (
                            <div className="mt-2">
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                onClick={() =>
                                  detail && handleGoToMovement(event.stockMovementId!, detail)
                                }
                                data-testid={`asset-detail-lifecycle-movement-link-${event.id}`}
                              >
                                Ver movimiento
                              </Button>
                            </div>
                          ) : null}
                        </LifecycleTimelineItem>
                      );
                    })}
                  </LifecycleTimeline>
                )}
                {hasMoreLifecycle ? (
                  <div className="mt-3">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={isLoadingMoreLifecycle}
                      onClick={() => onLoadMoreLifecycle?.()}
                      data-testid="asset-detail-lifecycle-load-more"
                      aria-label={
                        isLoadingMoreLifecycle
                          ? 'Cargando más eventos del ciclo de vida…'
                          : 'Ver más eventos del ciclo de vida'
                      }
                    >
                      {isLoadingMoreLifecycle
                        ? 'Cargando más eventos del ciclo de vida…'
                        : 'Ver más'}
                    </Button>
                  </div>
                ) : null}
              </SectionCard>

              <SectionCard
                eyebrow="Ledger"
                title="Movimientos"
                testId="asset-detail-section-movements"
              >
                {/* Sin `onOpenKardex` (ficha del suscriptor) no hay a dónde ir: no se ofrece. */}
                {onOpenKardex ? (
                  <div className="mb-3 flex justify-end">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => onOpenKardex(assetId)}
                      data-testid="asset-detail-open-kardex"
                    >
                      Ver en kardex
                    </Button>
                  </div>
                ) : null}
                {detail.movements.total === 0 ? (
                  <EmptyState
                    variant="block"
                    title="Sin movimientos registrados"
                    message="Este activo no aparece en movimientos del ledger todavía."
                  />
                ) : (
                  <Table caption="Movimientos del activo" density="compact">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Número</TableHead>
                        <TableHead>Origen</TableHead>
                        <TableHead>Fecha</TableHead>
                        <TableHead align="right">Cantidad</TableHead>
                        {canReadCosts ? (
                          <TableHead align="right">{INVENTORY_UNIT_COST_LABEL}</TableHead>
                        ) : null}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {detail.movements.data.map((movement) => (
                        <TableRow
                          key={movement.id}
                          data-movement-id={movement.id}
                          selected={highlightedMovementId === movement.id}
                        >
                          <TableCell>{movement.movementNumber}</TableCell>
                          <TableCell>{getStockMovementOriginLabel(movement.origin)}</TableCell>
                          <TableCell>{formatInventoryDateTime(movement.createdAt)}</TableCell>
                          <TableCell numeric>
                            {resolveMovementQuantityForAsset(movement, assetId)}
                          </TableCell>
                          {canReadCosts ? (
                            <TableCell numeric>
                              {resolveMovementUnitCostForAsset(movement, assetId)}
                            </TableCell>
                          ) : null}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
                {hasMoreMovements ? (
                  <div className="mt-3">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={isLoadingMoreMovements}
                      onClick={() => onLoadMoreMovements?.()}
                      data-testid="asset-detail-movements-load-more"
                      aria-label={
                        isLoadingMoreMovements
                          ? 'Cargando más movimientos de inventario…'
                          : 'Ver más movimientos de inventario'
                      }
                    >
                      {isLoadingMoreMovements
                        ? 'Cargando más movimientos de inventario…'
                        : 'Ver más'}
                    </Button>
                  </div>
                ) : null}
              </SectionCard>

              <SectionCard eyebrow="Comodato" title="Comodatos" testId="asset-detail-section-loans">
                {detail.loans.total === 0 ? (
                  <EmptyState
                    variant="block"
                    title="Sin comodatos registrados"
                    message="Las entregas en comodato aparecerán aquí cuando se registren en campo."
                  />
                ) : (
                  <LoanTable loans={detail.loans.data} />
                )}
              </SectionCard>
            </div>
          ) : null}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function LoanTable({ loans }: { loans: AssetLoanRecord[] }) {
  return (
    <Table caption="Comodatos del activo" density="compact">
      <TableHeader>
        <TableRow>
          <TableHead>Suscriptor</TableHead>
          <TableHead>Contrato</TableHead>
          <TableHead>Estado</TableHead>
          <TableHead>Instalado</TableHead>
          <TableHead>Retirado</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {loans.map((loan) => (
          <TableRow key={loan.id}>
            <TableCell>{formatInventoryOpaqueRef('subscriber', loan.subscriberRefId)}</TableCell>
            <TableCell>{formatInventoryOpaqueRef('contract', loan.contractRefId)}</TableCell>
            <TableCell>{getAssetLoanStatusLabel(loan.status)}</TableCell>
            <TableCell>{formatInventoryDateTime(loan.installedAt)}</TableCell>
            <TableCell>{loan.removedAt ? formatInventoryDateTime(loan.removedAt) : '—'}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
