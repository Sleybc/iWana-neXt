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

const SUBSCRIBER_ID = '11111111-1111-4111-8111-111111111111';

/** Datos ficticios con la forma del contrato v2 de `POST /portal/search`. */
function resultBody(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      q: 'ana',
      queryKind: 'text',
      exactMatch: null,
      groups: [
        {
          type: 'subscriber',
          status: 'ok',
          total: 1,
          items: [
            {
              type: 'subscriber',
              id: SUBSCRIBER_ID,
              title: 'Ana Gómez',
              privacy: 'none',
              status: 'ACTIVE',
              personType: 'NATURAL',
              municipality: 'Bogotá',
              maskedDocument: '•••0001',
              matchedBy: null,
            },
          ],
        },
      ],
      ...overrides,
    },
  };
}

const originalFetch = globalThis.fetch;

function stubFetch(handler: (url: string, init?: RequestInit) => Promise<MockResponse>) {
  const fetchMock = jest.fn((input: RequestInfo | URL, init?: RequestInit) =>
    handler(String(input), init),
  );
  Reflect.set(globalThis, 'fetch', fetchMock);
  return fetchMock;
}

describe('globalSearchApi.search (capa 1: POST /portal/search)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    Reflect.set(globalThis, 'fetch', originalFetch);
  });

  it('Búsqueda CA-16: una sola petición POST con { q, limit }, sin el término en la URL', async () => {
    const fetchMock = stubFetch(async () => jsonResponse(200, resultBody()));

    const result = await globalSearchApi.search('ana', 5, {}, 'tenant-demo');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toMatch(/\/portal\/search$/);
    expect(String(url)).not.toMatch(/ana|\?/);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ q: 'ana', limit: 5 });
    expect(new Headers(init?.headers).get('X-Tenant-Slug')).toBe('tenant-demo');
    expect(result.groups[0]?.items).toHaveLength(1);
  });

  it('Búsqueda CA-16: no llama a los listados individuales', async () => {
    const fetchMock = stubFetch(async () => jsonResponse(200, resultBody()));

    await globalSearchApi.search('ana', 5, {}, 'tenant-demo');

    const urls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(urls.some((url) => /crm\/subscribers|crm\/expedientes|\/users/.test(url))).toBe(false);
  });

  it('Búsqueda CA-24: el reintento de un grupo acota la petición con groups', async () => {
    const fetchMock = stubFetch(async () => jsonResponse(200, resultBody()));

    await globalSearchApi.search('ana', 5, { groups: ['ticket'] }, 'tenant-demo');

    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      q: 'ana',
      limit: 5,
      groups: ['ticket'],
    });
  });

  it('Búsqueda CA-17: una respuesta con un campo prohibido o fuera de contrato se rechaza entera', async () => {
    const leaking = resultBody();
    const group = leaking.data.groups[0] as { items: Array<Record<string, unknown>> };
    group.items[0] = { ...group.items[0], email: 'ana.prueba@example.test' };
    stubFetch(async () => jsonResponse(200, leaking));

    await expect(globalSearchApi.search('ana', 5, {}, 'tenant-demo')).rejects.toMatchObject({
      status: 502,
      code: 'PORTAL_SEARCH_INVALID_RESPONSE',
    });
  });

  it('Búsqueda CA-17: un ítem con documentNumber y phone se rechaza entero y no llega a la pantalla', async () => {
    const leaking = resultBody();
    const group = leaking.data.groups[0] as { items: Array<Record<string, unknown>> };
    group.items[0] = { ...group.items[0], documentNumber: '10.000.001', phone: '3000000000' };
    stubFetch(async () => jsonResponse(200, leaking));

    await expect(globalSearchApi.search('ana', 5, {}, 'tenant-demo')).rejects.toMatchObject({
      status: 502,
      code: 'PORTAL_SEARCH_INVALID_RESPONSE',
    });
  });

  it('una respuesta sin el envoltorio data se rechaza', async () => {
    stubFetch(async () => jsonResponse(200, { q: 'ana', groups: [] }));

    await expect(globalSearchApi.search('ana', 5, {}, 'tenant-demo')).rejects.toBeInstanceOf(
      ApiError,
    );
  });

  it('Búsqueda CA-46: el 429 de la búsqueda llega con su código y su cuerpo para leer la ventana', async () => {
    stubFetch(async () =>
      jsonResponse(429, {
        code: 'PORTAL_SEARCH_RATE_LIMITED',
        message: 'Hiciste muchas búsquedas en el último minuto.',
        window: 'minute',
        retryAfterSeconds: 42,
      }),
    );

    await expect(globalSearchApi.search('ana', 5, {}, 'tenant-demo')).rejects.toMatchObject({
      status: 429,
      code: 'PORTAL_SEARCH_RATE_LIMITED',
      details: expect.objectContaining({ window: 'minute', retryAfterSeconds: 42 }),
    });
  });

  it('Búsqueda CA-5: el tiempo de espera sigue vigente aunque se pase la señal de cancelación', async () => {
    const timeout = new AbortController();
    jest.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
    const fetchMock = stubFetch(async () => jsonResponse(200, resultBody()));
    const userSignal = new AbortController().signal;

    await globalSearchApi.search('ana', 5, { signal: userSignal }, 'tenant-demo');

    const sentSignal = fetchMock.mock.calls[0]?.[1]?.signal as AbortSignal;
    expect(sentSignal).not.toBe(userSignal);
    expect(sentSignal.aborted).toBe(false);
    timeout.abort();
    expect(sentSignal.aborted).toBe(true);
  });

  it('Búsqueda CA-5: la cancelación del usuario se propaga y no se confunde con un error', async () => {
    const user = new AbortController();
    stubFetch(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Cancelada', 'AbortError')),
          );
        }),
    );

    const pending = globalSearchApi.search('ana', 5, { signal: user.signal }, 'tenant-demo');
    user.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('un 401 sin recuperar se propaga para que lo resuelva la sesión', async () => {
    stubFetch(async () => jsonResponse(401, { code: 'UNAUTHORIZED', message: 'Sesión vencida' }));

    await expect(
      globalSearchApi.search('ana', 5, { signal: new AbortController().signal }, 'tenant-demo'),
    ).rejects.toBeInstanceOf(ApiError);
  });
});
