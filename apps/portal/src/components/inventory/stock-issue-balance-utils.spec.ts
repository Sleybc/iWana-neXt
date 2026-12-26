import { StockBalanceCondition } from '@iwana/shared';
import type { StockBalanceRecord } from '@/lib/api-client';
import {
  getAvailableQtyFromBalance,
  isRequestedQtyExceedingAvailable,
} from './stock-issue-balance-utils';

function buildBalance(overrides: Partial<StockBalanceRecord>): StockBalanceRecord {
  return {
    id: 'bal-x',
    tenantId: 'tenant-1',
    itemId: 'item-1',
    locationId: 'loc-1',
    lotId: null,
    condition: StockBalanceCondition.NEW,
    quantityOnHand: '0',
    quantityReserved: '0',
    createdAt: '2026-07-01T00:00:00.000Z',
    updatedAt: '2026-07-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('stock-issue-balance-utils', () => {
  it('detects when requested quantity exceeds available stock', () => {
    expect(isRequestedQtyExceedingAvailable('6', 5.5)).toBe(true);
    expect(isRequestedQtyExceedingAvailable('5', 5.5)).toBe(false);
    expect(isRequestedQtyExceedingAvailable('abc', 5.5)).toBe(false);
  });

  describe('con material reservado (Fase 03B)', () => {
    const reservedBalances: StockBalanceRecord[] = [
      buildBalance({ id: 'res-1', quantityOnHand: '10', quantityReserved: '4' }),
      buildBalance({ id: 'res-2', quantityOnHand: '5', quantityReserved: '1.5' }),
      buildBalance({
        id: 'res-3',
        itemId: 'item-2',
        locationId: 'loc-2',
        quantityOnHand: '8',
        quantityReserved: '8',
      }),
    ];

    it('resta lo reservado al calcular el disponible de un saldo', () => {
      expect(getAvailableQtyFromBalance(reservedBalances[0]!)).toBe(6);
      expect(getAvailableQtyFromBalance(reservedBalances[2]!)).toBe(0);
    });
  });
});
