import { ApiError } from '@/lib/api-client';
import { getSafeCrmErrorMessage } from './crm-error-message';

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
