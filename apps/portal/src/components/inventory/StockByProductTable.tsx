'use client';

import { useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  DataList,
  DataListItem,
  EmptyState,
  ListToolbar,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableResultsStrip,
  TableRow,
} from '@iwana/ui';
import type {
  InventoryItemRecord,
  StockBalanceRecord,
  StockLocationRecord,
} from '@/lib/api-client';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import {
  STOCK_AVAILABLE_LABEL,
  STOCK_ON_HAND_LABEL,
  STOCK_RESERVED_HELP_TEXT,
  STOCK_RESERVED_LABEL,
  formatInventoryQuantity,
} from './inventory-labels';
import {
  buildStockOverviewRows,
  isStockAdjustableItem,
  type StockOverviewStatus,
} from './stock-overview';

export interface StockByProductServerFilters {
  search: string;
  onlyBelowMinimum: boolean;
  stockLocationId: string;
}

interface StockByProductTableProps {
  items: InventoryItemRecord[];
  balances: StockBalanceRecord[];
  locations: StockLocationRecord[];
  /** Total servidor de productos (meta.total). */
  totalCount?: number;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  /** Filtros controlados por el padre (servidor Ola 6). */
  filters?: StockByProductServerFilters;
  onFiltersChange?: (filters: StockByProductServerFilters) => void;
  canAdjust?: boolean;
  onViewDetail: (itemId: string) => void;
  onAdjust?: (itemId: string) => void;
}

function statusBadgeVariant(
  status: StockOverviewStatus,
): 'neutral' | 'warning' | 'error' | 'success' {
  if (status === 'out') return 'error';
  if (status === 'below-minimum') return 'warning';
  if (status === 'below-reorder') return 'warning';
  return 'success';
}

const EMPTY_FILTERS: StockByProductServerFilters = {
  search: '',
  onlyBelowMinimum: false,
  stockLocationId: '',
};

export function StockByProductTable({
  items,
  balances,
  locations,
  totalCount,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  filters: filtersProp,
  onFiltersChange,
  canAdjust = false,
  onViewDetail,
  onAdjust,
}: StockByProductTableProps) {
  const [filtersLocal, setFiltersLocal] = useState<StockByProductServerFilters>(EMPTY_FILTERS);
  const filters = onFiltersChange ? (filtersProp ?? EMPTY_FILTERS) : filtersLocal;
  const setFilters = (next: StockByProductServerFilters) => {
    if (onFiltersChange) {
      onFiltersChange(next);
    } else {
      setFiltersLocal(next);
    }
  };

  const { search, onlyBelowMinimum, stockLocationId } = filters;

  const rows = useMemo(
    () =>
      buildStockOverviewRows(items, balances, {
        locationId: stockLocationId || null,
      }),
    [balances, items, stockLocationId],
  );

  const resolvedTotal = totalCount ?? items.length;

  return (
    <div className="space-y-4">
      <ListToolbar
        search={{
          label: 'Buscar existencias por producto',
          placeholder: 'Buscar por SKU o nombre',
          value: search,
          onSearchChange: (value) => setFilters({ ...filters, search: value }),
        }}
      />
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
        <div className="w-full lg:w-56">
          <Select
            label="Bodega"
            value={stockLocationId}
            onChange={(event) => setFilters({ ...filters, stockLocationId: event.target.value })}
            options={[
              { value: '', label: 'Todas las bodegas' },
              ...locations.map((location) => ({
                value: location.id,
                label: `${location.code} · ${location.name}`,
              })),
            ]}
          />
        </div>
        <Checkbox
          label="Solo bajo mínimo"
          checked={onlyBelowMinimum}
          onChange={(event) => setFilters({ ...filters, onlyBelowMinimum: event.target.checked })}
        />
      </div>

      {rows.length === 0 ? (
        <EmptyState
          variant="block"
          title="Sin existencias para mostrar"
          message="Ajusta los filtros o registra saldos en bodega."
        />
      ) : (
        <Card padding="none" className="overflow-hidden">
          <Table caption="Existencias por producto" className="max-md:hidden">
            <TableHeader>
              <TableRow>
                <TableHead>SKU</TableHead>
                <TableHead>Producto</TableHead>
                <TableHead align="right">{STOCK_ON_HAND_LABEL}</TableHead>
                <TableHead align="right">{STOCK_RESERVED_LABEL}</TableHead>
                <TableHead align="right">{STOCK_AVAILABLE_LABEL}</TableHead>
                <TableHead align="right">Mínimo</TableHead>
                <TableHead align="right">Reorden</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead>Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.item.id}>
                  <TableCell>{row.item.sku}</TableCell>
                  <TableCell>{row.item.name}</TableCell>
                  <TableCell numeric>{formatInventoryQuantity(row.onHand)}</TableCell>
                  <TableCell numeric>{formatInventoryQuantity(row.reserved)}</TableCell>
                  <TableCell numeric>{formatInventoryQuantity(row.available)}</TableCell>
                  <TableCell numeric>{formatInventoryQuantity(row.minimumStock)}</TableCell>
                  <TableCell numeric>{formatInventoryQuantity(row.reorderPoint)}</TableCell>
                  <TableCell>
                    <Badge variant={statusBadgeVariant(row.status)}>{row.statusLabel}</Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => onViewDetail(row.item.id)}
                      >
                        Ver detalle
                      </Button>
                      {canAdjust && onAdjust && isStockAdjustableItem(row.item) ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => onAdjust(row.item.id)}
                        >
                          Ajustar
                        </Button>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <DataList label="Existencias por producto">
            {rows.map((row) => (
              <DataListItem
                key={row.item.id}
                title={row.item.name}
                subtitle={row.item.sku}
                meta={<Badge variant={statusBadgeVariant(row.status)}>{row.statusLabel}</Badge>}
                actions={
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => onViewDetail(row.item.id)}
                    >
                      Ver detalle
                    </Button>
                    {canAdjust && onAdjust && isStockAdjustableItem(row.item) ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => onAdjust(row.item.id)}
                      >
                        Ajustar
                      </Button>
                    ) : null}
                  </div>
                }
                fields={[
                  {
                    label: STOCK_ON_HAND_LABEL,
                    value: formatInventoryQuantity(row.onHand),
                    numeric: true,
                  },
                  {
                    label: STOCK_RESERVED_LABEL,
                    value: formatInventoryQuantity(row.reserved),
                    numeric: true,
                  },
                  {
                    label: STOCK_AVAILABLE_LABEL,
                    value: formatInventoryQuantity(row.available),
                    numeric: true,
                  },
                  {
                    label: 'Mínimo',
                    value: formatInventoryQuantity(row.minimumStock),
                    numeric: true,
                  },
                  {
                    label: 'Reorden',
                    value: formatInventoryQuantity(row.reorderPoint),
                    numeric: true,
                  },
                ]}
              />
            ))}
          </DataList>
          <TableResultsStrip
            loadMoreCount={{
              shown: rows.length,
              total: resolvedTotal,
              resource: { singular: 'producto', plural: 'productos' },
            }}
          />
          {onLoadMore ? (
            <OperationsLoadMore
              hasMore={hasMore}
              onLoadMore={onLoadMore}
              loading={isLoadingMore}
              resourceLabel="productos"
              shown={items.length}
              total={resolvedTotal}
            />
          ) : null}
        </Card>
      )}

      <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
        {STOCK_RESERVED_HELP_TEXT}
      </p>
    </div>
  );
}
