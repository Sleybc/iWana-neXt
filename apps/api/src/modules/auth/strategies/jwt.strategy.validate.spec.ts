import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import Redis from 'ioredis';
import {
  JWT_AUDIENCE_PLATFORM,
  JWT_AUDIENCE_TENANT,
  JWT_ISSUER_PLATFORM,
  JWT_ISSUER_TENANT,
} from '../auth.constants';
import { JwtPayload } from '../interfaces/jwt-payload.interface';
import { JwtStrategy } from './jwt.strategy';

/**
 * H-01, defensa en profundidad: los tokens de plataforma y de tenant se firman
 * con la misma clave RSA. La unica frontera criptografica entre ambos son los
 * claims `iss` / `aud`, y `validate()` exige que casen con el claim `type`.
 *
 * Sin esta comprobacion, un token de tenant reetiquetado seguiria verificando.
 */

/** Clave publica ficticia: passport-jwt solo exige que `secretOrKey` exista. */
const FAKE_PUBLIC_KEY = '-----BEGIN PUBLIC KEY-----\\nclave-de-test\\n-----END PUBLIC KEY-----';

function buildStrategy(redisGet: jest.Mock = jest.fn().mockResolvedValue(null)): JwtStrategy {
  const configService = {
    getOrThrow: jest.fn().mockReturnValue(FAKE_PUBLIC_KEY),
  } as unknown as ConfigService;
  const redis = { get: redisGet } as unknown as Redis;

  return new JwtStrategy(configService, redis);
}

function buildPayload(overrides: Partial<JwtPayload> = {}): JwtPayload {
  return {
    sub: 'usuario-uuid',
    email: 'hash-sha256',
    role: 'ADMIN',
    tenantId: 'tenant-uuid',
    schemaName: 'tenant_demo',
    jti: 'jti-strategy',
    type: 'tenant',
    iss: JWT_ISSUER_TENANT,
    aud: JWT_AUDIENCE_TENANT,
    ...overrides,
  };
}

describe('JwtStrategy.validate() — coherencia entre (iss, aud) y el tipo de token', () => {
  it('acepta un token de tenant coherente', async () => {
    await expect(buildStrategy().validate(buildPayload())).resolves.toMatchObject({
      type: 'tenant',
    });
  });

  it('responde 503 si no puede consultar la lista negra', async () => {
    const strategy = buildStrategy(jest.fn().mockRejectedValue(new Error('caído')));
    await expect(strategy.validate(buildPayload())).rejects.toMatchObject({ status: 503 });
  });

  it('acepta un token de plataforma coherente', async () => {
    const payload = buildPayload({
      type: 'platform',
      role: 'SYSTEM_ADMIN',
      tenantId: null,
      schemaName: null,
      iss: JWT_ISSUER_PLATFORM,
      aud: JWT_AUDIENCE_PLATFORM,
    });

    await expect(buildStrategy().validate(payload)).resolves.toMatchObject({ type: 'platform' });
  });

  it('rechaza un token de tenant que se declara de plataforma', async () => {
    const payload = buildPayload({
      type: 'platform',
      role: 'SYSTEM_ADMIN',
      iss: JWT_ISSUER_TENANT,
      aud: JWT_AUDIENCE_TENANT,
    });

    await expect(buildStrategy().validate(payload)).rejects.toThrow(UnauthorizedException);
  });

  it('rechaza un token con audiencia de tenant y emisor de plataforma', async () => {
    const payload = buildPayload({ iss: JWT_ISSUER_PLATFORM, aud: JWT_AUDIENCE_TENANT });

    await expect(buildStrategy().validate(payload)).rejects.toThrow(UnauthorizedException);
  });

  it('rechaza un token sin claims de emisor ni audiencia (emitido antes del cambio)', async () => {
    const payload = buildPayload();
    delete payload.iss;
    delete payload.aud;

    await expect(buildStrategy().validate(payload)).rejects.toThrow(UnauthorizedException);
  });

  it('sigue rechazando un JTI revocado', async () => {
    const redisGet = jest.fn().mockResolvedValue('1');

    await expect(buildStrategy(redisGet).validate(buildPayload())).rejects.toThrow(
      UnauthorizedException,
    );
  });
});

describe('JwtStrategy.validate() — marca revoked-after (SEC7A1-01)', () => {
  const MARK_MS = 1_800_000_000_500;
  const MARK = MARK_MS;
  /** Redis con marca para el usuario y sin entrada en la lista negra por jti. */
  const withMark = (mark: string | null): jest.Mock =>
    jest.fn().mockImplementation(async (key: string) => (key.startsWith('session:') ? mark : null));

  it('un token con iatMs anterior a la marca se rechaza con 401, aunque sea el mismo segundo', async () => {
    const strategy = buildStrategy(withMark(String(MARK)));
    await expect(strategy.validate(buildPayload({ iatMs: MARK - 1 }))).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('un token con iatMs posterior a la marca pasa', async () => {
    const strategy = buildStrategy(withMark(String(MARK)));
    await expect(strategy.validate(buildPayload({ iatMs: MARK + 1 }))).resolves.toMatchObject({
      sub: 'usuario-uuid',
    });
  });

  it('un token emitido en el mismo milisegundo de la marca pasa (ingreso inmediato tras el cambio)', async () => {
    const strategy = buildStrategy(withMark(String(MARK)));
    await expect(strategy.validate(buildPayload({ iatMs: MARK }))).resolves.toBeDefined();
  });

  it('un token sin iatMs cae si su iat no supera el segundo de la marca', async () => {
    const strategy = buildStrategy(withMark(String(MARK)));
    const second = Math.floor(MARK / 1000);
    await expect(strategy.validate(buildPayload({ iat: second }))).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(strategy.validate(buildPayload({ iat: second + 1 }))).resolves.toBeDefined();
  });

  it('sin marca el token pasa', async () => {
    const strategy = buildStrategy(withMark(null));
    await expect(strategy.validate(buildPayload({ iatMs: 1 }))).resolves.toBeDefined();
  });

  it('con marca y un token sin iat se rechaza; una marca ilegible también', async () => {
    await expect(buildStrategy(withMark(String(MARK))).validate(buildPayload())).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(
      buildStrategy(withMark('no-es-numero')).validate(buildPayload({ iatMs: MARK + 1 })),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('consulta la marca del usuario de su empresa, con clave sin PII', async () => {
    const redisGet = withMark(null);
    await buildStrategy(redisGet).validate(buildPayload({ iatMs: 1 }));
    expect(redisGet).toHaveBeenCalledWith('session:revoked-after:tenant-uuid:usuario-uuid');
  });

  it('el token de plataforma consulta la marca bajo "platform"', async () => {
    const redisGet = withMark(null);
    await buildStrategy(redisGet).validate(
      buildPayload({
        type: 'platform',
        tenantId: null,
        schemaName: null,
        iss: JWT_ISSUER_PLATFORM,
        aud: JWT_AUDIENCE_PLATFORM,
        iatMs: 1,
      }),
    );
    expect(redisGet).toHaveBeenCalledWith('session:revoked-after:platform:usuario-uuid');
  });

  it('fail-closed: si Redis no responde al leer la marca, 503 (igual que con la lista negra)', async () => {
    const redisGet = jest
      .fn()
      .mockImplementation(async (key: string) =>
        key.startsWith('session:') ? Promise.reject(new Error('caído')) : null,
      );
    await expect(
      buildStrategy(redisGet).validate(buildPayload({ iatMs: 1 })),
    ).rejects.toMatchObject({
      status: 503,
    });
  });
});

describe('JwtStrategy — elección de la cookie con las dos sesiones abiertas', () => {
  const extract = (headers: Record<string, string>): string | null =>
    (
      JwtStrategy as unknown as { extractAccessToken: (req: unknown) => string | null }
    ).extractAccessToken({
      headers,
      cookies: { portalAccessToken: 'jwt-portal', webAccessToken: 'jwt-consola' },
    });

  it('toma la de la superficie que hace la petición', () => {
    expect(extract({ 'x-session-audience': 'platform' })).toBe('jwt-consola');
    expect(extract({ 'x-tenant-slug': 'empresa' })).toBe('jwt-portal');
  });
});
