/** @jest-environment jsdom */
import { act, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { SegmentedControl, type SegmentedControlProps } from './SegmentedControl';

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

const OPTIONS = [
  { value: 'cómoda', label: 'Cómoda' },
  { value: 'media', label: 'Media', disabled: true },
  { value: 'compacta', label: 'Compacta' },
];

type Props = Partial<Omit<SegmentedControlProps, 'options'>> & {
  options?: SegmentedControlProps['options'];
};

function Harness({ onValueChange, ...props }: Props) {
  const [value, setValue] = useState(props.value ?? 'cómoda');
  return (
    <SegmentedControl
      aria-label="Densidad de filas"
      options={OPTIONS}
      {...props}
      value={value}
      onValueChange={(next) => {
        onValueChange?.(next);
        setValue(next);
      }}
    />
  );
}

const mount = (props: Props = {}) => act(() => root.render(<Harness {...props} />));
const radio = (label: string) => {
  const found = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]')).find(
    (item) => item.textContent === label,
  );
  if (!found) throw new Error(`No existe la opción ${label}`);
  return found;
};
const press = (label: string, key: string) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  act(() => {
    radio(label).focus();
    radio(label).dispatchEvent(event);
  });
  return event;
};

describe('SegmentedControl', () => {
  it('es un radiogroup con nombre y radios con aria-checked', () => {
    mount();
    const group = container.querySelector('[role="radiogroup"]');

    expect(group?.getAttribute('aria-label')).toBe('Densidad de filas');
    expect(container.querySelectorAll('[role="radio"]')).toHaveLength(3);
    expect(radio('Cómoda').getAttribute('aria-checked')).toBe('true');
    expect(radio('Compacta').getAttribute('aria-checked')).toBe('false');
  });

  it('en un formulario se nombra por aria-labelledby y se describe por aria-describedby', () => {
    act(() =>
      root.render(
        <>
          <span id="campo">Formato</span>
          <SegmentedControl
            aria-labelledby="campo"
            aria-describedby="ayuda"
            options={OPTIONS}
            value="cómoda"
            onValueChange={() => undefined}
          />
        </>,
      ),
    );
    const group = container.querySelector('[role="radiogroup"]');

    expect(group?.getAttribute('aria-labelledby')).toBe('campo');
    expect(group?.getAttribute('aria-describedby')).toBe('ayuda');
    expect(group?.getAttribute('aria-label')).toBeNull();
  });

  it('un clic selecciona la opción', () => {
    const onValueChange = jest.fn();
    mount({ onValueChange });

    act(() => radio('Compacta').click());
    expect(onValueChange).toHaveBeenCalledWith('compacta');
    expect(radio('Compacta').getAttribute('aria-checked')).toBe('true');
  });

  it('solo el ítem seleccionado es tabulable', () => {
    mount();

    expect(radio('Cómoda').tabIndex).toBe(0);
    expect(radio('Compacta').tabIndex).toBe(-1);
  });

  it('las flechas mueven y seleccionan, saltan las inactivas y dan la vuelta', () => {
    const onValueChange = jest.fn();
    mount({ onValueChange });

    const forward = press('Cómoda', 'ArrowRight');
    expect(forward.defaultPrevented).toBe(true);
    expect(onValueChange).toHaveBeenLastCalledWith('compacta');
    expect(document.activeElement).toBe(radio('Compacta'));

    press('Compacta', 'ArrowRight');
    expect(onValueChange).toHaveBeenLastCalledWith('cómoda');
    press('Cómoda', 'ArrowLeft');
    expect(onValueChange).toHaveBeenLastCalledWith('compacta');
    press('Compacta', 'ArrowUp');
    expect(onValueChange).toHaveBeenLastCalledWith('cómoda');
    press('Cómoda', 'ArrowDown');
    expect(onValueChange).toHaveBeenLastCalledWith('compacta');
  });

  it('Inicio y Fin van a los extremos operables', () => {
    const onValueChange = jest.fn();
    mount({ onValueChange, value: 'compacta' });

    press('Compacta', 'Home');
    expect(onValueChange).toHaveBeenLastCalledWith('cómoda');
    press('Cómoda', 'End');
    expect(onValueChange).toHaveBeenLastCalledWith('compacta');
  });

  it('una opción inactiva no se opera y se atenúa', () => {
    const onValueChange = jest.fn();
    mount({ onValueChange });

    expect(radio('Media').disabled).toBe(true);
    expect(radio('Media').className).toContain('disabled:opacity-50');
    act(() => radio('Media').click());
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('con el grupo inactivo ninguna opción responde', () => {
    mount({ disabled: true });

    expect(
      Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]')).every(
        (item) => item.disabled,
      ),
    ).toBe(true);
  });

  it('sin valor válido el primer ítem operable entra por tabulación', () => {
    act(() =>
      root.render(
        <SegmentedControl
          aria-label="Modo"
          options={OPTIONS}
          value=""
          onValueChange={() => undefined}
        />,
      ),
    );

    expect(radio('Cómoda').tabIndex).toBe(0);
  });

  it('forma, tamaño y apilado: pill redondea todo; sm 28 px; apila bajo sm', () => {
    mount({ shape: 'pill', size: 'sm' });
    const group = container.querySelector('[role="radiogroup"]')!;

    expect(group.className).toContain('rounded-full');
    expect(group.className).toContain('max-sm:flex-col');
    expect(radio('Cómoda').className).toContain('rounded-full');
    expect(radio('Cómoda').className).toContain('h-7');
    expect(radio('Cómoda').className).toContain('pointer-coarse:h-10');

    mount({ shape: 'default', size: 'md' });
    expect(container.querySelector('[role="radiogroup"]')?.className).toContain('rounded-xl');
    expect(radio('Cómoda').className).toContain('h-9');
  });

  it('el activo se distingue por peso, color y borde, no solo por tinte; el foco va dentro', () => {
    mount();

    expect(radio('Cómoda').className).toContain('font-semibold');
    expect(radio('Cómoda').className).toContain('border-iwana-neutral-300');
    expect(radio('Compacta').className).not.toContain('font-semibold');
    expect(radio('Cómoda').className).toContain('focus-visible:ring-inset');
  });
  describe('wrap (v2.36, §3.9)', () => {
    const group = () => container.querySelector('[role="radiogroup"]') as HTMLElement;

    it('por defecto apila bajo sm y no desplaza', () => {
      mount();
      expect(group().className).toContain('max-sm:flex-col');
      expect(group().className).not.toContain('overflow-x-auto');
      expect(radio('Cómoda').className).not.toContain('shrink-0');
    });

    it('scroll deja una fila desplazable bajo sm y los ítems no se encogen', () => {
      mount({ wrap: 'scroll' });
      expect(group().className).not.toContain('max-sm:flex-col');
      expect(group().className).toContain('max-sm:max-w-full');
      expect(group().className).toContain('max-sm:overflow-x-auto');
      expect(radio('Cómoda').className).toContain('shrink-0');
      expect(radio('Cómoda').className).toContain('whitespace-nowrap');
    });

    it('scroll: la flecha lleva el foco al ítem y lo desplaza a la vista', () => {
      mount({ wrap: 'scroll' });
      const target = radio('Compacta');
      const scrollIntoView = jest.fn();
      target.scrollIntoView = scrollIntoView as unknown as typeof target.scrollIntoView;
      press('Cómoda', 'ArrowRight');
      expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ inline: 'nearest' }));
    });

    // v2.42 §3.9 CA 2: jsdom no maqueta; se simulan las medidas del grupo y de la opción elegida.
    const stubLayout = (checked: string, item: { left: number; right: number }) => {
      const g = group();
      Object.defineProperty(g, 'scrollWidth', { configurable: true, value: 400 });
      Object.defineProperty(g, 'clientWidth', { configurable: true, value: 200 });
      g.getBoundingClientRect = () => ({ left: 0, right: 200 }) as DOMRect;
      radio(checked).getBoundingClientRect = () => item as DOMRect;
    };

    it('scroll: al montar con la última elegida no llama a scrollIntoView (no mueve la página)', () => {
      const scrollIntoView = jest.fn();
      const proto = Element.prototype as { scrollIntoView?: unknown };
      const original = proto.scrollIntoView;
      proto.scrollIntoView = scrollIntoView;
      try {
        mount({ wrap: 'scroll', value: 'compacta' });
        expect(scrollIntoView).not.toHaveBeenCalled();
      } finally {
        proto.scrollIntoView = original;
      }
    });

    it('scroll: al cambiar el valor desde fuera desplaza el grupo hasta la elegida', () => {
      function Outside({ value }: { value: string }) {
        return (
          <SegmentedControl
            aria-label="Densidad de filas"
            options={OPTIONS}
            wrap="scroll"
            value={value}
            onValueChange={() => undefined}
          />
        );
      }
      act(() => root.render(<Outside value="cómoda" />));
      stubLayout('Compacta', { left: 300, right: 380 });
      act(() => root.render(<Outside value="compacta" />));
      expect(group().scrollLeft).toBe(180);
    });

    it('scroll: si la elegida ya se ve, el grupo no se mueve; stack nunca lo mueve', () => {
      function Outside({ value, wrap }: { value: string; wrap: 'scroll' | 'stack' }) {
        return (
          <SegmentedControl
            aria-label="Densidad de filas"
            options={OPTIONS}
            wrap={wrap}
            value={value}
            onValueChange={() => undefined}
          />
        );
      }
      act(() => root.render(<Outside value="cómoda" wrap="scroll" />));
      stubLayout('Compacta', { left: 100, right: 180 });
      act(() => root.render(<Outside value="compacta" wrap="scroll" />));
      expect(group().scrollLeft).toBe(0);

      act(() => root.render(<Outside value="cómoda" wrap="stack" />));
      stubLayout('Compacta', { left: 300, right: 380 });
      act(() => root.render(<Outside value="compacta" wrap="stack" />));
      expect(group().scrollLeft).toBe(0);
    });

    it('stack: el foco no desplaza', () => {
      mount();
      const target = radio('Compacta');
      const scrollIntoView = jest.fn();
      target.scrollIntoView = scrollIntoView as unknown as typeof target.scrollIntoView;
      press('Cómoda', 'ArrowRight');
      expect(scrollIntoView).not.toHaveBeenCalled();
    });
  });
});
