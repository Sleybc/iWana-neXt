import { Inject, Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import type Redis from 'ioredis';
import { PORTAL_SEARCH_RATE_LIMITS, type PortalSearchRateLimitWindow } from '@iwana/shared';
import {
  personalIdentifierHourKey,
  searchRateScopeKey,
  type SearchRateScope,
} from '../../../common/personal-identifier-lookup-limiter';
import { REDIS_CLIENT } from '../../redis/redis.module';

const KEY_PREFIX = 'portal-search';
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const REDIS_TIMEOUT_MS = 200;

/**
 * Cubeta `portal-search` (D1). KEYS: minuto, hora. ARGV: ventanas, límites y si la
 * consulta lleva identificador personal. Devuelve {0|1|2, ms restantes}: 1 = minuto, 2 = hora.
 */
const CONSUME = `
local minute = redis.call('INCR', KEYS[1])
if minute == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
if minute > tonumber(ARGV[3]) then return {1, redis.call('PTTL', KEYS[1])} end
if ARGV[5] == '1' then
  local hour = redis.call('INCR', KEYS[2])
  if hour == 1 then redis.call('PEXPIRE', KEYS[2], ARGV[2]) end
  if hour > tonumber(ARGV[4]) then return {2, redis.call('PTTL', KEYS[2])} end
end
return {0, 0}
`;

export type PortalSearchRateDecision =
  | { allowed: true }
  | { allowed: false; window: PortalSearchRateLimitWindow; retryAfterSeconds: number };

/** Límite por ámbito (empresa o consola) y actor en Redis compartido; falla cerrado sin Redis. */
@Injectable()
export class PortalSearchRateLimiter {
  constructor(@Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis) {}

  async consume(
    scope: SearchRateScope,
    actorId: string,
    personal: boolean,
  ): Promise<PortalSearchRateDecision> {
    const base = `${KEY_PREFIX}:${searchRateScopeKey(scope)}:${actorId}`;
    let result: unknown;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (!this.redis) throw new Error('Sin cliente Redis');
      result = await Promise.race([
        this.redis.eval(
          CONSUME,
          2,
          `${base}:minute`,
          // Misma cubeta que la búsqueda por identificador del CRM (ADR-120 SR-12).
          personalIdentifierHourKey(scope, actorId),
          String(MINUTE_MS),
          String(HOUR_MS),
          String(PORTAL_SEARCH_RATE_LIMITS.perMinute),
          String(PORTAL_SEARCH_RATE_LIMITS.personalIdentifierPerHour),
          personal ? '1' : '0',
        ),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Redis sin respuesta')), REDIS_TIMEOUT_MS);
        }),
      ]);
    } catch {
      throw new ServiceUnavailableException({
        code: 'RATE_LIMIT_STORE_UNAVAILABLE',
        message: 'La búsqueda no está disponible en este momento. Intenta de nuevo.',
      });
    } finally {
      if (timer) clearTimeout(timer);
    }

    const [outcome, remainingMs] = Array.isArray(result) ? result.map(Number) : [];
    if (outcome === 0) return { allowed: true };
    if (outcome !== 1 && outcome !== 2) {
      throw new ServiceUnavailableException({
        code: 'RATE_LIMIT_STORE_UNAVAILABLE',
        message: 'La búsqueda no está disponible en este momento. Intenta de nuevo.',
      });
    }
    const windowMs = outcome === 1 ? MINUTE_MS : HOUR_MS;
    const remaining = remainingMs !== undefined && remainingMs > 0 ? remainingMs : windowMs;
    return {
      allowed: false,
      window: outcome === 1 ? 'minute' : 'hour',
      retryAfterSeconds: Math.min(Math.max(1, Math.ceil(remaining / 1000)), 3600),
    };
  }
}
