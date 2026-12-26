import { StockIssueStatus, StockIssueType } from '@iwana/shared';
import { hasActiveIssueFilters } from './issue-filters';

describe('hasActiveIssueFilters', () => {
  it('returns false when no filter is set', () => {
    expect(hasActiveIssueFilters({})).toBe(false);
  });

  it('returns false when search is only whitespace', () => {
    expect(hasActiveIssueFilters({ search: '   ' })).toBe(false);
  });

  it('returns true when type, status or search is set', () => {
    expect(hasActiveIssueFilters({ type: StockIssueType.SALE_DISPATCH })).toBe(true);
    expect(hasActiveIssueFilters({ status: StockIssueStatus.DISPATCHED })).toBe(true);
    expect(hasActiveIssueFilters({ search: 'bodega' })).toBe(true);
  });
});
