import { inventoryApi } from './api-client';

const originalFetch = globalThis.fetch;

beforeAll(() => {
  process.env.NEXT_PUBLIC_TENANT_SLUG = 'tenant-demo';
});

afterAll(() => {
  delete process.env.NEXT_PUBLIC_TENANT_SLUG;
  Reflect.set(globalThis, 'fetch', originalFetch);
});

it('cierra pruebas y reparación en las rutas del contrato', async () => {
  const result = { id: 'asset-1', currentStatus: 'IN_REPAIR', currentLocationId: 'loc-1' };
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => ({ data: result }),
  }));
  Reflect.set(globalThis, 'fetch', fetchMock);

  await expect(
    inventoryApi.finishAssetTesting('asset-1', { outcome: 'NEEDS_REPAIR', notes: 'No enciende' }),
  ).resolves.toEqual(result);
  await inventoryApi.finishAssetRepair('asset-1', {});

  expect(
    fetchMock.mock.calls.map(([url, init]) => [
      String(url).replace(/^.*\/inventory/, '/inventory'),
      init?.method,
      init?.body,
    ]),
  ).toEqual([
    [
      '/inventory/assets/asset-1/finish-testing',
      'POST',
      '{"outcome":"NEEDS_REPAIR","notes":"No enciende"}',
    ],
    ['/inventory/assets/asset-1/finish-repair', 'POST', '{}'],
  ]);
});

it('excluye lo dañado y pasa material a reacondicionado como dice el contrato', async () => {
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => ({ data: [], meta: { total: 0 } }),
  }));
  Reflect.set(globalThis, 'fetch', fetchMock);
  const dto = {
    itemId: 'item-1',
    locationId: 'loc-1',
    quantity: 2,
    reason: 'Se reparó',
    idempotencyKey: 'clave-0001',
  };

  await inventoryApi.listAssets({ itemId: 'item-1', excludeDamaged: true });
  await inventoryApi.listAssets({ itemId: 'item-1' });
  await inventoryApi.refurbishMaterial(dto);

  const calls = fetchMock.mock.calls.map(([url, init]) => [
    String(url).replace(/^.*\/inventory/, '/inventory'),
    init?.body,
  ]);
  expect(calls).toEqual([
    ['/inventory/assets?itemId=item-1&excludeDamaged=true', undefined],
    ['/inventory/assets?itemId=item-1', undefined],
    ['/inventory/refurbishments', JSON.stringify(dto)],
  ]);
});
