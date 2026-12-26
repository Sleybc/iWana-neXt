import { UpdateStockCountSchema } from './index';

const parse = (line: Record<string, unknown>) =>
  UpdateStockCountSchema.safeParse({
    lines: [{ id: '11111111-1111-4111-8111-111111111111', ...line }],
  });

describe('UpdateStockCountSchema', () => {
  it.each([
    [null, null],
    ['', null],
    [0, 0],
    ['2.5', 2.5],
  ])('countedQty %j se lee como %j', (sent, read) => {
    expect(parse({ countedQty: sent }).data?.lines[0]?.countedQty).toBe(read);
  });

  it('countedQty es obligatoria y no negativa', () => {
    expect(parse({}).success).toBe(false);
    expect(parse({ countedQty: -1 }).success).toBe(false);
  });
});
