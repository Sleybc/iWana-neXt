'use client';

import type { ReactNode } from 'react';

import { Pencil } from 'lucide-react';

import {
  Badge,
  Button,
  DataList,
  DataListItem,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableSkeletonRows,
} from '@iwana/ui';

import type { SupplierProfileRecord } from '@/lib/api-client';

import {
  getSupplierProfileStatusBadgeVariant,
  getSupplierProfileStatusLabel,
} from './inventory-labels';

interface SuppliersTableProps {
  suppliers: SupplierProfileRecord[];
  isLoading?: boolean;
  isRefreshing?: boolean;
  hasActiveFilters?: boolean;
  catalogIsEmpty?: boolean;
  onRowClick?: (supplier: SupplierProfileRecord) => void;
  emptyAction?: ReactNode;
  onClearSearch?: () => void;
  suppressEmptyState?: boolean;
}

const COL_SPAN = 5;

function resolvePurchasingContact(supplier: SupplierProfileRecord): string {
  return (
    supplier.purchasingContactName?.trim() ||
    supplier.purchasingContactEmail?.trim() ||
    supplier.purchasingContactPhone?.trim() ||
    '—'
  );
}

/** Los bloqueados comparten nombre: el código los distingue en el nombre accesible. */
function supplierActionName(supplier: SupplierProfileRecord, displayName: string): string {
  return supplier.party?.privacyRestricted
    ? `${displayName} (${supplier.supplierCode})`
    : displayName;
}

export function SuppliersTable({
  suppliers,
  isLoading = false,
  isRefreshing = false,
  hasActiveFilters = false,
  catalogIsEmpty = false,
  onRowClick,
  emptyAction,
  onClearSearch,
  suppressEmptyState = false,
}: SuppliersTableProps) {
  const showLoading = isLoading || isRefreshing;

  const emptyTitle = catalogIsEmpty
    ? 'Sin proveedores registrados'
    : hasActiveFilters
      ? 'Sin resultados'
      : 'Sin proveedores registrados';

  const emptyDescription = catalogIsEmpty
    ? 'Registra proveedores para vincularlos a compras y cotizaciones.'
    : hasActiveFilters
      ? 'Ajusta la búsqueda para encontrar otro proveedor.'
      : 'Registra proveedores para vincularlos a compras y cotizaciones.';

  const filteredEmptyAction =
    hasActiveFilters && onClearSearch ? (
      <Button type="button" variant="secondary" onClick={onClearSearch}>
        Limpiar búsqueda
      </Button>
    ) : (
      emptyAction
    );

  return (
    <>
      <Table
        caption="Proveedores registrados"
        className="max-md:hidden"
        busy={showLoading}
        busyLabel={suppliers.length === 0 ? 'Cargando proveedores…' : 'Actualizando proveedores…'}
      >
        <TableHeader>
          <TableRow>
            <TableHead>Nombre</TableHead>
            <TableHead>Código</TableHead>
            <TableHead>Contacto compras</TableHead>
            <TableHead>Estado</TableHead>
            <TableHead align="right">Acciones</TableHead>
          </TableRow>
        </TableHeader>

        <TableBody>
          {showLoading && suppliers.length === 0 ? <TableSkeletonRows columns={COL_SPAN} /> : null}

          {!showLoading && suppliers.length === 0 && !suppressEmptyState ? (
            <TableRow>
              <TableCell colSpan={COL_SPAN}>
                <EmptyState
                  variant="block"
                  title={emptyTitle}
                  message={emptyDescription}
                  action={catalogIsEmpty || !hasActiveFilters ? emptyAction : filteredEmptyAction}
                />
              </TableCell>
            </TableRow>
          ) : null}

          {suppliers.map((supplier) => {
            const displayName = supplier.party?.displayName ?? 'Sin nombre';
            const actionName = supplierActionName(supplier, displayName);

            return (
              <TableRow
                key={supplier.id}
                {...(onRowClick ? { onActivate: () => onRowClick(supplier) } : {})}
              >
                <TableCell>
                  {onRowClick ? (
                    <Button
                      type="button"
                      variant="link"
                      aria-label={`Abrir proveedor ${actionName}`}
                      onClick={() => onRowClick(supplier)}
                    >
                      {displayName}
                    </Button>
                  ) : (
                    <span className="font-medium">{displayName}</span>
                  )}
                </TableCell>

                <TableCell>
                  <span className="font-mono text-xs">{supplier.supplierCode}</span>
                </TableCell>

                <TableCell>{resolvePurchasingContact(supplier)}</TableCell>

                <TableCell>
                  <Badge variant={getSupplierProfileStatusBadgeVariant(supplier.status)}>
                    {getSupplierProfileStatusLabel(supplier.status)}
                  </Badge>
                </TableCell>

                <TableCell>
                  {onRowClick ? (
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Editar proveedor ${actionName}`}
                        onClick={() => onRowClick(supplier)}
                      >
                        <Pencil />
                      </Button>
                    </div>
                  ) : null}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      <DataList
        label="Proveedores registrados"
        loading={showLoading && suppliers.length === 0}
        loadingLabel="Cargando proveedores…"
      >
        {suppliers.map((supplier) => {
          const displayName = supplier.party?.displayName ?? 'Sin nombre';
          const actionName = supplierActionName(supplier, displayName);

          return (
            <DataListItem
              key={supplier.id}
              {...(onRowClick ? { onActivate: () => onRowClick(supplier) } : {})}
              title={
                onRowClick ? (
                  <Button
                    type="button"
                    variant="link"
                    aria-label={`Abrir proveedor ${actionName}`}
                    onClick={() => onRowClick(supplier)}
                  >
                    {displayName}
                  </Button>
                ) : (
                  displayName
                )
              }
              subtitle={supplier.supplierCode}
              meta={
                <Badge variant={getSupplierProfileStatusBadgeVariant(supplier.status)}>
                  {getSupplierProfileStatusLabel(supplier.status)}
                </Badge>
              }
              fields={[{ label: 'Contacto compras', value: resolvePurchasingContact(supplier) }]}
            />
          );
        })}
      </DataList>
    </>
  );
}
