import {
  ApiError,
  authApi,
  getStoredAccessToken,
  globalSearchApi,
  healthApi,
  persistAccessToken,
  platformAuditApi,
  tenantApi,
} from './api-client';

const buildJsonResponse = (body: unknown, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: jest.fn().mockResolvedValue(body),
  }) as unknown as Response;

describe('api-client', () => {
  beforeEach(() => {
    window.localStorage.clear();
    global.fetch = jest.fn();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('directorio e historial piden estados, conteos, grupo y tramo con los nombres del API', async () => {
    persistAccessToken('valid-token');
    (global.fetch as jest.Mock).mockResolvedValue(buildJsonResponse({ total: 1, byStatus: {} }));
    const urls = () => (global.fetch as jest.Mock).mock.calls.map(([url]) => String(url));

    await tenantApi.list({ status: ['SUSPENDED', 'PROVISIONING_FAILED'] });
    // Sin envoltura `data`: el cuerpo llega tal cual.
    await expect(tenantApi.statusCounts(' red ')).resolves.toEqual({ total: 1, byStatus: {} });
    await platformAuditApi.summary({ window: '7d', action: 'LOGIN' });
    await platformAuditApi.list({ group: 'security', part: 'companies', limit: 10 });

    expect(urls()[0]).toContain('status=SUSPENDED%2CPROVISIONING_FAILED');
    expect(urls()[1]).toMatch(/\/tenants\/status-counts\?search=red$/);
    expect(urls()[2]).toMatch(/\/platform-audit-logs\/summary\?window=7d&action=LOGIN$/);
    expect(urls()[3]).toContain('group=security&part=companies');
  });

  it('el ApiError de la búsqueda global conserva el cuerpo del 429 (ventana y espera)', async () => {
    persistAccessToken('valid-token');
    (global.fetch as jest.Mock).mockResolvedValue(
      buildJsonResponse(
        {
          code: 'GLOBAL_SEARCH_RATE_LIMITED',
          message: 'Hiciste muchas búsquedas en el último minuto.',
          window: 'minute',
          retryAfterSeconds: 42,
        },
        429,
      ),
    );

    const error = await globalSearchApi.search('empresa', 5).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 429,
      code: 'GLOBAL_SEARCH_RATE_LIMITED',
      details: expect.objectContaining({ window: 'minute', retryAfterSeconds: 42 }),
    });
  });

  it('reutiliza un solo refresh token cuando dos requests reciben 401 en paralelo', async () => {
    persistAccessToken('expired-token');
    let authMeCalls = 0;
    let refreshCalls = 0;
    const authMeAuthHeaders: Array<string | null> = [];

    (global.fetch as jest.Mock).mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);

        if (url.endsWith('/auth/me')) {
          authMeCalls += 1;
          authMeAuthHeaders.push(new Headers(init?.headers).get('Authorization'));
          if (authMeCalls <= 2) {
            return buildJsonResponse({ code: 'UNAUTHORIZED', message: 'Token vencido' }, 401);
          }

          return buildJsonResponse({
            data: {
              sub: 'platform-user-1',
              email: 'admin@example.test',
              role: 'SYSTEM_ADMIN',
              tenantId: null,
              schemaName: null,
              jti: 'jti-1',
              type: 'platform',
            },
          });
        }

        if (url.endsWith('/auth/refresh')) {
          refreshCalls += 1;
          return buildJsonResponse({ data: { accessToken: 'renewed-token' } });
        }

        throw new Error(`URL no esperada: ${url}`);
      },
    );

    await Promise.all([authApi.me(), authApi.me()]);

    expect(refreshCalls).toBe(1);
    expect(authMeCalls).toBe(4);
    // El token renovado se re-adjunta en memoria (ADR-081): el reintento viaja
    // con el Bearer renovado; ya no se persiste en localStorage.
    expect(authMeAuthHeaders).toContain('Bearer renewed-token');
  });

  it.each([429, 503])(
    'un %i al renovar llega como error: no sale ni borra el token',
    async (status) => {
      persistAccessToken('expired-token');
      (global.fetch as jest.Mock).mockImplementation(async (url: string) =>
        buildJsonResponse({}, url.endsWith('/auth/refresh') ? status : 401),
      );

      await expect(authApi.me()).rejects.toMatchObject({
        status,
        code: 'SESSION_REFRESH_FAILED',
        message: 'No pudimos renovar la sesión. Intenta de nuevo en un momento.',
      });

      expect(document.documentElement.style.visibility).toBe('');
      expect(getStoredAccessToken()).toBe('expired-token');
    },
  );

  it.each([
    ['sin red', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['un 503', async () => buildJsonResponse({}, 503)],
    ['un 429', async () => buildJsonResponse({}, 429)],
    [
      'un 503 al renovar',
      async (url: string) => buildJsonResponse({}, url.endsWith('/auth/refresh') ? 503 : 401),
    ],
  ])('cerrar sesión con %s rechaza y conserva el token para reintentar', async (_, respond) => {
    persistAccessToken('valid-token');
    (global.fetch as jest.Mock).mockImplementation(respond);

    await expect(authApi.logout()).rejects.toThrow();

    expect(getStoredAccessToken()).toBe('valid-token');
    expect(document.documentElement.style.visibility).toBe('');
  });

  it.each([
    ['el cierre', '/auth/logout'],
    ['la renovación previa', '/auth/refresh'],
  ])('si %s no responde en 12 s, rechaza y conserva el token', async (_, hanging) => {
    jest.useFakeTimers();
    persistAccessToken('valid-token');
    (global.fetch as jest.Mock).mockImplementation((url: string, init?: RequestInit) =>
      url.endsWith(hanging)
        ? new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('timeout')));
          })
        : Promise.resolve(buildJsonResponse({}, 401)),
    );

    const closing = expect(authApi.logout()).rejects.toThrow('timeout');
    await jest.advanceTimersByTimeAsync(12_000);
    await closing;

    expect(getStoredAccessToken()).toBe('valid-token');
    jest.useRealTimers();
  });

  it.each([403, 404])('un %i al cerrar termina aquí la sesión, sin aviso', async (status) => {
    persistAccessToken('valid-token');
    (global.fetch as jest.Mock).mockResolvedValue(buildJsonResponse({}, status));

    await expect(authApi.logout()).resolves.toBeUndefined();

    expect(getStoredAccessToken()).toBe('');
  });

  it('un cierre correcto, o un 401 de una sesión ya cerrada, borra el token', async () => {
    persistAccessToken('valid-token');
    (global.fetch as jest.Mock).mockResolvedValue(buildJsonResponse({ data: {} }));
    await authApi.logout();
    expect(getStoredAccessToken()).toBe('');

    // Renueva, reintenta y la API sigue diciendo 401: no hay sesión que cerrar.
    persistAccessToken('valid-token');
    (global.fetch as jest.Mock).mockImplementation(async (url: string) =>
      url.endsWith('/auth/refresh')
        ? buildJsonResponse({ data: { accessToken: 'renovado' } })
        : buildJsonResponse({}, 401),
    );
    await expect(authApi.logout()).resolves.toBeUndefined();
    expect(getStoredAccessToken()).toBe('');
  });

  it.each([401, 403, 404])(
    'un %i al renovar termina la sesión: sale al ingreso y borra el token',
    async (status) => {
      persistAccessToken('expired-token');
      // jsdom no navega: avisa por console.error y sigue.
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      (global.fetch as jest.Mock).mockImplementation(async (url: string) =>
        buildJsonResponse({}, url.endsWith('/auth/refresh') ? status : 401),
      );
      const settled = jest.fn();

      void authApi.me().then(settled, settled);
      await new Promise((resolve) => setTimeout(resolve, 0));

      // La pantalla se oculta y la petición queda pendiente mientras carga el ingreso.
      expect(document.documentElement.style.visibility).toBe('hidden');
      expect(consoleError).toHaveBeenCalled();
      expect(settled).not.toHaveBeenCalled();
      expect(getStoredAccessToken()).toBe('');
      document.documentElement.style.visibility = '';
    },
  );

  it('declara la superficie de consola en la petición y en el refresh', async () => {
    persistAccessToken('');
    const audiences: Record<string, string | null> = {};
    (global.fetch as jest.Mock).mockImplementation(async (url: string, init?: RequestInit) => {
      const path = url.split('/').pop() as string;
      const retried = path in audiences;
      audiences[path] = new Headers(init?.headers).get('X-Session-Audience');
      if (path === 'refresh') return buildJsonResponse({ data: { accessToken: 'nuevo' } });
      return retried ? buildJsonResponse({ data: {} }) : buildJsonResponse({}, 401);
    });

    await authApi.me();

    expect(audiences).toEqual({ me: 'platform', refresh: 'platform' });
  });

  it.each([
    ['verificar MFA', () => authApi.verifyPlatformSelfMfa('reto', '000000')],
    ['cambiar la contraseña', () => authApi.changePassword('Clave12345!', 'OtraClave12345!')],
  ])('un 401 al %s no renueva la sesión ni repite el intento', async (_action, attempt) => {
    (global.fetch as jest.Mock).mockResolvedValue(
      buildJsonResponse({ code: 'AUTH_MFA_CODE_INVALID', message: 'Codigo MFA invalido.' }, 401),
    );

    await expect(attempt()).rejects.toMatchObject({
      status: 401,
    });

    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('normaliza arrays de validación y expone un mensaje legible', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(
      buildJsonResponse(
        {
          statusCode: 400,
          message: [
            'Ingresa un correo de acceso válido.',
            'La contraseña actual debe tener entre 10 y 128 caracteres.',
          ],
          error: 'Bad Request',
        },
        400,
      ),
    );

    await expect(authApi.me()).rejects.toMatchObject({
      message:
        'Ingresa un correo de acceso válido. La contraseña actual debe tener entre 10 y 128 caracteres.',
    });
  });

  describe('healthApi.get (PublicHealth v1.0)', () => {
    const healthBody = {
      status: 'ok',
      db: 'ok',
      redis: 'ok',
      timestamp: '2026-11-21T10:00:00.000Z',
    } as const;

    it('devuelve la lectura con 200', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(buildJsonResponse(healthBody));

      await expect(healthApi.get()).resolves.toEqual(healthBody);
    });

    it('trata el 503 con cuerpo de salud como lectura degradada, no como error', async () => {
      const degraded = { ...healthBody, status: 'degraded', redis: 'error' };
      (global.fetch as jest.Mock).mockResolvedValue(buildJsonResponse(degraded, 503));

      await expect(healthApi.get()).resolves.toEqual(degraded);
    });

    it('descarta campos fuera del contrato, como relay', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(
        buildJsonResponse({ ...healthBody, relay: { outboxDepth: 3 } }),
      );

      const result = await healthApi.get();
      expect(result).toEqual(healthBody);
      expect(result).not.toHaveProperty('relay');
    });

    it('lanza ApiError si el 503 no trae un cuerpo de salud', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(
        buildJsonResponse({ code: 'SERVICE_UNAVAILABLE', message: 'Sin lectura' }, 503),
      );

      const error = await healthApi.get().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE' });
    });

    it('lanza ApiError ante un 429 con cuerpo HTML', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: false,
        status: 429,
        json: jest.fn().mockRejectedValue(new SyntaxError('Unexpected token <')),
      } as unknown as Response);

      const error = await healthApi.get().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status: 429 });
    });

    it('lanza ApiError ante un 500 aunque el cuerpo cumpla PublicHealth', async () => {
      (global.fetch as jest.Mock).mockResolvedValue(
        buildJsonResponse({ ...healthBody, status: 'degraded', db: 'error' }, 500),
      );

      const error = await healthApi.get().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status: 500 });
    });

    it('propaga el error de red', async () => {
      (global.fetch as jest.Mock).mockRejectedValue(new TypeError('Failed to fetch'));

      await expect(healthApi.get()).rejects.toThrow('Failed to fetch');
    });
  });

  it('F2-D2: summary envía `months` del contrato v1.2 y sin periodo no añade query', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(buildJsonResponse({ data: {} }));
    await tenantApi.summary({ months: 24 });
    await tenantApi.summary();
    const urls = (global.fetch as jest.Mock).mock.calls.map((call) => String(call[0]));
    expect(urls[0]).toMatch(/\/tenants\/summary\?months=24$/);
    expect(urls[1]).toMatch(/\/tenants\/summary$/);
  });

  it('containAdmin envía la acción, el objetivo y la clave de idempotencia a admin-recovery', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(
      buildJsonResponse({
        data: { outcome: 'DEMOTED', adminEmail: 'a@demo.co', message: 'Listo' },
      }),
    );

    const result = await tenantApi.containAdmin(
      't-1',
      {
        action: 'DEMOTE',
        targetUserId: 'u-1',
        targetCategory: 'NOC',
        reason: 'Exceso de privilegio detectado',
        totpCode: '123456',
      },
      'clave-1',
    );

    const [url, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/tenants\/t-1\/admin-recovery$/);
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('Idempotency-Key')).toBe('clave-1');
    expect(JSON.parse(String(init.body))).toMatchObject({
      action: 'DEMOTE',
      targetUserId: 'u-1',
      targetCategory: 'NOC',
    });
    expect(result.outcome).toBe('DEMOTED');
  });
});
