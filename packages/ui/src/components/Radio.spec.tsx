/** @jest-environment jsdom */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Radio, RadioGroup } from './Radio';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const radios = () =>
  Array.from(container.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
const group = () => container.querySelector<HTMLElement>('[role="radiogroup"]');

function Harness({ onChange = jest.fn(), disabled = false, invalid = false }) {
  const [value, setValue] = useState<string | undefined>('auto');
  return (
    <RadioGroup
      legend="Dirección IP"
      value={value}
      onValueChange={(next) => {
        onChange(next);
        setValue(next);
      }}
      disabled={disabled}
      invalid={invalid}
    >
      <Radio value="auto" label="Asignar automáticamente" />
      <Radio value="manual" label="Elegir dirección manual" description="La escribes tú." />
    </RadioGroup>
  );
}

describe('RadioGroup y Radio (§3.41.3)', () => {
  it('es un radiogroup nombrado por su leyenda con radios nativos del mismo name', () => {
    act(() => root.render(<Harness />));
    expect(group()?.getAttribute('aria-labelledby')).toBeTruthy();
    expect(
      document.getElementById(group()?.getAttribute('aria-labelledby') ?? '')?.textContent,
    ).toBe('Dirección IP');
    expect(radios()).toHaveLength(2);
    expect(new Set(radios().map((radio) => radio.name)).size).toBe(1);
    expect(radios()[0]?.name).not.toBe('');
  });

  it('CA-1: una sola opción marcada y el clic cambia la opción y el valor', () => {
    const onChange = jest.fn();
    act(() => root.render(<Harness onChange={onChange} />));
    expect(radios().map((radio) => radio.checked)).toEqual([true, false]);
    act(() => radios()[1]?.click());
    expect(onChange).toHaveBeenCalledWith('manual');
    expect(radios().map((radio) => radio.checked)).toEqual([false, true]);
  });

  it('el nombre accesible de cada radio es su etiqueta y la descripción va dentro de la etiqueta', () => {
    act(() => root.render(<Harness />));
    expect(radios()[1]?.closest('label')?.textContent).toBe(
      'Elegir dirección manualLa escribes tú.',
    );
  });

  it('con aria-label y sin etiqueta (celda de tabla) conserva el nombre y no pinta texto', () => {
    act(() => root.render(<Radio value="a" aria-label="Adjudicar Producto 1 a Proveedor 1" />));
    expect(radios()[0]?.getAttribute('aria-label')).toBe('Adjudicar Producto 1 a Proveedor 1');
    expect(container.querySelector('label')?.textContent).toBe('');
  });

  it('fuera de un grupo acepta los atributos nativos (name, checked y cambio)', () => {
    const onChange = jest.fn();
    act(() =>
      root.render(
        <Radio value="a" name="fila-1" aria-label="A" checked={false} onChange={onChange} />,
      ),
    );
    expect(radios()[0]?.name).toBe('fila-1');
    act(() => radios()[0]?.click());
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('CA-2: marcado = disco lleno (peer-checked) y libre = vacío, con token en claro y oscuro', () => {
    act(() => root.render(<Harness />));
    const input = radios()[0];
    expect(input?.className).toContain('appearance-none');
    expect(input?.className).toContain('border-line-control');
    expect(input?.className).toContain('checked:border-iwana-primary');
    expect(input?.className).toContain('dark:checked:border-iwana-primary-300');
    const disc = input?.nextElementSibling;
    expect(disc?.className).toContain('peer-checked:block');
    expect(disc?.className).toContain('hidden');
    expect(disc?.className).toContain('size-2.5');
    expect(disc?.className).toContain('dark:bg-iwana-primary-300');
  });

  it('CA-4 y CA-5: foco con ring-focus y área de 44 px con puntero grueso sin crecer el círculo', () => {
    act(() => root.render(<Harness />));
    expect(radios()[0]?.className).toContain('focus-visible:ring-focus');
    expect(radios()[0]?.className).toContain('size-5');
    expect(radios()[0]?.parentElement?.className).toContain('pointer-coarse:size-11');
  });

  it('disabled en el grupo deshabilita los radios; invalid pone aria-invalid', () => {
    act(() => root.render(<Harness disabled invalid />));
    expect(radios().every((radio) => radio.disabled)).toBe(true);
    expect(radios().every((radio) => radio.getAttribute('aria-invalid') === 'true')).toBe(true);
    expect(group()?.getAttribute('aria-invalid')).toBe('true');
  });

  it('sin leyenda toma el aria-label y admite orientación horizontal', () => {
    act(() =>
      root.render(
        <RadioGroup
          aria-label="Modo"
          value="a"
          onValueChange={() => undefined}
          orientation="horizontal"
        >
          <Radio value="a" label="A" />
        </RadioGroup>,
      ),
    );
    expect(group()?.getAttribute('aria-label')).toBe('Modo');
    expect(group()?.querySelector('div')?.className).toContain('flex-row');
  });
});

describe('RadioGroup en píldoras (appearance="chip")', () => {
  it('conserva radios nativos sin valor previo y marca el elegido', () => {
    const onChange = jest.fn();
    act(() =>
      root.render(
        <RadioGroup appearance="chip" legend="Canal" value={undefined} onValueChange={onChange}>
          <Radio value="a" label="Llamada" />
          <Radio value="b" label="Correo" />
        </RadioGroup>,
      ),
    );
    expect(radios().map((radio) => radio.checked)).toEqual([false, false]);
    expect(new Set(radios().map((radio) => radio.name)).size).toBe(1);
    expect(radios()[0]!.closest('label')?.className).toContain('rounded-full');
    act(() => radios()[1]!.click());
    expect(onChange).toHaveBeenCalledWith('b');
  });
});
