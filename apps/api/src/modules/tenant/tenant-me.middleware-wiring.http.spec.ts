import {
  CanActivate,
  ExecutionContext,
  INestApplication,
  Injectable,
  MiddlewareConsumer,
  Module,
  NestModule,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { TenantContext } from '@iwana/db';
import { AccessPermissionKey, PlatformRole, TenantStatus, UserRole } from '@iwana/shared';
import { TenantContextMissingFilter } from '../../common/filters/tenant-context-missing.filter';
import { EffectivePermissionsService } from '../access-control/services/effective-permissions.service';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AbacGuard } from '../auth/guards/abac.guard';
import { DashboardSummaryService } from './dashboard-summary.service';
import { TenantMiddleware } from './tenant.middleware';
import { applyTenantMiddleware } from './tenant-middleware.routes';
import { TenantController } from './tenant.controller';
import { TenantProvisioningService } from './tenant-provisioning.service';
import { TenantService } from './tenant.service';
import { TenantUsageService } from './tenant-usage.service';

/**
 * Cableado real de producción: `applyTenantMiddleware` + guards reales (Audience, Roles,
 * Permissions) sobre `TenantController`. Solo se sustituyen la autenticación (JWT firmado con
 * el mismo `JwtService` que lee el middleware) y el cálculo de permisos, que sí exige
 * `TenantContext` como el servicio real. Regresión ADR-120 ola 7: `PATCH /tenants/me/profile`
 * respondía 400 «Debe indicar el tenant…» porque `/tenants/**` no pasaba por el middleware.
 */
const TENANT = {
  id: 'tenant-uuid-1',
  slug: 'isp-test',
  schemaName: 'tenant_isp_test',
  status: TenantStatus.ACTIVE,
};
const PLATFORM_TENANT_ID = '11111111-1111-4111-8111-111111111111';

@Injectable()
class BearerJwtGuard implements CanActivate {
  constructor(private readonly jwt: JwtService) {}
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{
      headers: Record<string, string | undefined>;
      user?: unknown;
    }>();
    const token = req.headers.authorization?.replace('Bearer ', '');
    try {
      req.user = this.jwt.verify(token ?? '');
    } catch {
      throw new UnauthorizedException('Token de acceso invalido o expirado.');
    }
    return true;
  }
}

let grantedPermissions: AccessPermissionKey[] = [];
const effectivePermissions = {
  getEffectivePermissionsForUser: jest.fn(async () => {
    TenantContext.getOrThrow(); // como el servicio real
    return grantedPermissions;
  }),
};
const tenantService = {
  findById: jest.fn(),
  findBySlug: jest.fn(),
  updateTenantSelfProfile: jest.fn(),
  findOne: jest.fn(),
  getTenantPublicBranding: jest.fn(),
};

@Module({
  controllers: [TenantController],
  providers: [
    TenantMiddleware,
    AudienceGuard,
    RolesGuard,
    AbacGuard,
    PermissionsGuard,
    BearerJwtGuard,
    { provide: APP_FILTER, useClass: TenantContextMissingFilter },
    { provide: EffectivePermissionsService, useValue: effectivePermissions },
    { provide: TenantService, useValue: tenantService },
    { provide: TenantProvisioningService, useValue: {} },
    { provide: DashboardSummaryService, useValue: {} },
    { provide: TenantUsageService, useValue: {} },
    { provide: JwtService, useValue: new JwtService({ secret: 'test-secret-wiring' }) },
  ],
})
class WiringTestModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    applyTenantMiddleware(consumer);
  }
}

describe('Cableado de TenantMiddleware en /tenants/me (ADR-120 ola 7)', () => {
  let app: INestApplication;
  const jwt = new JwtService({ secret: 'test-secret-wiring' });
  const tenantToken = jwt.sign({
    sub: 'user-admin-1',
    email: 'hash-admin',
    role: UserRole.ADMIN,
    tenantId: TENANT.id,
    schemaName: TENANT.schemaName,
    jti: 'jti-admin',
    type: 'tenant',
  });
  const platformToken = jwt.sign({
    sub: 'platform-1',
    email: 'hash-platform',
    role: PlatformRole.SYSTEM_ADMIN,
    tenantId: null,
    schemaName: null,
    jti: 'jti-platform',
    type: 'platform',
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [WiringTestModule] })
      .overrideGuard(JwtAuthGuard)
      .useClass(BearerJwtGuard)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    grantedPermissions = [AccessPermissionKey.TENANT_PROFILE_MANAGE];
    tenantService.findById.mockResolvedValue(TENANT);
    tenantService.updateTenantSelfProfile.mockResolvedValue({ id: TENANT.id });
  });

  afterAll(async () => {
    await app.close();
  });

  it('ADMIN de tenant con la clave edita su perfil: 200 con contexto del JWT, sin X-Tenant-Slug', async () => {
    await request(app.getHttpServer())
      .patch('/api/v1/tenants/me/profile')
      .set('Authorization', `Bearer ${tenantToken}`)
      .send({ legalName: 'Empresa de prueba', expected: { legalName: null } })
      .expect(200);

    expect(tenantService.findById).toHaveBeenCalledTimes(1);
    expect(tenantService.updateTenantSelfProfile).toHaveBeenCalledWith(
      TENANT.id,
      expect.objectContaining({ legalName: 'Empresa de prueba' }),
      'user-admin-1',
    );
    expect(tenantService.findBySlug).not.toHaveBeenCalled();
  });

  it('una cabecera X-Tenant-Slug ajena no sustituye al tenant del token', async () => {
    await request(app.getHttpServer())
      .patch('/api/v1/tenants/me/profile')
      .set('Authorization', `Bearer ${tenantToken}`)
      .set('X-Tenant-Slug', 'otra-empresa')
      .send({ legalName: 'Empresa de prueba', expected: { legalName: null } })
      .expect(200);

    expect(tenantService.findBySlug).not.toHaveBeenCalled();
  });

  it('sin la clave de permiso responde 403', async () => {
    grantedPermissions = [AccessPermissionKey.TENANT_READ];

    await request(app.getHttpServer())
      .patch('/api/v1/tenants/me/profile')
      .set('Authorization', `Bearer ${tenantToken}`)
      .send({ legalName: 'Empresa de prueba', expected: { legalName: null } })
      .expect(403);

    expect(tenantService.updateTenantSelfProfile).not.toHaveBeenCalled();
  });

  it('un token de plataforma sigue rechazado en /tenants/me/profile (con y sin slug)', async () => {
    await request(app.getHttpServer())
      .patch('/api/v1/tenants/me/profile')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ legalName: 'x' })
      .expect(403);

    tenantService.findBySlug.mockResolvedValue(TENANT);
    await request(app.getHttpServer())
      .patch('/api/v1/tenants/me/profile')
      .set('Authorization', `Bearer ${platformToken}`)
      .set('X-Tenant-Slug', TENANT.slug)
      .send({ legalName: 'x' })
      .expect(403);

    expect(tenantService.updateTenantSelfProfile).not.toHaveBeenCalled();
  });

  it('sin token en /tenants/me/profile responde 401', async () => {
    await request(app.getHttpServer()).patch('/api/v1/tenants/me/profile').send({}).expect(401);
  });

  it('un token de tenant sigue rechazado en rutas de plataforma /tenants/:id', async () => {
    await request(app.getHttpServer())
      .patch(`/api/v1/tenants/${PLATFORM_TENANT_ID}`)
      .set('Authorization', `Bearer ${tenantToken}`)
      .send({})
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/tenants')
      .set('Authorization', `Bearer ${tenantToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/tenants/${PLATFORM_TENANT_ID}/settings`)
      .set('Authorization', `Bearer ${tenantToken}`)
      .expect(403);

    expect(tenantService.findById).not.toHaveBeenCalled();
  });

  it('las rutas de plataforma siguen sin contexto de tenant', async () => {
    tenantService.findOne.mockResolvedValue({ id: PLATFORM_TENANT_ID });
    await request(app.getHttpServer())
      .get(`/api/v1/tenants/${PLATFORM_TENANT_ID}`)
      .set('Authorization', `Bearer ${platformToken}`)
      .set('X-Tenant-Slug', TENANT.slug)
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/v1/tenants/${PLATFORM_TENANT_ID}`)
      .set('Authorization', `Bearer ${tenantToken}`)
      .expect(403);

    expect(tenantService.findById).not.toHaveBeenCalled();
    expect(tenantService.findBySlug).not.toHaveBeenCalled();
  });

  it('GET /tenants/public-branding con token de tenant no hace ninguna búsqueda de contexto', async () => {
    tenantService.getTenantPublicBranding.mockResolvedValue({ slug: TENANT.slug });

    await request(app.getHttpServer())
      .get('/api/v1/tenants/public-branding?slug=isp-test')
      .set('Authorization', `Bearer ${tenantToken}`)
      .expect(200);

    expect(tenantService.findById).not.toHaveBeenCalled();
    expect(tenantService.findBySlug).not.toHaveBeenCalled();
  });

  it('GET /tenants/meXYZ no abre contexto (el prefijo es de ruta, no de cadena)', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/tenants/meXYZ')
      .set('Authorization', `Bearer ${tenantToken}`)
      .expect(403);

    expect(tenantService.findById).not.toHaveBeenCalled();
    expect(tenantService.findBySlug).not.toHaveBeenCalled();
  });

  it('un tenant SUSPENDED recibe 403 en /tenants/me', async () => {
    tenantService.findById.mockResolvedValue({ ...TENANT, status: TenantStatus.SUSPENDED });

    await request(app.getHttpServer())
      .get('/api/v1/tenants/me')
      .set('Authorization', `Bearer ${tenantToken}`)
      .expect(403);
  });
});
