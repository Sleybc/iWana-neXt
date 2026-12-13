// apps/portal/src/components/operations/OperationsTableFooter.tsx
// Un solo pie por tabla de Operaciones (ADR-065 §6; contrato de componente
// §5.2): elegido por el discriminador `pagination.randomAccess`. Lo comparten
// `TasksTable` y `ExecutionOrdersTable`.
'use client';

import { TablePageSizeSelect, TablePager, type TableResource } from '@iwana/ui';
import { OperationsLoadMore } from './OperationsLoadMore';
import type { OperationsTablePagination } from './operations-table-pagination';

export interface OperationsTableFooterProps {
  pagination: OperationsTablePagination;
  resource: TableResource;
  from: number;
  to: number;
  total: number;
  /** Refresco con datos ya pintados: el pie queda deshabilitado. */
  refreshing: boolean;
}

export function OperationsTableFooter({
  pagination,
  resource,
  from,
  to,
  total,
  refreshing,
}: OperationsTableFooterProps) {
  return pagination.randomAccess ? (
    <TablePager
      page={pagination.page}
      pageCount={Math.max(1, pagination.pageCount)}
      onPageChange={pagination.onPageChange}
      from={from}
      to={to}
      total={total}
      resource={resource}
      loading={refreshing}
      pageSizeControl={
        <TablePageSizeSelect
          value={pagination.pageSize}
          onChange={pagination.onPageSizeChange}
          disabled={refreshing}
        />
      }
    />
  ) : (
    <OperationsLoadMore
      hasMore={pagination.hasMore}
      onLoadMore={pagination.onLoadMore}
      loading={refreshing}
      resourceLabel={resource.plural}
      shown={to}
      total={total}
    />
  );
}
