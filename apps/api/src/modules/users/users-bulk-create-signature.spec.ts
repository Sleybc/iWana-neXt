import { createHmac, randomBytes } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  canonicalizeSignedQueueMessage,
  USERS_BULK_CREATE_SIGNATURE_MAX_AGE_MS,
  UserRole,
  type UsersBulkCreateJobPayload,
} from '@iwana/shared';
import {
  signUsersBulkCreateJob,
  UsersBulkSignatureError,
  verifySignedUsersBulkCreateJob,
} from './users-bulk-create-signature';

const KEY = randomBytes(32).toString('base64');
const PREVIOUS = randomBytes(32).toString('base64');
const PAYLOAD: UsersBulkCreateJobPayload = {
  tenantId: '00000000-0000-4000-a000-00000000000a',
  schemaName: 'tenant_alfa',
  tenantSlug: 'alfa',
  actorUserId: '00000000-0000-4000-a000-000000000099',
  actorType: 'tenant',
  ipAddress: '10.0.0.1',
  idempotencyKey: 'lote-001',
  users: [{ email: 'tecnico@empresa-demo.test', role: UserRole.TECHNICIAN }],
};

function config(values: Record<string, string | undefined>): ConfigService {
  return { get: (name: string) => values[name] } as unknown as ConfigService;
}
const ACTIVE = config({ INTERNAL_QUEUE_SIGNING_KEY: KEY });
const NOW = new Date('2026-12-03T12:00:00.000Z');

describe('firma HMAC de users-bulk-create (SR7-09)', () => {
  it('un job firmado verifica y devuelve el payload', () => {
    const signed = signUsersBulkCreateJob(PAYLOAD, ACTIVE, NOW);
    expect(verifySignedUsersBulkCreateJob(signed, ACTIVE, NOW)).toEqual(PAYLOAD);
  });

  it('el productor falla cerrado sin clave o con una clave inválida', () => {
    expect(() => signUsersBulkCreateJob(PAYLOAD, config({}), NOW)).toThrow(/ausente/);
    expect(() =>
      signUsersBulkCreateJob(PAYLOAD, config({ INTERNAL_QUEUE_SIGNING_KEY: 'corta' }), NOW),
    ).toThrow(/inválida/);
  });

  it.each([
    [
      'schemaName alterado',
      (s: ReturnType<typeof signUsersBulkCreateJob>) => ({
        ...s,
        payload: { ...s.payload, schemaName: 'tenant_beta' },
      }),
    ],
    [
      'actorType alterado',
      (s: ReturnType<typeof signUsersBulkCreateJob>) => ({
        ...s,
        payload: { ...s.payload, actorType: 'platform' },
      }),
    ],
    [
      'una fila añadida',
      (s: ReturnType<typeof signUsersBulkCreateJob>) => ({
        ...s,
        payload: {
          ...s.payload,
          users: [...s.payload.users, { email: 'x@empresa-demo.test', role: UserRole.ADMIN }],
        },
      }),
    ],
    [
      'sin firma',
      (s: ReturnType<typeof signUsersBulkCreateJob>) => ({
        payload: s.payload,
        issuedAt: s.issuedAt,
      }),
    ],
    [
      'firma no hexadecimal',
      (s: ReturnType<typeof signUsersBulkCreateJob>) => ({ ...s, signature: 'zz' }),
    ],
    ['payload sin envoltorio', (s: ReturnType<typeof signUsersBulkCreateJob>) => s.payload],
  ])('descarta: %s', (_name, tamper) => {
    const signed = signUsersBulkCreateJob(PAYLOAD, ACTIVE, NOW);
    expect(() => verifySignedUsersBulkCreateJob(tamper(signed), ACTIVE, NOW)).toThrow(
      UsersBulkSignatureError,
    );
  });

  it('una firma de la cola de red (otro dominio) con la misma clave no sirve', () => {
    const forged = createHmac('sha256', Buffer.from(KEY, 'base64'))
      .update(
        canonicalizeSignedQueueMessage('iwana:network-execution:v1', NOW.toISOString(), PAYLOAD),
      )
      .digest('hex');
    expect(() =>
      verifySignedUsersBulkCreateJob(
        { payload: PAYLOAD, issuedAt: NOW.toISOString(), signature: forged },
        ACTIVE,
        NOW,
      ),
    ).toThrow(UsersBulkSignatureError);
  });

  it('un job firmado con la clave previa se acepta durante la rotación', () => {
    const signed = signUsersBulkCreateJob(
      PAYLOAD,
      config({ INTERNAL_QUEUE_SIGNING_KEY: PREVIOUS }),
      NOW,
    );
    const rotated = config({
      INTERNAL_QUEUE_SIGNING_KEY: KEY,
      INTERNAL_QUEUE_SIGNING_KEY_PREVIOUS: PREVIOUS,
    });
    expect(verifySignedUsersBulkCreateJob(signed, rotated, NOW)).toEqual(PAYLOAD);
    expect(() => verifySignedUsersBulkCreateJob(signed, ACTIVE, NOW)).toThrow(
      UsersBulkSignatureError,
    );
  });

  it('descarta un job más viejo que la antigüedad máxima o emitido en el futuro', () => {
    const signed = signUsersBulkCreateJob(PAYLOAD, ACTIVE, NOW);
    const late = new Date(NOW.getTime() + USERS_BULK_CREATE_SIGNATURE_MAX_AGE_MS + 1000);
    expect(() => verifySignedUsersBulkCreateJob(signed, ACTIVE, late)).toThrow(
      UsersBulkSignatureError,
    );
    const early = new Date(NOW.getTime() - 10 * 60 * 1000);
    expect(() => verifySignedUsersBulkCreateJob(signed, ACTIVE, early)).toThrow(
      UsersBulkSignatureError,
    );
  });
});
