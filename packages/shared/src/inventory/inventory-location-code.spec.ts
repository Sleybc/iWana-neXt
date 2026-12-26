import { StockLocationType } from '../enums/inventory/stock-location-type.enum';
import { resolveNextStockLocationCode } from './inventory-location-code';

describe('resolveNextStockLocationCode', () => {
  it.each([
    [[], 'CLI-001'],
    [['CLI-007', 'BOD-050', 'CLI-PROPIO'], 'CLI-008'],
    [['CLI-999'], 'CLI-1000'],
    [['CLI-999', 'CLI-1000'], 'CLI-1001'],
  ])('después de %j sigue %s', (existing, next) => {
    expect(resolveNextStockLocationCode(existing, StockLocationType.CUSTOMER_SITE)).toBe(next);
  });
});
