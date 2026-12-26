import { StockBalanceCondition } from '@iwana/shared';
import { deductHeldUnits } from '../services/planning-availability';

const { NEW, REFURBISHED, DAMAGED } = StockBalanceCondition;

describe('deductHeldUnits', () => {
  it('saca cada equipo de su lote y deja las condiciones cuadradas', () => {
    const lots = [
      { lotId: 'a', condition: NEW, available: 2 },
      { lotId: 'b', condition: REFURBISHED, available: 3 },
    ];
    const conditions = [
      { condition: NEW, available: 2 },
      { condition: REFURBISHED, available: 3 },
    ];

    const deducted = deductHeldUnits(lots, conditions, [{ lotId: 'b', units: 1 }]);

    expect(deducted).toBe(1);
    expect(lots.map((lot) => lot.available)).toEqual([2, 2]);
    expect(conditions.map((row) => row.available)).toEqual([2, 2]);
  });

  it('sin lote descuenta de lo no dañado, sin pasar de ello, y ningún lote lo supera', () => {
    const lots = [{ lotId: 'a', condition: NEW, available: 1 }];
    const conditions = [
      { condition: NEW, available: 1 },
      { condition: DAMAGED, available: 4 },
    ];

    const deducted = deductHeldUnits(lots, conditions, [{ lotId: null, units: 3 }]);

    expect(deducted).toBe(1);
    expect(lots[0]!.available).toBe(0);
    expect(conditions.map((row) => row.available)).toEqual([0, 4]);
  });

  it('sin equipos retenidos no cambia nada', () => {
    const conditions = [{ condition: NEW, available: 2.5 }];

    expect(deductHeldUnits([], conditions, [])).toBe(0);
    expect(conditions[0]!.available).toBe(2.5);
  });
});
