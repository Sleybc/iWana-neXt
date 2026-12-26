import { inventoryApi } from './api-client';

const originalFetch = globalThis.fetch;

beforeAll(() => {
  process.env.NEXT_PUBLIC_TENANT_SLUG = 'tenant-demo';
});

afterAll(() => {
  delete process.env.NEXT_PUBLIC_TENANT_SLUG;
  Reflect.set(globalThis, 'fetch', originalFetch);
});

it('la lista de bajas conserva los nombres que envía la API', async () => {
  const names = {
    item: { id: 'item-1', sku: 'ONT-001', name: 'ONT Huawei' },
    location: { id: 'loc-1', code: 'BOD-1', name: 'Bodega principal' },
    serializedAsset: { id: 'asset-1', serialNumber: 'SN-1', inventoryItemId: 'item-1' },
  };
  Reflect.set(
    globalThis,
    'fetch',
    jest.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        data: [{ id: 'wo-1', quantity: 1, movement: { movementNumber: 'MOV-1' }, ...names }],
        meta: { nextCursor: null, total: 1 },
      }),
    })),
  );

  const response = await inventoryApi.writeOffs.list({ page: 1, limit: 20 });

  expect(response.data[0]).toEqual(
    expect.objectContaining({ ...names, quantity: '1', movementNumber: 'MOV-1' }),
  );
});
