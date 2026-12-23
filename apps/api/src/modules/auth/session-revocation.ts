import { RefreshToken } from '@iwana/db';
import Redis from 'ioredis';
import { EntityManager, IsNull } from 'typeorm';

/**
 * Marca `revoked-after` por usuario (SEC7A1-01): todo access token con `iat` anterior deja de
 * valer. Complementa la lista negra por `jti`, que no sirve cuando se ignoran los `jti` emitidos
 * (suspensión, cambio de categoría, restablecimiento hecho por otra persona).
 *
 * Clave sin PII: `session:revoked-after:<tenantId|platform>:<userId>` (UUID). Valor: milisegundos
 * epoch. TTL = vida máxima del access token: pasado ese plazo ningún token anterior sigue vivo.
 * El token lleva el claim firmado `iatMs` y la comparación es estricta (`iatMs < marca`): lo
 * emitido antes de la marca cae, aunque sea el mismo segundo, y un ingreso posterior al cambio
 * de contraseña (mismo milisegundo o después) no se invalida a sí mismo. Un token sin `iatMs`
 * (emitido antes de este claim) cae con `iat <= floor(marca / 1000)`.
 */
export function sessionRevokedAfterKey(tenantId: string | null, userId: string): string {
  return `session:revoked-after:${tenantId ?? 'platform'}:${userId}`;
}

/**
 * Escribe la marca. Si Redis falla propaga el error: el llamador la escribe dentro de su
 * transacción, así que el cambio se deshace en vez de dejar un token vivo sin aviso.
 */
export async function markUserSessionsRevoked(
  redis: Redis,
  tenantId: string | null,
  userId: string,
  accessTokenTtlSeconds: number,
): Promise<void> {
  await redis.set(
    sessionRevokedAfterKey(tenantId, userId),
    String(Date.now()),
    'EX',
    accessTokenTtlSeconds,
  );
}

/** `true` si la marca existe y el token se emitió antes. Sin marca el token pasa. */
export function isIssuedBeforeRevocation(
  mark: string | null,
  token: { iat?: number | undefined; iatMs?: number | undefined },
): boolean {
  if (mark === null) return false;
  const revokedAfterMs = Number(mark);
  if (!Number.isFinite(revokedAfterMs)) return true; // marca ilegible: cerrado
  if (typeof token.iatMs === 'number') return token.iatMs < revokedAfterMs;
  return typeof token.iat !== 'number' || token.iat <= Math.floor(revokedAfterMs / 1000);
}

export type RefreshRevokeReason = 'ADMIN' | 'PASSWORD_CHANGE' | 'MFA_ENABLED';

/**
 * Corta las sesiones de un usuario dentro de la transacción del llamador: revoca sus refresh
 * tokens y escribe la marca que invalida los access tokens ya emitidos. Única vía para ambos
 * efectos (B-02), usada por `AuthService` y por `UsersService`.
 */
export async function revokeUserSessionsWithin(
  manager: EntityManager,
  redis: Redis,
  params: {
    tenantId: string;
    userId: string;
    reason: RefreshRevokeReason;
    accessTokenTtlSeconds: number;
  },
): Promise<void> {
  const { tenantId, userId, reason, accessTokenTtlSeconds } = params;
  await manager.update(
    RefreshToken,
    { userId, revokedAt: IsNull() },
    { revokedAt: new Date(), revokeReason: reason },
  );
  await markUserSessionsRevoked(redis, tenantId, userId, accessTokenTtlSeconds);
}
