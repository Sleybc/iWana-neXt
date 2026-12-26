import { fireEvent, render, screen } from '@testing-library/react';
import RouteError from './error';
import NotFound from './not-found';
import AreaError from './(protected)/error';

describe('páginas del sistema', () => {
  it('la dirección que no existe se explica en español y lleva al inicio', () => {
    render(<NotFound />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'No encontramos esta página' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Volver al inicio' })).toHaveAttribute(
      'href',
      '/dashboard',
    );
  });

  it('dentro del área el fallo no añade otro `main`: el del menú se conserva', () => {
    render(<AreaError error={new Error('x')} reset={jest.fn()} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Algo salió mal' })).toBeInTheDocument();
    expect(screen.queryByRole('main')).not.toBeInTheDocument();
    expect(document.querySelector('p h1')).toBeNull();
  });

  it('el fallo permite reintentar y no muestra el detalle técnico', () => {
    const reset = jest.fn();
    render(<RouteError error={new Error('TypeError: x is undefined')} reset={reset} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/TypeError/)).not.toBeInTheDocument();
  });
});
