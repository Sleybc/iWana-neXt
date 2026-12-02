import {
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  INestApplication,
  Injectable,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PlatformRole, UserRole } from '@iwana/shared';
import { PlatformAudience, TenantAudience } from '../decorators/audience.decorator';
import { Public } from '../decorators/public.decorator';
import type { JwtPayload } from '../interfaces/jwt-payload.interface';
import { AudienceGuard } from './audience.guard';

const TENANT_USER: Partial<JwtPayload> = { sub: 'u', role: UserRole.ADMIN, type: 'tenant' };
const SYSTEM_ADMIN: Partial<JwtPayload> = {
  sub: 'p',
  role: PlatformRole.SYSTEM_ADMIN,
  type: 'platform',
};
const IWANA_SUPPORT: Partial<JwtPayload> = {
  sub: 's',
  role: PlatformRole.IWANA_SUPPORT,
  type: 'platform',
};
/** Token del tenant que dice traer un rol de plataforma: decide el tipo, no el rol (SR-4). */
const TENANT_WITH_PLATFORM_ROLE: Partial<JwtPayload> = {
  sub: 'x',
  role: PlatformRole.SYSTEM_ADMIN,
  type: 'tenant',
};

/** Sustituto de JwtAuthGuard: el usuario llega en la cabecera `x-test-user`. */
@Injectable()
class FakeJwtGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{
      headers: Record<string, string | undefined>;
      user?: unknown;
    }>();
    const raw = req.headers['x-test-user'];
    if (raw) req.user = JSON.parse(raw) as unknown;
    return true;
  }
}

@Controller('tenant-only')
@UseGuards(FakeJwtGuard, AudienceGuard)
@TenantAudience()
class TenantOnlyController {
  @Get()
  read() {
    return { ok: true };
  }

  @Get('shared')
  @TenantAudience(PlatformRole.SYSTEM_ADMIN)
  shared() {
    return { ok: true };
  }

  @Get('platform')
  @PlatformAudience(PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT)
  platform() {
    return { ok: true };
  }

  @Get('public')
  @Public()
  open() {
    return { ok: true };
  }
}

@Controller('undeclared')
@UseGuards(FakeJwtGuard, AudienceGuard)
class UndeclaredController {
  @Get()
  read() {
    return { ok: true };
  }
}

describe('AudienceGuard (ADR-120 D1, RF-ACC-31, SR-3)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [TenantOnlyController, UndeclaredController],
      providers: [FakeJwtGuard],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const get = (path: string, user?: Partial<JwtPayload>) => {
    const req = request(app.getHttpServer()).get(path);
    return user ? req.set('x-test-user', JSON.stringify(user)) : req;
  };

  it('token de plataforma en una ruta solo de tenant → 403', async () => {
    await get('/tenant-only', SYSTEM_ADMIN).expect(403);
    await get('/tenant-only', IWANA_SUPPORT).expect(403);
  });

  it('token del tenant en una ruta del tenant → pasa', async () => {
    await get('/tenant-only', TENANT_USER).expect(200);
  });

  it('ruta sin declaración de audiencia → 403 para cualquier token', async () => {
    await get('/undeclared', TENANT_USER).expect(403);
    await get('/undeclared', SYSTEM_ADMIN).expect(403);
  });

  it('el handler manda sobre la clase y admite solo los roles de plataforma declarados', async () => {
    await get('/tenant-only/shared', SYSTEM_ADMIN).expect(200);
    await get('/tenant-only/shared', IWANA_SUPPORT).expect(403);
    await get('/tenant-only/shared', TENANT_USER).expect(200);
  });

  it('una ruta solo de plataforma rechaza al tenant aunque su token diga un rol de plataforma', async () => {
    await get('/tenant-only/platform', SYSTEM_ADMIN).expect(200);
    await get('/tenant-only/platform', TENANT_USER).expect(403);
    await get('/tenant-only/platform', TENANT_WITH_PLATFORM_ROLE).expect(403);
  });

  it('sin usuario autenticado falla cerrado; una ruta @Public no la decide este guard', async () => {
    await get('/tenant-only').expect(403);
    await get('/tenant-only/public').expect(200);
  });

  it('responde con el error genérico de autorización', () => {
    const guard = new AudienceGuard(new Reflector());
    const context = {
      getHandler: () => UndeclaredController.prototype.read,
      getClass: () => UndeclaredController,
      switchToHttp: () => ({ getRequest: () => ({ user: TENANT_USER }) }),
    } as unknown as ExecutionContext;
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });
});
