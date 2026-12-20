import { render, screen } from '@testing-library/react';
import type { TenantPublicBranding } from '@/lib/api-client';
import { LoginBrandPanel } from './LoginBrandPanel';

const branding = (showTenantName: boolean) =>
  ({
    displayName: 'Empresa de prueba',
    productName: 'Producto de prueba',
    surfaceName: 'Superficie de prueba',
    showTenantName,
  }) as TenantPublicBranding;

describe('LoginBrandPanel', () => {
  it('muestra el nombre de la superficie solo si la empresa activa mostrar su nombre', () => {
    render(<LoginBrandPanel branding={branding(true)} />);

    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('Producto de prueba');
    expect(heading).toHaveTextContent('Superficie de prueba');
    expect(heading).not.toHaveTextContent('Tu empresa al día');
  });

  it('con la opción apagada no revela el nombre de la superficie', () => {
    render(<LoginBrandPanel branding={branding(false)} />);

    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('iWana neXt');
    expect(heading).toHaveTextContent('Tu empresa al día');
    expect(heading).not.toHaveTextContent('Superficie de prueba');
    expect(heading).not.toHaveTextContent('Producto de prueba');
  });

  it('usa el texto y el pie cortos del panel, sin píldora', () => {
    render(<LoginBrandPanel />);

    expect(screen.getByText('Toda la operación en un solo lugar.')).toBeInTheDocument();
    expect(screen.getByText('© 2026 iWana neXt')).toBeInTheDocument();
    expect(screen.queryByText(/trazabilidad activas/)).not.toBeInTheDocument();
  });
});
