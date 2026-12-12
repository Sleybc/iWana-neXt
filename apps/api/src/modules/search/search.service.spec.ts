import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { AuditAction } from '@iwana/shared';
import { PlatformAuditService } from '../audit/platform-audit.service';
import { PortalSearchRateLimiter } from './portal/portal-search-rate-limiter.service';
import { SearchIndexerService } from './search-indexer.service';
import { SearchService } from './search.service';
import { SearchTypesenseClient, TypesenseHttpError } from './typesense/typesense.client';

describe('SearchService', () => {
  let service: SearchService;

  const typesenseClient = {
    searchDocuments: jest.fn(),
    healthCheck: jest.fn(),
  };

  const searchIndexerService = {
    rebuildAll: jest.fn(),
  };

  const ACTOR = 'platform-actor-1';
  const rateLimiter = { consume: jest.fn() };
  const platformAuditService = { logWithin: jest.fn() };
  const manager = { name: 'public-manager' };

  beforeEach(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        SearchService,
        { provide: SearchTypesenseClient, useValue: typesenseClient },
        { provide: SearchIndexerService, useValue: searchIndexerService },
        { provide: PortalSearchRateLimiter, useValue: rateLimiter },
        { provide: PlatformAuditService, useValue: platformAuditService },
        { provide: getDataSourceToken(), useValue: { manager } },
      ],
    }).compile();

    service = moduleRef.get(SearchService);
    jest.clearAllMocks();
    rateLimiter.consume.mockResolvedValue({ allowed: true });
    platformAuditService.logWithin.mockResolvedValue(undefined);
  });

  it('should agrupar resultados de empresas, usuarios y módulos', async () => {
    typesenseClient.searchDocuments
      .mockResolvedValueOnce({
        found: 1,
        search_time_ms: 4,
        hits: [
          {
            document: {
              id: 'tenant-1',
              type: 'tenant',
              name: 'Empresa Demo',
              slug: 'empresa-demo',
              status: 'ACTIVE',
              route: '/tenants/tenant-1/settings',
              updatedAt: Date.now(),
            },
            highlights: [{ field: 'name', snippet: 'Empresa <mark>Demo</mark>' }],
          },
        ],
      })
      .mockResolvedValueOnce({
        found: 1,
        search_time_ms: 5,
        hits: [
          {
            document: {
              id: 'user-1',
              type: 'user',
              tenantId: 'tenant-1',
              tenantSlug: 'empresa-demo',
              tenantName: 'Empresa Demo',
              email: 'lili@empresa.com',
              firstName: 'Liliana',
              lastName: 'Ruiz',
              jobTitle: 'NOC',
              role: 'ADMIN',
              status: 'ACTIVE',
              route: '/users?tenant=empresa-demo&search=lili%40empresa.com&openUser=user-1',
              updatedAt: Date.now(),
            },
            highlight: { email: { snippet: '<mark>lili</mark>@empresa.com' } },
          },
        ],
      })
      .mockResolvedValueOnce({
        found: 1,
        search_time_ms: 2,
        hits: [
          {
            document: {
              id: 'users',
              type: 'module',
              title: 'Usuarios',
              keywords: ['usuarios'],
              description: 'Gestión interna de usuarios por empresa',
              route: '/users',
              order: 3,
            },
          },
        ],
      });

    const result = await service.searchGlobal('lili', 5, ACTOR);

    expect(result.query).toBe('lili');
    expect(result.groups).toHaveLength(3);
    expect(result.groups[0]?.label).toBe('Empresas');
    expect(result.groups[1]?.label).toBe('Usuarios de empresa');
    expect(result.groups[1]?.items[0]?.title).toBe('Liliana Ruiz');
    expect(result.groups[1]?.items[0]?.route).toContain('openUser=user-1');
    expect(result.groups[2]?.items[0]).toMatchObject({
      title: 'Usuarios',
      subtitle: 'Consulta las cuentas que tienen acceso a la plataforma',
      route: '/platform-users',
    });
    expect(result.tookMs).toBe(11);
  });

  it('should reconstruir índices cuando Typesense está saludable', async () => {
    typesenseClient.healthCheck.mockResolvedValue(true);
    searchIndexerService.rebuildAll.mockResolvedValue({
      collections: ['search_tenants', 'search_users', 'search_navigation_modules'],
      counts: {
        search_tenants: 2,
        search_users: 4,
        search_navigation_modules: 5,
      },
    });

    const result = await service.rebuildGlobalIndex();

    expect(typesenseClient.healthCheck).toHaveBeenCalled();
    expect(searchIndexerService.rebuildAll).toHaveBeenCalledWith(true);
    expect(result.counts.search_users).toBe(4);
  });

  it('should auto inicializar colecciones cuando Typesense responde 404', async () => {
    typesenseClient.searchDocuments
      .mockRejectedValueOnce(new TypesenseHttpError(404, 'Collection not found'))
      .mockResolvedValueOnce({ found: 0, search_time_ms: 0, hits: [] })
      .mockResolvedValueOnce({ found: 0, search_time_ms: 0, hits: [] })
      .mockResolvedValueOnce({
        found: 1,
        search_time_ms: 3,
        hits: [
          {
            document: {
              id: 'tenant-1',
              type: 'tenant',
              name: 'Empresa Demo',
              slug: 'empresa-demo',
              status: 'ACTIVE',
              route: '/tenants/tenant-1/settings',
              updatedAt: Date.now(),
            },
          },
        ],
      })
      .mockResolvedValueOnce({ found: 0, search_time_ms: 1, hits: [] })
      .mockResolvedValueOnce({ found: 0, search_time_ms: 1, hits: [] });
    searchIndexerService.rebuildAll.mockResolvedValue({
      collections: ['search_tenants', 'search_users', 'search_navigation_modules'],
      counts: {
        search_tenants: 1,
        search_users: 0,
        search_navigation_modules: 0,
      },
    });

    const result = await service.searchGlobal('lili', 5, ACTOR);

    expect(searchIndexerService.rebuildAll).toHaveBeenCalledWith(false);
    expect(typesenseClient.searchDocuments).toHaveBeenCalledTimes(6);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]?.label).toBe('Empresas');
  });

  describe('sin datos personales en la respuesta (riesgo 259)', () => {
    const userHit = (
      document: Partial<Record<string, unknown>>,
      highlight: Record<string, unknown> = {},
    ) => ({
      document: {
        id: 'user-9',
        type: 'user',
        tenantId: 'tenant-1',
        tenantSlug: 'empresa-demo',
        tenantName: 'Empresa Demo',
        email: 'sin.nombre@example.com',
        role: 'ADMIN',
        status: 'ACTIVE',
        // Índice anterior a 6895d9b4: la ruta guardada aún lleva el correo.
        route: '/users?tenant=empresa-demo&search=sin.nombre%40example.com&openUser=user-9',
        updatedAt: Date.now(),
        ...document,
      },
      ...highlight,
    });

    const respond = (tenantHits: unknown[], userHits: unknown[]) => {
      typesenseClient.searchDocuments
        .mockResolvedValueOnce({ found: tenantHits.length, search_time_ms: 1, hits: tenantHits })
        .mockResolvedValueOnce({ found: userHits.length, search_time_ms: 1, hits: userHits })
        .mockResolvedValueOnce({ found: 0, search_time_ms: 1, hits: [] });
    };

    it('no envía el correo en título, subtítulo, ruta ni resaltados, y dice qué coincidió', async () => {
      respond(
        [],
        [
          userHit(
            {},
            {
              highlights: [
                { field: 'email', snippet: '<mark>sin.nombre</mark>@example.com' },
                { field: 'tenantName', snippet: '<mark>Empresa</mark> Demo' },
              ],
              highlight: {
                email: { snippet: '<mark>sin.nombre</mark>@example.com' },
                tenantName: { snippet: '<mark>Empresa</mark> Demo' },
              },
            },
          ),
        ],
      );

      const result = await service.searchGlobal('sin.nombre', 5, ACTOR);
      const item = result.groups[0]?.items[0];

      expect(JSON.stringify(result)).not.toContain('example.com');
      expect(item).toMatchObject({
        title: 'Usuario sin nombre',
        subtitle: 'Empresa Demo',
        route: '/users?tenant=empresa-demo&search=user-9&openUser=user-9',
        matchedBy: 'email',
      });
      expect(item?.highlights).toEqual(['<mark>Empresa</mark> Demo', '<mark>Empresa</mark> Demo']);
    });

    it('descarta el resaltado sin campo o de un campo fuera de la lista de permitidos', async () => {
      respond(
        [],
        [
          userHit(
            { firstName: 'Ana' },
            {
              highlight: '<mark>sin</mark>@example.com',
              highlights: [
                { snippet: '<mark>sin</mark>.nombre@example.com' },
                { field: 'phone', snippet: '<mark>300</mark> 000 0000' },
              ],
            },
          ),
        ],
      );

      const result = await service.searchGlobal('sin', 5, ACTOR);

      expect(JSON.stringify(result)).not.toMatch(/example\.com|300/);
      expect(result.groups[0]?.items[0]).toMatchObject({
        title: 'Ana',
        matchedBy: null,
        highlights: [],
      });
    });

    it('marca «Mejor coincidencia» con el correo completo de un solo registro, sin el valor', async () => {
      respond([], [userHit({}), userHit({ id: 'user-10', email: 'otra@example.com' })]);

      const result = await service.searchGlobal('  Sin.Nombre@Example.com ', 5, ACTOR);

      expect(result.exactMatch).toEqual({ type: 'users', id: 'user-9' });
    });

    it('marca «Mejor coincidencia» con el slug completo de una empresa', async () => {
      respond(
        [
          {
            document: {
              id: 'tenant-1',
              type: 'tenant',
              name: 'Empresa Demo',
              slug: 'empresa-demo',
              status: 'ACTIVE',
              route: '/tenants/tenant-1/settings',
              updatedAt: Date.now(),
            },
            highlights: [{ field: 'slug', snippet: '<mark>empresa-demo</mark>' }],
          },
        ],
        [],
      );

      const result = await service.searchGlobal('empresa-demo', 5, ACTOR);

      expect(result.exactMatch).toEqual({ type: 'tenants', id: 'tenant-1' });
      expect(result.groups[0]?.items[0]?.matchedBy).toBe('slug');
    });

    it('no marca «Mejor coincidencia» con coincidencia parcial ni con dos registros iguales', async () => {
      respond([], [userHit({})]);
      expect((await service.searchGlobal('sin.nombre', 5, ACTOR)).exactMatch).toBeNull();

      respond([], [userHit({}), userHit({ id: 'user-10', tenantSlug: 'otra' })]);
      expect(
        (await service.searchGlobal('sin.nombre@example.com', 5, ACTOR)).exactMatch,
      ).toBeNull();
    });
  });

  describe('límite de uso y auditoría de la consulta (riesgo 259)', () => {
    const emptyResults = () => {
      for (let i = 0; i < 3; i++) {
        typesenseClient.searchDocuments.mockResolvedValueOnce({
          found: 0,
          search_time_ms: 1,
          hits: [],
        });
      }
    };

    it('consume la cubeta de la consola por actor y marca toda consulta con @ como personal', async () => {
      for (const q of ['ana@example.com', 'ana@example.com zz', 'ana@', 'empresa demo']) {
        emptyResults();
        await service.searchGlobal(q, 5, ACTOR);
      }

      expect(rateLimiter.consume.mock.calls).toEqual([
        [{ kind: 'platform' }, ACTOR, true],
        [{ kind: 'platform' }, ACTOR, true],
        [{ kind: 'platform' }, ACTOR, true],
        [{ kind: 'platform' }, ACTOR, false],
      ]);
    });

    it('con el límite superado responde 429 sin buscar ni auditar', async () => {
      rateLimiter.consume.mockResolvedValue({
        allowed: false,
        window: 'hour',
        retryAfterSeconds: 120,
      });

      const error = await service.searchGlobal('ana@example.com', 5, ACTOR).catch((e) => e);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(429);
      expect((error as HttpException).getResponse()).toEqual({
        code: 'GLOBAL_SEARCH_RATE_LIMITED',
        message: 'Hiciste muchas búsquedas por correo en la última hora.',
        window: 'hour',
        retryAfterSeconds: 120,
      });
      expect(JSON.stringify((error as HttpException).getResponse())).not.toContain('example.com');
      expect(typesenseClient.searchDocuments).not.toHaveBeenCalled();
      expect(platformAuditService.logWithin).not.toHaveBeenCalled();
    });

    it('deja una entrada LIST_ACCESS por consulta, sin el texto buscado', async () => {
      emptyResults();

      await service.searchGlobal('ana@example.com', 5, ACTOR);

      expect(platformAuditService.logWithin).toHaveBeenCalledTimes(1);
      const [entry, usedManager] = platformAuditService.logWithin.mock.calls[0] ?? [];
      expect(usedManager).toBe(manager);
      expect(entry).toEqual({
        action: AuditAction.LIST_ACCESS,
        entityType: 'PlatformGlobalSearch',
        entityId: 'N/A',
        userId: ACTOR,
        newValue: { identifierKind: 'email', exactMatch: false, groups: [], tookMs: 3 },
      });
      expect(JSON.stringify(entry)).not.toContain('ana');
    });

    it('si la auditoría no se escribe, la consulta falla con 503', async () => {
      emptyResults();
      platformAuditService.logWithin.mockRejectedValue(new Error('sin base'));

      await expect(service.searchGlobal('empresa', 5, ACTOR)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });

    it('si el reintento tras crear las colecciones falla, responde 503 y no 500', async () => {
      typesenseClient.searchDocuments
        .mockRejectedValueOnce(new TypesenseHttpError(404, 'Collection not found'))
        .mockRejectedValueOnce(new TypesenseHttpError(404, 'Collection not found'));
      searchIndexerService.rebuildAll.mockResolvedValue({ collections: [], counts: {} });

      await expect(service.searchGlobal('empresa', 5, ACTOR)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(platformAuditService.logWithin).not.toHaveBeenCalled();
    });
  });
});
