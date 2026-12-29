import { ApiError } from '@/lib/api-client';
import { subscriberPrivacyMessage } from './subscriber-document-access';

describe('subscriberPrivacyMessage en el alta', () => {
  it.each([
    [
      'PRIVACY_DATA_BLOCKED',
      'No se creó el suscriptor: los datos del titular o de su representante legal están bloqueados.',
    ],
    [
      'PRIVACY_TITULAR_ANONYMIZED',
      'No se creó el suscriptor: los datos de este titular fueron anonimizados.',
    ],
    ['CONFLICT', null],
  ])('traduce %s', (code, message) => {
    expect(subscriberPrivacyMessage(new ApiError(409, code, 'x'), false)).toBe(message);
  });
});
