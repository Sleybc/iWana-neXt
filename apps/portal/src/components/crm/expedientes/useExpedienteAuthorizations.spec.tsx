import { renderHook, waitFor } from '@testing-library/react';
import { ApiError, crmApi, subscribersApi } from '@/lib/api-client';
import { useExpedienteAuthorizations } from './useExpedienteAuthorizations';

jest.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {
    constructor(public status: number) {
      super('error de prueba');
    }
  },
  crmApi: { listConsents: jest.fn() },
  subscribersApi: { get360: jest.fn() },
}));

const listConsents = jest.mocked(crmApi.listConsents);
const get360 = jest.mocked(subscribersApi.get360);
const Forbidden = ApiError as unknown as new (status: number) => Error;

const setup = (subscriberId: string | null, canRead = true) =>
  renderHook(() =>
    useExpedienteAuthorizations({
      expedienteId: 'exp-1',
      subscriberId,
      canReadSubscriberAuthorizations: canRead,
    }),
  );

describe('useExpedienteAuthorizations', () => {
  beforeEach(() => jest.clearAllMocks());

  it('sin suscriptor resume los registros de la oportunidad', async () => {
    listConsents.mockResolvedValue({
      data: [
        { consentType: 'TRATAMIENTO_DATOS', status: 'ACEPTADO' },
        { consentType: 'COMMERCIAL_CONTACT', status: 'REVOKED' },
      ],
    } as never);
    const { result } = setup(null);

    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(result.current.items.map((item) => [item.purpose, item.statusLabel])).toEqual([
      ['DATA_TREATMENT', 'Vigente'],
      ['COMMERCIAL_CONTACT', 'Revocada'],
      ['OPERATIONAL_CONTACT', 'Sin registrar'],
    ]);
    expect(get360).not.toHaveBeenCalled();
  });

  it('con suscriptor y sin privacy.read no consulta', () => {
    const { result } = setup('sub-1', false);
    expect(result.current.state).toBe('restricted');
    expect(get360).not.toHaveBeenCalled();
    expect(listConsents).not.toHaveBeenCalled();
  });

  it.each([
    [403, 'restricted'],
    [500, 'error'],
  ])('un %s queda como %s', async (status, state) => {
    listConsents.mockRejectedValue(new Forbidden(status));
    const { result } = setup(null);
    await waitFor(() => expect(result.current.state).toBe(state));
    expect(result.current.items).toEqual([]);
  });
});
