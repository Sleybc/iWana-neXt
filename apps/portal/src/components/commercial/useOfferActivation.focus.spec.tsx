import { useRef } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useOfferActivation } from './useOfferActivation';

function Fila() {
  const fallback = useRef<HTMLHeadingElement>(null);
  const a = useOfferActivation({
    feminine: true,
    noun: 'promoción',
    setActive: async () => undefined,
    refresh: async () => undefined,
    onSuccess: () => undefined,
    fallbackFocusRef: fallback,
  });
  return (
    <button
      data-offer-toggle="p1"
      disabled={a.busyId === 'p1'}
      onClick={() => a.activate('p1', 'Verano')}
    >
      Activar
    </button>
  );
}

it('devuelve el foco aunque el cuadro llegue antes de desbloquear el botón', async () => {
  const raf = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    cb(0);
    return 1;
  });
  render(<Fila />);
  const b = screen.getByRole('button');
  await act(async () => {
    fireEvent.click(b);
  });
  await waitFor(() => expect(b).toBeEnabled());
  expect(b).toHaveFocus();
  raf.mockRestore();
});
