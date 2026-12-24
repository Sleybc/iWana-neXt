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
    [
      'revocado sin fecha de retiro tras una aceptación, aunque se actualizara antes',
      [consent(2), consent(3, { status: 'REVOCADO', updatedAt: at(1) })],
      false,
    ],
    [
      'aceptada después de un revocado sin fecha, aunque este se actualizara más tarde',
      [consent(1, { status: 'REVOCADO', updatedAt: at(5) }), consent(3)],
      true,
    ],
    [
      'a igual fecha gana el retiro',
      [consent(1), consent(1, { status: 'RECHAZADO', legacyAccepted: false })],
      false,
    ],
    ['retirada en el mismo instante en que se otorgó', [consent(1, { revokedAt: at(1) })], false],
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
