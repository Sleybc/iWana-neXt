import { ForbiddenException } from '@nestjs/common';
import { AccessPermissionKey } from '@iwana/shared';
import {
  assertCanWriteItemCosts,
  canReadInventoryCosts,
  visibleCost,
  withVisibleLineCosts,
} from './inventory-cost-access';

describe('acceso a los costos de inventario', () => {
  it('solo los da inventory.costs.read; sin permisos resueltos, no', () => {
    expect(canReadInventoryCosts([AccessPermissionKey.INVENTORY_COSTS_READ])).toBe(true);
    expect(
      canReadInventoryCosts([
        AccessPermissionKey.INVENTORY_STOCK_READ,
        AccessPermissionKey.INVENTORY_STOCK_MANAGE,
        AccessPermissionKey.INVENTORY_PURCHASING_READ,
      ]),
    ).toBe(false);
    expect(canReadInventoryCosts([])).toBe(false);
    expect(canReadInventoryCosts(undefined)).toBe(false);
  });

  it('oculta con null y conserva el cero de quien sí puede verlo', () => {
    expect(visibleCost('0.00', true)).toBe('0.00');
    expect(visibleCost('0.00', false)).toBeNull();
  });

  it('oculta los costos de las líneas en una copia: el original lo usan costeo y eventos', () => {
    const movement = { id: 'mov', lines: [{ id: 'line', unitCost: '10.00' }] };

    expect(withVisibleLineCosts(movement, false)).toEqual({
      id: 'mov',
      lines: [{ id: 'line', unitCost: null }],
    });
    expect(movement.lines[0]!.unitCost).toBe('10.00');
    expect(withVisibleLineCosts(movement, true)).toBe(movement);
  });

  it.each(['baseCost', 'standardCost', 'lastPurchaseCost', 'averageCost'])(
    'sin la clave rechaza %s aunque sea 0 o null',
    (field) => {
      for (const cost of [10, 0, null]) {
        expect(() => assertCanWriteItemCosts({ [field]: cost }, false)).toThrow(ForbiddenException);
        expect(() => assertCanWriteItemCosts({ [field]: cost }, true)).not.toThrow();
      }
      expect(() => assertCanWriteItemCosts({ [field]: undefined }, false)).not.toThrow();
    },
  );
});
