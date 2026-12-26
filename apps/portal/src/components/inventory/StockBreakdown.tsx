'use client';

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Building2, Lock, MapPin, UserRound } from 'lucide-react';
import { getInventoryUnitOfMeasureLabelForQuantity, type StockOverviewRecord } from '@iwana/shared';
import { Button, ErrorState, SkeletonBlock } from '@iwana/ui';
import { inventoryApi, type SerializedAssetRecord } from '@/lib/api-client';
import { getAssetReviewAction } from './AssetReviewDialog';
import { ConditionBadge } from './ConditionBadge';
import { formatInventoryQuantity, getSerializedAssetStatusLabel } from './inventory-labels';
import { mergeById } from './inventory-list-pagination';
import {
  formatAvailableStock,
  formatCommittedStock,
  formatUnavailableStock,
  STOCK_ASSET_STATUSES,
  STOCK_CONTROL_LABELS,
  stockLocationName,
} from './stock-existences';
import { useStockQuery } from './use-stock-query';

const ASSET_PAGE_SIZE = 4;

type Breakdown = Awaited<ReturnType<typeof inventoryApi.stockBreakdown>>;
type BreakdownLocation = Breakdown['locations'][number];

interface StockBreakdownProps {
  record: StockOverviewRecord;
  /** Cambia tras un movimiento: vuelve a leer. */
  refreshKey: number;
  userLabelById?: Map<string, string> | undefined;
  onOpenAsset: (assetId: string) => void;
}

interface StockFigures {
  available: string;
  reserved: string;
  unavailable: string;
}

/** Sin nada comprometido ni inutilizable, el disponible es la existencia y no se repite. */
export function hasStockExceptions({ reserved, unavailable }: StockFigures): boolean {
  return Number(reserved) > 0 || Number(unavailable) > 0;
}

/**
 * «5 disponibles · 2 reservadas · 3 no disponibles»: solo las partes mayores que cero. Cada
 * cifra se mantiene entera al partir la línea.
 */
export function StockAvailability({ available, reserved, unavailable }: StockFigures) {
  const parts = [
    formatAvailableStock(available),
    Number(reserved) > 0 ? formatCommittedStock(reserved) : null,
    Number(unavailable) > 0 ? formatUnavailableStock(unavailable) : null,
  ].filter((part): part is string => part !== null);
  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={part}>
          {index > 0 ? ' ' : null}
          <span className="whitespace-nowrap">
            {part}
            {index < parts.length - 1 ? ' ·' : ''}
          </span>
        </Fragment>
      ))}
    </>
  );
}

/** «Dónde está» de un producto: bodegas, custodia de técnicos y otras ubicaciones. */
export function StockLocationList({
  data,
  unit,
  userLabelById,
}: {
  data: Breakdown;
  unit: string;
  userLabelById?: Map<string, string> | undefined;
}) {
  const byGroup = (group: BreakdownLocation['group']) =>
    data.locations.filter((location) => location.group === group);
  const custody = byGroup('custody');
  const custodyTotal = custody.reduce((sum, location) => sum + Number(location.onHand), 0);

  // En «Otras ubicaciones» nada cuenta como disponible y el grupo lo dice una vez.
  const row = (location: BreakdownLocation, icon: ReactNode, nested = false) => (
    <li key={location.id} className="flex items-baseline justify-between gap-3">
      <span className="flex min-w-0 items-center gap-2">
        {nested ? null : icon}
        <span className="truncate">{stockLocationName(location, userLabelById)}</span>
      </span>
      <span className="shrink-0 text-right">
        <span className="font-mono tabular-nums">{formatInventoryQuantity(location.onHand)}</span>
        {Number(location.reserved) > 0 ? (
          <span className="block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {formatCommittedStock(location.reserved)}
          </span>
        ) : null}
        {location.group !== 'other' && Number(location.unavailable) > 0 ? (
          <span className="block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {formatUnavailableStock(location.unavailable)}
          </span>
        ) : null}
      </span>
    </li>
  );
  const buildingIcon = <Building2 aria-hidden="true" className="size-4 shrink-0" />;

  return (
    <>
      {data.locations.length === 0 ? (
        <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
          No hay existencia en ninguna ubicación.
        </p>
      ) : (
        <ul className="space-y-2 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
          {byGroup('warehouse').map((location) => row(location, buildingIcon))}
          {custody.length > 0 ? (
            <li className="space-y-1">
              <div className="flex items-baseline justify-between gap-3">
                <span className="flex items-center gap-2">
                  <UserRound aria-hidden="true" className="size-4 shrink-0" />
                  En custodia de técnicos
                </span>
                <span className="font-mono tabular-nums">
                  {formatInventoryQuantity(custodyTotal)}
                </span>
              </div>
              <ul className="ml-2 space-y-1 border-l border-line-subtle pl-3 text-xs">
                {custody.map((location) => row(location, null, true))}
              </ul>
            </li>
          ) : null}
          {byGroup('other').length > 0 ? (
            <li className="space-y-1">
              <span className="flex items-center gap-2">
                <MapPin aria-hidden="true" className="size-4 shrink-0" />
                <span>
                  Otras ubicaciones
                  <span className="block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    No cuentan como disponibles
                  </span>
                </span>
              </span>
              <ul className="ml-2 space-y-1 border-l border-line-subtle pl-3 text-xs">
                {byGroup('other').map((location) => row(location, null, true))}
              </ul>
            </li>
          ) : null}
        </ul>
      )}
      <p className="mt-2 flex justify-between gap-3 border-t border-line-subtle pt-2 text-sm font-semibold">
        <span>Total</span>
        <span>
          <span className="font-mono tabular-nums">{formatInventoryQuantity(data.onHand)}</span>{' '}
          <span className="text-xs font-normal text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {unit}
          </span>
        </span>
      </p>
      {hasStockExceptions(data) ? (
        <p className="text-right text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          <StockAvailability {...data} />
        </p>
      ) : null}
    </>
  );
}

function SerialAssets({
  itemId,
  locations,
  userLabelById,
  onOpenAsset,
}: {
  itemId: string;
  locations: BreakdownLocation[];
  userLabelById?: Map<string, string> | undefined;
  onOpenAsset: (assetId: string) => void;
}) {
  const [page, setPage] = useState(1);
  const listRef = useRef<HTMLUListElement>(null);
  const focusIndexRef = useRef<number | null>(null);
  // Lo acumulado de las páginas anteriores: sobrevive a una página que falla.
  const loadedRef = useRef<{ rows: SerializedAssetRecord[]; total: number }>({
    rows: [],
    total: 0,
  });
  const assets = useStockQuery(async () => {
    const response = await inventoryApi.listAssets({
      itemId,
      status: STOCK_ASSET_STATUSES,
      page,
      limit: ASSET_PAGE_SIZE,
    });
    return {
      rows: mergeById(loadedRef.current.rows, response.data),
      total: response.meta.total ?? response.data.length,
    };
  }, String(page));
  if (assets.data) loadedRef.current = assets.data;
  const { rows, total } = loadedRef.current;
  // Se acaba con la última página, aunque un repetido haya dejado menos filas que el total.
  const remaining = page * ASSET_PAGE_SIZE < total ? total - rows.length : 0;

  // Al mostrar más, el foco va al primer equipo nuevo.
  useEffect(() => {
    const index = focusIndexRef.current;
    if (index === null || !assets.data) return;
    focusIndexRef.current = null;
    const buttons = listRef.current?.querySelectorAll('button');
    buttons?.[Math.min(index, buttons.length - 1)]?.focus();
  }, [assets.data]);

  const failure = assets.failed ? (
    <ErrorState
      message="No fue posible cargar los equipos."
      retryLabel="Reintentar"
      onRetry={assets.reload}
    />
  ) : null;

  if (rows.length === 0) {
    if (failure) return failure;
    if (!assets.data) return <SkeletonBlock className="h-16" />;
    return (
      <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
        No hay equipos con serial en existencia.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <ul ref={listRef} className="grid gap-2 lg:grid-cols-2">
        {rows.map((asset) => {
          const location = locations.find((entry) => entry.id === asset.currentLocationId);
          const serial = asset.serialNumber ?? 'Sin serial';
          return (
            <li key={asset.id} className="flex items-center justify-between gap-3">
              <span className="min-w-0 text-sm">
                <span className="flex items-center gap-2">
                  <span className="truncate font-mono tabular-nums">{serial}</span>
                  <ConditionBadge condition={asset.condition} />
                </span>
                {location ? (
                  <span className="block truncate text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    {stockLocationName(location, userLabelById)}
                    {location.group === 'custody' ? ' · en custodia' : ''}
                    {getAssetReviewAction(asset.currentStatus)
                      ? ` · ${getSerializedAssetStatusLabel(asset.currentStatus)}`
                      : ''}
                  </span>
                ) : null}
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                aria-label={`Ver ficha del equipo ${serial}`}
                onClick={() => onOpenAsset(asset.id)}
              >
                Ver ficha
              </Button>
            </li>
          );
        })}
      </ul>
      {failure}
      {!failure && remaining > 0 ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={assets.loading}
          onClick={() => {
            focusIndexRef.current = rows.length;
            setPage((current) => current + 1);
          }}
        >
          Mostrar {Math.min(ASSET_PAGE_SIZE, remaining)} más (quedan {remaining})
        </Button>
      ) : null}
    </div>
  );
}

/** Desglose de un producto (contrato §3.21). Se lee al abrirlo. */
export function StockBreakdown({
  record,
  refreshKey,
  userLabelById,
  onOpenAsset,
}: StockBreakdownProps) {
  const breakdown = useStockQuery(
    () => inventoryApi.stockBreakdown(record.id),
    `${record.id}:${refreshKey}`,
  );
  const facts: [string, ReactNode][] = [
    [
      'Mínimo',
      <span key="v" className="font-mono tabular-nums">
        {formatInventoryQuantity(record.minimumStock)}
      </span>,
    ],
    [
      'Punto de reorden',
      <span key="v" className="font-mono tabular-nums">
        {formatInventoryQuantity(record.reorderPoint)}
      </span>,
    ],
    ['Control', STOCK_CONTROL_LABELS[record.controlMode].detail],
    [
      'SKU',
      <span key="v" className="inline-flex flex-wrap items-center gap-1">
        <span className="font-mono tabular-nums">{record.sku}</span>
        <Lock aria-hidden="true" className="size-3.5" />
        <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          No se puede cambiar
        </span>
      </span>,
    ],
  ];

  return (
    <div
      role="region"
      aria-label={`Desglose de ${record.name}`}
      aria-busy={breakdown.loading}
      className="grid gap-6 p-4 text-left lg:grid-cols-2"
    >
      <section>
        <h4 className="mb-2 text-sm font-semibold text-iwana-primary dark:text-white">
          Dónde está
        </h4>
        {breakdown.failed ? (
          <ErrorState
            message="No fue posible cargar el desglose."
            retryLabel="Reintentar"
            onRetry={breakdown.reload}
          />
        ) : breakdown.data ? (
          <StockLocationList
            data={breakdown.data}
            unit={getInventoryUnitOfMeasureLabelForQuantity(
              Number(breakdown.data.onHand),
              record.unitOfMeasure,
            ).toLowerCase()}
            userLabelById={userLabelById}
          />
        ) : (
          <div className="space-y-2">
            <span role="status" className="sr-only">
              Cargando el desglose…
            </span>
            <SkeletonBlock className="h-5" />
            <SkeletonBlock className="h-5" />
          </div>
        )}
      </section>
      <section>
        <h4 className="mb-2 text-sm font-semibold text-iwana-primary dark:text-white">
          Reposición y datos
        </h4>
        <dl className="space-y-2 text-sm">
          {facts.map(([term, value]) => (
            <div key={term} className="flex justify-between gap-3">
              <dt className="text-iwana-neutral-700 dark:text-iwana-neutral-400">{term}</dt>
              <dd className="text-right">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      {record.controlMode === 'SERIAL' && breakdown.data ? (
        <section className="lg:col-span-2">
          <h4 className="mb-2 text-sm font-semibold text-iwana-primary dark:text-white">
            Equipos con serial
          </h4>
          <SerialAssets
            // Tras un movimiento se vuelve a leer desde la primera página.
            key={refreshKey}
            itemId={record.id}
            locations={breakdown.data.locations}
            userLabelById={userLabelById}
            onOpenAsset={onOpenAsset}
          />
        </section>
      ) : null}
    </div>
  );
}
