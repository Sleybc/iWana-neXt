import { ApiError } from '@/lib/api-client';
import { formatMissingFieldsMessage, getSafeCrmErrorMessage } from './crm-error-message';

describe('getSafeCrmErrorMessage — protección de datos', () => {
  it.each([
    [
      'PRIVACY_DATA_BLOCKED',
      'Los datos del titular están bloqueados. No es posible hacer este cambio.',
    ],
    [
      'PRIVACY_TITULAR_ANONYMIZED',
      'Los datos del titular fueron anonimizados y ya no se pueden modificar.',
    ],
  ])('no deja el mensaje genérico para %s', (code, message) => {
    expect(getSafeCrmErrorMessage(new ApiError(409, code, 'x'), 'genérico')).toBe(message);
  });
});

describe('formatMissingFieldsMessage', () => {
  const missing = ['A', 'B', 'C', 'D'];

  it('recorta a tres salvo que se pida el detalle completo', () => {
    expect(formatMissingFieldsMessage(missing)).toContain('Faltantes: A, B, C y 1 más.');
    expect(formatMissingFieldsMessage(missing, missing.length)).toContain('Faltantes: A, B, C, D.');
  });
});
