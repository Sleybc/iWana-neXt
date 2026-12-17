import { cleanup, render, screen } from '@testing-library/react';
import { ValidityBadge } from './ValidityBadge';

const NOW = new Date('2026-12-16T15:00:00.000Z');
const BOGOTA = 'America/Bogota';

const renderBadge = (props: Partial<React.ComponentProps<typeof ValidityBadge>>) =>
  render(
    <ValidityBadge
      isActive
      validFrom="2026-01-01T05:00:00.000Z"
      validTo={null}
      timeZone={BOGOTA}
      now={NOW}
      {...props}
    />,
  );

describe('ValidityBadge', () => {
  it('vigente sin fin: texto, apoyo y tono de éxito', () => {
    renderBadge({});
    expect(screen.getByText('Vigente').className).toContain('bg-success-50');
    expect(screen.getByText('Sin vencimiento')).toBeInTheDocument();
  });

  it('por vencer: tono de advertencia e icono, el color no va solo', () => {
    const { container } = renderBadge({ validTo: '2026-12-19T04:59:59.000Z' });
    const badge = screen.getByText('Por vencer');
    expect(badge.className).toContain('bg-warning-50');
    expect(badge.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(container).toHaveTextContent('Vence en 2 días');
  });

  it('programada y vencida concuerdan con el género de la promoción', () => {
    renderBadge({ feminine: true, validFrom: '2027-01-20T05:00:00.000Z' });
    expect(screen.getByText('Programada').className).toContain('bg-iwana-primary-100');
    expect(screen.getByText('Desde el 20 ene 2027')).toBeInTheDocument();
    cleanup();

    renderBadge({ feminine: true, validTo: '2026-12-01T04:59:59.000Z' });
    expect(screen.getByText('Vencida').className).toContain('bg-error-50');
    cleanup();
    renderBadge({ feminine: false, validTo: '2026-12-01T04:59:59.000Z' });
    expect(screen.getByText('Vencido')).toBeInTheDocument();
  });

  it('inactiva no lleva apoyo y sin zona dice «Fecha no disponible»', () => {
    const { unmount } = renderBadge({ isActive: false, validTo: '2026-12-01T04:59:59.000Z' });
    expect(screen.getByText('Inactivo')).toBeInTheDocument();
    expect(screen.queryByText(/Venció|Fecha/)).not.toBeInTheDocument();
    unmount();

    renderBadge({ timeZone: null, validTo: '2026-12-01T04:59:59.000Z' });
    expect(screen.getByText('Vencido').className).toContain('bg-error-50');
    expect(screen.getByText('Fecha no disponible')).toBeInTheDocument();
  });
});
