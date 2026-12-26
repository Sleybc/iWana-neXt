'use client';

import { useEffect, useState, type RefObject } from 'react';
import { getInventoryUnitOfMeasureLabelForQuantity } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  EmptyState,
  ErrorState,
  OperationalSidePeek,
  SkeletonBlock,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iwana/ui';
import {
  ApiError,
  inventoryApi,
  type InventoryItemRecord,
  type StockMovementKardexRecord,
} from '@/lib/api-client';
import { DamagedMaterialSection } from './DamagedMaterialSection';
import { drainInventoryBalances } from './inventory-list-pagination';
import { InventoryMetaItem } from './InventoryMetaItem';
import {
  STOCK_RESERVED_HELP_TEXT,
  formatInventoryCostOrNone,
  formatInventoryDate,
  formatInventoryQuantity,
  getStockBalanceConditionLabel,
  getStockMovementOriginLabel,
  INVENTORY_AVERAGE_COST_HELP_TEXT,
  INVENTORY_AVERAGE_COST_LABEL,
  INVENTORY_LAST_PURCHASE_COST_LABEL,
  INVENTORY_UNIT_COST_LABEL,
} from './inventory-labels';
import { useCanReadInventoryCosts } from './inventory-cost-access';
import { StockLocationList } from './StockBreakdown';
import { stockLocationName } from './stock-existences';
import { isSerializedInventoryItem } from './stock-issue-line-utils';
import { createMovementAttempt } from './movement-attempt';
import { isStockAdjustableItem } from './stock-overview';
import { useStockQuery } from './use-stock-query';

interface StockItemDetailDrawerProps {
  open: boolean;
  item: InventoryItemRecord | null;
  /** Cambia tras un movimiento: vuelve a leer las existencias. */
  refreshKey?: number | undefined;
  userLabelById?: Map<string, string> | undefined;
  canAdjust?: boolean;
  /** Destino del foco al cerrar si la fila que abrió la capa ya no existe (§3.16, req. 4). */
  returnFocusFallbackRef?: RefObject<HTMLElement | null> | undefined;
  onClose: () => void;
  onAdjust?: (itemId: string) => void;
  /** Permiso para pasar material dañado a reacondicionado. */
  canManage?: boolean;
  mapError?: (error: unknown) => string;
  /** El material cambió: la pantalla de fondo debe releerse. */
  onStockChanged?: (notice?: string) => void;
}

function defaultMapError(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : 'No fue posible completar la operación. Intenta nuevamente.';
}

/** Un movimiento trae una línea por lote: el mismo costo del mismo producto se dice una vez. */
function distinctUnitCosts(lines: StockMovementKardexRecord['lines']) {
  const byCost = new Map(
    lines
      .filter((line) => line.unitCost != null && line.unitCost !== '')
      .map((line) => [`${line.itemSku}|${line.unitCost}`, line]),
  );
  return [...byCost.values()];
}

/** El estado (página del kardex, saldos) es de un producto: con otro se empieza de cero. */
export function StockItemDetailDrawer(props: StockItemDetailDrawerProps) {
  return <ProductDetail key={props.item?.id ?? ''} {...props} />;
}

function ProductDetail({
  open,
  item,
  refreshKey = 0,
  userLabelById,
  canAdjust = false,
  returnFocusFallbackRef,
  onClose,
  onAdjust,
  canManage = false,
  mapError = defaultMapError,
  onStockChanged,
}: StockItemDetailDrawerProps) {
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  // Sobrevive al cierre de la ficha: repetir lo mismo reutiliza la clave.
  const [refurbishAttempt] = useState(createMovementAttempt);
  const reloadKey = `${refreshKey}:${revision}`;
  const canReadCosts = useCanReadInventoryCosts();
  const [movements, setMovements] = useState<StockMovementKardexRecord[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const itemIsAdjustable = item ? isStockAdjustableItem(item) : false;

  // Las existencias salen del desglose del producto, no de los saldos de la página visible.
  const itemId = open && item ? item.id : null;
  const breakdown = useStockQuery(
    () => (itemId ? inventoryApi.stockBreakdown(itemId) : Promise.resolve(null)),
    `${itemId ?? ''}:${reloadKey}`,
  );
  const stock = breakdown.data && breakdown.data.itemId === itemId ? breakdown.data : null;

  // El desglose no separa lote ni condición: salen de los saldos del producto (RF-08).
  const balances = useStockQuery(
    async () => {
      if (!itemId) return null;
      const { data } = await drainInventoryBalances((params) =>
        inventoryApi.listBalances({ ...params, itemId }),
      );
      return data.filter(
        (balance) => Number(balance.quantityOnHand) !== 0 || Number(balance.quantityReserved) !== 0,
      );
    },
    `${itemId ?? ''}:${reloadKey}`,
  );

  useEffect(() => setNotice(null), [open, item?.id]);

  useEffect(() => {
    if (!open || !item) {
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    setError(null);

    void inventoryApi
      .listMovements({ itemId: item.id, page, limit: 10 })
      .then((result) => {
        if (cancelled) return;
        setMovements(result.data);
        setTotal(result.total);
      })
      .catch(() => {
        if (cancelled) return;
        setError('No fue posible cargar el kardex del producto.');
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [item, open, page, reloadKey]);

  if (!open || !item) {
    return null;
  }

  const totalPages = Math.max(1, Math.ceil(total / 10));
  const locationLabel = (locationId: string) => {
    const location = stock?.locations.find((entry) => entry.id === locationId);
    return location ? stockLocationName(location, userLabelById) : 'Ubicación no disponible';
  };

  return (
    <OperationalSidePeek
      open={open}
      {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      size="wide"
      eyebrow="Existencias"
      title={item.name}
      description={item.sku}
      footer={
        canAdjust && onAdjust && itemIsAdjustable ? (
          <div className="flex justify-end">
            <Button type="button" onClick={() => onAdjust(item.id)}>
              Ajustar
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-5">
        {canAdjust && !itemIsAdjustable ? (
          <Alert variant="info">
            <AlertTitle>Ajuste no disponible</AlertTitle>
            <AlertDescription>
              Los equipos con serial no admiten ajuste manual. Usa retorno o baja según el caso.
            </AlertDescription>
          </Alert>
        ) : null}

        {canReadCosts ? (
          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-iwana-primary dark:text-white/90">Costos</h3>
            <dl className="grid gap-3 sm:grid-cols-2">
              <InventoryMetaItem
                label={INVENTORY_AVERAGE_COST_LABEL}
                value={formatInventoryCostOrNone(item.averageCost)}
              />
              <InventoryMetaItem
                label={INVENTORY_LAST_PURCHASE_COST_LABEL}
                value={formatInventoryCostOrNone(item.lastPurchaseCost)}
              />
            </dl>
            <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
              {INVENTORY_AVERAGE_COST_HELP_TEXT}
            </p>
          </section>
        ) : null}

        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-iwana-primary dark:text-white/90">
            Dónde está
          </h3>
          {breakdown.failed ? (
            <ErrorState
              message="No fue posible cargar las existencias del producto."
              retryLabel="Reintentar"
              onRetry={breakdown.reload}
            />
          ) : stock ? (
            <StockLocationList
              data={stock}
              unit={getInventoryUnitOfMeasureLabelForQuantity(
                Number(stock.onHand),
                item.unitOfMeasure,
              ).toLowerCase()}
              userLabelById={userLabelById}
            />
          ) : (
            <SkeletonBlock className="h-24" />
          )}
          <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {STOCK_RESERVED_HELP_TEXT}
          </p>
        </section>

        {notice ? (
          <Alert variant="success">
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        ) : null}

        {balances.data && stock && !isSerializedInventoryItem(item) ? (
          <DamagedMaterialSection
            itemId={item.id}
            itemName={item.name}
            unitOfMeasure={item.unitOfMeasure}
            balances={balances.data}
            locationName={locationLabel}
            canManage={canManage}
            mapError={mapError}
            attempt={refurbishAttempt}
            onRefurbished={(message) => {
              setNotice(message);
              setRevision((value) => value + 1);
              onStockChanged?.(message);
            }}
            onUncertain={() => {
              setRevision((value) => value + 1);
              onStockChanged?.();
            }}
          />
        ) : null}

        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-iwana-primary dark:text-white/90">
            Por lote y condición
          </h3>
          {balances.failed ? (
            <ErrorState
              message="No fue posible cargar los saldos por lote y condición."
              retryLabel="Reintentar"
              onRetry={balances.reload}
            />
          ) : !balances.data || !stock ? (
            <SkeletonBlock className="h-24" />
          ) : balances.data.length === 0 ? (
            <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
              No hay saldos por lote y condición.
            </p>
          ) : (
            <Table caption="Saldos por ubicación, lote y condición">
              <TableHeader>
                <TableRow>
                  <TableHead>Ubicación</TableHead>
                  <TableHead>Lote</TableHead>
                  <TableHead>Condición</TableHead>
                  <TableHead>Cantidad</TableHead>
                  <TableHead>Reservado</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {balances.data.map((balance) => {
                  return (
                    <TableRow key={balance.id}>
                      <TableCell>{locationLabel(balance.locationId)}</TableCell>
                      <TableCell>
                        {balance.lotId ? (balance.lotNumber ?? 'Lote sin número') : 'Sin lote'}
                      </TableCell>
                      <TableCell>{getStockBalanceConditionLabel(balance.condition)}</TableCell>
                      <TableCell className="font-mono tabular-nums">
                        {formatInventoryQuantity(balance.quantityOnHand)}
                      </TableCell>
                      <TableCell className="font-mono tabular-nums">
                        {formatInventoryQuantity(balance.quantityReserved)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-iwana-primary dark:text-white/90">
            Kardex del producto
          </h3>
          {error ? (
            <Alert variant="error">
              <AlertTitle>Error al cargar el kardex</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          {isLoading ? <SkeletonBlock className="h-24" /> : null}
          {!isLoading && movements.length === 0 ? (
            <EmptyState
              variant="block"
              title="Sin movimientos"
              message="Aún no hay movimientos para este producto."
            />
          ) : null}
          {!isLoading && movements.length > 0 ? (
            <ul className="space-y-2">
              {movements.map((movement) => (
                <li key={movement.id}>
                  <Card variant="outline" density="compact">
                    <CardContent>
                      <div className="flex justify-between gap-2 text-sm">
                        <span className="font-medium">{movement.movementNumber}</span>
                        <span>{formatInventoryDate(movement.createdAt)}</span>
                      </div>
                      <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        {getStockMovementOriginLabel(movement.origin)}
                      </p>
                      {canReadCosts &&
                      movement.lines.some(
                        (line) => line.unitCost != null && line.unitCost !== '',
                      ) ? (
                        <ul className="mt-1 space-y-0.5 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          {distinctUnitCosts(movement.lines).map((line) => (
                            <li key={line.id}>
                              {INVENTORY_UNIT_COST_LABEL}:{' '}
                              {formatInventoryCostOrNone(line.unitCost)}
                              {line.itemSku ? ` · ${line.itemSku}` : ''}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex items-center justify-between">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={page <= 1 || isLoading}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              Anterior
            </Button>
            <span className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
              Página {page} de {totalPages}
            </span>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={page >= totalPages || isLoading}
              onClick={() => setPage((current) => current + 1)}
            >
              Siguiente
            </Button>
          </div>
        </section>
      </div>
    </OperationalSidePeek>
  );
}
