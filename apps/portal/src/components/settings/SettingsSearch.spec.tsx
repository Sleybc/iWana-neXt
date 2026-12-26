import { fireEvent, render, screen } from '@testing-library/react';
import { SETTINGS_AREAS } from './settings-map';
import { SettingsSearch } from './SettingsSearch';

const renderSearch = () =>
  render(
    <SettingsSearch areas={SETTINGS_AREAS} valueOf={() => undefined}>
      <p>índice completo</p>
    </SettingsSearch>,
  );

const searchbox = () => screen.getByRole('searchbox', { name: 'Buscar en la configuración' });
const type = (value: string) => fireEvent.change(searchbox(), { target: { value } });
const key = (element: Element, name: string) => fireEvent.keyDown(element, { key: name });

describe('SettingsSearch (spec §4)', () => {
  it('sustituye el índice por los resultados y anuncia el conteo', () => {
    renderSearch();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();

    type('iva');

    expect(screen.queryByText('índice completo')).not.toBeInTheDocument();
    expect(screen.getAllByRole('link')).toHaveLength(4);
    expect(screen.getByRole('status')).toHaveTextContent('4 resultados');
  });

  it('CA-5: «2fa» encuentra la verificación sin escribir el término en pantalla', () => {
    const { container } = renderSearch();

    type('2fa');

    expect(screen.getByRole('link', { name: /Verificación en dos pasos/ })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/2fa|mfa/i);
  });

  it('dice por qué sinónimo coincidió', () => {
    renderSearch();

    type('festivos');

    expect(screen.getByRole('link')).toHaveTextContent('Empresa · coincide con «festivos»');
  });

  it('recorre los resultados con las flechas y limpia con Escape', () => {
    renderSearch();
    type('iva');
    const [first, second] = screen.getAllByRole('link');

    key(searchbox(), 'ArrowDown');
    expect(first).toHaveFocus();
    key(first!, 'ArrowDown');
    expect(second).toHaveFocus();
    key(second!, 'ArrowUp');
    expect(first).toHaveFocus();
    key(first!, 'ArrowUp');
    expect(searchbox()).toHaveFocus();

    key(searchbox(), 'Escape');
    expect(searchbox()).toHaveValue('');
    expect(screen.getByText('índice completo')).toBeInTheDocument();
  });

  it('Enter abre el primer resultado', () => {
    renderSearch();
    type('iva');
    const [first] = screen.getAllByRole('link');
    const onClick = jest.fn((event: Event) => event.preventDefault());
    first!.addEventListener('click', onClick);

    key(searchbox(), 'Enter');

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('sin resultados ofrece palabras de ejemplo y volver a todo', () => {
    renderSearch();

    type('zzz');

    expect(screen.getByText('Sin resultados para «zzz»')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Sin resultados');

    fireEvent.click(screen.getByRole('button', { name: 'mora' }));
    expect(searchbox()).toHaveValue('mora');
    expect(screen.getAllByRole('link')).toHaveLength(1);

    type('zzz');
    fireEvent.click(screen.getByRole('button', { name: 'Ver toda la configuración' }));
    expect(screen.getByText('índice completo')).toBeInTheDocument();
  });
});
