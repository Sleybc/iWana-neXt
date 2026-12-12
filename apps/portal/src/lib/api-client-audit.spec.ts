import { auditApi } from './api-client';

/** Historial de la empresa: `excludeAccessEvents` viaja como texto `true` (riesgo 100). */
const originalFetch = globalThis.fetch;

function mockFetch() {
  const fetchMock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => ({ data: [] }),
  }));
  Reflect.set(globalThis, 'fetch', fetchMock);
  return fetchMock;
}

const requestedUrl = (fetchMock: ReturnType<typeof mockFetch>) =>
  new URL(String(fetchMock.mock.calls[0]?.[0]), 'http://portal.example.test');

describe('auditApi.list', () => {
  afterEach(() => {
    Reflect.set(globalThis, 'fetch', originalFetch);
  });

  it('pide el historial sin consultas a datos personales cuando se indica', async () => {
    const fetchMock = mockFetch();

    await auditApi.list({ limit: 5, excludeAccessEvents: true }, 'demo-isp');

    const url = requestedUrl(fetchMock);
    expect(url.pathname).toBe('/api/v1/audit-logs');
    expect(url.searchParams.get('limit')).toBe('5');
    expect(url.searchParams.get('excludeAccessEvents')).toBe('true');
  });

  it('sin el parámetro no lo envía', async () => {
    const fetchMock = mockFetch();

    await auditApi.list({ limit: 8 }, 'demo-isp');

    expect(requestedUrl(fetchMock).searchParams.has('excludeAccessEvents')).toBe(false);
  });
});
