'use client';

import type { ReactNode } from 'react';
import { FolderTree } from 'lucide-react';
import { Button, Card, EmptyState, ListToolbar, TableResultsStrip } from '@iwana/ui';
import type { InventoryCategoryRecord } from '@/lib/api-client';
import { OperationsLoadMore } from '@/components/operations/OperationsLoadMore';
import { InventoryCategoriesTable } from './InventoryCategoriesTable';
import { InventoryCatalogProductsSkeleton } from './InventoryCatalogProductsSkeleton';

interface InventoryCatalogCategoriesPanelProps {
  categories: InventoryCategoryRecord[];
  /** Total servidor (meta.total). */
  totalCount: number;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  search: string;
  onSearchChange: (search: string) => void;
  isLoading: boolean;
  isRefreshing?: boolean;
  onCreateCategory?: () => void;
  onRowClick: (category: InventoryCategoryRecord) => void;
  createAction?: ReactNode;
}

export function InventoryCatalogCategoriesPanel({
  categories,
  totalCount,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  search,
  onSearchChange,
  isLoading,
  isRefreshing = false,
  onCreateCategory,
  onRowClick,
  createAction,
}: InventoryCatalogCategoriesPanelProps) {
  const resultCount = categories.length;
  const hasSearch = Boolean(search.trim());

  const emptyAction =
    createAction ??
    (onCreateCategory ? (
      <Button type="button" onClick={onCreateCategory}>
        Nueva categoría
      </Button>
    ) : undefined);

  if (isLoading && totalCount === 0 && resultCount === 0) {
    return <InventoryCatalogProductsSkeleton />;
  }

  if (totalCount === 0 && !hasSearch) {
    return (
      <EmptyState
        variant="block"
        title="Sin categorías registradas"
        message="Crea categorías para clasificar los productos del catálogo."
        icon={<FolderTree />}
        action={emptyAction}
      />
    );
  }

  return (
    <div className="space-y-4">
      <ListToolbar
        search={{
          label: 'Buscar categoría',
          placeholder: 'Nombre, código o prefijo',
          value: search,
          onSearchChange: onSearchChange,
        }}
      />
      {hasSearch ? (
        <TableResultsStrip
          activeFilters={[
            {
              key: 'search',
              label: `Búsqueda: ${search.trim()}`,
              onRemove: () => onSearchChange(''),
            },
          ]}
          onClearFilters={() => onSearchChange('')}
        />
      ) : null}

      {resultCount === 0 ? (
        <EmptyState
          variant="block"
          title="Sin resultados con esta búsqueda"
          message="Cambia la búsqueda para encontrar otra categoría."
          action={
            <Button type="button" variant="secondary" onClick={() => onSearchChange('')}>
              Limpiar búsqueda
            </Button>
          }
        />
      ) : (
        <Card padding="none" className="overflow-hidden">
          <InventoryCategoriesTable
            categories={categories}
            isLoading={isLoading}
            isRefreshing={isRefreshing}
            suppressEmptyState
            onRowClick={onRowClick}
          />
          <TableResultsStrip
            loadMoreCount={{
              shown: resultCount,
              total: totalCount,
              resource: { singular: 'categoría', plural: 'categorías' },
            }}
          />
          {onLoadMore ? (
            <OperationsLoadMore
              hasMore={hasMore}
              onLoadMore={onLoadMore}
              loading={isLoadingMore}
              resourceLabel="categorías"
              shown={resultCount}
              total={totalCount}
            />
          ) : null}
        </Card>
      )}
    </div>
  );
}
