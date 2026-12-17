import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CatalogPriceBlock } from './CatalogPriceSection';

describe('CatalogPriceBlock', () => {
  const base = { kind: 'plan' as const, amount: 89900, canChange: false, onChange: jest.fn() };

  it('«Vigente desde» usa el día de la empresa con el mes abreviado', () => {
    render(
      <CatalogPriceBlock {...base} since="2026-09-01T05:00:00.000Z" timeZone="America/Bogota" />,
    );
    expect(screen.getByText('Vigente desde el 1 sep 2026')).toBeInTheDocument();
  });

  it('sin zona de la empresa avisa que la fecha de inicio no está disponible', () => {
    render(<CatalogPriceBlock {...base} since="2026-09-01T05:00:00.000Z" timeZone={null} />);
    expect(screen.getByText('Fecha de inicio no disponible')).toBeInTheDocument();
  });
});

describe('CatalogPriceBlock sin precio vigente', () => {
  const base = { kind: 'plan' as const, since: null, timeZone: 'America/Bogota' };

  it('con permiso ofrece «Definir precio» y avisa al pulsarlo; sin importe no muestra «Vigente desde»', async () => {
    const onChange = jest.fn();
    render(<CatalogPriceBlock {...base} amount={null} canChange onChange={onChange} />);

    expect(screen.getByText('Sin precio vigente')).toBeInTheDocument();
    expect(screen.queryByText(/Vigente desde/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cambiar precio' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Definir precio' }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('sin `pricing.manage` no se pinta ningún botón de precio', () => {
    render(<CatalogPriceBlock {...base} amount={null} canChange={false} onChange={jest.fn()} />);

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('con precio y permiso el botón dice «Cambiar precio» y avisa al pulsarlo', async () => {
    const onChange = jest.fn();
    render(<CatalogPriceBlock {...base} amount={89900} canChange onChange={onChange} />);

    await userEvent.click(screen.getByRole('button', { name: 'Cambiar precio' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Definir precio' })).not.toBeInTheDocument();
  });
});
