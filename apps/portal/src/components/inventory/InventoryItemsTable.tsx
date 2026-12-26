'use client';

import type { ReactNode } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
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
import { getInventoryUnitOfMeasureLabel } from '@iwana/shared';
import type { InventoryItemRecord } from '@/lib/api-client';
import {
  formatInventoryCurrency,
  formatInventoryCostOrNone,
  formatInventoryQuantity,
  getInventoryItemKindLabel,
  getInventoryItemStatusBadgeVariant,
  getInventoryItemStatusLabel,
  getInventoryTrackingModeLabel,
  INVENTORY_AVERAGE_COST_LABEL,
} from './inventory-labels';
import { useCanReadInventoryCosts } from './inventory-cost-access';

interface InventoryItemsTableProps {
  items: InventoryItemRecord[];
  supplierLabels?: Record<string, string>;
  showCatalogColumns?: boolean;
  isLoading?: boolean;
  isRefreshing?: boolean;
  hasActiveFilters?: boolean;
  catalogIsEmpty?: boolean;
  onRowClick?: (item: InventoryItemRecord) => void;
  onDelete?: (item: InventoryItemRecord) => void;
  deletingItemId?: string | null;
  emptyAction?: ReactNode;
  onClearFilters?: () => void;
  /** Cuando el empty state lo renderiza el panel contenedor (p. ej. catálogo al estilo bodegas). */
  suppressEmptyState?: boolean;
}

function resolveSupplierLabel(
  item: InventoryItemRecord,
  supplierLabels?: Record<string, string>,
): string {
  if (!item.preferredSupplierRefId) {
    return 'Sin proveedor';
  }

  return supplierLabels?.[item.preferredSupplierRefId] ?? 'Proveedor asignado';
}

function resolveColumnCount(
  showCatalogColumns: boolean,
  hasDelete: boolean,
  canReadCosts: boolean,
): number {
  let count = showCatalogColumns ? 10 : 7;
  if (!canReadCosts) {
    count -= 1;
  }
  if (hasDelete) {
    count += 1;
  }
  return count;
}

export function InventoryItemsTable({
  items,
  supplierLabels,
  showCatalogColumns = false,
  isLoading = false,
  isRefreshing = false,
  hasActiveFilters = false,
  catalogIsEmpty = false,
  onRowClick,
  onDelete,
  deletingItemId = null,
  emptyAction,
  onClearFilters,
  suppressEmptyState = false,
}: InventoryItemsTableProps) {
  const canReadCosts = useCanReadInventoryCosts();
  const showLoading = isLoading || isRefreshing;
  const colSpan = resolveColumnCount(showCatalogColumns, Boolean(onDelete), canReadCosts);

  const emptyTitle = catalogIsEmpty
    ? 'Sin productos registrados'
    : hasActiveFilters
      ? 'Sin resultados'
      : 'Sin productos registrados';

  const emptyDescription = catalogIsEmpty
    ? 'Crea productos para empezar a comprar, recibir y mover inventario.'
    : hasActiveFilters
      ? 'Ajusta los filtros o limpia la búsqueda para ampliar el listado.'
      : 'Crea productos para empezar a comprar, recibir y mover inventario.';

  const filteredEmptyAction =
    hasActiveFilters && onClearFilters ? (
      <Button type="button" variant="secondary" onClick={onClearFilters}>
        Limpiar filtros
      </Button>
    ) : (
      emptyAction
    );

  if (!showLoading && items.length === 0 && !suppressEmptyState) {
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
        caption="Productos del catálogo"
        className="max-md:hidden"
        busy={showLoading}
        busyLabel={items.length === 0 ? 'Cargando productos…' : 'Actualizando productos…'}
        wide
      >
        <TableHeader>
          <TableRow>
            <TableHead>Código</TableHead>
            <TableHead>Producto</TableHead>
            {showCatalogColumns ? <TableHead>Tipo</TableHead> : null}
            <TableHead>Categoría</TableHead>
            <TableHead>Control de material</TableHead>
            {showCatalogColumns ? (
              <TableHead className="hidden lg:table-cell">Para compras</TableHead>
            ) : null}
            <TableHead>Estado</TableHead>
            {showCatalogColumns ? (
              <>
                <TableHead className="hidden lg:table-cell">Proveedor sugerido</TableHead>
                {canReadCosts ? (
                  <TableHead className="hidden md:table-cell">
                    {INVENTORY_AVERAGE_COST_LABEL}
                  </TableHead>
                ) : null}
                <TableHead className="hidden md:table-cell">Nivel de reposición</TableHead>
              </>
            ) : (
              <>
                {canReadCosts ? <TableHead>Costo base</TableHead> : null}
                <TableHead>Stock mínimo</TableHead>
              </>
            )}
            {onDelete ? <TableHead align="right">Acciones</TableHead> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {showLoading && items.length === 0 ? <TableSkeletonRows columns={colSpan} /> : null}

          {items.map((item) => (
            <TableRow key={item.id} {...(onRowClick ? { onActivate: () => onRowClick(item) } : {})}>
              <TableCell mono>{item.sku}</TableCell>
              <TableCell>
                {onRowClick ? (
                  <Button
                    type="button"
                    variant="link"
                    aria-label={`Abrir producto ${item.name}`}
                    onClick={() => onRowClick(item)}
                  >
                    {item.name}
                  </Button>
                ) : (
                  <p className="font-medium">{item.name}</p>
                )}
                <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {getInventoryUnitOfMeasureLabel(item.unitOfMeasure)}
                </p>
              </TableCell>
              {showCatalogColumns ? (
                <TableCell>{getInventoryItemKindLabel(item.itemKind)}</TableCell>
              ) : null}
              <TableCell>{item.categoryName}</TableCell>
              <TableCell>{getInventoryTrackingModeLabel(item.trackingMode)}</TableCell>
              {showCatalogColumns ? (
                <TableCell className="hidden lg:table-cell">
                  <Badge variant={item.purchasable ? 'primary' : 'neutral'}>
                    {item.purchasable ? 'Sí' : 'No'}
                  </Badge>
                </TableCell>
              ) : null}
              <TableCell>
                <Badge variant={getInventoryItemStatusBadgeVariant(item.status)}>
                  {getInventoryItemStatusLabel(item.status)}
                </Badge>
              </TableCell>
              {showCatalogColumns ? (
                <>
                  <TableCell className="hidden lg:table-cell">
                    {resolveSupplierLabel(item, supplierLabels)}
                  </TableCell>
                  {canReadCosts ? (
                    <TableCell className="hidden md:table-cell tabular-nums">
                      {formatInventoryCostOrNone(item.averageCost)}
                    </TableCell>
                  ) : null}
                  <TableCell className="hidden md:table-cell">
                    {formatInventoryQuantity(item.reorderPoint)}
                  </TableCell>
                </>
              ) : (
                <>
                  {canReadCosts ? (
                    <TableCell>{formatInventoryCurrency(item.baseCost)}</TableCell>
                  ) : null}
                  <TableCell>{formatInventoryQuantity(item.minimumStock)}</TableCell>
                </>
              )}
              {onDelete ? (
                <TableCell>
                  <div className="flex items-center justify-end gap-1">
                    {onRowClick ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Editar producto ${item.name}`}
                        onClick={() => onRowClick(item)}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Eliminar producto ${item.name}`}
                      loading={deletingItemId === item.id}
                      disabled={deletingItemId === item.id}
                      onClick={() => onDelete(item)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <DataList
        label="Productos del catálogo"
        loading={showLoading && items.length === 0}
        loadingLabel="Cargando productos…"
      >
        {items.map((item) => (
          <DataListItem
            key={item.id}
            {...(onRowClick ? { onActivate: () => onRowClick(item) } : {})}
            title={
              onRowClick ? (
                <Button
                  type="button"
                  variant="link"
                  aria-label={`Abrir producto ${item.name}`}
                  onClick={() => onRowClick(item)}
                >
                  {item.name}
                </Button>
              ) : (
                item.name
              )
            }
            subtitle={`${item.sku} · ${getInventoryUnitOfMeasureLabel(item.unitOfMeasure)}`}
            meta={
              <>
                <Badge variant={getInventoryItemStatusBadgeVariant(item.status)}>
                  {getInventoryItemStatusLabel(item.status)}
                </Badge>
                <span>{item.categoryName}</span>
              </>
            }
            fields={[
              {
                label: 'Control de material',
                value: getInventoryTrackingModeLabel(item.trackingMode),
              },
              ...(canReadCosts
                ? [
                    {
                      label: showCatalogColumns ? INVENTORY_AVERAGE_COST_LABEL : 'Costo base',
                      value: showCatalogColumns
                        ? formatInventoryCostOrNone(item.averageCost)
                        : formatInventoryCurrency(item.baseCost),
                      numeric: true,
                    },
                  ]
                : []),
              showCatalogColumns
                ? {
                    label: 'Nivel de reposición',
                    value: formatInventoryQuantity(item.reorderPoint),
                    numeric: true,
                  }
                : {
                    label: 'Stock mínimo',
                    value: formatInventoryQuantity(item.minimumStock),
                    numeric: true,
                  },
            ]}
            actions={
              onDelete ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Eliminar producto ${item.name}`}
                  loading={deletingItemId === item.id}
                  disabled={deletingItemId === item.id}
                  onClick={() => onDelete(item)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              ) : undefined
            }
          />
        ))}
      </DataList>
    </>
  );
}
