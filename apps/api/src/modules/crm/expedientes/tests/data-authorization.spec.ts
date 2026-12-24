import { hasCurrentDataAuthorization, isIdentityVerified } from '../data-authorization';
import type { ConsentRecord } from '../entities/consent-record-v2.entity';

const at = (day: number) => new Date(Date.UTC(2026, 11, day));

const consent = (day: number, overrides: Partial<ConsentRecord> = {}) =>
  ({
    consentType: 'TRATAMIENTO_DATOS',
    status: 'ACEPTADO',
    legacyAccepted: true,
    obtainedAt: at(day),
    revokedAt: null,
    updatedAt: at(day),
    ...overrides,
  }) as ConsentRecord;

describe('hasCurrentDataAuthorization', () => {
  it.each<[string, ConsentRecord[], boolean]>([
    ['sin consentimientos', [], false],
    ['autorización aceptada', [consent(1)], true],
    ['solo contacto operativo', [consent(1, { consentType: 'CONTACTO_OPERATIVO' })], false],
    ...(
      [
        ['rechazado', { status: 'RECHAZADO', legacyAccepted: false }],
        ['pendiente', { status: 'PENDIENTE', legacyAccepted: false }],
        ['revocado', { status: 'REVOCADO', revokedAt: at(3) }],
      ] as const
    ).map(([estado, operativo]): [string, ConsentRecord[], boolean] => [
      `tratamiento aceptado y contacto operativo ${estado} después`,
      [consent(1), consent(2, { consentType: 'CONTACTO_OPERATIVO', ...operativo })],
      true,
    ]),
    [
      'tratamiento revocado y contacto operativo aceptado después',
      [consent(1, { revokedAt: at(2) }), consent(3, { consentType: 'CONTACTO_OPERATIVO' })],
      false,
    ],
    ['solo contacto comercial', [consent(1, { consentType: 'CONTACTO_COMERCIAL' })], false],
    ['pendiente', [consent(1, { status: 'PENDIENTE', legacyAccepted: false })], false],
    ['revocada', [consent(1, { revokedAt: at(2) })], false],
    [
      'estado revocado sin fecha de retiro',
      [consent(1, { status: 'REVOCADO', updatedAt: at(2) })],
      false,
    ],
    ['otorgada de nuevo tras revocar', [consent(3), consent(1, { revokedAt: at(2) })], true],
  ])('%s', (_caso, consents, expected) => {
    expect(hasCurrentDataAuthorization(consents)).toBe(expected);
  });
});

describe('isIdentityVerified', () => {
  it.each([
    ['VERIFIED', true],
    [' verified ', true],
    ['NOT_VERIFIED', false],
    ['', false],
    [null, false],
  ])('«%s» → %s', (value, expected) => {
    expect(isIdentityVerified(value)).toBe(expected);
  });
});
