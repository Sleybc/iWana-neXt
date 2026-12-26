'use client';

import type { ReactNode } from 'react';
import { Package } from 'lucide-react';
import { Button, Card, EmptyState, TableResultsStrip } from '@iwana/ui';
import type { InventoryItemRecord } from '@/lib/api-client';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import { InventoryCatalogFilters } from './InventoryCatalogFilters';
import { InventoryCatalogProductsSkeleton } from './InventoryCatalogProductsSkeleton';
import { InventoryItemsTable } from './InventoryItemsTable';
import type { CatalogFilters } from './catalog-filters';
import { hasActiveCatalogFilters } from './catalog-filters';

interface CategoryOption {
  value: string;
  label: string;
}

interface InventoryCatalogProductsPanelProps {
  filters: CatalogFilters;
  items: InventoryItemRecord[];
  /** Total servidor (meta.total), no el universo materializado. */
  totalCount: number;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  categoryOptions: CategoryOption[];
  supplierLabels: Record<string, string>;
  isLoading: boolean;
  isRefreshing?: boolean;
  onFiltersChange: (filters: CatalogFilters) => void;
  onClearFilters: () => void;
  /** Sin él (falta `inventory.stock.manage`) no se ofrece crear. */
  onCreateProduct?: () => void;
  onRowClick: (item: InventoryItemRecord) => void;
  onDelete?: (item: InventoryItemRecord) => void;
  deletingItemId: string | null;
  createAction?: ReactNode;
}

export function InventoryCatalogProductsPanel({
  filters,
  items,
  totalCount,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  categoryOptions,
  supplierLabels,
  isLoading,
  isRefreshing = false,
  onFiltersChange,
  onClearFilters,
  onCreateProduct,
  onRowClick,
  onDelete,
  deletingItemId,
  createAction,
}: InventoryCatalogProductsPanelProps) {
  const resultCount = items.length;
  const hasFilters = hasActiveCatalogFilters(filters);

  const emptyAction =
    createAction ??
    (onCreateProduct ? (
      <Button type="button" onClick={onCreateProduct}>
        Nuevo producto
      </Button>
    ) : undefined);

  if (isLoading && totalCount === 0 && resultCount === 0) {
    return <InventoryCatalogProductsSkeleton />;
  }

  if (totalCount === 0 && !hasFilters) {
    return (
      <EmptyState
        variant="block"
        title="Sin productos registrados"
        message="Crea productos para empezar a comprar, recibir y mover inventario."
        icon={<Package />}
        action={emptyAction}
      />
    );
  }

  return (
    <div className="space-y-4">
      <InventoryCatalogFilters
        filters={filters}
        categoryOptions={categoryOptions}
        onFiltersChange={onFiltersChange}
        onClearFilters={onClearFilters}
      />

      {resultCount === 0 ? (
        <EmptyState
          variant="block"
          title="Sin resultados con esta búsqueda"
          message="Cambia la búsqueda o limpia los filtros para ver más productos."
          action={
            <Button type="button" variant="secondary" onClick={onClearFilters}>
              Limpiar filtros
            </Button>
          }
        />
      ) : (
        <Card padding="none" className="overflow-hidden">
          <InventoryItemsTable
            items={items}
            supplierLabels={supplierLabels}
            showCatalogColumns
            isLoading={isLoading}
            isRefreshing={isRefreshing}
            suppressEmptyState
            onRowClick={onRowClick}
            {...(onDelete ? { onDelete } : {})}
            deletingItemId={deletingItemId}
          />
          <TableResultsStrip
            loadMoreCount={{
              shown: resultCount,
              total: totalCount,
              resource: { singular: 'producto', plural: 'productos' },
            }}
          />
          {onLoadMore ? (
            <OperationsLoadMore
              hasMore={hasMore}
              onLoadMore={onLoadMore}
              loading={isLoadingMore}
              resourceLabel="productos"
              shown={resultCount}
              total={totalCount}
            />
          ) : null}
        </Card>
      )}
    </div>
  );
}
