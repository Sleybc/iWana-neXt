import { render, screen } from '@testing-library/react';
import { ModuleHealthChip } from './ModuleHealthChip';

jest.mock('next/link', () => {
  return function MockLink({
    children,
    href,
    'aria-busy': ariaBusy,
    'aria-label': ariaLabel,
    className,
  }: React.PropsWithChildren<{
    href: string;
    className?: string;
    'aria-busy'?: boolean;
    'aria-label'?: string;
  }>) {
    return (
      <a href={href} className={className} aria-busy={ariaBusy} aria-label={ariaLabel}>
        {children}
      </a>
    );
  };
});

describe('ModuleHealthChip', () => {
  it('rinde un enlace con el nombre «módulo, estado» y la insignia Al día en lima', () => {
    render(
      <ModuleHealthChip label="Oportunidades" status="ok" href="/dashboard/crm/expedientes" />,
    );

    expect(screen.getByRole('link', { name: 'Oportunidades, Al día' })).toHaveAttribute(
      'href',
      '/dashboard/crm/expedientes',
    );
    expect(screen.getByText('Al día').className).toMatch(/iwana-secondary/);
  });

  it('pinta cifra solo en Atención o En riesgo, nunca en Al día ni Sin dato', () => {
    const { rerender } = render(
      <ModuleHealthChip
        label="Programación"
        status="at-risk"
        value={3}
        href="/dashboard/scheduling"
      />,
    );

    const figure = screen.getByText('3');
    expect(figure).toHaveClass('font-mono');
    expect(figure).toHaveClass('tabular-nums');
    expect(screen.getByRole('link', { name: 'Programación, En riesgo, 3' })).toBeInTheDocument();

    rerender(
      <ModuleHealthChip label="Programación" status="ok" value={3} href="/dashboard/scheduling" />,
    );
    expect(screen.queryByText('3')).not.toBeInTheDocument();

    rerender(
      <ModuleHealthChip
        label="Operaciones"
        status="unknown"
        value={0}
        href="/dashboard/operations"
      />,
    );
    expect(screen.queryByText('0')).not.toBeInTheDocument();
    expect(screen.getByText('Sin dato')).toBeInTheDocument();
  });

  it('en error muestra Sin dato, sin cifra y sin enlace', () => {
    render(
      <ModuleHealthChip
        label="Programación"
        status="at-risk"
        value={2}
        href="/dashboard/scheduling"
        state="error"
      />,
    );

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByText('Sin dato')).toBeInTheDocument();
    expect(screen.queryByText('2')).not.toBeInTheDocument();
  });

  it('en loading marca aria-busy y no expone cifra ni estado', () => {
    render(
      <ModuleHealthChip
        label="Inventario"
        status="attention"
        value={0}
        state="loading"
        href="/dashboard/inventory"
      />,
    );

    expect(screen.getByRole('link')).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText('0')).not.toBeInTheDocument();
    expect(screen.queryByText('Atención')).not.toBeInTheDocument();
  });

  it('Atención usa warning, no lima', () => {
    render(
      <ModuleHealthChip
        label="Comercial"
        status="attention"
        value={2}
        href="/dashboard/commercial"
      />,
    );

    const badge = screen.getByText('Atención');
    expect(badge.className).not.toMatch(/iwana-secondary/);
    expect(badge.className).toMatch(/warning-700/);
  });
});
