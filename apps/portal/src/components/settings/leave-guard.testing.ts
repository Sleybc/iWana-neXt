import { fireEvent, screen } from '@testing-library/react';

/** Como el raíl o el menú: un enlace interno cualquiera. Devuelve el aviso de salida, si sale. */
export function tryToLeave(): HTMLElement | null {
  const link = document.createElement('a');
  link.href = '/dashboard';
  // Sin guarda, el enlace no debe intentar navegar en jsdom.
  link.addEventListener('click', (event) => event.preventDefault());
  document.body.appendChild(link);
  fireEvent.click(link);
  link.remove();
  return screen.queryByText('¿Salir sin guardar?');
}
