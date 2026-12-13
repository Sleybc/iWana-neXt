import { render, screen } from '@testing-library/react';
import AssuranceDashboardPage, { metadata } from './page';

jest.mock('@/components/assurance/AssuranceDashboard', () => ({
  AssuranceDashboard: () => <p>Tablero (cliente)</p>,
}));

describe('/dashboard/assurance/tablero (contrato DS §3.36)', () => {
  it('monta el tablero', () => {
    render(<AssuranceDashboardPage />);
    expect(screen.getByText('Tablero (cliente)')).toBeInTheDocument();
  });

  it('título de la pestaña en español, sin términos internos', () => {
    expect(metadata.title).toBe('Tablero de Mesa de ayuda | Portal Empresarial');
    expect(String(metadata.description)).not.toMatch(/SLA|service assurance/iu);
  });
});
