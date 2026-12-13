import { act } from '@testing-library/react';

/** Pulsa el velo de la capa del DS más alta (Dialog u OperationalSidePeek), como el clic del usuario. */
export function pressVeil(): void {
  const veil = document.querySelector<HTMLElement>('[data-portal-veil]');
  if (!veil) throw new Error('No hay velo de capa montado.');
  act(() => {
    veil.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });
}
