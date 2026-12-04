import { RefreshToken } from '@iwana/db';
import { IsNull } from 'typeorm';
import {
  isIssuedBeforeRevocation,
  markUserSessionsRevoked,
  revokeUserSessionsWithin,
  sessionRevokedAfterKey,
} from './session-revocation';

const redis = () => ({ set: jest.fn().mockResolvedValue('OK') });

describe('session-revocation (SEC7A1-01)', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2026-12-04T10:00:00Z')));
  afterEach(() => jest.useRealTimers());

  it('la clave lleva solo identificadores internos, o "platform" sin empresa', () => {
    expect(sessionRevokedAfterKey('t-1', 'u-1')).toBe('session:revoked-after:t-1:u-1');
    expect(sessionRevokedAfterKey(null, 'u-1')).toBe('session:revoked-after:platform:u-1');
  });

  it('escribe la marca en segundos epoch con TTL = vida del access token', async () => {
    const r = redis();
    await markUserSessionsRevoked(r as never, 't-1', 'u-1', 900);
    expect(r.set).toHaveBeenCalledWith(
      'session:revoked-after:t-1:u-1',
      String(Date.parse('2026-12-04T10:00:00Z')),
      'EX',
      900,
    );
  });

  it('revoca refresh tokens vigentes y escribe la marca con el mismo manager', async () => {
    const r = redis();
    const manager = { update: jest.fn().mockResolvedValue({ affected: 1 }) };
    await revokeUserSessionsWithin(manager as never, r as never, {
      tenantId: 't-1',
      userId: 'u-1',
      reason: 'PASSWORD_CHANGE',
      accessTokenTtlSeconds: 600,
    });
    expect(manager.update).toHaveBeenCalledWith(
      RefreshToken,
      { userId: 'u-1', revokedAt: IsNull() },
      { revokedAt: expect.any(Date), revokeReason: 'PASSWORD_CHANGE' },
    );
    expect(r.set).toHaveBeenCalledWith(
      'session:revoked-after:t-1:u-1',
      expect.any(String),
      'EX',
      600,
    );
  });

  it('si Redis falla propaga el error para que la transacción del llamador se deshaga', async () => {
    const r = { set: jest.fn().mockRejectedValue(new Error('caído')) };
    const manager = { update: jest.fn().mockResolvedValue({ affected: 0 }) };
    await expect(
      revokeUserSessionsWithin(manager as never, r as never, {
        tenantId: 't-1',
        userId: 'u-1',
        reason: 'ADMIN',
        accessTokenTtlSeconds: 900,
      }),
    ).rejects.toThrow('caído');
  });

  it('compara iatMs con la marca en ms: antes cae (aunque sea el mismo segundo), igual o después pasa', () => {
    expect(isIssuedBeforeRevocation('100500', { iatMs: 100499 })).toBe(true);
    expect(isIssuedBeforeRevocation('100500', { iatMs: 100500 })).toBe(false);
    expect(isIssuedBeforeRevocation('100500', { iatMs: 100501 })).toBe(false);
    expect(isIssuedBeforeRevocation(null, { iatMs: 1 })).toBe(false);
  });

  it('sin iatMs (token anterior al claim) cae con iat <= floor(marca / 1000)', () => {
    expect(isIssuedBeforeRevocation('100500', { iat: 99 })).toBe(true);
    expect(isIssuedBeforeRevocation('100500', { iat: 100 })).toBe(true);
    expect(isIssuedBeforeRevocation('100500', { iat: 101 })).toBe(false);
    expect(isIssuedBeforeRevocation('100500', {})).toBe(true);
  });

  it('una marca ilegible cierra', () => {
    expect(isIssuedBeforeRevocation('x', { iatMs: 500 })).toBe(true);
  });

  it('renovación concurrente con suspensión: el token emitido antes de la marca cae, aun en el mismo ms de segundo', () => {
    // Orden forzado: la renovación firma en T; la suspensión escribe la marca en T + 1 ms.
    const signedAt = Date.parse('2026-12-04T10:00:00.250Z');
    const refreshed = { iatMs: signedAt };

    expect(isIssuedBeforeRevocation(String(signedAt + 1), refreshed)).toBe(true);
    // Orden inverso: la marca precede a la firma, el token nuevo (reingreso) vive.
    expect(isIssuedBeforeRevocation(String(signedAt - 1), refreshed)).toBe(false);
    // Mismo milisegundo: el ingreso inmediato tras el cambio de contraseña no se invalida.
    expect(isIssuedBeforeRevocation(String(signedAt), refreshed)).toBe(false);
  });
});
