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
