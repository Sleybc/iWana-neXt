import { createHmac, timingSafeEqual } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { UnrecoverableError } from 'bullmq';
import {
  canonicalizeSignedQueueMessage,
  USERS_BULK_CREATE_SIGNATURE_CLOCK_SKEW_MS,
  USERS_BULK_CREATE_SIGNATURE_DOMAIN,
  USERS_BULK_CREATE_SIGNATURE_MAX_AGE_MS,
  type SignedUsersBulkCreateJob,
  type UsersBulkCreateJobPayload,
} from '@iwana/shared';

/** Job sin firma válida: no se reintenta ni se escribe nada (ADR-120 SEC-1). */
export class UsersBulkSignatureError extends UnrecoverableError {
  constructor() {
    super('Job de alta masiva sin firma válida.');
    this.name = 'UsersBulkSignatureError';
  }
}

function readKey(value: unknown, required: boolean): Buffer | null {
  if (typeof value !== 'string' || !value.trim()) {
    if (!required) return null;
    throw new Error('INTERNAL_QUEUE_SIGNING_KEY ausente.');
  }
  const encoded = value.trim();
  const key = Buffer.from(encoded, 'base64');
  if (key.byteLength < 32 || key.toString('base64') !== encoded) {
    throw new Error('INTERNAL_QUEUE_SIGNING_KEY inválida.');
  }
  return key;
}

function hmac(key: Buffer, payload: UsersBulkCreateJobPayload, issuedAt: string): Buffer {
  return createHmac('sha256', key)
    .update(canonicalizeSignedQueueMessage(USERS_BULK_CREATE_SIGNATURE_DOMAIN, issuedAt, payload))
    .digest();
}

/**
 * Firma el payload completo con la clave activa. Falla cerrado: sin clave válida lanza y el lote
 * no se encola (SR7-09).
 */
export function signUsersBulkCreateJob(
  payload: UsersBulkCreateJobPayload,
  config: ConfigService,
  now: Date = new Date(),
): SignedUsersBulkCreateJob {
  const key = readKey(config.get<string>('INTERNAL_QUEUE_SIGNING_KEY'), true)!;
  const issuedAt = now.toISOString();
  return { payload, issuedAt, signature: hmac(key, payload, issuedAt).toString('hex') };
}

/**
 * Comprueba forma, firma (clave activa o previa, en tiempo constante) y antigüedad ANTES de
 * validar con Zod. Devuelve el payload firmado, aún sin validar.
 */
export function verifySignedUsersBulkCreateJob(
  candidate: unknown,
  config: ConfigService,
  now: Date = new Date(),
): unknown {
  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    throw new UsersBulkSignatureError();
  }
  const { payload, issuedAt, signature } = candidate as Record<string, unknown>;
  if (
    typeof payload !== 'object' ||
    payload === null ||
    typeof issuedAt !== 'string' ||
    typeof signature !== 'string'
  ) {
    throw new UsersBulkSignatureError();
  }

  const issuedMs = Date.parse(issuedAt);
  const signatureIsHex = /^[0-9a-f]{64}$/iu.test(signature);
  const provided = signatureIsHex ? Buffer.from(signature, 'hex') : Buffer.alloc(32);
  const keys = [
    readKey(config.get<string>('INTERNAL_QUEUE_SIGNING_KEY'), true),
    readKey(config.get<string>('INTERNAL_QUEUE_SIGNING_KEY_PREVIOUS'), false),
  ].filter((key): key is Buffer => key !== null);

  let matched = false;
  for (const key of keys) {
    let expected: Buffer;
    try {
      expected = hmac(key, payload as UsersBulkCreateJobPayload, issuedAt);
    } catch {
      throw new UsersBulkSignatureError();
    }
    matched = timingSafeEqual(expected, provided) || matched;
  }

  const age = now.getTime() - issuedMs;
  const fresh =
    Number.isFinite(issuedMs) &&
    age <= USERS_BULK_CREATE_SIGNATURE_MAX_AGE_MS &&
    age >= -USERS_BULK_CREATE_SIGNATURE_CLOCK_SKEW_MS;
  if (!signatureIsHex || !matched || !fresh) throw new UsersBulkSignatureError();
  return payload;
}
