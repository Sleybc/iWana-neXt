import { ApiError, wfmApi } from './api-client';

/** Reagendar visita (spec 2026-12-17): el cliente conserva `code` y `details` y lee el historial. */
const originalFetch = globalThis.fetch;

function mockFetch(status: number, body: unknown) {
  const fetchMock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
    text: async () => JSON.stringify(body),
  }));
  Reflect.set(globalThis, 'fetch', fetchMock);
  return fetchMock;
}

const REQUEST = {
  scheduledStartAt: '2026-12-18T14:00:00.000Z',
  scheduledEndAt: '2026-12-18T15:00:00.000Z',
  reason: 'El cliente pidió el cambio',
  expectedUpdatedAt: '2026-12-16T10:00:00.000Z',
};

describe('wfmApi.events.reschedule y reschedules', () => {
  afterEach(() => {
    if (typeof originalFetch === 'function') Reflect.set(globalThis, 'fetch', originalFetch);
    else Reflect.deleteProperty(globalThis, 'fetch');
  });

  it('envía POST con el cuerpo del contrato y devuelve la visita ya actualizada', async () => {
    const fetchMock = mockFetch(200, { id: 'e1', status: 'SCHEDULED' });
    const event = await wfmApi.events.reschedule('e1', REQUEST, 't');
    const [input, init] = fetchMock.mock.calls[0]!;
    expect(new URL(String(input), 'http://x.test').pathname).toBe(
      '/api/v1/wfm/events/e1/reschedule',
    );
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual(REQUEST);
    expect(event).toMatchObject({ id: 'e1' });
  });

  it('un rechazo llega como `ApiError` con su `code` y sus `details`', async () => {
    mockFetch(409, {
      code: 'SCHEDULE_EVENT_CONFLICT',
      message: 'x',
      details: { scheduledStartAt: 'a', scheduledEndAt: 'b' },
    });
    const error = await wfmApi.events
      .reschedule('e1', REQUEST, 't')
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 409,
      code: 'SCHEDULE_EVENT_CONFLICT',
      details: { scheduledStartAt: 'a', scheduledEndAt: 'b' },
    });
  });

  it('lee el historial con GET', async () => {
    const fetchMock = mockFetch(200, []);
    await expect(wfmApi.events.reschedules('e1', 't')).resolves.toEqual([]);
    const [input, init] = fetchMock.mock.calls[0]!;
    expect(new URL(String(input), 'http://x.test').pathname).toBe(
      '/api/v1/wfm/events/e1/reschedules',
    );
    expect(init?.method ?? 'GET').toBe('GET');
  });
});
