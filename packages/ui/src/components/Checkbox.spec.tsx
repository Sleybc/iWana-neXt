/** @jest-environment jsdom */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Checkbox, CheckboxGroup } from './Checkbox';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const input = (name: string) => {
  const found = Array.from(
    container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
  ).find(
    (item) =>
      item.closest('label')?.textContent === name || item.getAttribute('aria-label') === name,
  );
  if (!found) throw new Error(`No existe la casilla ${name}`);
  return found;
};

describe('Checkbox', () => {
  it('es la casilla nativa con nombre por etiqueta visible o por aria-label', () => {
    act(() =>
      root.render(
        <>
          <Checkbox label="Acepto" />
          <Checkbox aria-label="Seleccionar Suscriptor 1042" />
        </>,
      ),
    );

    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    expect(container.querySelector('label')?.textContent).toBe('Acepto');
    expect(input('Seleccionar Suscriptor 1042').type).toBe('checkbox');
  });

  it('alterna con el clic y avisa el cambio', () => {
    const onChange = jest.fn();
    function Harness() {
      const [checked, setChecked] = useState(false);
      return (
        <Checkbox
          label="Acepto"
          checked={checked}
          onChange={(event) => {
            onChange(event.target.checked);
            setChecked(event.target.checked);
          }}
        />
      );
    }
    act(() => root.render(<Harness />));

    act(() => input('Acepto').click());
    expect(input('Acepto').checked).toBe(true);
    act(() => input('Acepto').click());
    expect(onChange.mock.calls).toEqual([[true], [false]]);
  });

  it('asigna indeterminate por propiedad, lo repone tras un clic mientras la prop siga y cambia a guion', () => {
    function Harness() {
      const [, setClicks] = useState(0);
      return (
        <Checkbox
          aria-label="Todos"
          indeterminate
          onChange={() => setClicks((count) => count + 1)}
        />
      );
    }
    act(() => root.render(<Harness />));
    const box = input('Todos');

    expect(box.indeterminate).toBe(true);
    expect(box.hasAttribute('indeterminate')).toBe(false);
    expect(container.querySelector('svg.lucide-minus')).not.toBeNull();
    expect(container.querySelector('svg.lucide-check')).toBeNull();

    act(() => box.click());
    expect(box.indeterminate).toBe(true);
  });

  it('inactiva: no cambia, atenúa y marca la etiqueta como no operable', () => {
    const onChange = jest.fn();
    act(() => root.render(<Checkbox label="Bloqueada" disabled onChange={onChange} />));
    const box = input('Bloqueada');

    act(() => box.click());
    expect(box.disabled).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
    expect(box.className).toContain('disabled:opacity-50');
    expect(container.querySelector('label')?.className).toContain('cursor-not-allowed');
  });

  it('con error expone aria-invalid y estilo de error; el foco usa el anillo compartido', () => {
    act(() => root.render(<Checkbox aria-label="Términos" aria-invalid />));
    const box = input('Términos');

    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(box.className).toContain('aria-invalid:border-error-600');
    expect(box.className).toContain('focus-visible:ring-focus');
  });

  it('la zona táctil mide 32 px y 44 px con puntero grueso', () => {
    act(() => root.render(<Checkbox aria-label="Zona" />));
    const zone = input('Zona').parentElement;

    expect(zone?.className).toContain('size-8');
    expect(zone?.className).toContain('pointer-coarse:size-11');
  });
});

const OPTIONS = [
  { value: 'contacto', label: 'Datos de contacto' },
  { value: 'facturacion', label: 'Datos de facturación' },
  { value: 'bloqueada', label: 'Otra', disabled: true },
];

function GroupHarness({ error }: { error?: string }) {
  const [value, setValue] = useState<string[]>([]);
  return (
    <form>
      <CheckboxGroup
        legend="Categorías afectadas"
        options={OPTIONS}
        value={value}
        onValueChange={setValue}
        required
        name="categorias"
        helperText="Marca todas las que apliquen."
        {...(error ? { error } : {})}
      />
    </form>
  );
}

describe('CheckboxGroup', () => {
  it('es un fieldset posicionado con leyenda, y el control .sr-only vive dentro', () => {
    act(() => root.render(<GroupHarness />));
    const fieldset = container.querySelector('fieldset');
    const control = container.querySelector<HTMLInputElement>('input.sr-only');

    expect(fieldset?.querySelector('legend')?.textContent).toContain('Categorías afectadas');
    expect(fieldset?.className).toContain('relative');
    expect(control && fieldset?.contains(control)).toBe(true);
    expect(control?.getAttribute('aria-hidden')).toBe('true');
    expect(control?.tabIndex).toBe(-1);
    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(3);
  });

  it('un grupo requerido y vacío no valida; marcar una casilla lo valida y el valor es único', () => {
    act(() => root.render(<GroupHarness />));
    const form = container.querySelector('form') as HTMLFormElement;
    const control = container.querySelector<HTMLInputElement>('input.sr-only')!;

    expect(form.checkValidity()).toBe(false);
    act(() => input('Datos de contacto').click());
    act(() => input('Datos de facturación').click());
    expect(control.value).toBe('contacto,facturacion');
    expect(control.name).toBe('categorias');
    expect(form.checkValidity()).toBe(true);

    act(() => input('Datos de contacto').click());
    expect(control.value).toBe('facturacion');
  });

  it('el error del grupo se anuncia, describe al fieldset y marca las casillas', () => {
    act(() => root.render(<GroupHarness error="Elige al menos una categoría." />));
    const fieldset = container.querySelector('fieldset')!;
    const error = container.querySelector('[role="alert"]');

    expect(error?.textContent).toContain('Elige al menos una categoría.');
    expect(fieldset.getAttribute('aria-describedby')).toBe(error?.id);
    expect(fieldset.getAttribute('aria-invalid')).toBe('true');
    expect(input('Datos de contacto').getAttribute('aria-invalid')).toBe('true');
    expect(container.textContent).not.toContain('Marca todas las que apliquen.');
  });

  it('muestra la ayuda sin error y deja las opciones inactivas sin operar', () => {
    act(() => root.render(<GroupHarness />));

    expect(container.textContent).toContain('Marca todas las que apliquen.');
    expect(input('Otra').disabled).toBe(true);
  });
});

describe('Checkbox size="lg" (v2.39, A)', () => {
  const zone = () => container.querySelector('label > span') as HTMLElement;
  const box = () => container.querySelector('input') as HTMLInputElement;

  it('la zona de toque es size-11 con cualquier puntero y la casilla visible sigue en size-5', () => {
    act(() => root.render(<Checkbox label="Acepto" size="lg" />));
    expect(zone().className).toMatch(/(?<![:-])size-11\b/);
    expect(zone().className).not.toContain('size-8');
    expect(box().className).toContain('size-5');
  });

  it('sin size conserva 32 px con 44 táctil', () => {
    act(() => root.render(<Checkbox label="Acepto" />));
    expect(zone().className).toContain('size-8 pointer-coarse:size-11');
  });

  it('CheckboxGroup lo aplica a todas sus casillas', () => {
    act(() =>
      root.render(
        <CheckboxGroup
          legend="Canales"
          size="lg"
          options={[
            { value: 'a', label: 'Correo' },
            { value: 'b', label: 'Teléfono' },
          ]}
          value={[]}
          onValueChange={() => undefined}
        />,
      ),
    );
    const zones = container.querySelectorAll('label > span:first-child');
    expect(zones).toHaveLength(2);
    zones.forEach((item) => expect(item.className).toMatch(/(?<![:-])size-11\b/));
  });
});
