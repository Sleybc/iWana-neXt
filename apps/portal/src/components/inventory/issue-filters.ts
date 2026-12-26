'use client';

import { StockIssueStatus, StockIssueType } from '@iwana/shared';

export interface StockIssueFilters {
  type?: StockIssueType;
  status?: StockIssueStatus;
  search?: string;
}

export function hasActiveIssueFilters(filters: StockIssueFilters): boolean {
  return Boolean(filters.type || filters.status || filters.search?.trim());
}
