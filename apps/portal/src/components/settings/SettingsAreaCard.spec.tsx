import { fireEvent, render, screen } from '@testing-library/react';
import { SettingsAreaCard } from './SettingsAreaCard';

const card = (pendingCount: number) => (
  <SettingsAreaCard label="Empresa" pendingCount={pendingCount}>
    <p>filas</p>
  </SettingsAreaCard>
);
const toggle = () => screen.getByRole('button', { name: /Empresa/ });
const body = () => document.getElementById(toggle().getAttribute('aria-controls')!)!;

describe('SettingsAreaCard (spec §13)', () => {
  it('nace plegada sin pendientes y el pliegue solo aplica bajo 640 px', () => {
    render(card(0));

    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(body()).toHaveClass('max-sm:hidden');
    expect(toggle()).toHaveClass('sm:hidden');
  });

  it('abre cuando los pendientes llegan tarde, con su contador nombrado', () => {
    const { rerender } = render(card(0));

    rerender(card(2));

    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(toggle()).toHaveAccessibleName('Empresa 2 pendientes');
    expect(body()).not.toHaveClass('max-sm:hidden');
  });

  it('los pendientes tardíos no pisan la elección de la persona', () => {
    const { rerender } = render(card(0));
    fireEvent.click(toggle());
    fireEvent.click(toggle());

    rerender(card(1));

    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
  });
});
