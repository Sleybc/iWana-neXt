import {
  ForbiddenException,
  INestApplication,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AccessPermissionKey, PlatformRole, UserRole } from '@iwana/shared';
import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { IS_PUBLIC_KEY } from '../auth/decorators/public.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { AuditController } from './audit.controller';
import { AuditQueryService } from './audit-query.service';

/**
 * HTTP: RBAC A-3 / D-SEC-01 — list incluye AUDITOR; export acotado sin AUDITOR.
 */
jest.mock('../auth/guards/jwt-auth.guard', () => ({
  JwtAuthGuard: class JwtAuthGuard {
    canActivate(context: {
      getHandler: () => unknown;
      getClass: () => unknown;
      switchToHttp: () => {
        getRequest: () => {
          headers: Record<string, string | undefined>;
          user?: JwtPayload;
        };
      };
    }): boolean {
      const handler = context.getHandler() as object;
      const classRef = context.getClass() as object;
      const isPublic =
        Reflect.getMetadata(IS_PUBLIC_KEY, handler) ?? Reflect.getMetadata(IS_PUBLIC_KEY, classRef);

      if (isPublic) {
        return true;
      }

      const request = context.switchToHttp().getRequest();
      const authHeader = request.headers.authorization;

      if (authHeader === 'Bearer auditor-token') {
        request.user = {
          sub: 'usr-auditor',
          email: 'hash-auditor',
          role: UserRole.AUDITOR,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-auditor',
          type: 'tenant',
        };
        return true;
      }

      if (authHeader === 'Bearer support-token') {
        request.user = {
          sub: 'usr-support',
          email: 'hash-support',
          role: UserRole.SUPPORT,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-support',
          type: 'tenant',
        };
        return true;
      }

      if (authHeader === 'Bearer sales-token') {
        request.user = {
          sub: 'usr-sales',
          email: 'hash-sales',
          role: UserRole.SALES,
          tenantId: 'tenant-test',
          schemaName: 'tenant_test',
          jti: 'jti-sales',
          type: 'tenant',
        };
        return true;
      }

      if (authHeader === 'Bearer system-admin-token') {
        request.user = {
          sub: 'usr-system-admin',
          email: 'hash-system-admin',
          role: PlatformRole.SYSTEM_ADMIN,
          tenantId: null,
          schemaName: null,
          jti: 'jti-system-admin',
          type: 'platform',
        };
        return true;
      }

      if (authHeader !== 'Bearer admin-token') {
        throw new UnauthorizedException('Token de acceso invalido o expirado.');
      }

      request.user = {
        sub: 'usr-admin',
        email: 'hash-admin',
        role: UserRole.ADMIN,
        tenantId: 'tenant-test',
        schemaName: 'tenant_test',
        jti: 'jti-admin',
        type: 'tenant',
      };
      return true;
    }
  },
}));

// ADR-120 ola 7: sin techo de roles, decide la clave con las de la plantilla de la categoría.
jest.mock('../access-control/guards/permissions.guard', () => ({
  PermissionsGuard: jest.requireActual('../access-control/tests/template-permissions-guard')
    .RequestTemplatePermissionsGuard,
}));

jest.mock('../auth/guards/roles.guard', () => ({
  RolesGuard: class RolesGuard {
    canActivate(context: {
      switchToHttp: () => { getRequest: () => { user?: JwtPayload } };
      getHandler: () => unknown;
      getClass: () => unknown;
    }): boolean {
      const request = context.switchToHttp().getRequest();
      const user = request.user;
      const requiredRoles: string[] =
        Reflect.getMetadata('roles', context.getHandler() as object) ??
        Reflect.getMetadata('roles', context.getClass() as object) ??
        [];

      if (requiredRoles.length === 0) {
        return true;
      }

      if (!user || !requiredRoles.includes(user.role)) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'No tienes autorización para esta operación.',
        });
      }

      return true;
    }
  },
}));

describe('AuditController HTTP (A-3 / D-SEC-01)', () => {
  let app: INestApplication;

  const listResponse = {
    data: [
      {
        id: 'audit-1',
        tenantId: 'tenant-test',
        userId: 'usr-1',
        actor: { id: 'usr-1', type: 'tenant', displayName: 'Actor sintético' },
        action: 'UPDATE',
        entityType: 'User',
        entityId: 'entity-1',
        oldValue: null,
        newValue: { status: 'ACTIVE' },
        ipAddress: null,
        userAgent: null,
        requestId: null,
        createdAt: '2026-08-11T00:00:00.000Z',
      },
    ],
    nextCursor: null,
    total: 1,
  };

  const auditQueryServiceMock = {
    query: jest.fn(),
    exportCsv: jest.fn(),
    summary: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [AuditController],
      providers: [
        { provide: AuditQueryService, useValue: auditQueryServiceMock },
        JwtAuthGuard,
        RolesGuard,
        PermissionsGuard,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    auditQueryServiceMock.query.mockResolvedValue(listResponse);
    auditQueryServiceMock.exportCsv.mockResolvedValue({
      csv: 'createdAt,action\n',
      truncated: false,
      rowCount: 0,
    });
  });

  it('GET /audit-logs retorna 200 para AUDITOR', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/audit-logs')
      .set('Authorization', 'Bearer auditor-token')
      .expect(200);

    expect(response.body.total).toBe(1);
    expect(auditQueryServiceMock.query).toHaveBeenCalledTimes(1);
  });

  it('GET /audit-logs retorna 200 para ADMIN', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/audit-logs')
      .set('Authorization', 'Bearer admin-token')
      .expect(200);

    expect(auditQueryServiceMock.query).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['true', true],
    ['false', false],
  ])(
    'GET /audit-logs?excludeAccessEvents=%s llega al servicio como %s (riesgo 100)',
    async (raw, expected) => {
      await request(app.getHttpServer())
        .get(`/api/v1/audit-logs?limit=8&excludeAccessEvents=${raw}`)
        .set('Authorization', 'Bearer admin-token')
        .expect(200);

      expect(auditQueryServiceMock.query).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 8, excludeAccessEvents: expected }),
        expect.arrayContaining([AccessPermissionKey.AUDIT_LOGS_READ]),
      );
    },
  );

  it('GET /audit-logs retorna 200 para SYSTEM_ADMIN: la plataforma entra por audiencia, no por clave', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/audit-logs')
      .set('Authorization', 'Bearer system-admin-token')
      .expect(200);

    expect(auditQueryServiceMock.query).toHaveBeenCalledTimes(1);
  });

  it('GET /audit-logs retorna 403 para rol no autorizado (SUPPORT)', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/audit-logs')
      .set('Authorization', 'Bearer support-token')
      .expect(403);

    expect(auditQueryServiceMock.query).not.toHaveBeenCalled();
  });

  it('GET /audit-logs retorna 403 para SALES', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/audit-logs')
      .set('Authorization', 'Bearer sales-token')
      .expect(403);

    expect(auditQueryServiceMock.query).not.toHaveBeenCalled();
  });

  it.each([
    ['auditor-token', 200, 1],
    ['system-admin-token', 200, 1],
    ['support-token', 403, 0],
    ['sales-token', 403, 0],
  ])(
    'GET /audit-logs/summary con %s responde %i, como el listado',
    async (token, status, calls) => {
      auditQueryServiceMock.summary.mockResolvedValue({ total: 0 });

      await request(app.getHttpServer())
        .get('/api/v1/audit-logs/summary?window=7d')
        .set('Authorization', `Bearer ${token}`)
        .expect(status);

      expect(auditQueryServiceMock.summary).toHaveBeenCalledTimes(calls);
    },
  );

  it('GET /audit-logs y /export reciben group y part; /summary los rechaza', async () => {
    const query = 'group=critical&part=deletions';
    for (const path of ['audit-logs', 'audit-logs/export']) {
      await request(app.getHttpServer())
        .get(`/api/v1/${path}?${query}`)
        .set('Authorization', 'Bearer admin-token')
        .expect(200);
    }
    await request(app.getHttpServer())
      .get(`/api/v1/audit-logs/summary?${query}`)
      .set('Authorization', 'Bearer admin-token')
      .expect(400);

    const filter = expect.objectContaining({ group: 'critical', part: 'deletions' });
    expect(auditQueryServiceMock.query).toHaveBeenCalledWith(
      filter,
      expect.arrayContaining([AccessPermissionKey.AUDIT_LOGS_READ]),
    );
    expect(auditQueryServiceMock.exportCsv).toHaveBeenCalledWith(filter, {
      id: 'usr-admin',
      type: 'tenant',
      ipAddress: expect.stringContaining('127.0.0.1'),
      userAgent: null,
    });
    expect(auditQueryServiceMock.summary).not.toHaveBeenCalled();
  });

  it('GET /audit-logs/export retorna 403 para AUDITOR (export acotado)', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/audit-logs/export')
      .set('Authorization', 'Bearer auditor-token')
      .expect(403);

    expect(auditQueryServiceMock.exportCsv).not.toHaveBeenCalled();
  });

  it('GET /audit-logs/export retorna 200 para ADMIN', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/audit-logs/export')
      .set('Authorization', 'Bearer admin-token')
      .expect(200);

    expect(auditQueryServiceMock.exportCsv).toHaveBeenCalledTimes(1);
  });

  it('GET /audit-logs/export entrega el archivo sin caché y sin marca de incompleto', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/audit-logs/export')
      .set('Authorization', 'Bearer admin-token')
      .expect(200);

    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(response.headers['content-disposition']).toMatch(
      /^attachment; filename="historial-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    expect(response.headers['x-export-truncated']).toBeUndefined();
  });

  it('GET /audit-logs/export marca el archivo incompleto en la cabecera', async () => {
    auditQueryServiceMock.exportCsv.mockResolvedValueOnce({
      csv: '',
      truncated: true,
      rowCount: 5000,
    });

    const response = await request(app.getHttpServer())
      .get('/api/v1/audit-logs/export')
      .set('Authorization', 'Bearer admin-token')
      .expect(200);

    expect(response.headers['x-export-truncated']).toBe('true');
  });

  it('GET /audit-logs/export admite como máximo 10 descargas por minuto', () => {
    const handler = Object.getOwnPropertyDescriptor(AuditController.prototype, 'export')!
      .value as object;

    expect(Reflect.getMetadata('THROTTLER:LIMITglobal', handler)).toBe(10);
    expect(Reflect.getMetadata('THROTTLER:TTLglobal', handler)).toBe(60000);
  });

  it('GET /audit-logs/export pasa al servicio que la descarga es de plataforma', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/audit-logs/export')
      .set('Authorization', 'Bearer system-admin-token')
      .set('User-Agent', 'Navegador sintético')
      .expect(200);

    expect(auditQueryServiceMock.exportCsv).toHaveBeenCalledWith(expect.anything(), {
      id: 'usr-system-admin',
      type: 'platform',
      ipAddress: expect.any(String),
      userAgent: 'Navegador sintético',
    });
  });
});
