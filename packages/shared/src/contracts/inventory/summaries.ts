import { StockCountStatus, StockIssueStatus } from '../../enums/inventory';

/** Presets KPI del espacio de compras: `?kpiPreset=` del listado y claves del resumen. */
export const PURCHASE_REQUEST_KPI_PRESETS = [
  'pendingQuotes',
  'pendingApproval',
  'readyForPo',
  'pendingReceipt',
  'urgent',
  'overdue',
] as const;

export type PurchaseRequestKpiPreset = (typeof PURCHASE_REQUEST_KPI_PRESETS)[number];

/** `GET /purchasing/requests/summary`: total del tenant por preset. */
export type PurchaseRequestSummary = Record<PurchaseRequestKpiPreset, number>;

export const STOCK_ISSUE_SUMMARY_STATUSES = [
  StockIssueStatus.REQUESTED,
  StockIssueStatus.APPROVED,
  StockIssueStatus.PICKING,
  StockIssueStatus.READY_TO_DISPATCH,
] as const;

/** `GET /inventory/issues/summary`: total del tenant por estado. */
export type StockIssueSummary = Record<(typeof STOCK_ISSUE_SUMMARY_STATUSES)[number], number>;

export const STOCK_COUNT_SUMMARY_STATUSES = [
  StockCountStatus.COUNTING,
  StockCountStatus.CLOSED,
  StockCountStatus.CANCELLED,
] as const;

/**
 * `GET /inventory/counts/summary`: total del tenant por estado y `total` de todos.
 * `COUNTING` incluye los conteos `OPEN`, igual que `?status=COUNTING` del listado.
 */
export type StockCountSummary = Record<(typeof STOCK_COUNT_SUMMARY_STATUSES)[number], number> & {
  total: number;
};
