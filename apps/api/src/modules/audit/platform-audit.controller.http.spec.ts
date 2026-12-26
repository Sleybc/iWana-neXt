/**
 * HTTP del resumen de la auditoría de plataforma: entra quien lee el listado y nadie con token de
 * empresa. Guards de roles y de superficie reales; solo se simula la verificación del token.
 */
import { INestApplication, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PlatformRole, UserRole } from '@iwana/shared';
import { createGlobalValidationPipe } from '../../common/pipes/global-validation.pipe';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PlatformAuditController } from './platform-audit.controller';
import { PlatformAuditService } from './platform-audit.service';

jest.mock('../auth/guards/jwt-auth.guard', () => ({
  JwtAuthGuard: class JwtAuthGuard {
    canActivate(context: {
      switchToHttp: () => {
        getRequest: () => { headers: Record<string, string | undefined>; user?: unknown };
      };
    }): boolean {
      const req = context.switchToHttp().getRequest();
      // Token sintético «tipo:rol».
      const [type, role] = (req.headers.authorization?.replace('Bearer ', '') ?? '').split(':');
      if (!role) throw new UnauthorizedException();
      req.user = { type, role };
      return true;
    }
  },
}));

describe('PlatformAuditController HTTP — resumen', () => {
  let app: INestApplication;
  const service = { query: jest.fn(), summary: jest.fn(), exportCsv: jest.fn() };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PlatformAuditController],
      providers: [{ provide: PlatformAuditService, useValue: service }, JwtAuthGuard],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    service.query.mockResolvedValue({ data: [], nextCursor: null, total: 0 });
    service.summary.mockResolvedValue({ total: 0 });
  });

  const get = (path: string, token?: string) => {
    const call = request(app.getHttpServer()).get(`/api/v1/platform-audit-logs${path}`);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };

  it.each([PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT])(
    '200 para %s, en el resumen y en el listado',
    async (role) => {
      await get('/summary?window=7d', `platform:${role}`).expect(200);
      await get('', `platform:${role}`).expect(200);

      expect(service.summary).toHaveBeenCalledWith(expect.objectContaining({ window: '7d' }));
    },
  );

  it.each([UserRole.ADMIN, UserRole.AUDITOR])('403 con token de empresa (%s)', async (role) => {
    await get('/summary', `tenant:${role}`).expect(403);
    await get('', `tenant:${role}`).expect(403);

    expect(service.summary).not.toHaveBeenCalled();
    expect(service.query).not.toHaveBeenCalled();
  });

  it('401 sin token', async () => {
    await get('/summary').expect(401);
  });
});
