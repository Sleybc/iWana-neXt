import {
  HttpException,
  HttpStatus,
  type CanActivate,
  type ExecutionContext,
  type INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
import {
  AccessPermissionKey,
  PlatformRole,
  PortalSearchRateLimitedSchema,
  PortalSearchResponseSchema,
  UserRole,
} from '@iwana/shared';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { EffectivePermissionsService } from '../../access-control/services/effective-permissions.service';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { PortalSearchController } from './portal-search.controller';
import { PortalSearchService } from './portal-search.service';

const tokens: Record<string, JwtPayload> = {
  // HR: su plantilla no trae portal.search.use (ADR-120 ola 8, D-8).
  'Bearer tenant-hr': {
    sub: 'hr-sub',
    email: 'hash',
    role: UserRole.HR,
    tenantId: 'tenant-1',
    schemaName: 'tenant_one',
    jti: 'jti-hr',
    type: 'tenant',
  },
  'Bearer tenant-support': {
    sub: 'support-sub',
    email: 'hash',
    role: UserRole.SUPPORT,
    tenantId: 'tenant-1',
    schemaName: 'tenant_one',
    jti: 'jti-1',
    type: 'tenant',
  },
  'Bearer platform-admin': {
    sub: 'platform-sub',
    email: 'hash',
    role: PlatformRole.SYSTEM_ADMIN,
    tenantId: null,
    schemaName: null,
    jti: 'jti-2',
    type: 'platform',
  },
};

/** Doble del JwtAuthGuard: el AudienceGuard real decide la frontera tenant/plataforma. */
class FakeJwtAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context
      .switchToHttp()
      .getRequest<{ headers: Record<string, string>; user?: JwtPayload }>();
    const user = tokens[req.headers['authorization'] ?? ''];
    if (!user) throw new HttpException('No autenticado', HttpStatus.UNAUTHORIZED);
    req.user = user;
    return true;
  }
}

describe('POST /portal/search (HTTP)', () => {
  let app: INestApplication;
  const portalSearchService = { search: jest.fn() };
  const effectivePermissions = { getEffectivePermissionsForUser: jest.fn() };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PortalSearchController],
      providers: [
        { provide: PortalSearchService, useValue: portalSearchService },
        { provide: EffectivePermissionsService, useValue: effectivePermissions },
        PermissionsGuard,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(FakeJwtAuthGuard)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    portalSearchService.search.mockReset();
    effectivePermissions.getEffectivePermissionsForUser.mockResolvedValue([
      AccessPermissionKey.PORTAL_SEARCH_USE,
    ]);
  });

  it('sin portal.search.use recibe 403 sea cual sea la categoría (ADR-120 ola 8, D-8)', async () => {
    effectivePermissions.getEffectivePermissionsForUser.mockResolvedValue([]);
    const response = await request(app.getHttpServer())
      .post('/portal/search')
      .set('Authorization', 'Bearer tenant-support')
      .send({ q: 'Titular' });

    expect(response.status).toBe(403);
    expect(portalSearchService.search).not.toHaveBeenCalled();
  });

  it('un token de plataforma recibe 403 y el servicio no se llama (D1, H3)', async () => {
    const response = await request(app.getHttpServer())
      .post('/portal/search')
      .set('Authorization', 'Bearer platform-admin')
      .send({ q: 'Titular' });

    expect(response.status).toBe(403);
    expect(portalSearchService.search).not.toHaveBeenCalled();
  });

  it('HR sin portal.search.use recibe 403 antes de llegar al servicio (D-8)', async () => {
    effectivePermissions.getEffectivePermissionsForUser.mockResolvedValue([
      AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
    ]);
    const response = await request(app.getHttpServer())
      .post('/portal/search')
      .set('Authorization', 'Bearer tenant-hr')
      .send({ q: 'Titular' });

    expect(response.status).toBe(403);
    expect(portalSearchService.search).not.toHaveBeenCalled();
  });

  it('HR con un rol de empresa con portal.search.use llega al servicio, que decide los grupos por permiso (D-8)', async () => {
    effectivePermissions.getEffectivePermissionsForUser.mockResolvedValue([
      AccessPermissionKey.PORTAL_SEARCH_USE,
      AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
    ]);
    portalSearchService.search.mockResolvedValue({
      q: 'Titular',
      queryKind: 'text',
      exactMatch: null,
      groups: [],
    });
    const response = await request(app.getHttpServer())
      .post('/portal/search')
      .set('Authorization', 'Bearer tenant-hr')
      .send({ q: 'Titular' });

    expect(response.status).toBe(200);
    expect(portalSearchService.search).toHaveBeenCalledWith(tokens['Bearer tenant-hr'], {
      q: 'Titular',
      limit: 5,
    });
  });

  it('responde 200 con el contrato v2 y el término solo en el cuerpo', async () => {
    const data = { q: 'Titular', queryKind: 'text', exactMatch: null, groups: [] };
    portalSearchService.search.mockResolvedValue(data);

    const response = await request(app.getHttpServer())
      .post('/portal/search')
      .set('Authorization', 'Bearer tenant-support')
      .send({ q: '  Titular ' });

    expect(response.status).toBe(200);
    expect(PortalSearchResponseSchema.parse(response.body)).toEqual({ data });
    expect(portalSearchService.search).toHaveBeenCalledWith(tokens['Bearer tenant-support'], {
      q: 'Titular',
      limit: 5,
    });
  });

  it('la respuesta no se guarda en ningún caché (Cache-Control: no-store)', async () => {
    portalSearchService.search.mockResolvedValue({
      q: 'Titular',
      queryKind: 'text',
      exactMatch: null,
      groups: [],
    });

    const response = await request(app.getHttpServer())
      .post('/portal/search')
      .set('Authorization', 'Bearer tenant-support')
      .send({ q: 'Titular' });

    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('acepta groups sin repetir y se los pasa al servicio', async () => {
    portalSearchService.search.mockResolvedValue({
      q: 'Titular',
      queryKind: 'text',
      exactMatch: null,
      groups: [],
    });
    const ok = await request(app.getHttpServer())
      .post('/portal/search')
      .set('Authorization', 'Bearer tenant-support')
      .send({ q: 'Titular', groups: ['ticket', 'invoice'] });
    expect(ok.status).toBe(200);
    expect(portalSearchService.search).toHaveBeenCalledWith(
      tokens['Bearer tenant-support'],
      expect.objectContaining({ groups: ['ticket', 'invoice'] }),
    );
  });

  it.each([
    { q: 'Titular', limit: 11 },
    { q: '' },
    { q: 'Titular', extra: true },
    { q: 'Titular', groups: ['ticket', 'ticket'] },
    { q: 'Titular', groups: [] },
    { q: 'Titular', groups: ['facturas'] },
  ])('rechaza un cuerpo fuera de contrato %j', async (body) => {
    const response = await request(app.getHttpServer())
      .post('/portal/search')
      .set('Authorization', 'Bearer tenant-support')
      .send(body);
    expect(response.status).toBe(400);
    expect(portalSearchService.search).not.toHaveBeenCalled();
  });

  it('límite superado → 429 con ventana y segundos, sin el término', async () => {
    portalSearchService.search.mockRejectedValue(
      new HttpException(
        {
          code: 'PORTAL_SEARCH_RATE_LIMITED',
          message: 'Hiciste muchas búsquedas en el último minuto.',
          window: 'minute',
          retryAfterSeconds: 42,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      ),
    );

    const response = await request(app.getHttpServer())
      .post('/portal/search')
      .set('Authorization', 'Bearer tenant-support')
      .send({ q: '10.000.001' });

    expect(response.status).toBe(429);
    expect(PortalSearchRateLimitedSchema.parse(response.body)).toEqual(response.body);
    expect(JSON.stringify(response.body)).not.toContain('10.000.001');
  });

  it('documenta la ruta en OpenAPI con los campos del contrato Zod', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Búsqueda del portal').setVersion('1.0').build(),
    );
    const operation = document.paths['/portal/search']?.post;
    expect(operation?.responses).toEqual(
      expect.objectContaining({
        '200': expect.anything(),
        '401': expect.anything(),
        '403': expect.anything(),
        '429': expect.anything(),
      }),
    );
    // La deriva entre el espejo y el esquema Zod la cubre `portal-search.openapi.spec.ts`.
    expect(operation?.responses).toHaveProperty('400');
  });
});
