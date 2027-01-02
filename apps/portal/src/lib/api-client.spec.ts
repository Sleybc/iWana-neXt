import {
  AccessPermissionCatalogVersion,
  ExecutionOrderItemAction,
  ExecutionOrderResult,
  ExecutionOrderStatus,
  InventoryDisposition,
} from '@iwana/shared';
import { persistTenantSlug } from './tenant-resolution';

type MockResponse = {
  ok: boolean;
  status: number;
  headers: Headers;
  json: () => Promise<unknown>;
};

function createJsonResponse(status: number, body: unknown): MockResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
  };
}

/** JWT de prueba con `exp` real: header.payload.firma (payload base64url sin padding). */
function makeAccessToken(expSeconds: number): string {
  const encode = (value: object): string =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ exp: expSeconds })}.firma-test`;
}

/** Doble de BroadcastChannel: difunde a las OTRAS instancias, nunca a sí mismo. */
class MockBroadcastChannel {
  static instances: MockBroadcastChannel[] = [];

  name: string;
  received: unknown[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;

  constructor(name: string) {
    this.name = name;
    MockBroadcastChannel.instances.push(this);
  }

  postMessage(message: unknown): void {
    for (const instance of MockBroadcastChannel.instances) {
      if (instance !== this) {
        instance.received.push(message);
        instance.onmessage?.(new MessageEvent('message', { data: message }));
      }
    }
  }

  close(): void {
    /* sin-op: el cierre no afecta a estos tests */
  }

  static reset(): void {
    MockBroadcastChannel.instances = [];
  }
}

function installBroadcastChannelMock(): void {
  MockBroadcastChannel.reset();
  Reflect.set(globalThis, 'BroadcastChannel', MockBroadcastChannel);
}

/** Instala un LockManager serializado (callback inmediato) y devuelve el registro de locks. */
function installLockManagerMock(): string[] {
  const lockRequests: string[] = [];
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: async (_name: string, callback: () => unknown): Promise<unknown> => {
        lockRequests.push(_name);
        return await callback();
      },
    } as unknown as LockManager,
  });
  return lockRequests;
}

describe('api-client auth refresh handling', () => {
  beforeEach(() => {
    jest.resetModules();
    window.localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    window.localStorage.clear();
  });

  it('deduplicates refresh calls when multiple protected requests receive 401 at the same time', async () => {
    const receivedAuthorizations: Array<string | null> = [];
    const protectedAttempts = new Map<string, number>();
    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const authorization = new Headers(init?.headers).get('Authorization');
      receivedAuthorizations.push(authorization);

      if (url.endsWith('/auth/refresh')) {
        return createJsonResponse(200, {
          data: { accessToken: 'renewed-token' },
        });
      }

      if (url.endsWith('/access-control/permissions')) {
        const attempts = (protectedAttempts.get(url) ?? 0) + 1;
        protectedAttempts.set(url, attempts);
        if (attempts === 1) {
          return createJsonResponse(401, { message: 'Unauthorized' });
        }

        return createJsonResponse(200, {
          data: {
            version: AccessPermissionCatalogVersion.MOD00_ACCESS_V1,
            permissions: [],
            compatibilityMatrix: {},
          },
        });
      }

      if (url.endsWith('/access-control/profiles')) {
        const attempts = (protectedAttempts.get(url) ?? 0) + 1;
        protectedAttempts.set(url, attempts);
        if (attempts === 1) {
          return createJsonResponse(401, { message: 'Unauthorized' });
        }

        return createJsonResponse(200, { data: [] });
      }

      throw new Error(`Unexpected fetch call: ${url}`);
    });

    global.fetch = fetchMock as unknown as typeof fetch;

    const { accessControlApi, persistAccessToken } = await import('./api-client');
    persistAccessToken('expired-token');

    await Promise.all([
      accessControlApi.listPermissions('isp-demo'),
      accessControlApi.listProfiles('isp-demo'),
    ]);

    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/auth/refresh')),
    ).toHaveLength(1);
    // La cookie httpOnly es la credencial canónica: ningún request ordinario
    // debe reutilizar el Bearer en memoria, aunque este sea obsoleto.
    expect(receivedAuthorizations.every((authorization) => authorization === null)).toBe(true);
  });

  it('stops retrying refresh after a terminal session expiration until a new token is stored', async () => {
    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);

      if (url.endsWith('/auth/refresh')) {
        return createJsonResponse(401, { message: 'Unauthorized' });
      }

      if (url.endsWith('/access-control/profiles')) {
        return createJsonResponse(401, { message: 'Unauthorized' });
      }

      if (url.endsWith('/tenants/me/summary')) {
        return createJsonResponse(401, { message: 'Unauthorized' });
      }

      throw new Error(`Unexpected fetch call: ${url}`);
    });

    global.fetch = fetchMock as unknown as typeof fetch;

    const { accessControlApi, dashboardApi, persistAccessToken } = await import('./api-client');
    persistAccessToken('expired-token');

    await expect(accessControlApi.listProfiles('isp-demo')).rejects.toEqual(
      expect.objectContaining({
        status: 401,
        code: 'SESSION_EXPIRED',
      }),
    );

    await expect(dashboardApi.getSummary('isp-demo')).rejects.toEqual(
      expect.objectContaining({
        status: 401,
        code: 'SESSION_EXPIRED',
      }),
    );

    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/auth/refresh')),
    ).toHaveLength(1);
  });
});

describe('usersApi.bulkCreate', () => {
  beforeEach(() => {
    jest.resetModules();
    window.localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    window.localStorage.clear();
  });

  it('acepta el lote async (202) con Idempotency-Key y sin secretos', async () => {
    const accepted = {
      jobId: 'job-abc',
      status: 'queued',
    };

    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/users/bulk')) {
        expect(new Headers(init?.headers).get('Idempotency-Key')).toBe('idem-bulk-1');
        expect(init?.method).toBe('POST');
        return createJsonResponse(202, accepted);
      }
      throw new Error(`Unexpected fetch call: ${url}`);
    });

    global.fetch = fetchMock as unknown as typeof fetch;

    const { persistAccessToken, usersApi } = await import('./api-client');
    persistAccessToken('access-token');

    const response = await usersApi.bulkCreate(
      [{ email: 'nuevo@empresa.com', role: 'NOC' }],
      'idem-bulk-1',
      'isp-demo',
    );

    expect(response).toEqual(accepted);
    expect(response.jobId).toBe('job-abc');
  });

  it('consulta estado y reclama resultado one-time sin envelope', async () => {
    const statusBody = {
      jobId: 'job-abc',
      status: 'completed',
      summary: { total: 1, succeeded: 1, failed: 0 },
      failed: [],
      credentialsClaimed: false,
    };
    const claimBody = {
      ...statusBody,
      status: 'completed',
      succeeded: [
        {
          email: 'nuevo@empresa.com',
          firstName: 'Ada',
          lastName: 'Lovelace',
          role: 'NOC',
          temporaryPassword: 'Temp-1234!',
          createdAt: '2026-07-22T12:00:00.000Z',
        },
      ],
      credentialsClaimed: true,
    };

    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/users/bulk/jobs/job-abc')) {
        return createJsonResponse(200, statusBody);
      }
      if (url.endsWith('/users/bulk/jobs/job-abc/result')) {
        expect(init?.method).toBe('POST');
        return createJsonResponse(200, claimBody);
      }
      throw new Error(`Unexpected fetch call: ${url}`);
    });

    global.fetch = fetchMock as unknown as typeof fetch;

    const { persistAccessToken, usersApi } = await import('./api-client');
    persistAccessToken('access-token');

    const status = await usersApi.getBulkJobStatus('job-abc', 'isp-demo');
    expect(status.credentialsClaimed).toBe(false);
    expect(status).not.toHaveProperty('succeeded');

    const claimed = await usersApi.claimBulkJobResult('job-abc', 'isp-demo');
    expect(claimed.succeeded[0]?.temporaryPassword).toBe('Temp-1234!');
    expect(claimed.credentialsClaimed).toBe(true);
  });
});

describe('crmApi.getExpedienteTimelinePage', () => {
  beforeEach(() => {
    jest.resetModules();
    window.localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    window.localStorage.clear();
  });

  it('envía la paginación y el filtro al endpoint unificado y conserva el envelope', async () => {
    const responseBody = {
      data: {
        events: [
          {
            kind: 'contact' as const,
            id: 'contact-1',
            attemptedAt: '2026-08-24T10:00:00.000Z',
            channel: 'TELEFONO',
            result: 'EXITOSO',
            durationMinutes: 4,
            notes: null,
            actor: { userId: 'user-1', name: 'Laura Comercial', role: 'SALES' },
          },
        ],
        metadata: {
          createdBy: { userId: 'user-1', name: 'Laura Comercial', role: 'SALES' },
          lastEditedBy: { userId: 'user-1', name: 'Laura Comercial', role: 'SALES' },
          lastActivityAt: '2026-08-24T10:00:00.000Z',
        },
      },
      meta: {
        page: 2,
        limit: 10,
        total: 11,
        totalPages: 2,
        truncated: false,
        hasMore: false,
      },
    };
    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(
        '/api/v1/crm/expedientes/exp-1/timeline?page=2&limit=10&filter=contact',
      );
      expect(new Headers(init?.headers).get('X-Tenant-Slug')).toBe('tenant-a');
      return createJsonResponse(200, responseBody);
    });

    global.fetch = fetchMock as unknown as typeof fetch;

    const { crmApi } = await import('./api-client');
    const response = await crmApi.getExpedienteTimelinePage(
      'exp-1',
      { page: 2, limit: 10, filter: 'contact' },
      'tenant-a',
    );

    expect(response).toEqual(responseBody);
    expect(response.data.events[0]?.kind).toBe('contact');
    expect(response.meta).toEqual({
      page: 2,
      limit: 10,
      total: 11,
      totalPages: 2,
      truncated: false,
      hasMore: false,
    });
  });
});

describe('usersApi.list', () => {
  beforeEach(() => {
    jest.resetModules();
    window.localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    window.localStorage.clear();
  });

  it('normaliza la respuesta canónica y conserva la metadata completa', async () => {
    const rows = [{ id: 'user-1' }];
    const meta = {
      nextCursor: 'cursor-2',
      total: 3,
      totalIsEstimate: false,
      page: null,
      limit: 17,
      totalPages: null,
      hasMore: true,
      mode: 'cursor' as const,
      capabilities: { randomAccess: false, sortableFields: [] },
      sort: null,
    };
    const fetchMock = jest.fn(async () => createJsonResponse(200, { data: { data: rows, meta } }));
    global.fetch = fetchMock as unknown as typeof fetch;

    const { usersApi } = await import('./api-client');
    const response = await usersApi.list({ limit: 17 }, 'isp-demo');

    expect(response).toEqual({ data: rows, meta });
    expect(response.meta.capabilities.randomAccess).toBe(false);
    expect(response.meta.mode).toBe('cursor');
    expect(response.meta.limit).toBe(17);
  });

  it('normaliza la metadata legacy del listado cursor-based', async () => {
    const fetchMock = jest.fn(async () =>
      createJsonResponse(200, {
        data: { data: [], meta: { nextCursor: 'cursor-legacy', total: 5 } },
      }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const { usersApi } = await import('./api-client');
    const response = await usersApi.list({ limit: 17 }, 'isp-demo');

    expect(response.data).toEqual([]);
    expect(response.meta).toEqual({
      nextCursor: 'cursor-legacy',
      total: 5,
      totalIsEstimate: false,
      page: null,
      limit: 17,
      totalPages: null,
      hasMore: true,
      mode: 'cursor',
      capabilities: { randomAccess: false, sortableFields: [] },
      sort: null,
    });
    expect(response.meta.capabilities.randomAccess).toBe(false);
    expect(response.meta.mode).toBe('cursor');
    expect(response.meta.limit).toBe(17);
  });

  it.each([
    ['respuesta sin datos ni metadata', {}],
    ['metadata nula', { data: [], meta: null }],
  ])('devuelve una lista vacía cuando llega %s', async (_label, payload) => {
    const fetchMock = jest.fn(async () => createJsonResponse(200, { data: payload }));
    global.fetch = fetchMock as unknown as typeof fetch;

    const { usersApi } = await import('./api-client');
    const response = await usersApi.list({ limit: 17 }, 'isp-demo');

    expect(response.data).toEqual([]);
    expect(response.meta).toEqual({
      nextCursor: null,
      total: 0,
      totalIsEstimate: false,
      page: null,
      limit: 17,
      totalPages: null,
      hasMore: false,
      mode: 'cursor',
      capabilities: { randomAccess: false, sortableFields: [] },
      sort: null,
    });
    expect(response.meta.capabilities.randomAccess).toBe(false);
    expect(response.meta.mode).toBe('cursor');
    expect(response.meta.limit).toBe(17);
  });
});

describe('subscriberId query serialization across support lists', () => {
  beforeEach(() => {
    jest.resetModules();
    window.localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    window.localStorage.clear();
  });

  it('sends subscriberId in Assurance tickets and WFM visit/event list requests', async () => {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL) =>
      createJsonResponse(200, {
        data: [],
        total: 0,
        page: 1,
        limit: 20,
        meta: { total: 0, page: 1, limit: 20, totalPages: 0 },
      }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const { assuranceApi, wfmApi } = await import('./api-client');
    const subscriberId = 'd4d65035-f6c2-4afd-95f2-cc12f00a4cc9';

    await assuranceApi.tickets.list({ subscriberId }, 'isp-demo');
    await wfmApi.visitRequests.list({ subscriberId }, 'isp-demo');
    await wfmApi.events.list({ subscriberId }, 'isp-demo');

    const requestedPaths = fetchMock.mock.calls.map(([input]) => {
      const url = new URL(String(input), 'http://portal.local');
      return `${url.pathname}${url.search}`;
    });
    expect(requestedPaths).toEqual([
      `/api/v1/assurance/tickets?subscriberId=${subscriberId}`,
      `/api/v1/wfm/visit-requests?subscriberId=${subscriberId}`,
      `/api/v1/wfm/events?subscriberId=${subscriberId}`,
    ]);
  });

  it('pide el orden por urgencia sin sortBy ni sortDir (el API rechaza ambos juntos)', async () => {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL) =>
      createJsonResponse(200, { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 0 } }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;
    const { assuranceApi } = await import('./api-client');
    const subscriberId = 'd4d65035-f6c2-4afd-95f2-cc12f00a4cc9';

    await assuranceApi.tickets.list(
      { subscriberId, limit: 100, order: 'urgency', sortBy: 'createdAt', sortDir: 'desc' },
      'isp-demo',
    );

    const url = new URL(String(fetchMock.mock.calls[0]?.[0]), 'http://portal.local');
    expect(url.searchParams.get('order')).toBe('urgency');
    expect(url.searchParams.has('sortBy')).toBe(false);
    expect(url.searchParams.has('sortDir')).toBe(false);
  });

  describe('bandeja paso 2: workQueue y search (contrato ticket-inbox)', () => {
    async function requestedUrl(params: Record<string, unknown>): Promise<URL> {
      const fetchMock = jest.fn(async (_input: RequestInfo | URL) =>
        createJsonResponse(200, {
          data: [],
          meta: { total: 0, page: 1, limit: 20, totalPages: 0 },
        }),
      );
      global.fetch = fetchMock as unknown as typeof fetch;
      const { assuranceApi } = await import('./api-client');
      await assuranceApi.tickets.list(params as never, 'isp-demo');
      return new URL(String(fetchMock.mock.calls[0]?.[0]), 'http://portal.local');
    }

    it('envía workQueue en la query', async () => {
      const url = await requestedUrl({ workQueue: 'unassigned' });
      expect(url.searchParams.get('workQueue')).toBe('unassigned');
    });

    it('envía una búsqueda válida ya recortada', async () => {
      const url = await requestedUrl({ search: '  fibra  ' });
      expect(url.searchParams.get('search')).toBe('fibra');
    });

    it.each([['a'], ['  a  '], [''], ['   ']])(
      'omite la búsqueda %p (el API respondería 400)',
      async (search) => {
        const url = await requestedUrl({ search });
        expect(url.searchParams.has('search')).toBe(false);
      },
    );
  });
});

describe('tasksApi execution order payloads', () => {
  beforeEach(() => {
    jest.resetModules();
    window.localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    Reflect.deleteProperty(globalThis.crypto, 'randomUUID');
    window.localStorage.clear();
  });

  it.each([
    ['con llave', 'task-key-0000000001', 'task-key-0000000001'],
    ['sin llave', undefined, null],
  ])(
    'POST /tasks %s: la cabecera Idempotency-Key viaja solo si hay llave',
    async (_name, key, expected) => {
      const calls: Array<[RequestInfo | URL, RequestInit | undefined]> = [];
      global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push([input, init]);
        return createJsonResponse(201, { id: 'task-1' });
      }) as unknown as typeof fetch;

      const { persistAccessToken, tasksApi } = await import('./api-client');
      persistAccessToken('access-token');
      await tasksApi.create({ title: 'Visita' } as never, key, 'isp-demo');

      expect(String(calls[0]?.[0])).toMatch(/\/tasks$/);
      expect(calls[0]?.[1]?.method).toBe('POST');
      expect(new Headers(calls[0]?.[1]?.headers).get('Idempotency-Key')).toBe(expected);
    },
  );

  it('consulta el estado de un asset de evidencia en la ruta existente', async () => {
    const receipt = {
      intentId: 'intent-001',
      mediaAssetId: 'asset-001',
      status: 'AVAILABLE',
      expiresAt: '2026-08-01T00:00:00.000Z',
    };
    const fetchCalls: Array<[RequestInfo | URL, RequestInit | undefined]> = [];
    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls.push([input, init]);
      return createJsonResponse(200, receipt);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const { tasksApi } = await import('./api-client');
    const response = await tasksApi.executionOrders.getEvidenceAsset(
      'eo-001',
      'asset-001',
      'isp-demo',
    );

    expect(response).toEqual(receipt);
    expect(String(fetchCalls[0]?.[0])).toMatch(
      /\/tasks\/execution-orders\/eo-001\/evidence-assets\/asset-001$/,
    );
    expect(new Headers(fetchCalls[0]?.[1]?.headers).get('X-Tenant-Slug')).toBe('isp-demo');
  });

  it('asigna, bloquea y desbloquea con la versión y la clave que recibe', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return createJsonResponse(200, { id: 'receipt-001' });
    }) as unknown as typeof fetch;

    const { tasksApi } = await import('./api-client');
    const assign = { assigneeType: 'TECHNICIAN' as const, assigneeId: 'person-001' };
    await tasksApi.executionOrders.assign('eo-001', assign, 3, 'key-assign', 'isp-demo');
    await tasksApi.executionOrders.block(
      'eo-001',
      { reasonCode: 'MISSING_MATERIAL' },
      4,
      'key-block',
      'isp-demo',
    );
    await tasksApi.executionOrders.unblock(
      'eo-001',
      { resolutionCode: 'ACCESS_RESTORED' },
      5,
      'key-unblock',
      'isp-demo',
    );

    expect(
      calls.map(({ url, init }) => ({
        path: url.slice(url.indexOf('/tasks/')),
        method: init?.method,
        body: JSON.parse(String(init?.body)),
        ifMatch: new Headers(init?.headers).get('If-Match'),
        key: new Headers(init?.headers).get('Idempotency-Key'),
      })),
    ).toEqual([
      {
        path: '/tasks/execution-orders/eo-001/assign',
        method: 'POST',
        body: assign,
        ifMatch: expect.stringContaining('3'),
        key: 'key-assign',
      },
      {
        path: '/tasks/execution-orders/eo-001/block',
        method: 'POST',
        body: { reasonCode: 'MISSING_MATERIAL' },
        ifMatch: expect.stringContaining('4'),
        key: 'key-block',
      },
      {
        path: '/tasks/execution-orders/eo-001/unblock',
        method: 'POST',
        body: { resolutionCode: 'ACCESS_RESTORED' },
        ifMatch: expect.stringContaining('5'),
        key: 'key-unblock',
      },
    ]);
  });

  it('anula y desbloquea como supervisión con versión y clave; la devolución solo lleva la clave', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return createJsonResponse(200, { id: 'receipt-001' });
    }) as unknown as typeof fetch;

    const { tasksApi } = await import('./api-client');
    const annul = { reason: 'Orden creada dos veces' };
    const unblock = { resolutionCode: 'ACCESS_RESTORED' as const, note: 'Ya se puede entrar' };
    const back = { reasonCode: 'RETURN_TO_SCHEDULING' };
    await tasksApi.executionOrders.annul('eo-001', annul, 6, 'key-annul', 'isp-demo');
    await tasksApi.executionOrders.unblockSupervised(
      'eo-001',
      unblock,
      7,
      'key-supervised',
      'isp-demo',
    );
    await tasksApi.executionOrders.createFollowUp('eo-001', back, 'key-back', 'isp-demo');

    expect(
      calls.map(({ url, init }) => ({
        path: url.slice(url.indexOf('/tasks/')),
        method: init?.method,
        body: JSON.parse(String(init?.body)),
        ifMatch: new Headers(init?.headers).get('If-Match'),
        key: new Headers(init?.headers).get('Idempotency-Key'),
      })),
    ).toEqual([
      {
        path: '/tasks/execution-orders/eo-001/annul',
        method: 'POST',
        body: annul,
        ifMatch: expect.stringContaining('6'),
        key: 'key-annul',
      },
      {
        path: '/tasks/execution-orders/eo-001/unblock-supervised',
        method: 'POST',
        body: unblock,
        ifMatch: expect.stringContaining('7'),
        key: 'key-supervised',
      },
      {
        path: '/tasks/execution-orders/eo-001/follow-ups',
        method: 'POST',
        body: back,
        ifMatch: null,
        key: 'key-back',
      },
    ]);
  });

  it('envía las formas exactas del contrato y autoriza multipart', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const evidenceExpiresAt = '2026-08-01T00:00:00.000Z';
    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.endsWith('/evidence-assets')) {
        return createJsonResponse(202, {
          intentId: 'intent-001',
          mediaAssetId: 'asset-001',
          status: 'PENDING_ANALYSIS',
          expiresAt: evidenceExpiresAt,
        });
      }
      return createJsonResponse(200, { id: 'receipt-001' });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const { persistAccessToken, tasksApi } = await import('./api-client');
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      configurable: true,
      value: jest
        .fn()
        .mockReturnValueOnce('command-start-key')
        .mockReturnValueOnce('command-field-work-key')
        .mockReturnValueOnce('command-upload-evidence-key')
        .mockReturnValueOnce('command-register-evidence-key')
        .mockReturnValueOnce('command-close-key')
        .mockReturnValueOnce('command-reverse-item-usage-key'),
    });
    const storageSetItem = jest.spyOn(Storage.prototype, 'setItem');
    persistAccessToken('portal-token');
    const writesAfterAuth = storageSetItem.mock.calls.length;

    await tasksApi.executionOrders.start('eo-001', { note: 'Inicio en campo' }, 3, 'isp-demo');
    await tasksApi.executionOrders.registerFieldWork(
      'eo-001',
      { activityType: 'INSTALLATION', description: 'ONU instalada' },
      4,
      'isp-demo',
    );
    await tasksApi.executionOrders.registerItemUsage(
      'eo-001',
      {
        itemId: 'item-001',
        technicianCustodyId: 'tech-001',
        quantity: 1,
        serialNumber: 'ONT-001',
        action: ExecutionOrderItemAction.INSTALL,
        finalDisposition: InventoryDisposition.INSTALLED_AT_CUSTOMER,
      },
      5,
      'isp-demo',
      'item-usage-row-key-001',
    );
    const file = new File(['foto'], 'instalacion.jpg', { type: 'image/jpeg' });
    await tasksApi.executionOrders.uploadEvidenceAsset('eo-001', file, 6, 'isp-demo');
    await tasksApi.executionOrders.registerEvidence(
      'eo-001',
      {
        mediaAssetId: 'asset-001',
        evidenceType: 'PHOTO',
        requirementKey: 'req-photo-install',
        expiresAt: evidenceExpiresAt,
      },
      7,
      'isp-demo',
    );
    await tasksApi.executionOrders.close(
      'eo-001',
      {
        result: ExecutionOrderResult.EXECUTED,
        summary: 'Trabajo completado',
        customerAcceptance: { artifactId: 'firma-001', method: 'SIGNATURE' },
      },
      8,
      'isp-demo',
    );
    await tasksApi.executionOrders.reverseItemUsage(
      'eo-001',
      'iu-001',
      { reason: 'Corrección operativa' },
      9,
      'isp-demo',
    );

    const commandHeaders = (index: number) => {
      const headers = new Headers(calls[index]?.init?.headers);
      return {
        'Idempotency-Key': headers.get('Idempotency-Key'),
        'If-Match': headers.get('If-Match'),
      };
    };

    expect(commandHeaders(0)).toEqual({
      'Idempotency-Key': 'command-start-key',
      'If-Match': '3',
    });
    expect(commandHeaders(1)).toEqual({
      'Idempotency-Key': 'command-field-work-key',
      'If-Match': '4',
    });
    expect(commandHeaders(2)).toEqual({
      'Idempotency-Key': 'item-usage-row-key-001',
      'If-Match': '5',
    });
    expect(commandHeaders(3)).toEqual({
      'Idempotency-Key': 'command-upload-evidence-key',
      'If-Match': '6',
    });
    expect(commandHeaders(4)).toEqual({
      'Idempotency-Key': 'command-register-evidence-key',
      'If-Match': '7',
    });
    expect(commandHeaders(5)).toEqual({
      'Idempotency-Key': 'command-close-key',
      'If-Match': '8',
    });
    expect(commandHeaders(6)).toEqual({
      'Idempotency-Key': 'command-reverse-item-usage-key',
      'If-Match': '9',
    });
    expect(
      new Set(
        [0, 1, 2, 3, 4, 5, 6].map(commandHeaders).map((headers) => headers['Idempotency-Key']),
      ).size,
    ).toBe(7);
    expect(storageSetItem.mock.calls.length).toBe(writesAfterAuth);

    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ note: 'Inicio en campo' });
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({
      activityType: 'INSTALLATION',
      description: 'ONU instalada',
    });
    expect(JSON.parse(String(calls[2]?.init?.body))).toEqual({
      itemId: 'item-001',
      technicianCustodyId: 'tech-001',
      quantity: 1,
      serialNumber: 'ONT-001',
      action: 'INSTALL',
      finalDisposition: 'INSTALLED_AT_CUSTOMER',
    });
    expect(calls[3]?.init?.body).toBeInstanceOf(FormData);
    expect(new Headers(calls[3]?.init?.headers).get('If-Match')).toBe('6');
    expect(new Headers(calls[3]?.init?.headers).get('Authorization')).toBeNull();
    expect(JSON.parse(String(calls[4]?.init?.body))).toEqual({
      mediaAssetId: 'asset-001',
      evidenceType: 'PHOTO',
      requirementKey: 'req-photo-install',
      expiresAt: evidenceExpiresAt,
    });
    expect(new Headers(calls[4]?.init?.headers).get('If-Match')).toBe('7');
    expect(JSON.parse(String(calls[5]?.init?.body))).toEqual({
      result: 'EXECUTED',
      summary: 'Trabajo completado',
      customerAcceptance: { artifactId: 'firma-001', method: 'SIGNATURE' },
    });
    expect(calls[6]?.url).toContain('/tasks/execution-orders/eo-001/item-usage/iu-001/reversal');
    expect(calls[6]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[6]?.init?.body))).toEqual({
      reason: 'Corrección operativa',
    });
  });

  it('no envía el comando de evidencia cuando falta el requisito de plantilla', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;

    const { tasksApi } = await import('./api-client');

    expect(() =>
      tasksApi.executionOrders.registerEvidence(
        'eo-001',
        {
          mediaAssetId: 'asset-001',
          evidenceType: 'PHOTO',
          requirementKey: '  ',
          expiresAt: '2026-08-01T00:00:00.000Z',
        },
        3,
        'isp-demo',
      ),
    ).toThrow('La evidencia requiere un requisito válido de la plantilla.');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('api-client renovación de sesión entre pestañas', () => {
  beforeEach(() => {
    jest.resetModules();
    window.localStorage.clear();
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'BroadcastChannel');
    Reflect.deleteProperty(navigator, 'locks');
    jest.restoreAllMocks();
    window.localStorage.clear();
  });

  it('anuncia la renovación por BroadcastChannel y adopta el token de otra pestaña sin segunda llamada de red', async () => {
    installBroadcastChannelMock();
    const lockRequests = installLockManagerMock();

    // Pestaña «vecina» registrada antes que la del módulo: recibe la difusión.
    const otherTab = new MockBroadcastChannel('iwana-portal-auth');

    let refreshCalls = 0;
    let profileAttempts = 0;
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/refresh')) {
        refreshCalls += 1;
        return createJsonResponse(200, {
          data: { accessToken: 'token-pestaña-a' },
        });
      }

      if (url.endsWith('/access-control/profiles')) {
        profileAttempts += 1;
        // Dos 401 separados fuerzan dos flujos de renovación reactiva.
        if (profileAttempts === 1 || profileAttempts === 3) {
          return createJsonResponse(401, { message: 'Unauthorized' });
        }
        return createJsonResponse(200, { data: [] });
      }

      throw new Error(`Unexpected fetch call: ${url}`);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const { accessControlApi, isStoredTokenValid, persistAccessToken } =
      await import('./api-client');
    persistAccessToken('expired-token');

    // Primera renovación: sale a red y difunde el token al resto de pestañas.
    await accessControlApi.listProfiles('isp-demo');
    expect(refreshCalls).toBe(1);
    expect(otherTab.received).toEqual([{ type: 'access-renewed', accessToken: 'token-pestaña-a' }]);

    // Otra pestaña renueva y lo anuncia: este contexto adopta el token vivo.
    const renewedElsewhere = makeAccessToken(Math.floor(Date.now() / 1000) + 15 * 60);
    otherTab.postMessage({ type: 'access-renewed', accessToken: renewedElsewhere });
    expect(isStoredTokenValid()).toBe(true);

    // Segundo 401: dentro del lock se reutiliza la renovación reciente, sin red.
    await accessControlApi.listProfiles('isp-demo');
    expect(refreshCalls).toBe(1);
    expect(lockRequests).toHaveLength(2);
    expect(profileAttempts).toBe(4);

    // Limpieza: el token adoptado agenda renovación proactiva; se cancela.
    persistAccessToken('');
  });
});

describe('api-client refresh proactivo', () => {
  beforeEach(() => {
    jest.resetModules();
    window.localStorage.clear();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    window.localStorage.clear();
  });

  it('renueva el access token a exp − 90s sin esperar un 401', async () => {
    persistTenantSlug('isp-demo');
    let refreshCalls = 0;
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/auth/refresh')) {
        refreshCalls += 1;
        return createJsonResponse(200, {
          data: { accessToken: makeAccessToken(Math.floor(Date.now() / 1000) + 15 * 60) },
        });
      }
      throw new Error(`Unexpected fetch call: ${String(input)}`);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const { persistAccessToken } = await import('./api-client');
    // exp es de segundos: el disparo se deriva del mismo redondeo que el timer.
    const persistAtMs = Date.now();
    const expSeconds = Math.floor(persistAtMs / 1000) + 15 * 60;
    persistAccessToken(makeAccessToken(expSeconds));

    // Un instante antes del margen no debe disparar nada.
    const firesAtMs = expSeconds * 1000 - 90 * 1000;
    await jest.advanceTimersByTimeAsync(firesAtMs - persistAtMs - 1);
    expect(refreshCalls).toBe(0);

    await jest.advanceTimersByTimeAsync(1);
    expect(refreshCalls).toBe(1);

    // El token renovado reprograma la siguiente renovación proactiva.
    await jest.advanceTimersByTimeAsync(16 * 60 * 1000);
    expect(refreshCalls).toBe(2);
  });

  it('tolera en silencio el fallo proactivo: sin estado terminal ni iwana:session-expired', async () => {
    persistTenantSlug('isp-demo');
    let refreshCalls = 0;
    let profileCalls = 0;
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        refreshCalls += 1;
        return createJsonResponse(401, { message: 'Unauthorized' });
      }
      if (url.endsWith('/access-control/profiles')) {
        profileCalls += 1;
        return createJsonResponse(200, { data: [] });
      }
      throw new Error(`Unexpected fetch call: ${url}`);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const sessionExpiredListener = jest.fn();
    window.addEventListener('iwana:session-expired', sessionExpiredListener);

    const { accessControlApi, persistAccessToken } = await import('./api-client');
    persistAccessToken(makeAccessToken(Math.floor(Date.now() / 1000) + 15 * 60));

    await jest.advanceTimersByTimeAsync(15 * 60 * 1000 - 90 * 1000);
    expect(refreshCalls).toBe(1);
    expect(sessionExpiredListener).not.toHaveBeenCalled();

    // Sin estado terminal: la siguiente petición sale a red normalmente.
    await expect(accessControlApi.listProfiles('isp-demo')).resolves.toEqual([]);
    expect(profileCalls).toBe(1);

    window.removeEventListener('iwana:session-expired', sessionExpiredListener);
  });

  it('el logout cancela la renovación proactiva pendiente', async () => {
    let refreshCalls = 0;
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        refreshCalls += 1;
        return createJsonResponse(200, {
          data: { accessToken: makeAccessToken(Math.floor(Date.now() / 1000) + 15 * 60) },
        });
      }
      if (url.endsWith('/auth/logout')) {
        return createJsonResponse(200, { data: { message: 'Sesión cerrada' } });
      }
      throw new Error(`Unexpected fetch call: ${url}`);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const { authApi, persistAccessToken } = await import('./api-client');
    persistAccessToken(makeAccessToken(Math.floor(Date.now() / 1000) + 15 * 60));

    await authApi.logout('isp-demo');

    await jest.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(refreshCalls).toBe(0);
  });
});

describe('api-client expiración terminal notificable', () => {
  beforeEach(() => {
    jest.resetModules();
    window.localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    window.localStorage.clear();
  });

  it('emite iwana:session-expired en el fallo reactivo y clearTerminalSessionError desbloquea las peticiones sin recargar', async () => {
    let refreshCalls = 0;
    let profileAttempts = 0;
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        refreshCalls += 1;
        if (refreshCalls === 1) {
          return createJsonResponse(401, { message: 'Unauthorized' });
        }
        return createJsonResponse(200, {
          data: { accessToken: makeAccessToken(Math.floor(Date.now() / 1000) + 15 * 60) },
        });
      }
      if (url.endsWith('/access-control/profiles')) {
        profileAttempts += 1;
        if (profileAttempts <= 2) {
          return createJsonResponse(401, { message: 'Unauthorized' });
        }
        return createJsonResponse(200, { data: [] });
      }
      throw new Error(`Unexpected fetch call: ${url}`);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const sessionExpiredListener = jest.fn();
    window.addEventListener('iwana:session-expired', sessionExpiredListener);

    const { accessControlApi, clearTerminalSessionError, persistAccessToken } =
      await import('./api-client');
    persistAccessToken('expired-token');

    // 1) Fallo reactivo definitivo: rechaza y emite el evento congelado.
    await expect(accessControlApi.listProfiles('isp-demo')).rejects.toEqual(
      expect.objectContaining({ status: 401, code: 'SESSION_EXPIRED' }),
    );
    expect(sessionExpiredListener).toHaveBeenCalledTimes(1);

    // 2) Estado pegajoso: la siguiente petición falla al instante, sin red.
    const fetchCallsBeforeSticky = fetchMock.mock.calls.length;
    await expect(accessControlApi.listProfiles('isp-demo')).rejects.toEqual(
      expect.objectContaining({ code: 'SESSION_EXPIRED' }),
    );
    expect(fetchMock.mock.calls.length).toBe(fetchCallsBeforeSticky);

    // 3) clearTerminalSessionError desbloquea: sale a red, renueva y reintenta.
    clearTerminalSessionError();
    await expect(accessControlApi.listProfiles('isp-demo')).resolves.toEqual([]);
    expect(refreshCalls).toBe(2);
    expect(profileAttempts).toBe(3);

    window.removeEventListener('iwana:session-expired', sessionExpiredListener);
  });

  it('persistAccessToken con un token nuevo limpia el estado terminal como un reingreso', async () => {
    let refreshCalls = 0;
    let profileAttempts = 0;
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        refreshCalls += 1;
        return createJsonResponse(401, { message: 'Unauthorized' });
      }
      if (url.endsWith('/access-control/profiles')) {
        profileAttempts += 1;
        if (profileAttempts === 1) {
          return createJsonResponse(401, { message: 'Unauthorized' });
        }
        return createJsonResponse(200, { data: [] });
      }
      throw new Error(`Unexpected fetch call: ${url}`);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const sessionExpiredListener = jest.fn();
    window.addEventListener('iwana:session-expired', sessionExpiredListener);

    const { accessControlApi, persistAccessToken } = await import('./api-client');
    persistAccessToken('expired-token');

    await expect(accessControlApi.listProfiles('isp-demo')).rejects.toEqual(
      expect.objectContaining({ status: 401, code: 'SESSION_EXPIRED' }),
    );
    expect(sessionExpiredListener).toHaveBeenCalledTimes(1);

    // Login exitoso simulado: el token no vacío limpia el estado terminal.
    persistAccessToken(makeAccessToken(Math.floor(Date.now() / 1000) + 15 * 60));

    await expect(accessControlApi.listProfiles('isp-demo')).resolves.toEqual([]);
    expect(refreshCalls).toBe(1);
    expect(profileAttempts).toBe(2);

    window.removeEventListener('iwana:session-expired', sessionExpiredListener);
  });
});

describe('api-client recuperación en sitio con el bloqueo puesto (B-1)', () => {
  beforeEach(() => {
    jest.resetModules();
    window.localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    window.localStorage.clear();
  });

  it('el login con keepTerminalLock no libera la pantalla; solo salen las lecturas de identidad', async () => {
    let profileAttempts = 0;
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        return createJsonResponse(401, { message: 'Unauthorized' });
      }
      if (url.endsWith('/auth/login')) {
        return createJsonResponse(200, {
          data: { accessToken: makeAccessToken(Math.floor(Date.now() / 1000) + 15 * 60) },
        });
      }
      if (url.endsWith('/auth/me')) {
        return createJsonResponse(200, { data: { sub: 'u-b', tenantId: 't-b' } });
      }
      if (url.endsWith('/access-control/profiles')) {
        profileAttempts += 1;
        return profileAttempts === 1
          ? createJsonResponse(401, { message: 'Unauthorized' })
          : createJsonResponse(200, { data: [] });
      }
      throw new Error(`Unexpected fetch call: ${url}`);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const { accessControlApi, authApi, clearTerminalSessionError, persistAccessToken } =
      await import('./api-client');
    persistAccessToken('expired-token');
    await expect(accessControlApi.listProfiles('isp-demo')).rejects.toEqual(
      expect.objectContaining({ code: 'SESSION_EXPIRED' }),
    );

    await authApi.tenantLogin('persona@example.com', 'Clave-123', 'isp-demo', undefined, {
      keepTerminalLock: true,
    });

    // La pantalla anterior sigue sin poder pedir nada, sin red.
    const callsBefore = fetchMock.mock.calls.length;
    await expect(accessControlApi.listProfiles('isp-demo')).rejects.toEqual(
      expect.objectContaining({ code: 'SESSION_EXPIRED' }),
    );
    expect(fetchMock.mock.calls.length).toBe(callsBefore);

    // La comprobación de quién entró sí sale.
    await expect(authApi.me('isp-demo', { identityProbe: true })).resolves.toEqual(
      expect.objectContaining({ sub: 'u-b' }),
    );

    // Hasta que la UI la libera.
    clearTerminalSessionError();
    await expect(accessControlApi.listProfiles('isp-demo')).resolves.toEqual([]);
  });
});

describe('api-client cambio de sesión entre pestañas (I-1)', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'BroadcastChannel');
    jest.restoreAllMocks();
  });

  it('anuncia la identidad a las otras pestañas y entrega la de ellas a quien escucha', async () => {
    installBroadcastChannelMock();
    const otherTab = new MockBroadcastChannel('iwana-portal-auth');
    const { broadcastSessionIdentity, subscribeSessionIdentity } = await import('./api-client');
    const listener = jest.fn();
    const unsubscribe = subscribeSessionIdentity(listener);

    broadcastSessionIdentity('t-b:u-b');
    expect(otherTab.received).toEqual([{ type: 'identity-changed', identity: 't-b:u-b' }]);

    otherTab.postMessage({ type: 'identity-changed', identity: null });
    expect(listener).toHaveBeenCalledWith(null);

    // Un mensaje con otra forma no se entrega.
    otherTab.postMessage({ type: 'identity-changed', identity: 42 });
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    otherTab.postMessage({ type: 'identity-changed', identity: 't-c:u-c' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('una renovación de otra pestaña no libera la pantalla bloqueada (B-a)', async () => {
    installBroadcastChannelMock();
    const otherTab = new MockBroadcastChannel('iwana-portal-auth');
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh') || url.endsWith('/access-control/profiles')) {
        return createJsonResponse(401, { message: 'Unauthorized' });
      }
      throw new Error(`Unexpected fetch call: ${url}`);
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const { accessControlApi, persistAccessToken, subscribeSessionIdentity } =
      await import('./api-client');
    // Abre el canal de esta pestaña para que reciba la difusión.
    subscribeSessionIdentity(() => undefined);
    persistAccessToken('expired-token');
    await expect(accessControlApi.listProfiles('isp-demo')).rejects.toEqual(
      expect.objectContaining({ code: 'SESSION_EXPIRED' }),
    );

    otherTab.postMessage({
      type: 'access-renewed',
      accessToken: makeAccessToken(Math.floor(Date.now() / 1000) + 15 * 60),
    });

    const callsBefore = fetchMock.mock.calls.length;
    await expect(accessControlApi.listProfiles('isp-demo')).rejects.toEqual(
      expect.objectContaining({ code: 'SESSION_EXPIRED' }),
    );
    expect(fetchMock.mock.calls.length).toBe(callsBefore);
  });
});

describe('purchasingApi descargas por la vía de sesión', () => {
  beforeEach(() => {
    jest.resetModules();
    window.localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    window.localStorage.clear();
  });

  const SERVER_BLOB = new Blob(['%PDF-prueba']);

  function fileResponse(disposition: string | null) {
    const headers = new Headers({ 'content-type': 'application/pdf' });
    if (disposition) headers.set('Content-Disposition', disposition);
    return {
      ok: true,
      status: 200,
      headers,
      blob: async () => SERVER_BLOB,
      json: async () => ({}),
    };
  }

  type Purchasing = Awaited<typeof import('./api-client')>['purchasingApi'];
  const DOWNLOADS: Array<
    [string, (api: Purchasing) => Promise<{ blob: Blob; filename: string }>, string, string]
  > = [
    [
      'RFQ zip',
      (api) => api.downloadRfqInvitationsZip('r-1', 'isp-demo'),
      '/purchasing/rfqs/r-1/invitations/pdf.zip',
      'RFQ-r-1-cotizaciones.zip',
    ],
    [
      'RFQ pdf',
      (api) => api.downloadRfqInvitationPdf('r-1', 'i-1', 'isp-demo'),
      '/purchasing/rfqs/r-1/invitations/i-1/pdf',
      'RFQ-r-1-i-1.pdf',
    ],
    [
      'orden pdf',
      (api) => api.downloadPurchaseOrderPdf('o-1', 'isp-demo'),
      '/purchasing/orders/o-1/pdf',
      'orden-o-1.pdf',
    ],
    [
      'órdenes zip',
      (api) => api.downloadRequestOrdersZip('s-1', 'isp-demo'),
      '/purchasing/requests/s-1/orders/pdf.zip',
      'solicitud-s-1-ordenes.zip',
    ],
  ];

  it.each(DOWNLOADS)(
    '%s: mismo blob, nombre del servidor o el de respaldo',
    async (_, call, path, fallback) => {
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce(fileResponse('attachment; filename="del-servidor.pdf"'))
        .mockResolvedValueOnce(fileResponse(null));
      global.fetch = fetchMock as unknown as typeof fetch;
      const { purchasingApi } = await import('./api-client');

      const named = await call(purchasingApi);
      expect(named.blob).toBe(SERVER_BLOB);
      expect(named.filename).toBe('del-servidor.pdf');
      expect((await call(purchasingApi)).filename).toBe(fallback);

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url.endsWith(path)).toBe(true);
      expect(init.credentials).toBe('include');
      expect(new Headers(init.headers).get('X-Tenant-Slug')).toBe('isp-demo');
    },
  );

  it('un error del servidor llega con el mismo estado, código y mensaje', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(
        createJsonResponse(404, { code: 'PURCHASE_ORDER_NOT_FOUND', message: 'No existe' }),
      ) as unknown as typeof fetch;
    const { purchasingApi } = await import('./api-client');

    await expect(purchasingApi.downloadPurchaseOrderPdf('o-1', 'isp-demo')).rejects.toEqual(
      expect.objectContaining({
        status: 404,
        code: 'PURCHASE_ORDER_NOT_FOUND',
        message: 'No existe',
      }),
    );
  });

  it('respeta el bloqueo de sesión y, con un 401, renueva y reintenta', async () => {
    let refreshCalls = 0;
    let downloadAttempts = 0;
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        refreshCalls += 1;
        return refreshCalls === 1
          ? createJsonResponse(401, { message: 'Unauthorized' })
          : createJsonResponse(200, {
              data: { accessToken: makeAccessToken(Math.floor(Date.now() / 1000) + 15 * 60) },
            });
      }
      if (url.endsWith('/purchasing/orders/o-1/pdf')) {
        downloadAttempts += 1;
        return downloadAttempts === 1 || downloadAttempts === 2
          ? createJsonResponse(401, { message: 'Unauthorized' })
          : fileResponse('attachment; filename="orden.pdf"');
      }
      throw new Error(`Unexpected fetch call: ${url}`);
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    const { clearTerminalSessionError, persistAccessToken, purchasingApi } =
      await import('./api-client');
    persistAccessToken('expired-token');

    // Sesión muerta: queda el estado terminal.
    await expect(purchasingApi.downloadPurchaseOrderPdf('o-1', 'isp-demo')).rejects.toEqual(
      expect.objectContaining({ code: 'SESSION_EXPIRED' }),
    );

    // Bloqueada: no sale a red.
    const callsBefore = fetchMock.mock.calls.length;
    await expect(purchasingApi.downloadPurchaseOrderPdf('o-1', 'isp-demo')).rejects.toEqual(
      expect.objectContaining({ code: 'SESSION_EXPIRED' }),
    );
    expect(fetchMock.mock.calls.length).toBe(callsBefore);

    // Liberada: el 401 renueva y el reintento descarga.
    clearTerminalSessionError();
    await expect(purchasingApi.downloadPurchaseOrderPdf('o-1', 'isp-demo')).resolves.toEqual(
      expect.objectContaining({ filename: 'orden.pdf' }),
    );
    expect(refreshCalls).toBe(2);
  });
});

describe('privacyApi response envelopes', () => {
  beforeEach(() => {
    jest.resetModules();
    window.localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    window.localStorage.clear();
  });

  it('lee la evidencia del solicitante desde la envoltura data', async () => {
    const evidence = {
      url: 'https://storage.example.test/evidence?signature=short-lived',
      expiresAt: '2026-10-14T18:00:00.000Z',
    };
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toContain('/privacy/requests/request-1/evidence');
      return createJsonResponse(200, { data: evidence });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const { persistAccessToken, privacyApi } = await import('./api-client');
    persistTenantSlug('isp-demo');
    persistAccessToken('privacy-test-token');

    await expect(privacyApi.getRequesterEvidence('request-1')).resolves.toEqual(evidence);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('valida el inventario recibido dentro de la envoltura data', async () => {
    const inventory = {
      generatedAt: '2026-10-14T17:00:00.000Z',
      databases: [],
    };
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toContain('/privacy/inventory');
      return createJsonResponse(200, { data: inventory });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const { persistAccessToken, privacyApi } = await import('./api-client');
    persistTenantSlug('isp-demo');
    persistAccessToken('privacy-test-token');

    await expect(privacyApi.getInventory()).resolves.toEqual(inventory);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('crmApi expediente conversion retry', () => {
  beforeEach(() => {
    jest.resetModules();
    window.localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    window.localStorage.clear();
  });

  it('envía POST a la ruta de reintento y devuelve el resultado de la API', async () => {
    const result = {
      retried: true,
      resolved: true,
      eventName: 'crm.expediente.ready-for-installation',
    };
    const fetchMock = jest.fn(async () => createJsonResponse(200, { data: result }));
    global.fetch = fetchMock as unknown as typeof fetch;

    const { crmApi, persistAccessToken } = await import('./api-client');
    persistTenantSlug('isp-demo');
    persistAccessToken(makeAccessToken(Math.floor(Date.now() / 1000) + 15 * 60));

    await expect(crmApi.retryExpedienteConversion('expediente-1')).resolves.toEqual(result);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, requestInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/crm\/expedientes\/expediente-1\/retry-conversion$/);
    expect(requestInit.method).toBe('POST');
    expect(new Headers(requestInit.headers).get('X-Requested-With')).toBe('XMLHttpRequest');
  });
});

describe('assuranceApi orden de ejecución del ticket (spec MOD10 §3 L, D4)', () => {
  const TICKET_ID = '3d1f6c2a-0b7e-4c55-9a1d-2f0e8b6a7c11';
  const ORDER_ID = '8e5d0f6b-4a7c-4b9d-9e2f-3d4e5f607182';
  const ORDER = {
    id: ORDER_ID,
    number: 'OTE-20261116-001',
    status: 'ASSIGNED',
    result: null,
    closedAt: null,
  };

  beforeEach(() => {
    jest.resetModules();
    window.localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    window.localStorage.clear();
  });

  it('lookupExecutionOrder busca por número y ticket con GET y devuelve la respuesta tal cual', async () => {
    const lookup = { ...ORDER, linkedTicket: 'THIS' };
    const fetchMock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      createJsonResponse(200, lookup),
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const { assuranceApi } = await import('./api-client');
    const response = await assuranceApi.tickets.lookupExecutionOrder(
      'OTE-20261116-001',
      TICKET_ID,
      'isp-demo',
    );

    expect(response).toEqual(lookup);
    expect(response.linkedTicket).toBe('THIS');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [input, init] = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit | undefined];
    const url = new URL(String(input), 'http://portal.local');
    expect(url.pathname).toBe('/api/v1/assurance/execution-orders/lookup');
    expect(url.searchParams.get('number')).toBe('OTE-20261116-001');
    expect(url.searchParams.get('ticketId')).toBe(TICKET_ID);
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).get('X-Tenant-Slug')).toBe('isp-demo');
  });

  it('lookupExecutionOrder sin ticket omite ticketId de la consulta', async () => {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL) =>
      createJsonResponse(200, { ...ORDER, linkedTicket: 'NONE' }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const { assuranceApi } = await import('./api-client');
    const response = await assuranceApi.tickets.lookupExecutionOrder(
      'OTE-20261116-001',
      undefined,
      'isp-demo',
    );

    expect(response.linkedTicket).toBe('NONE');
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]), 'http://portal.local');
    expect(url.search).toBe('?number=OTE-20261116-001');
    expect(url.searchParams.has('ticketId')).toBe(false);
  });

  it('lookupExecutionOrder propaga el 404 como ApiError', async () => {
    const fetchMock = jest.fn(async () =>
      createJsonResponse(404, { statusCode: 404, code: 'NOT_FOUND', message: 'No existe' }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const { ApiError, assuranceApi } = await import('./api-client');
    const failure = await assuranceApi.tickets
      .lookupExecutionOrder('OTE-20261116-999', TICKET_ID, 'isp-demo')
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as InstanceType<typeof ApiError>).status).toBe(404);
  });

  it.each(['LINKED', 'ALREADY_LINKED'] as const)(
    'linkExecutionOrder envía POST con executionOrderId y notes y devuelve el resultado %s',
    async (outcome) => {
      const linked = { ...ORDER, outcome };
      const fetchMock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
        createJsonResponse(200, linked),
      );
      global.fetch = fetchMock as unknown as typeof fetch;

      const { assuranceApi } = await import('./api-client');
      const response = await assuranceApi.tickets.linkExecutionOrder(
        TICKET_ID,
        { executionOrderId: ORDER_ID, notes: 'Vínculo manual' },
        'isp-demo',
      );

      expect(response).toEqual(linked);
      expect(response.outcome).toBe(outcome);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [input, init] = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit | undefined];
      const url = new URL(String(input), 'http://portal.local');
      expect(url.pathname).toBe(`/api/v1/assurance/tickets/${TICKET_ID}/link-execution-order`);
      expect(url.search).toBe('');
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({
        executionOrderId: ORDER_ID,
        notes: 'Vínculo manual',
      });
      expect(new Headers(init?.headers).get('X-Tenant-Slug')).toBe('isp-demo');
    },
  );

  it('linkExecutionOrder codifica el id del ticket en la ruta', async () => {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL) =>
      createJsonResponse(200, { ...ORDER, outcome: 'LINKED' }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const { assuranceApi } = await import('./api-client');
    await assuranceApi.tickets.linkExecutionOrder(
      'id/raro',
      { executionOrderId: ORDER_ID },
      'isp-demo',
    );

    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(
      /\/assurance\/tickets\/id%2Fraro\/link-execution-order$/,
    );
  });
});

describe('tasksApi.executionOrders.list — colas y búsqueda (v1.1)', () => {
  beforeEach(() => {
    jest.resetModules();
    window.localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('serializa queue y number junto a los filtros sueltos', async () => {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL) =>
      createJsonResponse(200, { data: [], meta: { total: 0 } }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const { tasksApi } = await import('./api-client');
    await tasksApi.executionOrders.list(
      {
        queue: 'TO_SCHEDULE',
        number: 'OTE-2026',
        status: ExecutionOrderStatus.ASSIGNED,
        page: 1,
        limit: 20,
      },
      'isp-demo',
    );

    const url = new URL(String(fetchMock.mock.calls[0]?.[0]), 'http://portal.local');
    expect(url.pathname).toBe('/api/v1/tasks/execution-orders');
    expect(url.searchParams.get('queue')).toBe('TO_SCHEDULE');
    expect(url.searchParams.get('number')).toBe('OTE-2026');
    expect(url.searchParams.get('status')).toBe('ASSIGNED');
  });

  it('sin cola ni búsqueda no envía esos parámetros (CA-12)', async () => {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL) =>
      createJsonResponse(200, { data: [], meta: { total: 0 } }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const { tasksApi } = await import('./api-client');
    await tasksApi.executionOrders.list({ page: 1, limit: 20 }, 'isp-demo');

    const url = new URL(String(fetchMock.mock.calls[0]?.[0]), 'http://portal.local');
    expect(url.searchParams.has('queue')).toBe(false);
    expect(url.searchParams.has('number')).toBe(false);
  });
});

describe('tasksApi.executionOrders — historial (v1.11 / listado v1.3)', () => {
  beforeEach(() => {
    jest.resetModules();
    window.localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const mockFetch = () => {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      createJsonResponse(200, { data: [], meta: { total: 0 } }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
  };

  it('serializa historyRetention en el listado', async () => {
    const fetchMock = mockFetch();

    const { tasksApi } = await import('./api-client');
    await tasksApi.executionOrders.list({ historyRetention: 'EXPIRING_30_DAYS' }, 'isp-demo');

    const url = new URL(String(fetchMock.mock.calls[0]?.[0]), 'http://portal.local');
    expect(url.searchParams.get('historyRetention')).toBe('EXPIRING_30_DAYS');
  });

  it('amplía el plazo con versión, clave y cuerpo', async () => {
    const fetchMock = mockFetch();

    const { tasksApi } = await import('./api-client');
    await tasksApi.executionOrders.extendRetention(
      'eo-1',
      { months: 12, reason: 'CLAIM_IN_PROGRESS' },
      4,
      'clave-1',
      'isp-demo',
    );

    const [input, init] = fetchMock.mock.calls[0]!;
    expect(String(input)).toContain('/tasks/execution-orders/eo-1/extend-retention');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(JSON.stringify({ months: 12, reason: 'CLAIM_IN_PROGRESS' }));
    const headers = new Headers(init?.headers);
    expect(headers.get('If-Match')).toContain('4');
    expect(headers.get('Idempotency-Key')).toBe('clave-1');
  });
});

describe('api-client cierre de sesión fallido', () => {
  beforeEach(() => {
    jest.resetModules();
    jest.useFakeTimers();
    window.localStorage.clear();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    window.localStorage.clear();
  });

  const liveToken = () => makeAccessToken(Math.floor(Date.now() / 1000) + 15 * 60);

  it.each([
    ['sin red', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['un 503', async () => createJsonResponse(503, {})],
    ['un 429', async () => createJsonResponse(429, {})],
    [
      'un 503 al renovar',
      async (url: string) => createJsonResponse(url.endsWith('/auth/refresh') ? 503 : 401, {}),
    ],
  ])('con %s rechaza y conserva empresa y renovación proactiva', async (name, respond) => {
    let refreshCalls = 0;
    const renewalFails = name === 'un 503 al renovar';
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        refreshCalls += 1;
        if (refreshCalls > 1 || !renewalFails) {
          return createJsonResponse(200, { data: { accessToken: liveToken() } });
        }
      }
      return respond(url);
    }) as unknown as typeof fetch;
    const { authApi, persistAccessToken } = await import('./api-client');
    const { persistTenantSlug, readStoredTenantSlug } = await import('./tenant-resolution');
    persistTenantSlug('isp-demo');
    persistAccessToken(liveToken());

    await expect(authApi.logout('isp-demo')).rejects.toThrow();

    expect(readStoredTenantSlug()).toBe('isp-demo');
    await jest.advanceTimersByTimeAsync(20 * 60 * 1000);
    expect(refreshCalls).toBeGreaterThan(renewalFails ? 1 : 0);
  });

  it('no toma como definitivo el fallo pasajero de una renovación que ya estaba en curso', async () => {
    let answerRefresh: (response: Response) => void = () => undefined;
    let refreshCalls = 0;
    global.fetch = jest.fn((input: RequestInfo | URL) => {
      if (!String(input).endsWith('/auth/refresh')) {
        return Promise.resolve(createJsonResponse(401, {}));
      }
      refreshCalls += 1;
      return new Promise<Response>((resolve) => {
        answerRefresh = resolve;
      });
    }) as unknown as typeof fetch;
    const { authApi, persistAccessToken, SESSION_EXPIRED_EVENT } = await import('./api-client');
    const { persistTenantSlug, readStoredTenantSlug } = await import('./tenant-resolution');
    persistTenantSlug('isp-demo');
    persistAccessToken(liveToken());
    const expired = jest.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, expired);

    const reading = expect(authApi.me('isp-demo')).rejects.toMatchObject({ status: 503 });
    await jest.advanceTimersByTimeAsync(0);
    const closing = expect(authApi.logout('isp-demo')).rejects.toMatchObject({
      code: 'SESSION_REFRESH_FAILED',
    });
    await jest.advanceTimersByTimeAsync(0);
    answerRefresh(createJsonResponse(503, {}) as unknown as Response);
    await Promise.all([reading, closing]);

    expect(refreshCalls).toBe(1);
    expect(expired).not.toHaveBeenCalled();
    expect(readStoredTenantSlug()).toBe('isp-demo');
    window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
  });

  it.each([
    [403, 'SESSION_EXPIRED', 1],
    [429, 'SESSION_REFRESH_FAILED', 0],
    [503, 'SESSION_REFRESH_FAILED', 0],
  ])('un %i al renovar llega como %s', async (status, code, notices) => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) =>
      createJsonResponse(String(input).endsWith('/auth/refresh') ? status : 401, {}),
    ) as unknown as typeof fetch;
    const { authApi, SESSION_EXPIRED_EVENT } = await import('./api-client');
    const expired = jest.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, expired);

    await expect(authApi.me('isp-demo')).rejects.toMatchObject({ code });

    expect(expired).toHaveBeenCalledTimes(notices);
    window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
  });

  it('cierra con el token caducado y un 403 al renovar (empresa suspendida)', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) =>
      createJsonResponse(String(input).endsWith('/auth/refresh') ? 403 : 401, {}),
    ) as unknown as typeof fetch;
    const { authApi } = await import('./api-client');
    const { persistTenantSlug, readStoredTenantSlug } = await import('./tenant-resolution');
    persistTenantSlug('isp-demo');

    // Resuelve: sin rechazo no hay aviso de cierre fallido y la pantalla va al ingreso.
    await expect(authApi.logout('isp-demo')).resolves.toBeUndefined();

    expect(readStoredTenantSlug()).toBe('');
  });

  it.each([403, 404])('un %i al cerrar termina aquí la sesión, sin aviso', async (status) => {
    global.fetch = jest.fn(async () => createJsonResponse(status, {})) as unknown as typeof fetch;
    const { authApi } = await import('./api-client');
    const { persistTenantSlug, readStoredTenantSlug } = await import('./tenant-resolution');
    persistTenantSlug('isp-demo');

    await expect(authApi.logout('isp-demo')).resolves.toBeUndefined();

    expect(readStoredTenantSlug()).toBe('');
  });

  /** `logout` responde `rejection`; `session/close`, lo que diga `close`. Anota las llamadas. */
  async function rejectedLogout(rejection: number, close: () => Promise<MockResponse>) {
    const { authApi } = await import('./api-client');
    const { persistTenantSlug, readStoredTenantSlug } = await import('./tenant-resolution');
    persistTenantSlug('isp-demo');
    const calls: { path: string; init: RequestInit; slugAtCall: string }[] = [];
    global.fetch = jest.fn(async (input: RequestInfo | URL, init: RequestInit) => {
      const path = String(input).slice(String(input).indexOf('/auth/'));
      calls.push({ path, init, slugAtCall: readStoredTenantSlug() });
      if (path === '/auth/session/close') return close();
      return createJsonResponse(path === '/auth/refresh' ? 403 : rejection, {});
    }) as unknown as typeof fetch;
    return { authApi, readStoredTenantSlug, calls };
  }

  it.each([
    [401, ['/auth/logout', '/auth/refresh', '/auth/session/close']],
    [403, ['/auth/logout', '/auth/session/close']],
    [404, ['/auth/logout', '/auth/session/close']],
  ])('ante un %i cierra con la cookie de renovación antes de limpiar', async (status, paths) => {
    const { authApi, readStoredTenantSlug, calls } = await rejectedLogout(status, async () =>
      createJsonResponse(204, undefined),
    );

    await expect(authApi.logout()).resolves.toBeUndefined();

    expect(calls.map((call) => call.path)).toEqual(paths);
    const close = calls.at(-1)!;
    const headers = new Headers(close.init.headers);
    expect(close.init.method).toBe('POST');
    expect(close.init.body).toBeUndefined();
    expect(close.init.credentials).toBe('include');
    expect(close.init.signal).toBeDefined();
    expect(headers.get('X-Requested-With')).toBe('XMLHttpRequest');
    expect(headers.get('X-Tenant-Slug')).toBe('isp-demo');
    expect(close.slugAtCall).toBe('isp-demo');
    expect(readStoredTenantSlug()).toBe('');
  });

  it.each([
    ['sin red', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['un 429', async () => createJsonResponse(429, {})],
    ['un 503', async () => createJsonResponse(503, {})],
  ])('si el cierre por cookie acaba en %s, conserva todo y deja reintentar', async (_, fail) => {
    let attempts = 0;
    const { authApi, readStoredTenantSlug, calls } = await rejectedLogout(401, async () =>
      ++attempts === 1 ? fail() : createJsonResponse(204, undefined),
    );

    await expect(authApi.logout()).rejects.toThrow();
    expect(readStoredTenantSlug()).toBe('isp-demo');

    // Con la sesión ya terminada en el cliente, el reintento llega igual al servidor.
    await expect(authApi.logout()).resolves.toBeUndefined();
    expect(calls.at(-1)!.path).toBe('/auth/session/close');
    expect(readStoredTenantSlug()).toBe('');
  });

  it.each([400, 403, 404])('si el cierre por cookie da %i, limpia y no atrapa', async (status) => {
    const { authApi, readStoredTenantSlug } = await rejectedLogout(403, async () =>
      createJsonResponse(status, {}),
    );

    await expect(authApi.logout()).resolves.toBeUndefined();

    expect(readStoredTenantSlug()).toBe('');
  });

  it('con un 401 definitivo da la sesión por cerrada y la limpia', async () => {
    global.fetch = jest.fn(async () => createJsonResponse(401, {})) as unknown as typeof fetch;
    const { authApi } = await import('./api-client');
    const { persistTenantSlug, readStoredTenantSlug } = await import('./tenant-resolution');
    persistTenantSlug('isp-demo');

    await expect(authApi.logout('isp-demo')).resolves.toBeUndefined();

    expect(readStoredTenantSlug()).toBe('');
  });
});

describe('tasksApi: bandeja y vínculos (spec 2027-01-01 §8)', () => {
  // Otro bloque deja la sesión terminada en el módulo.
  beforeEach(() => jest.resetModules());

  function captureFetch() {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      createJsonResponse(200, { data: [], meta: {} }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
  }

  it('C6-8: el texto buscado va en el cuerpo, nunca en la URL, y conserva `meta`', async () => {
    const fetchMock = captureFetch();
    const { tasksApi } = await import('./api-client');

    const response = await tasksApi.search(
      { search: 'cliente ejemplo', queue: 'ACTIVE', page: 1, limit: 20 },
      'isp-demo',
    );

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(/\/tasks\/search$/u);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      search: 'cliente ejemplo',
      queue: 'ACTIVE',
      page: 1,
      limit: 20,
    });
    expect(response).toHaveProperty('meta');
  });

  it('serializa cola, prioridad, vencimiento y orden en el listado', async () => {
    const fetchMock = captureFetch();
    const { tasksApi } = await import('./api-client');

    await tasksApi.list(
      { queue: 'OVERDUE', priority: 'HIGH' as never, due: 'NONE', sortBy: 'dueAt', sortDir: 'asc' },
      'isp-demo',
    );

    expect(String(fetchMock.mock.calls[0]![0])).toMatch(
      /\/tasks\?queue=OVERDUE&priority=HIGH&due=NONE&sortBy=dueAt&sortDir=asc$/u,
    );
  });

  it('pide los vínculos de la tarea', async () => {
    const fetchMock = captureFetch();
    const { tasksApi } = await import('./api-client');

    await tasksApi.links('task-1', 'isp-demo');

    expect(String(fetchMock.mock.calls[0]![0])).toMatch(/\/tasks\/task-1\/links$/u);
  });
});
