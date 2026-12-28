'use client';

import { StockIssueStatus, type StockIssueSummary } from '@iwana/shared';
import { InventoryKpiFilters } from './InventoryKpiFilters';

export const STOCK_ISSUE_CARDS = [
  { status: StockIssueStatus.REQUESTED, label: 'Solicitadas', line: 'Esperan aprobación' },
  { status: StockIssueStatus.APPROVED, label: 'Aprobadas', line: 'Por preparar' },
  { status: StockIssueStatus.PICKING, label: 'En preparación', line: 'Se alista el material' },
  {
    status: StockIssueStatus.READY_TO_DISPATCH,
    label: 'Por despachar',
    line: 'Listas para despacho',
  },
] as const;

export interface StockIssuesSummaryProps {
  /** Totales del servidor; `null` mientras no llegan. */
  summary: StockIssueSummary | null;
  failed?: boolean;
  onRetry?: () => void;
  activeStatus: StockIssueStatus | undefined;
  onStatusFilterChange: (status: StockIssueStatus) => void;
}

export function StockIssuesSummary({
  summary,
  failed = false,
  onRetry,
  activeStatus,
  onStatusFilterChange,
}: StockIssuesSummaryProps) {
  return (
    <InventoryKpiFilters
      label="Indicadores de salidas"
      hasData={summary !== null}
      failed={failed}
      onRetry={onRetry}
      cards={STOCK_ISSUE_CARDS.map(({ status, label, line }) => ({
        key: status,
        label,
        line,
        value: summary?.[status] ?? null,
        active: activeStatus === status,
        onSelect: () => onStatusFilterChange(status),
      }))}
    />
  );
}
