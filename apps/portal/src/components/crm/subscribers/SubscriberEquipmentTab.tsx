'use client';

import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import Link from 'next/link';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Panel,
  Select,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableSkeletonRows,
  Timeline,
  type TimelineItem,
  cn,
} from '@iwana/ui';
import { History, MoreHorizontal, Package, Router } from 'lucide-react';
import {
  getInventoryUnitOfMeasureLabel,
  type SubscriberEquipmentItem,
  type SubscriberMaterialItem,
} from '@iwana/shared';
import {
  EXECUTION_ORDERS_READ_PERMISSIONS,
  hasAnyOf,
} from '@/components/access-control/permission-groups';
import { usePermissions } from '@/components/access-control/permissions-context';
import { SerializedAssetDetailDrawer } from '@/components/inventory/SerializedAssetDetailDrawer';
import { useSerializedAssetDetail } from '@/components/inventory/use-serialized-asset-detail';
import {
  formatInventoryDate,
  formatInventoryQuantity,
  getAssetLifecycleEventTypeLabel,
  getSerializedAssetStatusBadgeVariant,
  getSerializedAssetStatusLabel,
  SUBSCRIBER_EQUIPMENT_RETIRED_LABEL,
} from '@/components/inventory/inventory-labels';
import {
  SUBSCRIBER_EQUIPMENT_EMPTY_DESCRIPTION,
  SUBSCRIBER_EQUIPMENT_EMPTY_TITLE,
} from './SubscriberOverviewCards';
import type { SubscriberEquipmentLoad } from './use-subscriber-equipment';

const EQUIPMENT_COLUMNS = ['Equipo', 'Serial', 'MAC', 'Estado', 'Desde'] as const;
const MATERIAL_COLUMNS = ['Fecha', 'Material', 'Cantidad', 'OT'] as const;
const SKELETON_ROWS = 3;
const MONO_CELL = 'font-mono tabular-nums';
const MUTED_TONE = 'text-iwana-neutral-700 dark:text-iwana-neutral-400';

/** Ruta existente de OT del portal (deep link `?executionOrderId=`). */
export function executionOrderHref(executionOrderRefId: string): string {
  return `/dashboard/operations/execution-orders?executionOrderId=${encodeURIComponent(executionOrderRefId)}`;
}

function equipmentName(item: Pick<SubscriberEquipmentItem, 'model' | 'itemName'>): string {
  return item.model ?? item.itemName;
}

/** Texto fijo: el drawer no refleja el error del backend. */
function mapAssetDetailError(): string {
  return 'Reintenta en unos minutos.';
}

/** Vuelve a poner el foco en el título cuando termina la recarga pedida por «Reintentar». */
function useFocusAfterRetry(loading: boolean, titleRef: RefObject<HTMLHeadingElement | null>) {
  const retried = useRef(false);
  useEffect(() => {
    if (retried.current && !loading) {
      retried.current = false;
      titleRef.current?.focus();
    }
  }, [loading, titleRef]);
  return () => {
    retried.current = true;
  };
}

function RetryAction({ onClick }: { onClick: () => void }) {
  return (
    <Button type="button" variant="secondary" size="sm" onClick={onClick}>
      Reintentar
    </Button>
  );
}

/** Skeleton con la rejilla de la tabla: encabezados reales y filas de bloques. */
function TableSkeleton({ caption, columns }: { caption: string; columns: readonly string[] }) {
  return (
    <Table
      caption={`Cargando ${caption.toLowerCase()}`}
      busy
      busyLabel={`Cargando ${caption.toLowerCase()}…`}
    >
      <TableHeader>
        <TableRow>
          {columns.map((column) => (
            <TableHead key={column}>{column}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableSkeletonRows columns={columns.length} rows={SKELETON_ROWS} />
      </TableBody>
    </Table>
  );
}

/** Sección titulada de la pestaña: `Panel` con cuerpo apilado. */
function TitledSection({
  title,
  titleRef,
  busy,
  actions,
  children,
}: {
  title: string;
  titleRef?: RefObject<HTMLHeadingElement | null>;
  busy?: boolean;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Panel
      title={title}
      {...(titleRef ? { titleRef } : {})}
      {...(busy !== undefined ? { busy } : {})}
      {...(actions ? { actions } : {})}
    >
      <div className="space-y-3">{children}</div>
    </Panel>
  );
}

// ── Menú ⋯ por equipo ────────────────────────────────────────────────────────

function EquipmentActionsMenu({
  item,
  orderHref,
  onOpenDetail,
  onCopy,
}: {
  item: SubscriberEquipmentItem;
  /** null: sin OT, sin permiso o con el titular anonimizado (§2.3). */
  orderHref: string | null;
  /** null con el titular anonimizado: el drawer muestra notas libres del equipo (§2.3, C1). */
  onOpenDetail: (() => void) | null;
  onCopy: (label: 'Serial' | 'MAC', value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const name = equipmentName(item);
  if (!onOpenDetail && !orderHref && !item.serialNumber && !item.macAddress) {
    return null;
  }
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-lg"
          aria-label={
            item.serialNumber
              ? `Acciones de ${name}, serial ${item.serialNumber}`
              : `Acciones de ${name}`
          }
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} size="lg">
        {onOpenDetail ? (
          <DropdownMenuItem onClick={onOpenDetail}>Ver ficha del equipo</DropdownMenuItem>
        ) : null}
        {orderHref ? (
          <DropdownMenuItem asChild>
            <Link href={orderHref}>Ver OT</Link>
          </DropdownMenuItem>
        ) : null}
        {item.serialNumber ? (
          <DropdownMenuItem onClick={() => onCopy('Serial', item.serialNumber as string)}>
            Copiar serial
          </DropdownMenuItem>
        ) : null}
        {item.macAddress ? (
          <DropdownMenuItem onClick={() => onCopy('MAC', item.macAddress as string)}>
            Copiar MAC
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ── Equipos instalados ───────────────────────────────────────────────────────

function InstalledEquipmentSection({
  equipment,
  orderHref,
  anonymized,
}: {
  equipment: SubscriberEquipmentLoad;
  orderHref: (executionOrderRefId: string | null) => string | null;
  anonymized: boolean;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const switchId = useId();
  const markRetried = useFocusAfterRetry(equipment.loading, titleRef);
  const [showRetired, setShowRetired] = useState(false);
  const [copyStatus, setCopyStatus] = useState('');
  const assetDetail = useSerializedAssetDetail(mapAssetDetailError);
  const items = equipment.equipment ?? [];
  const retiredCount = items.filter((item) => item.removedAt !== null).length;
  const rows = showRetired ? items : items.filter((item) => item.removedAt === null);

  async function copy(label: 'Serial' | 'MAC', value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopyStatus(label === 'Serial' ? 'Serial copiado.' : 'MAC copiada.');
    } catch {
      setCopyStatus('No pudimos copiar. Selecciona el texto y cópialo manualmente.');
    }
  }

  const retiredSwitch =
    retiredCount > 0 ? (
      <label
        htmlFor={switchId}
        className="flex items-center gap-2 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400"
      >
        <Switch id={switchId} checked={showRetired} onCheckedChange={setShowRetired} />
        Mostrar retirados
      </label>
    ) : undefined;

  let body;
  if (equipment.loading && equipment.equipment === null) {
    body = <TableSkeleton caption="Equipos instalados" columns={EQUIPMENT_COLUMNS} />;
  } else if (equipment.error) {
    body = (
      <Alert
        variant="error"
        density="compact"
        action={
          <RetryAction
            onClick={() => {
              markRetried();
              equipment.reload();
            }}
          />
        }
      >
        <AlertTitle>{equipment.error}</AlertTitle>
      </Alert>
    );
  } else if (items.length === 0) {
    body = (
      <EmptyState
        variant="block"
        icon={<Router />}
        title={SUBSCRIBER_EQUIPMENT_EMPTY_TITLE}
        message={SUBSCRIBER_EQUIPMENT_EMPTY_DESCRIPTION}
      />
    );
  } else if (rows.length === 0) {
    body = (
      <EmptyState
        variant="block"
        icon={<Router />}
        title="Sin equipos instalados"
        message="Activa «Mostrar retirados» para ver los equipos que ya se retiraron."
      />
    );
  } else {
    body = (
      <Table caption="Equipos instalados" busy={equipment.loading}>
        <TableHeader>
          <TableRow>
            {EQUIPMENT_COLUMNS.map((column) => (
              <TableHead key={column}>{column}</TableHead>
            ))}
            <TableHead>
              <span className="sr-only">Acciones</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((item) => {
            const retired = item.removedAt !== null;
            return (
              <TableRow key={item.loanId} inactive={retired}>
                <TableCell>
                  <span className="block font-medium text-iwana-primary dark:text-white/90">
                    {equipmentName(item)}
                  </span>
                  {item.model ? (
                    <span className={cn('block text-xs', MUTED_TONE)}>{item.itemName}</span>
                  ) : null}
                </TableCell>
                <TableCell className={MONO_CELL}>
                  {item.serialNumber ?? <span className={MUTED_TONE}>Sin serial</span>}
                </TableCell>
                <TableCell className={MONO_CELL}>
                  {item.macAddress ?? <span className={MUTED_TONE}>Sin MAC</span>}
                </TableCell>
                <TableCell>
                  {retired ? (
                    <Badge variant="neutral">{SUBSCRIBER_EQUIPMENT_RETIRED_LABEL}</Badge>
                  ) : (
                    <Badge variant={getSerializedAssetStatusBadgeVariant(item.status)}>
                      {getSerializedAssetStatusLabel(item.status)}
                    </Badge>
                  )}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <time dateTime={item.installedAt}>{formatInventoryDate(item.installedAt)}</time>
                  {item.removedAt ? (
                    <span className={cn('block text-xs', MUTED_TONE)}>
                      Retirado el{' '}
                      <time dateTime={item.removedAt}>{formatInventoryDate(item.removedAt)}</time>
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="w-12 text-right">
                  <EquipmentActionsMenu
                    item={item}
                    orderHref={orderHref(item.executionOrderRefId)}
                    onOpenDetail={anonymized ? null : () => void assetDetail.open(item.assetId)}
                    onCopy={(label, value) => void copy(label, value)}
                  />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    );
  }

  return (
    <TitledSection
      title="Equipos instalados"
      titleRef={titleRef}
      busy={equipment.loading}
      actions={retiredSwitch}
    >
      {body}
      <p
        role="status"
        aria-live="polite"
        className={cn(
          'text-sm font-medium text-success-700 dark:text-success-400',
          !copyStatus && 'sr-only',
        )}
      >
        {copyStatus}
      </p>
      {assetDetail.error ? (
        <Alert variant="warning" density="compact">
          <AlertTitle>No pudimos abrir la ficha del equipo</AlertTitle>
          <AlertDescription>{assetDetail.error}</AlertDescription>
        </Alert>
      ) : null}
      <SerializedAssetDetailDrawer
        open={Boolean(assetDetail.targetId)}
        detail={assetDetail.detail}
        isLoading={assetDetail.isLoading}
        isLoadingMoreLifecycle={assetDetail.isLoadingMoreLifecycle}
        isLoadingMoreMovements={assetDetail.isLoadingMoreMovements}
        onClose={assetDetail.close}
        onLoadMoreLifecycle={() => void assetDetail.loadMoreLifecycle()}
        onLoadMoreMovements={() => void assetDetail.loadMoreMovements()}
      />
    </TitledSection>
  );
}

// ── Materiales usados ────────────────────────────────────────────────────────

function MaterialOrderCell({
  material,
  orderHref,
}: {
  material: SubscriberMaterialItem;
  orderHref: (executionOrderRefId: string | null) => string | null;
}) {
  const href = orderHref(material.executionOrderRefId);
  if (href) {
    return (
      <Button asChild variant="link" size="sm">
        <Link href={href} aria-label={`Ver OT del movimiento ${material.movementNumber}`}>
          Ver OT
        </Link>
      </Button>
    );
  }
  return <span className={MUTED_TONE}>{material.executionOrderRefId ? 'Con OT' : 'Sin OT'}</span>;
}

function MaterialsSection({
  equipment,
  orderHref,
}: {
  equipment: SubscriberEquipmentLoad;
  orderHref: (executionOrderRefId: string | null) => string | null;
}) {
  const { materials } = equipment;
  let body;
  if (equipment.loading && equipment.equipment === null) {
    body = <TableSkeleton caption="Materiales usados" columns={MATERIAL_COLUMNS} />;
  } else if (materials.items.length === 0) {
    body = (
      <EmptyState
        variant="block"
        icon={<Package />}
        title="Sin materiales registrados"
        message="Los materiales instalados en las órdenes de trabajo aparecerán aquí."
      />
    );
  } else {
    body = (
      <>
        <Table caption="Materiales usados" busy={equipment.loading || materials.loadingMore}>
          <TableHeader>
            <TableRow>
              {MATERIAL_COLUMNS.map((column) => (
                <TableHead key={column}>{column}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {/* `movementId` se repite si el movimiento lleva varios ítems (aviso de A2). */}
            {materials.items.map((material, index) => (
              <TableRow key={`${material.movementId}:${material.itemName}:${index}`}>
                <TableCell className="whitespace-nowrap">
                  <time dateTime={material.occurredAt}>
                    {formatInventoryDate(material.occurredAt)}
                  </time>
                </TableCell>
                <TableCell>{material.itemName}</TableCell>
                <TableCell className={cn(MONO_CELL, 'whitespace-nowrap')}>
                  {formatInventoryQuantity(material.quantity)}{' '}
                  <span className="font-sans">
                    {getInventoryUnitOfMeasureLabel(material.unitOfMeasure)}
                  </span>
                </TableCell>
                <TableCell>
                  <MaterialOrderCell material={material} orderHref={orderHref} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {materials.meta?.hasMore && !materials.error ? (
          <div className="flex justify-center">
            {typeof materials.meta.total === 'number' ? (
              <p className="sr-only" aria-live="polite" aria-atomic="true">
                Mostrando {materials.items.length} de {materials.meta.total} materiales
              </p>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={materials.loadingMore}
              disabled={materials.loadingMore}
              onClick={materials.loadMore}
            >
              Cargar más
            </Button>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <TitledSection title="Materiales usados" busy={equipment.loading || materials.loadingMore}>
      {body}
      {materials.error ? (
        <Alert variant="error" density="compact" action={<RetryAction onClick={materials.retry} />}>
          <AlertTitle>{materials.error}</AlertTitle>
        </Alert>
      ) : null}
    </TitledSection>
  );
}

// ── Historial de equipos ─────────────────────────────────────────────────────

function HistorySection({ equipment }: { equipment: SubscriberEquipmentLoad }) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const filterId = useId();
  const { history } = equipment;
  const items = equipment.equipment ?? [];
  const byAsset = new Map(items.map((item) => [item.assetId, item]));
  const filterOptions = [...byAsset.values()];

  const timelineItems: TimelineItem[] = history.items.map((event) => {
    const asset = byAsset.get(event.assetId);
    const serial = event.serialNumber ?? asset?.serialNumber ?? null;
    const parts = [
      ...(asset ? [equipmentName(asset)] : []),
      serial ? `Serial ${serial}` : 'Sin serial',
    ];
    return {
      id: event.id,
      title: getAssetLifecycleEventTypeLabel(event.eventType),
      at: event.occurredAt,
      detail: parts.join(' · '),
    };
  });

  const empty = history.assetId ? (
    <EmptyState
      variant="block"
      icon={<History />}
      title="Ningún evento coincide con el filtro"
      message="Este equipo no tiene eventos mientras estuvo con el suscriptor."
      action={
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => history.setAssetId(null)}
        >
          Quitar filtro
        </Button>
      }
    />
  ) : (
    <EmptyState
      variant="block"
      icon={<History />}
      title="Sin eventos de equipos"
      message="Aquí verás instalaciones, retiros y reparaciones de los equipos del suscriptor."
    />
  );

  return (
    <TitledSection
      title="Historial de equipos"
      titleRef={titleRef}
      actions={
        filterOptions.length > 0 ? (
          <div className="flex items-center gap-2">
            <label
              htmlFor={filterId}
              className="text-sm font-medium text-iwana-neutral-700 dark:text-iwana-neutral-400"
            >
              Equipo
            </label>
            <Select
              id={filterId}
              size="sm"
              value={history.assetId ?? ''}
              options={[
                { value: '', label: 'Todos los equipos' },
                ...filterOptions.map((item) => ({
                  value: item.assetId,
                  label: item.serialNumber
                    ? `${equipmentName(item)} · ${item.serialNumber}`
                    : equipmentName(item),
                })),
              ]}
              onChange={(event) => history.setAssetId(event.target.value || null)}
            />
          </div>
        ) : undefined
      }
    >
      <Timeline
        label="Historial de equipos"
        items={timelineItems}
        empty={empty}
        busy={(equipment.loading && equipment.equipment === null) || history.filtering}
        error={history.error}
        onRetry={history.retry}
        headingRef={titleRef}
        hasMore={Boolean(history.meta?.hasMore)}
        onLoadMore={history.loadMore}
        loadingMore={history.loadingMore}
      />
    </TitledSection>
  );
}

// ── Pestaña ──────────────────────────────────────────────────────────────────

/**
 * Pestaña «Equipos» de la ficha (spec 2026-11-16 equipos del suscriptor §2.2–§2.4). Solo de
 * lectura (D2); la fuente es el comodato de Inventario (D5). La ficha la monta solo con
 * INVENTORY_STOCK_READ (D4) y le pasa la lectura compartida con la Vista general.
 */
export function SubscriberEquipmentTab({
  equipment,
  anonymized,
}: {
  equipment: SubscriberEquipmentLoad;
  /** Titular anonimizado: equipos e historial visibles, sin acciones hacia sus datos (§2.3). */
  anonymized: boolean;
}) {
  const { hasPermission } = usePermissions();
  const canOpenOrders = hasAnyOf(hasPermission, EXECUTION_ORDERS_READ_PERMISSIONS);
  const orderHref = (executionOrderRefId: string | null) =>
    executionOrderRefId && canOpenOrders && !anonymized
      ? executionOrderHref(executionOrderRefId)
      : null;
  const failed = equipment.error !== null && equipment.equipment === null;

  return (
    <div className="space-y-4">
      <InstalledEquipmentSection
        equipment={equipment}
        orderHref={orderHref}
        anonymized={anonymized}
      />
      {/* Sin la primera lectura no hay materiales ni historial: el aviso con «Reintentar» vive arriba. */}
      {failed ? null : (
        <>
          <MaterialsSection equipment={equipment} orderHref={orderHref} />
          <HistorySection equipment={equipment} />
        </>
      )}
    </div>
  );
}
