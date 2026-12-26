import { ReceivePurchaseOrderSchema } from './index';
import { syntheticId } from '../tests/support/synthetic-id';

const parse = (line: Record<string, unknown>, header: Record<string, unknown> = {}) =>
  ReceivePurchaseOrderSchema.safeParse({
    destinationLocationId: syntheticId('loc-001'),
    lines: [
      {
        purchaseOrderLineId: syntheticId('pol-001'),
        itemId: syntheticId('item-001'),
        quantityReceived: 1,
        ...line,
      },
    ],
    ...header,
  });

describe('ReceivePurchaseOrderSchema', () => {
  it.each(['quantityReceived', 'quantityShortage', 'quantityDamaged'])(
    '%s admite hasta dos decimales',
    (field) => {
      expect(parse({ [field]: 0.29 }).success).toBe(true);
      expect(parse({ [field]: 1.005 }).error?.issues).toEqual([
        expect.objectContaining({
          path: ['lines', 0, field],
          message: 'La cantidad admite hasta dos decimales.',
        }),
      ]);
    },
  );

  it('faltante y dañado siguen siendo opcionales y valen 0', () => {
    expect(parse({}).data?.lines[0]).toMatchObject({ quantityShortage: 0, quantityDamaged: 0 });
  });

  it('idempotencyKey es opcional y admite hasta 160 caracteres', () => {
    expect(parse({}).success).toBe(true);
    expect(parse({}, { idempotencyKey: 'x'.repeat(160) }).success).toBe(true);
    expect(parse({}, { idempotencyKey: 'x'.repeat(161) }).success).toBe(false);
  });
});
