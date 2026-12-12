import { render } from '@testing-library/react';
import { Button, Input, interactiveFocusClassName } from '@iwana/ui';
import { FORM_INPUT_CLASS } from './form-styles';

describe('primitives dark (DS-DARK-FIELD / FOCUS / MUTED)', () => {
  it('interactiveFocusClassName usa el foco único ring-focus y conserva offset surface-2', () => {
    // contrato 2026-12-08 §2.4: un solo foco `--color-focus` (primary en claro, primary-300 en oscuro vía token)
    expect(interactiveFocusClassName).toContain('focus-visible:ring-2');
    expect(interactiveFocusClassName).toContain('focus-visible:ring-focus');
    expect(interactiveFocusClassName).toContain('dark:focus-visible:ring-offset-dark-surface-2');
    expect(interactiveFocusClassName).not.toContain('ring-iwana-primary');
  });

  it('Input usa borde line-control, placeholder neutral-400 en dark y foco de campo ring-focus', () => {
    const { container } = render(<Input aria-label="Campo" placeholder="Escribe" />);
    const input = container.querySelector('input');
    // contrato 2026-12-08 §3.2: borde `line-control` (neutral-600 en los dos temas), placeholder y foco de campo (§2.4)
    expect(input?.className).toContain('border-line-control');
    expect(input?.className).toContain('dark:placeholder:text-iwana-neutral-400');
    expect(input?.className).toContain('focus-visible:border-focus');
    expect(input?.className).toContain('focus-visible:ring-focus');
    expect(input?.className).not.toContain('dark:border-dark-border-2');
  });

  it('Button base incluye el foco único ring-focus y offset surface-2 en dark', () => {
    const { getByRole } = render(<Button type="button">Guardar</Button>);
    // contrato 2026-12-08 §2.4: el anillo de foco es `ring-focus` (token que cambia a primary-300 en oscuro)
    expect(getByRole('button').className).toContain('focus-visible:ring-focus');
    expect(getByRole('button').className).toContain(
      'dark:focus-visible:ring-offset-dark-surface-2',
    );
  });

  it('FORM_INPUT_CLASS identifica el control con neutral-600 y placeholder muted AA', () => {
    expect(FORM_INPUT_CLASS).toContain('dark:border-iwana-neutral-600');
    expect(FORM_INPUT_CLASS).toContain('dark:placeholder:text-gray-400');
    expect(FORM_INPUT_CLASS).not.toMatch(/dark:border-dark-border(?!-)/);
  });

  it('Input disabled queda deshabilitado, atenuado al 50 % y sin gris-500 en dark', () => {
    const { container } = render(<Input aria-label="Campo" disabled />);
    const input = container.querySelector('input');
    // contrato 2026-12-08 §3.2: disabled = `opacity-50` + fondo propio; ya no fija un color de texto muted
    expect(input).toBeDisabled();
    expect(input?.className).toContain('disabled:opacity-50');
    expect(input?.className).toContain('dark:disabled:bg-dark-surface-3');
    expect(input?.className).not.toContain('dark:disabled:text-gray-500');
  });
});
