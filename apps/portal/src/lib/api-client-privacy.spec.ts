import { privacyApi } from './api-client';

/** Asignación de la ficha del titular en una solicitud de privacidad. */
const REQUEST_ID = '00000000-0000-4000-8000-000000000001';
const originalFetch = globalThis.fetch;

function mockFetch(status: number, body: unknown) {
  const fetchMock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
  }));
  Reflect.set(globalThis, 'fetch', fetchMock);
  return fetchMock;
}

const detail = {
  request: {
    id: REQUEST_ID,
    partyId: '00000000-0000-4000-8000-000000000002',
    requesterKind: 'APODERADO',
    kind: 'RECLAMO',
    right: 'SUPRIMIR',
    purpose: null,
    status: 'EN_TRAMITE',
    receivedAt: '2026-10-15T15:00:00.000Z',
    completeAt: null,
    dueAt: '2026-10-30',
    impersonationComplaintDueAt: null,
    suspendedContractIds: [],
    extendedUntil: null,
    infoRequiredAt: null,
    desistAt: null,
    responseText: null,
    responseChannel: null,
    resolvedAt: null,
    resolvedBy: null,
    transferredTo: null,
    legalBasis: null,
    transferDueAt: '2026-10-19',
    transferredLate: null,
    erasedAt: null,
    erasureCategories: [],
    identityStatus: 'VERIFICADA',
    identityVerificationMethod: null,
    identityVerifiedAt: null,
    hasRequesterEvidence: false,
    requester: null,
  },
  events: [],
  tasks: [],
};

describe('privacyApi.assignTitular', () => {
  beforeEach(() => window.localStorage.setItem('iwana.portal.tenant-slug', 't'));
  afterEach(() => {
    window.localStorage.clear();
    if (typeof originalFetch === 'function') Reflect.set(globalThis, 'fetch', originalFetch);
    else Reflect.deleteProperty(globalThis, 'fetch');
  });

  it('envía el documento en el cuerpo, nunca en la URL, y devuelve el detalle', async () => {
    const fetchMock = mockFetch(200, { data: detail });

    await expect(
      privacyApi.assignTitular(REQUEST_ID, {
        documentType: 'CC' as never,
        documentNumber: ' 123 ',
      }),
    ).resolves.toEqual(detail);

    const [input, init] = fetchMock.mock.calls[0] ?? [];
    const url = new URL(String(input), 'http://portal.example.test');
    expect(url.pathname).toBe(`/api/v1/privacy/requests/${REQUEST_ID}/titular`);
    expect(url.search).toBe('');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ documentType: 'CC', documentNumber: '123' });
  });

  it('entrega el código y el mensaje de la API', async () => {
    mockFetch(404, {
      code: 'PRIVACY_REQUEST_TITULAR_NOT_FOUND',
      message: 'No hay una ficha vigente con ese tipo y número de documento.',
    });

    await expect(
      privacyApi.assignTitular(REQUEST_ID, { documentType: 'CC' as never, documentNumber: '1' }),
    ).rejects.toMatchObject({
      status: 404,
      code: 'PRIVACY_REQUEST_TITULAR_NOT_FOUND',
      message: 'No hay una ficha vigente con ese tipo y número de documento.',
    });
  });
});
