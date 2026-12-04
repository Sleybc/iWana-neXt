/**
 * HTTP de `POST /tenants/:id/admin-recovery` y de su alias deprecado (ADR-120 D-7.4, SR7-05/07).
 * Guards reales de audiencia; la autenticación se simula con tokens de prueba.
 */
jest.mock('../../auth/auth.service', () => ({ AuthService: class AuthService {} }));
jest.mock('../../auth/guards/jwt-auth.guard', () => ({
  JwtAuthGuard: class JwtAuthGuard {
    canActivate(context: {
      switchToHttp: () => { getRequest: () => { headers: Record<string, string>; user?: unknown } };
    }): boolean {
      const req = context.switchToHttp().getRequest();
      const token = req.headers.authorization;
      if (token === 'Bearer tenant-admin-token') {
        req.user = { sub: 'tenant-admin', role: 'ADMIN', type: 'tenant', tenantId: TENANT_ID };
        return true;
      }
      if (token === 'Bearer platform-admin-token') {
        req.user = { sub: 'platform-admin', role: 'SYSTEM_ADMIN', type: 'platform' };
        return true;
      }
      if (token === 'Bearer platform-support-token') {
        req.user = { sub: 'platform-support', role: 'IWANA_SUPPORT', type: 'platform' };
        return true;
      }
      throw new UnauthorizedException();
    }
  },
}));
jest.mock('../../auth/guards/roles.guard', () => ({
  RolesGuard: class RolesGuard {
    canActivate(context: {
      switchToHttp: () => { getRequest: () => { user?: { role: string } } };
      getHandler: () => object;
    }): boolean {
      const roles: string[] = Reflect.getMetadata('roles', context.getHandler()) ?? [];
      const role = context.switchToHttp().getRequest().user?.role ?? '';
      if (roles.length > 0 && !roles.includes(role)) throw new ForbiddenException();
      return true;
    }
  },
}));

import {
  ForbiddenException,
  INestApplication,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { TenantAdminRecoveryController } from './tenant-admin-recovery.controller';
import { TenantAdminRecoveryService } from './tenant-admin-recovery.service';

const TENANT_ID = '00000000-0000-4000-a000-0000000000a1';
const REASON = 'El administrador perdió el dispositivo de verificación y su correo.';
const RESULT = {
  outcome: 'REACTIVATED',
  adminEmail: 'principal@empresa-demo.test',
  temporaryPassword: 'IwN!a9-0123456789abcdef0123456789abcdef',
  expiresAt: '2026-12-04T12:00:00.000Z',
  message: 'ok',
};

describe('TenantAdminRecoveryController HTTP', () => {
  let app: INestApplication;
  const recovery = { recover: jest.fn() };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [TenantAdminRecoveryController],
      providers: [{ provide: TenantAdminRecoveryService, useValue: recovery }],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  beforeEach(() => recovery.recover.mockResolvedValue(RESULT));
  afterEach(() => jest.clearAllMocks());
  afterAll(async () => app.close());

  const post = (
    path: string,
    token: string | null,
    body: object = { reason: REASON, totpCode: '123456' },
  ) => {
    const req = request(app.getHttpServer()).post(`/api/v1/tenants/${TENANT_ID}/${path}`);
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req.set('Idempotency-Key', 'clave-1').send(body);
  };

  it('SYSTEM_ADMIN con motivo y TOTP → 200 con la credencial, sin caché; el tenant sale de :id', async () => {
    const res = await post('admin-recovery', 'platform-admin-token').expect(200);

    expect(res.body).toEqual({ data: RESULT });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(recovery.recover).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: TENANT_ID,
        actorId: 'platform-admin',
        idempotencyKey: 'clave-1',
        dto: { reason: REASON, totpCode: '123456' },
      }),
    );
  });

  it('un X-Tenant-Slug de otra empresa no cambia el tenant', async () => {
    await post('admin-recovery', 'platform-admin-token')
      .set('X-Tenant-Slug', 'otra-empresa')
      .expect(200);
    expect(recovery.recover).toHaveBeenCalledWith(expect.objectContaining({ tenantId: TENANT_ID }));
  });

  it.each(['admin-recovery', 'regenerate-admin-credentials'])(
    '%s: un token de tenant, incluso ADMIN → 403 sin ejecutar nada',
    async (path) => {
      await post(path, 'tenant-admin-token').expect(403);
      expect(recovery.recover).not.toHaveBeenCalled();
    },
  );

  it.each(['admin-recovery', 'regenerate-admin-credentials'])(
    '%s: IWANA_SUPPORT de plataforma → 403 y sin token → 401',
    async (path) => {
      await post(path, 'platform-support-token').expect(403);
      await post(path, null).expect(401);
      expect(recovery.recover).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['sin motivo', {}],
    ['motivo corto', { reason: 'corto', totpCode: '123456' }],
    ['motivo de más de 500 caracteres', { reason: 'x'.repeat(501), totpCode: '123456' }],
    ['correo inválido', { reason: REASON, totpCode: '123456', adminEmail: 'no-es-correo' }],
  ])('admin-recovery %s → 400', async (_name, body) => {
    await post('admin-recovery', 'platform-admin-token', body).expect(400);
    expect(recovery.recover).not.toHaveBeenCalled();
  });

  it('sin Idempotency-Key → 400', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/tenants/${TENANT_ID}/admin-recovery`)
      .set('Authorization', 'Bearer platform-admin-token')
      .send({ reason: REASON, totpCode: '123456' })
      .expect(400);
    expect(recovery.recover).not.toHaveBeenCalled();
  });

  it('SEC7-03: Idempotency-Key de más de 128 caracteres → 400; de 128 pasa', async () => {
    const withKey = (key: string) =>
      request(app.getHttpServer())
        .post(`/api/v1/tenants/${TENANT_ID}/admin-recovery`)
        .set('Authorization', 'Bearer platform-admin-token')
        .set('Idempotency-Key', key)
        .send({ reason: REASON, totpCode: '123456' });
    await withKey('k'.repeat(129)).expect(400);
    expect(recovery.recover).not.toHaveBeenCalled();
    await withKey('k'.repeat(128)).expect(200);
  });

  it('un :id que no es UUID → 400', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/tenants/no-uuid/admin-recovery')
      .set('Authorization', 'Bearer platform-admin-token')
      .set('Idempotency-Key', 'k')
      .send({ reason: REASON, totpCode: '123456' })
      .expect(400);
  });

  describe('alias regenerate-admin-credentials (SR7-07)', () => {
    it('sin cuerpo (el cliente anterior) → 400 y no regenera nada', async () => {
      await post('regenerate-admin-credentials', 'platform-admin-token', {}).expect(400);
      expect(recovery.recover).not.toHaveBeenCalled();
    });

    it('con el mismo cuerpo (motivo y TOTP) delega en la recuperación y se marca deprecado', async () => {
      const res = await post('regenerate-admin-credentials', 'platform-admin-token').expect(200);

      expect(res.body).toEqual({ data: RESULT });
      expect(res.headers['deprecation']).toBe('true');
      expect(recovery.recover).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: TENANT_ID,
          dto: { reason: REASON, totpCode: '123456' },
        }),
      );
    });
  });
  describe('acciones de contención (D-7.4bis)', () => {
    const TARGET = '00000000-0000-4000-a000-0000000000c1';

    it.each([
      ['SUSPEND', { action: 'SUSPEND', targetUserId: TARGET }],
      ['DEMOTE', { action: 'DEMOTE', targetUserId: TARGET, targetCategory: 'NOC' }],
    ])(
      '%s: SYSTEM_ADMIN con motivo y TOTP → 200 y el servicio recibe la acción',
      async (_n, extra) => {
        await post('admin-recovery', 'platform-admin-token', {
          reason: REASON,
          totpCode: '123456',
          ...extra,
        }).expect(200);
        expect(recovery.recover).toHaveBeenCalledWith(
          expect.objectContaining({ tenantId: TENANT_ID, dto: expect.objectContaining(extra) }),
        );
      },
    );

    it.each(['tenant-admin-token', 'platform-support-token'])(
      'la audiencia es la misma: %s → 403',
      async (token) => {
        await post('admin-recovery', token, {
          reason: REASON,
          totpCode: '123456',
          action: 'SUSPEND',
          targetUserId: TARGET,
        }).expect(403);
        expect(recovery.recover).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['acción desconocida', { action: 'DELETE', targetUserId: TARGET }],
      ['SUSPEND sin objetivo', { action: 'SUSPEND' }],
      ['objetivo que no es UUID', { action: 'SUSPEND', targetUserId: 'no-uuid' }],
      ['DEMOTE sin categoría', { action: 'DEMOTE', targetUserId: TARGET }],
      [
        'DEMOTE con categoría inexistente',
        { action: 'DEMOTE', targetUserId: TARGET, targetCategory: 'ROOT' },
      ],
      ['SUSPEND sin motivo', { action: 'SUSPEND', targetUserId: TARGET, reason: 'corto' }],
    ])('%s → 400', async (_n, extra) => {
      await post('admin-recovery', 'platform-admin-token', {
        reason: REASON,
        totpCode: '123456',
        ...extra,
      }).expect(400);
      expect(recovery.recover).not.toHaveBeenCalled();
    });

    it('el alias deprecado no admite las acciones nuevas → 400; con RECOVER sí', async () => {
      await post('regenerate-admin-credentials', 'platform-admin-token', {
        reason: REASON,
        totpCode: '123456',
        action: 'SUSPEND',
        targetUserId: TARGET,
      }).expect(400);
      expect(recovery.recover).not.toHaveBeenCalled();
      await post('regenerate-admin-credentials', 'platform-admin-token', {
        reason: REASON,
        totpCode: '123456',
        action: 'RECOVER',
      }).expect(200);
    });
  });
});
