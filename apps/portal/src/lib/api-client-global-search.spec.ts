import { ApiError, globalSearchApi } from './api-client';

type MockResponse = {
  ok: boolean;
  status: number;
  headers: Headers;
  json: () => Promise<unknown>;
};

function jsonResponse(status: number, body: unknown): MockResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
  };
}

const subscribersBody = {
  data: [{ id: 'sub-1' }],
  total: 1,
  meta: { page: 1, limit: 5, total: 1 },
};
const expedientesBody = { data: [{ id: 'exp-1' }], total: 1 };

const originalFetch = globalThis.fetch;

function stubFetch(handler: (url: string, init?: RequestInit) => Promise<MockResponse>) {
  const fetchMock = jest.fn((input: RequestInfo | URL, init?: RequestInit) =>
    handler(String(input), init),
  );
  Reflect.set(globalThis, 'fetch', fetchMock);
  return fetchMock;
}

const BOTH = ['subscribers', 'expedientes'] as const;

describe('globalSearchApi.search (capa 0)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    Reflect.set(globalThis, 'fetch', originalFetch);
  });

  it('CA-4: omite el grupo cuyo listado responde 403 y conserva los demás', async () => {
    stubFetch(async (url) =>
      url.includes('/crm/subscribers')
        ? jsonResponse(403, { code: 'FORBIDDEN', message: 'Sin acceso' })
        : jsonResponse(200, expedientesBody),
    );

    const result = await globalSearchApi.search('maria', 5, { groups: BOTH }, 'tenant-demo');

    expect(result.subscribers).toBeUndefined();
    expect(result.expedientes).toMatchObject({ status: 'ok', total: 1 });
  });

  it('CA-5: un 5xx o una caída de red marcan solo ese grupo como error', async () => {
    stubFetch(async (url) => {
      if (url.includes('/crm/subscribers')) {
        throw new TypeError('Failed to fetch');
      }
      return jsonResponse(500, { code: 'INTERNAL', message: 'Error interno' });
    });

    const result = await globalSearchApi.search('maria', 5, { groups: BOTH }, 'tenant-demo');

    expect(result.subscribers).toEqual({ status: 'error' });
    expect(result.expedientes).toEqual({ status: 'error' });
  });

  it('CA-5: un grupo sano sigue visible aunque el otro falle', async () => {
    stubFetch(async (url) =>
      url.includes('/crm/subscribers')
        ? jsonResponse(200, subscribersBody)
        : jsonResponse(503, { code: 'UNAVAILABLE', message: 'No disponible' }),
    );

    const result = await globalSearchApi.search('maria', 5, { groups: BOTH }, 'tenant-demo');

    expect(result.subscribers).toMatchObject({ status: 'ok', total: 1 });
    expect(result.expedientes).toEqual({ status: 'error' });
  });

  it('CA-4: no llama a los listados que el rol no puede leer ni a /users', async () => {
    const fetchMock = stubFetch(async () => jsonResponse(200, expedientesBody));

    await globalSearchApi.search('maria', 5, { groups: ['expedientes'] }, 'tenant-demo');

    const urls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('/crm/expedientes');
    expect(urls.some((url) => url.includes('/users') || url.includes('/crm/subscribers'))).toBe(
      false,
    );
  });

  it('CA-5: el tiempo de espera sigue vigente aunque se pase la señal de cancelación', async () => {
    const timeout = new AbortController();
    jest.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
    const fetchMock = stubFetch(async () => jsonResponse(200, expedientesBody));
    const userSignal = new AbortController().signal;

    await globalSearchApi.search(
      'maria',
      5,
      { groups: ['expedientes'], signal: userSignal },
      'tenant-demo',
    );

    const sentSignal = fetchMock.mock.calls[0]?.[1]?.signal as AbortSignal;
    expect(sentSignal).not.toBe(userSignal);
    expect(sentSignal.aborted).toBe(false);
    timeout.abort();
    expect(sentSignal.aborted).toBe(true);
  });

  it('CA-5: la cancelación del usuario se propaga y no se pinta como error de grupo', async () => {
    const user = new AbortController();
    stubFetch(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Cancelada', 'AbortError')),
          );
        }),
    );

    const pending = globalSearchApi.search(
      'maria',
      5,
      { groups: ['expedientes'], signal: user.signal },
      'tenant-demo',
    );
    user.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('un 401 sin recuperar se propaga para que lo resuelva la sesión', async () => {
    stubFetch(async () => jsonResponse(401, { code: 'UNAUTHORIZED', message: 'Sesión vencida' }));

    await expect(
      globalSearchApi.search(
        'maria',
        5,
        { groups: ['expedientes'], signal: new AbortController().signal },
        'tenant-demo',
      ),
    ).rejects.toBeInstanceOf(ApiError);
  });
});
