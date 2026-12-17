import { commercialApi } from './api-client';

const originalFetch = globalThis.fetch;

function mockFetch() {
  const fetchMock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => ({ data: {} }),
  }));
  Reflect.set(globalThis, 'fetch', fetchMock);
  return fetchMock;
}

function sentBody(fetchMock: jest.Mock): Record<string, string> {
  const [, init] = fetchMock.mock.calls[0] ?? [];
  return JSON.parse(String((init as RequestInit).body));
}

describe('commercialApi: el cargo de instalación guardado viaja al fijar el precio', () => {
  afterEach(() => Reflect.set(globalThis, 'fetch', originalFetch));

  it('producto con cargo 50000: cambiar el precio envía 50000.00, no 0.00', async () => {
    const fetchMock = mockFetch();
    await commercialApi.setAdditionalProductPrice(
      'p1',
      { basePrice: 99000, installationFee: 50000 },
      'tenant-demo',
    );
    expect(sentBody(fetchMock)).toMatchObject({
      basePrice: '99000.00',
      installationFee: '50000.00',
    });
  });

  it('servicio y plan envían el cargo recibido', async () => {
    const fetchMock = mockFetch();
    await commercialApi.setAdditionalServicePrice(
      's1',
      { basePrice: 1000, installationFee: 25000 },
      'tenant-demo',
    );
    expect(sentBody(fetchMock).installationFee).toBe('25000.00');

    const planFetch = mockFetch();
    await commercialApi.setPlanPrice(
      'pl1',
      { basePrice: 89900, installationFee: 60000 },
      'tenant-demo',
    );
    expect(sentBody(planFetch).installationFee).toBe('60000.00');
  });
});
