import { createHmac } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { OperationalTask, OperationalTaskIdempotencyRecord } from '@iwana/db';

/** Mismos límites de llave que los comandos de OT (`ExecutionOrderReliabilityService`). */
const MIN_KEY_LENGTH = 16;
const MAX_KEY_LENGTH = 200;

const hmac = (secret: string, value: string): string =>
  createHmac('sha256', secret).update(value, 'utf8').digest('hex');

/** JSON con claves ordenadas en todos los niveles: el HMAC no depende del orden de envío. */
const canonicalize = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item,
  );

/**
 * Reserva la llave de `POST /tasks` dentro de la transacción de creación.
 * Devuelve la tarea ya creada con esa llave y ese cuerpo (replay), o `null` si la llave es nueva
 * y quedó pendiente de enlazar con `recordTaskIdempotency`. El `pg_advisory_xact_lock` por
 * tenant+llave serializa peticiones concurrentes: la segunda espera al commit de la primera y
 * entra como replay, sin depender de capturar el 23505 del índice único (que queda de respaldo).
 */
export async function beginTaskIdempotency(
  manager: EntityManager,
  input: { secret: string; tenantId: string; actorId: string; key: string; payload: unknown },
): Promise<{ replay: OperationalTask | null; keyHmac: string; payloadHmac: string }> {
  const { secret, tenantId, actorId, key, payload } = input;
  if (key.length < MIN_KEY_LENGTH || key.length > MAX_KEY_LENGTH) {
    throw new ConflictException({ code: 'IDEMPOTENCY_KEY_INVALID' });
  }
  // La llave es del actor: otro usuario del tenant con la misma cadena no accede a esta tarea.
  const keyHmac = hmac(secret, `${actorId}:${key}`);
  const payloadHmac = hmac(secret, canonicalize(payload));
  await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `operational-task-idempotency:${tenantId}:${keyHmac}`,
  ]);
  const existing = await manager.findOne(OperationalTaskIdempotencyRecord, {
    where: { tenantId, keyHmac },
  });
  if (!existing) return { replay: null, keyHmac, payloadHmac };
  if (existing.payloadHmac !== payloadHmac) {
    throw new ConflictException({ code: 'IDEMPOTENCY_CONFLICT' });
  }
  const task = await manager.findOne(OperationalTask, {
    where: { id: existing.taskId, tenantId },
  });
  if (!task) throw new ConflictException({ code: 'IDEMPOTENCY_CONFLICT' });
  return { replay: task, keyHmac, payloadHmac };
}

export async function recordTaskIdempotency(
  manager: EntityManager,
  input: { tenantId: string; keyHmac: string; payloadHmac: string; taskId: string },
): Promise<void> {
  await manager.save(
    OperationalTaskIdempotencyRecord,
    manager.create(OperationalTaskIdempotencyRecord, input),
  );
}
