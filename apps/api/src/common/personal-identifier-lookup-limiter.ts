import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import type Redis from 'ioredis';
import { PORTAL_SEARCH_RATE_LIMITS } from '@iwana/shared';
import { REDIS_CLIENT } from '../modules/redis/redis.module';

const HOUR_MS = 3_600_000;
const REDIS_TIMEOUT_MS = 200;

/**
 * Ámbito de las cubetas de búsqueda (ADR-119 D1, enmienda del riesgo 259): una empresa, por su
 * id, o la consola de plataforma. La unión obliga a decir cuál; un id suelto no se acepta.
 */
export type SearchRateScope = { kind: 'tenant'; tenantId: string } | { kind: 'platform' };

export const PLATFORM_SEARCH_RATE_SCOPE: SearchRateScope = { kind: 'platform' };

export const tenantSearchRateScope = (tenantId: string): SearchRateScope => ({
  kind: 'tenant',
  tenantId,
});

/**
 * Segmento de la clave. Se conserva el formato `portal-search:<tenantId>:…` para no reiniciar
 * los contadores en curso; `platform` no choca con un tenant porque sus ids son UUID.
 */
export const searchRateScopeKey = (scope: SearchRateScope): string =>
  scope.kind === 'platform' ? 'platform' : scope.tenantId;

/**
 * Cubeta horaria de búsquedas por documento, teléfono o correo de un actor. La comparten la
 * búsqueda del portal (`PortalSearchRateLimiter`) y la búsqueda por identificador del CRM
 * (ADR-120 SR-12): un solo contador de 120 por hora por ámbito y actor.
 */
export function personalIdentifierHourKey(scope: SearchRateScope, actorId: string): string {
  return `portal-search:${searchRateScopeKey(scope)}:${actorId}:hour-personal`;
}

const CONSUME = `
local hour = redis.call('INCR', KEYS[1])
if hour == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
if hour > tonumber(ARGV[2]) then return {1, redis.call('PTTL', KEYS[1])} end
return {0, 0}
`;

export type PersonalIdentifierLookupDecision =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

/** Consume una búsqueda por identificador; falla cerrado sin Redis, como el portal. */
@Injectable()
export class PersonalIdentifierLookupLimiter {
  constructor(@Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis) {}

  async consume(tenantId: string, actorId: string): Promise<PersonalIdentifierLookupDecision> {
    let result: unknown;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (!this.redis) throw new Error('Sin cliente Redis');
      result = await Promise.race([
        this.redis.eval(
          CONSUME,
          1,
          personalIdentifierHourKey(tenantSearchRateScope(tenantId), actorId),
          String(HOUR_MS),
          String(PORTAL_SEARCH_RATE_LIMITS.personalIdentifierPerHour),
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
    if (outcome !== 1) {
      throw new ServiceUnavailableException({
        code: 'RATE_LIMIT_STORE_UNAVAILABLE',
        message: 'La búsqueda no está disponible en este momento. Intenta de nuevo.',
      });
    }
    const remaining = remainingMs !== undefined && remainingMs > 0 ? remainingMs : HOUR_MS;
    return {
      allowed: false,
      retryAfterSeconds: Math.min(Math.max(1, Math.ceil(remaining / 1000)), 3600),
    };
  }
}

/**
 * Consume la cubeta compartida o responde como la búsqueda por identificador de suscriptores
 * (SR-12): 429 con el tiempo de espera, y 503 sin limitador o sin Redis (falla cerrado).
 */
export async function consumePersonalIdentifierLookup(
  limiter: PersonalIdentifierLookupLimiter | undefined,
  tenantId: string,
  actorId: string,
): Promise<void> {
  if (!limiter) {
    throw new ServiceUnavailableException({
      code: 'RATE_LIMIT_STORE_UNAVAILABLE',
      message: 'La búsqueda no está disponible en este momento. Intenta de nuevo.',
    });
  }
  const decision = await limiter.consume(tenantId, actorId);
  if (decision.allowed) return;
  throw new HttpException(
    {
      code: 'SUBSCRIBER_LOOKUP_RATE_LIMITED',
      message: 'Hiciste muchas búsquedas por documento, teléfono o correo en la última hora.',
      retryAfterSeconds: decision.retryAfterSeconds,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}
