'use client';

import { useEffect, useMemo, useState, type RefObject } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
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
  inventoryApi,
  type InventoryItemRecord,
  type StockBalanceRecord,
  type StockLocationRecord,
  type StockMovementKardexRecord,
} from '@/lib/api-client';
import { InventoryMetaItem } from './InventoryMetaItem';
import {
  STOCK_AVAILABLE_LABEL,
  STOCK_ON_HAND_LABEL,
  STOCK_RESERVED_HELP_TEXT,
  STOCK_RESERVED_LABEL,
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
import { getAvailableQtyFromBalance } from './stock-issue-balance-utils';
import { isStockAdjustableItem } from './stock-overview';

interface StockItemDetailDrawerProps {
  open: boolean;
  item: InventoryItemRecord | null;
  balances: StockBalanceRecord[];
  locations: StockLocationRecord[];
  canAdjust?: boolean;
  /** Destino del foco al cerrar si la fila que abrió la capa ya no existe (§3.16, req. 4). */
  returnFocusFallbackRef?: RefObject<HTMLElement | null> | undefined;
  onClose: () => void;
  onAdjust?: (itemId: string) => void;
}

export function StockItemDetailDrawer({
  open,
  item,
  balances,
  locations,
  canAdjust = false,
  returnFocusFallbackRef,
  onClose,
  onAdjust,
}: StockItemDetailDrawerProps) {
  const [movements, setMovements] = useState<StockMovementKardexRecord[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const itemIsAdjustable = item ? isStockAdjustableItem(item) : false;

  const locationById = useMemo(
    () => new Map(locations.map((location) => [location.id, location])),
    [locations],
  );

  const itemBalances = useMemo(
    () => (item ? balances.filter((balance) => balance.itemId === item.id) : []),
    [balances, item],
  );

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
  }, [item, open, page]);

  if (!open || !item) {
    return null;
  }

  const totalPages = Math.max(1, Math.ceil(total / 10));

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

        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-iwana-primary dark:text-white/90">
            Saldos por bodega
          </h3>
          {itemBalances.length === 0 ? (
            <EmptyState
              variant="block"
              title="Sin saldos"
              message="Este producto no tiene existencia registrada."
            />
          ) : (
            <Table caption={`Saldos por bodega de ${item.name}`} density="compact">
              <TableHeader>
                <TableRow>
                  <TableHead>Bodega</TableHead>
                  <TableHead>Lote</TableHead>
                  <TableHead>Condición</TableHead>
                  <TableHead align="right">{STOCK_ON_HAND_LABEL}</TableHead>
                  <TableHead align="right">{STOCK_RESERVED_LABEL}</TableHead>
                  <TableHead align="right">{STOCK_AVAILABLE_LABEL}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {itemBalances.map((balance) => (
                  <TableRow key={balance.id}>
                    <TableCell>
                      {locationById.get(balance.locationId)?.name ?? balance.locationId}
                    </TableCell>
                    <TableCell>
                      {balance.lotId
                        ? (balance.lotNumber ?? `Lote ${balance.lotId.slice(0, 8)}`)
                        : 'Sin lote'}
                    </TableCell>
                    <TableCell>
                      <Badge variant="neutral">
                        {getStockBalanceConditionLabel(balance.condition)}
                      </Badge>
                    </TableCell>
                    <TableCell numeric>{formatInventoryQuantity(balance.quantityOnHand)}</TableCell>
                    <TableCell numeric>
                      {formatInventoryQuantity(balance.quantityReserved)}
                    </TableCell>
                    <TableCell numeric>
                      {formatInventoryQuantity(getAvailableQtyFromBalance(balance))}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {STOCK_RESERVED_HELP_TEXT}
          </p>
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
                      {movement.lines.some(
                        (line) => line.unitCost != null && line.unitCost !== '',
                      ) ? (
                        <ul className="mt-1 space-y-0.5 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                          {movement.lines.map((line) =>
                            line.unitCost != null && line.unitCost !== '' ? (
                              <li key={line.id}>
                                {INVENTORY_UNIT_COST_LABEL}:{' '}
                                {formatInventoryCostOrNone(line.unitCost)}
                                {line.itemSku ? ` · ${line.itemSku}` : ''}
                              </li>
                            ) : null,
                          )}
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
