'use client';

import type { ReactNode } from 'react';

import { Pencil } from 'lucide-react';

import {
  DataList,
  DataListItem,
  Badge,
  Button,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableSkeletonRows,
} from '@iwana/ui';

import type { InventoryCategoryRecord } from '@/lib/api-client';

import {
  getInventoryCategoryStatusBadgeVariant,
  getInventoryCategoryStatusLabel,
} from './inventory-category-labels';

interface InventoryCategoriesTableProps {
  categories: InventoryCategoryRecord[];

  isLoading?: boolean;

  isRefreshing?: boolean;

  hasActiveFilters?: boolean;

  catalogIsEmpty?: boolean;

  onRowClick?: (category: InventoryCategoryRecord) => void;

  emptyAction?: ReactNode;

  onClearSearch?: () => void;

  /** Cuando el empty state lo renderiza el panel contenedor. */
  suppressEmptyState?: boolean;
}

const COL_SPAN_BASE = 5;

function resolveColumnCount(hasActions: boolean): number {
  return hasActions ? COL_SPAN_BASE + 1 : COL_SPAN_BASE;
}

export function InventoryCategoriesTable({
  categories,

  isLoading = false,

  isRefreshing = false,

  hasActiveFilters = false,

  catalogIsEmpty = false,

  onRowClick,

  emptyAction,

  onClearSearch,

  suppressEmptyState = false,
}: InventoryCategoriesTableProps) {
  const showLoading = isLoading || isRefreshing;
  const colSpan = resolveColumnCount(Boolean(onRowClick));

  const emptyTitle = catalogIsEmpty
    ? 'Sin categorías registradas'
    : hasActiveFilters
      ? 'Sin resultados'
      : 'Sin categorías registradas';

  const emptyDescription = catalogIsEmpty
    ? 'Crea categorías para clasificar los productos del catálogo.'
    : hasActiveFilters
      ? 'Ajusta la búsqueda para encontrar otra categoría.'
      : 'Crea categorías para clasificar los productos del catálogo.';

  const filteredEmptyAction =
    hasActiveFilters && onClearSearch ? (
      <Button type="button" variant="secondary" onClick={onClearSearch}>
        Limpiar búsqueda
      </Button>
    ) : (
      emptyAction
    );

  if (!showLoading && categories.length === 0 && !suppressEmptyState) {
    return (
      <EmptyState
        variant="block"
        title={emptyTitle}
        message={emptyDescription}
        action={catalogIsEmpty || !hasActiveFilters ? emptyAction : filteredEmptyAction}
      />
    );
  }

  return (
    <>
      <Table
        caption="Categorías del catálogo"
        className="max-md:hidden"
        busy={showLoading}
        busyLabel={categories.length === 0 ? 'Cargando categorías…' : 'Actualizando categorías…'}
      >
        <TableHeader>
          <TableRow>
            <TableHead>Nombre</TableHead>
            <TableHead>Prefijo de código</TableHead>
            <TableHead className="hidden md:table-cell">Descripción</TableHead>
            <TableHead>Estado</TableHead>
            <TableHead>Productos asociados</TableHead>
            {onRowClick ? <TableHead align="right">Acciones</TableHead> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {showLoading && categories.length === 0 ? <TableSkeletonRows columns={colSpan} /> : null}

          {categories.map((category) => (
            <TableRow
              key={category.id}
              {...(onRowClick ? { onActivate: () => onRowClick(category) } : {})}
            >
              <TableCell>
                {onRowClick ? (
                  <Button
                    type="button"
                    variant="link"
                    aria-label={`Abrir categoría ${category.name}`}
                    onClick={() => onRowClick(category)}
                  >
                    {category.name}
                  </Button>
                ) : (
                  <span className="font-medium">{category.name}</span>
                )}
              </TableCell>
              <TableCell mono>{category.codePrefix}</TableCell>
              <TableCell className="hidden md:table-cell">
                {category.description?.trim() || '—'}
              </TableCell>
              <TableCell>
                <Badge variant={getInventoryCategoryStatusBadgeVariant(category.status)}>
                  {getInventoryCategoryStatusLabel(category.status)}
                </Badge>
              </TableCell>
              <TableCell numeric>{category.productCount}</TableCell>
              {onRowClick ? (
                <TableCell>
                  <div className="flex items-center justify-end gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Editar categoría ${category.name}`}
                      onClick={() => onRowClick(category)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  </div>
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <DataList
        label="Categorías del catálogo"
        loading={showLoading && categories.length === 0}
        loadingLabel="Cargando categorías…"
      >
        {categories.map((category) => (
          <DataListItem
            key={category.id}
            {...(onRowClick ? { onActivate: () => onRowClick(category) } : {})}
            title={
              onRowClick ? (
                <Button
                  type="button"
                  variant="link"
                  aria-label={`Abrir categoría ${category.name}`}
                  onClick={() => onRowClick(category)}
                >
                  {category.name}
                </Button>
              ) : (
                category.name
              )
            }
            subtitle={category.codePrefix}
            meta={
              <Badge variant={getInventoryCategoryStatusBadgeVariant(category.status)}>
                {getInventoryCategoryStatusLabel(category.status)}
              </Badge>
            }
            fields={[
              { label: 'Productos asociados', value: category.productCount, numeric: true },
              { label: 'Descripción', value: category.description?.trim() || '—' },
            ]}
          />
        ))}
      </DataList>
    </>
  );
}
