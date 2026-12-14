import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TenantListItem } from '@/lib/api-client';
import { PlatformTenantPicker } from './PlatformTenantPicker';

const tenant = (id: string, name: string, slug: string) =>
  ({ id, name, slug }) as unknown as TenantListItem;
const TENANTS = [tenant('1', 'Empresa Uno', 'uno'), tenant('2', 'Empresa Dos', 'dos')];

describe('PlatformTenantPicker', () => {
  it('muestra la empresa elegida y emite el slug de la que se escoge', async () => {
    const onChange = jest.fn();
    render(<PlatformTenantPicker tenants={TENANTS} value="uno" onChange={onChange} />);
    const combobox = screen.getByRole('combobox', { name: 'Seleccionar empresa' });
    expect(combobox).toHaveTextContent('Empresa Uno');
    await userEvent.click(combobox);
    await userEvent.click(screen.getByRole('option', { name: 'Empresa Dos' }));
    expect(onChange).toHaveBeenCalledWith('dos');
  });

  it('sin empresas queda deshabilitado y lo dice', () => {
    render(<PlatformTenantPicker tenants={[]} value="" onChange={jest.fn()} />);
    const combobox = screen.getByRole('combobox', { name: 'Seleccionar empresa' });
    expect(combobox).toBeDisabled();
    expect(combobox).toHaveTextContent('Sin empresas activas');
  });

  it('sin selección pide elegir una empresa', () => {
    render(<PlatformTenantPicker tenants={TENANTS} value="" onChange={jest.fn()} />);
    expect(screen.getByRole('combobox', { name: 'Seleccionar empresa' })).toHaveTextContent(
      'Selecciona una empresa',
    );
  });
});
