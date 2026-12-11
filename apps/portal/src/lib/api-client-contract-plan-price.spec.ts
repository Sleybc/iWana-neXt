import { CustomerSegment } from '@iwana/shared';
import { contractsApi } from './api-client';

const SUBSCRIBER_ID = '00000000-0000-4000-8000-000000000001';
const PLAN_ID = '00000000-0000-4000-8000-000000000002';
const originalFetch = globalThis.fetch;

function mockFetch(body: unknown) {
  const fetchMock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
  }));
  Reflect.set(globalThis, 'fetch', fetchMock);
  return fetchMock;
}

function calledUrl(fetchMock: jest.Mock): URL {
  const [input] = fetchMock.mock.calls[0] ?? [];
  return new URL(String(input), 'http://portal.example.test');
}

describe('contractsApi.getPlanPrice', () => {
  afterEach(() => {
    Reflect.set(globalThis, 'fetch', originalFetch);
  });

  it('consulta la tarifa del alta en CRM, con el segmento solo si se indica', async () => {
    const fetchMock = mockFetch({
      data: { planId: PLAN_ID, customerSegment: CustomerSegment.PYME, monthlyPrice: 150000 },
    });

    const result = await contractsApi.getPlanPrice(
      SUBSCRIBER_ID,
      PLAN_ID,
      CustomerSegment.PYME,
      'tenant-demo',
    );

    const url = calledUrl(fetchMock);
    expect(url.pathname).toMatch(
      new RegExp(`/crm/subscribers/${SUBSCRIBER_ID}/contracts/plan-price$`),
    );
    expect(url.searchParams.get('planId')).toBe(PLAN_ID);
    expect(url.searchParams.get('customerSegment')).toBe(CustomerSegment.PYME);
    expect(result).toEqual({
      planId: PLAN_ID,
      customerSegment: CustomerSegment.PYME,
      monthlyPrice: 150000,
    });

    const sinSegmento = mockFetch({ data: {} });
    await contractsApi.getPlanPrice(SUBSCRIBER_ID, PLAN_ID, undefined, 'tenant-demo');
    expect(calledUrl(sinSegmento).searchParams.has('customerSegment')).toBe(false);
  });
});
