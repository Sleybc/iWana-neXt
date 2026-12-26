import { useRef, type ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useArrivalFocus } from './use-arrival-focus';

function View({ children, view = 'a', hash = '' }: ViewProps) {
  const ref = useRef<HTMLDivElement>(null);
  useArrivalFocus(ref, view, hash);
  return <div ref={ref}>{children}</div>;
}
type ViewProps = { children: ReactNode; view?: string; hash?: string };

const interacted = (hasBeenActive: boolean) =>
  Object.defineProperty(navigator, 'userActivation', {
    configurable: true,
    value: { hasBeenActive },
  });
const heading = (name: string) => screen.getByRole('heading', { name });
const title = <h1>Marca</h1>;
const section = (
  <section id="sedes">
    <h2>Sedes</h2>
  </section>
);

describe('useArrivalFocus', () => {
  beforeEach(() => interacted(true));

  it('en la primera carga no mueve el foco', () => {
    interacted(false);
    render(<View>{title}</View>);
    expect(document.body).toHaveFocus();
  });

  it('al navegar lleva el foco al título, sin contorno', () => {
    render(<View>{title}</View>);
    expect(heading('Marca')).toHaveFocus();
    expect(heading('Marca')).toHaveAttribute('tabindex', '-1');
    expect(heading('Marca')).toHaveClass('outline-none');
  });

  it('salta el título de una ruta que Next conserva oculta', () => {
    render(
      <View>
        <div style={{ display: 'none' }}>
          <h1>Anterior</h1>
        </div>
        {title}
      </View>,
    );
    expect(heading('Marca')).toHaveFocus();
  });

  it('si la carga reemplaza el título, el foco pasa al nuevo', async () => {
    const { rerender } = render(
      <View>
        <h1 key="carga">Cargando</h1>
      </View>,
    );
    rerender(
      <View>
        <h1 key="lista">Marca</h1>
      </View>,
    );
    await waitFor(() => expect(heading('Marca')).toHaveFocus());
  });

  it('con ancla espera a que la sección cargue, también en la primera carga', async () => {
    interacted(false);
    const scroll = jest.fn();
    Element.prototype.scrollIntoView = scroll;
    const { rerender } = render(<View hash="#sedes">{title}</View>);
    expect(document.body).toHaveFocus();

    rerender(
      <View hash="#sedes">
        {title}
        {section}
      </View>,
    );
    await waitFor(() => expect(heading('Sedes')).toHaveFocus());
    expect(scroll).toHaveBeenCalledWith({ block: 'start' });
  });

  it('deja de insistir en cuanto la persona actúa', async () => {
    const { rerender } = render(<View hash="#sedes">{title}</View>);
    fireEvent.keyDown(window, { key: 'Tab' });
    rerender(
      <View hash="#sedes">
        {title}
        {section}
      </View>,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(heading('Sedes')).not.toHaveFocus();
  });

  it('al cambiar de pestaña dentro de la pantalla el foco sigue en la pestaña', () => {
    interacted(false);
    const tabs = (
      <>
        {title}
        <button type="button" role="tab">
          Simulador
        </button>
      </>
    );
    const { rerender } = render(<View view="a">{tabs}</View>);
    screen.getByRole('tab').focus();
    interacted(true);
    rerender(<View view="b">{tabs}</View>);
    expect(screen.getByRole('tab')).toHaveFocus();
  });
});
