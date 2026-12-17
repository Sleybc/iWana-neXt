import { act, renderHook, waitFor } from '@testing-library/react';
import { ApiError } from '@/lib/api-client';
import { useOfferActivation } from './useOfferActivation';

function setup(setActive: jest.Mock, onSuccess: jest.Mock = jest.fn()) {
  return renderHook(() =>
    useOfferActivation({
      feminine: true,
      noun: 'promoción',
      setActive,
      refresh: async () => undefined,
      onSuccess,
      fallbackFocusRef: { current: null },
    }),
  );
}

describe('useOfferActivation · errores al activar', () => {
  it('una promoción agotada (409 PROMOTION_USES_EXHAUSTED) dice por qué, no «Inténtalo de nuevo»', async () => {
    const { result } = setup(
      jest.fn().mockRejectedValue(new ApiError(409, 'PROMOTION_USES_EXHAUSTED', 'detalle interno')),
    );

    act(() => result.current.activate('promo-1', 'Verano'));

    await waitFor(() =>
      expect(result.current.error).toBe('Esta promoción agotó sus usos y no se puede activar.'),
    );
  });

  it('otro 409 o un fallo cualquiera conserva el mensaje genérico, sin el texto del servidor', async () => {
    const { result } = setup(
      jest.fn().mockRejectedValue(new ApiError(409, 'OTRO', 'detalle interno')),
    );

    act(() => result.current.activate('promo-1', 'Verano'));

    await waitFor(() =>
      expect(result.current.error).toBe('No pudimos activar la promoción. Inténtalo de nuevo.'),
    );
  });
});

describe('useOfferActivation · desactivar con confirmación', () => {
  it('pedir desactivar fija el objetivo sin llamar a la API y cancelar lo suelta', () => {
    const setActive = jest.fn().mockResolvedValue(undefined);
    const { result } = setup(setActive);

    act(() => result.current.requestDeactivate('promo-1', 'Verano'));
    expect(result.current.target).toEqual({ id: 'promo-1', name: 'Verano' });
    expect(setActive).not.toHaveBeenCalled();

    act(() => result.current.cancelDeactivate());
    expect(result.current.target).toBeNull();
    act(() => result.current.confirmDeactivate());
    expect(setActive).not.toHaveBeenCalled();
  });

  it('confirmar desactiva, avisa con el género correcto y suelta el objetivo y el ocupado', async () => {
    const setActive = jest.fn().mockResolvedValue(undefined);
    const onSuccess = jest.fn();
    const { result } = setup(setActive, onSuccess);

    act(() => result.current.requestDeactivate('promo-1', 'Verano'));
    act(() => result.current.confirmDeactivate());

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(setActive).toHaveBeenCalledWith('promo-1', false);
    expect(onSuccess).toHaveBeenCalledWith(
      'Promoción desactivada: Verano. Se puede volver a activar.',
    );
    expect(result.current.target).toBeNull();
    await waitFor(() => expect(result.current.busyId).toBeNull());
    expect(result.current.error).toBeNull();
  });

  it('activar avisa «activada» y no pide confirmación', async () => {
    const setActive = jest.fn().mockResolvedValue(undefined);
    const onSuccess = jest.fn();
    const { result } = setup(setActive, onSuccess);

    act(() => result.current.activate('promo-1', 'Verano'));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('Promoción activada: Verano.'));
    expect(setActive).toHaveBeenCalledWith('promo-1', true);
  });

  it('sin permiso (403) lo dice; el error se limpia con clearError y al pedir de nuevo', async () => {
    const setActive = jest
      .fn()
      .mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'detalle interno'));
    const { result } = setup(setActive);

    act(() => result.current.activate('promo-1', 'Verano'));
    await waitFor(() =>
      expect(result.current.error).toBe('No tienes permiso para activar la promoción.'),
    );

    act(() => result.current.clearError());
    expect(result.current.error).toBeNull();

    act(() => result.current.activate('promo-1', 'Verano'));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    act(() => result.current.requestDeactivate('promo-2', 'Otoño'));
    expect(result.current.error).toBeNull();
  });
});
