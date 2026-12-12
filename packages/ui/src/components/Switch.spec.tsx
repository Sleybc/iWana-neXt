/** @jest-environment jsdom */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Switch } from './Switch';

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

const control = () => container.querySelector<HTMLButtonElement>('[role="switch"]')!;

describe('Switch', () => {
  it('es un botón con rol switch, aria-checked y nombre propio', () => {
    act(() =>
      root.render(
        <>
          <p id="fila">Avisar por correo</p>
          <Switch checked={false} aria-labelledby="fila" aria-describedby="ayuda" />
        </>,
      ),
    );

    expect(control().tagName).toBe('BUTTON');
    expect(control().type).toBe('button');
    expect(control().getAttribute('aria-checked')).toBe('false');
    expect(control().getAttribute('aria-labelledby')).toBe('fila');
    expect(control().getAttribute('aria-describedby')).toBe('ayuda');
  });

  it('el clic alterna pidiendo el valor contrario', () => {
    function Harness({ onChange }: { onChange: (next: boolean) => void }) {
      const [checked, setChecked] = useState(false);
      return (
        <Switch
          checked={checked}
          aria-label="Avisar"
          onCheckedChange={(next) => {
            onChange(next);
            setChecked(next);
          }}
        />
      );
    }
    const onChange = jest.fn();
    act(() => root.render(<Harness onChange={onChange} />));

    act(() => control().click());
    expect(control().getAttribute('aria-checked')).toBe('true');
    act(() => control().click());
    expect(onChange.mock.calls).toEqual([[true], [false]]);
  });

  it('encendido muestra el visto además de la posición; apagado no', () => {
    act(() => root.render(<Switch checked aria-label="Avisar" />));
    expect(control().querySelector('svg.lucide-check')).not.toBeNull();
    expect(control().innerHTML).toContain('translate-x-5');

    act(() => root.render(<Switch checked={false} aria-label="Avisar" />));
    expect(control().querySelector('svg')).toBeNull();
    expect(control().innerHTML).not.toContain('translate-x-5');
  });

  it('ocupado: aria-busy, spinner en lugar del visto, conserva el valor y un clic se ignora', () => {
    const onChange = jest.fn();
    act(() => root.render(<Switch checked busy aria-label="Avisar" onCheckedChange={onChange} />));

    expect(control().getAttribute('aria-busy')).toBe('true');
    expect(control().getAttribute('aria-checked')).toBe('true');
    expect(control().querySelector('svg.lucide-loader-circle')).not.toBeNull();
    expect(control().querySelector('svg.lucide-check')).toBeNull();
    expect(control().className).toContain('cursor-progress');
    expect(control().innerHTML).toContain('motion-reduce:animate-none');

    act(() => control().click());
    expect(onChange).not.toHaveBeenCalled();
    expect(control().disabled).toBe(false);
  });

  it('solo lectura: aria-readonly, sin atenuar y sin respuesta al clic', () => {
    const onChange = jest.fn();
    act(() =>
      root.render(<Switch checked readOnly aria-label="Avisar" onCheckedChange={onChange} />),
    );

    expect(control().getAttribute('aria-readonly')).toBe('true');
    expect(control().className).not.toContain('opacity-50');
    act(() => control().click());
    expect(onChange).not.toHaveBeenCalled();
  });

  it('inactivo: atributo disabled, opacity-50 y sin respuesta', () => {
    const onChange = jest.fn();
    act(() =>
      root.render(
        <Switch checked={false} disabled aria-label="Avisar" onCheckedChange={onChange} />,
      ),
    );

    expect(control().disabled).toBe(true);
    expect(control().className).toContain('opacity-50');
    act(() => control().click());
    expect(onChange).not.toHaveBeenCalled();
  });

  it('un solo anillo de foco, en la pista; la zona mide 44 px', () => {
    act(() => root.render(<Switch checked={false} aria-label="Avisar" />));

    expect(control().className).toContain('h-11');
    expect(control().className).toContain('w-11');
    expect(control().className).toContain('outline-none');
    expect(control().firstElementChild?.className).toContain('group-focus-visible:ring-focus');
    expect(control().className).not.toContain('ring-');
  });

  it('respeta un onClick propio que cancela el cambio', () => {
    const onChange = jest.fn();
    act(() =>
      root.render(
        <Switch
          checked={false}
          aria-label="Avisar"
          onClick={(event) => event.preventDefault()}
          onCheckedChange={onChange}
        />,
      ),
    );

    act(() => control().click());
    expect(onChange).not.toHaveBeenCalled();
  });
});
