/** @jest-environment jsdom */
import { act, createRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { OperationalSidePeek } from './OperationalSidePeek';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
  jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.restoreAllMocks();
});

describe('OperationalSidePeek: contenedor accesible', () => {
  it('el panel es un div con role="dialog" y no un aside (axe aria-allowed-role)', () => {
    act(() =>
      root.render(
        <OperationalSidePeek open onOpenChange={() => undefined} title="Ficha" footer={<p>Pie</p>}>
          <p>Contenido</p>
        </OperationalSidePeek>,
      ),
    );
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.tagName).toBe('DIV');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(document.querySelector('aside')).toBeNull();
    // §2.3: el side peek es capa superior y lleva `overlay`; `soft` es de la superficie en reposo y en oscuro es nula.
    expect(dialog?.className).toContain('shadow-iwana-overlay');
    expect(dialog?.className).not.toContain('shadow-iwana-soft');
  });

  it('la cabecera y el pie no son landmarks banner ni contentinfo', () => {
    act(() =>
      root.render(
        <OperationalSidePeek open onOpenChange={() => undefined} title="Ficha" footer={<p>Pie</p>}>
          <p>Contenido</p>
        </OperationalSidePeek>,
      ),
    );
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.querySelector('header, footer')).toBeNull();
  });

  it('size: sin valor 32 rem; wide y lg (v2.39) 48 rem; xl (v2.42, §3.41.12) 48 rem desde md y 56 rem desde lg', () => {
    const panelClass = (size?: 'default' | 'wide' | 'lg' | 'xl') => {
      act(() =>
        root.render(
          <OperationalSidePeek
            open
            onOpenChange={() => undefined}
            title="Ficha"
            {...(size ? { size } : {})}
          >
            <p>Contenido</p>
          </OperationalSidePeek>,
        ),
      );
      return document.querySelector('[role="dialog"]')?.className ?? '';
    };
    expect(panelClass()).not.toContain('max-w-[48rem]');
    expect(panelClass('default')).not.toContain('max-w-[48rem]');
    expect(panelClass('wide')).toContain('md:max-w-[48rem]');
    expect(panelClass('lg')).toContain('md:max-w-[48rem]');
    // §3.41.12 y CA 4 de la ficha (mod05, :220): 768 px bajo `lg`, 896 px desde `lg`.
    expect(panelClass('xl')).toContain('md:max-w-[48rem]');
    expect(panelClass('xl')).toContain('lg:max-w-[56rem]');
    expect(panelClass('xl')).not.toContain('md:max-w-[56rem]');
    expect(panelClass('lg')).not.toContain('lg:max-w-[56rem]');
    expect(panelClass('wide')).not.toContain('lg:max-w-[56rem]');
  });
});

describe('OperationalSidePeek titleRef (v2.39, D)', () => {
  const peek = (titleRef?: React.Ref<HTMLHeadingElement>) =>
    act(() =>
      root.render(
        <OperationalSidePeek
          open
          onOpenChange={() => undefined}
          title="Ficha"
          {...(titleRef ? { titleRef } : {})}
        >
          <p>Contenido</p>
        </OperationalSidePeek>,
      ),
    );

  it('expone el h2 y le pone tabIndex -1 solo cuando se pasa titleRef', () => {
    const ref = createRef<HTMLHeadingElement>();
    peek(ref);
    const h2 = document.querySelector('h2') as HTMLHeadingElement;
    expect(ref.current).toBe(h2);
    expect(h2.getAttribute('tabindex')).toBe('-1');
  });

  it('sin titleRef el h2 no es enfocable', () => {
    peek();
    expect(document.querySelector('h2')?.hasAttribute('tabindex')).toBe(false);
  });
});

describe('OperationalSidePeek: cabecera', () => {
  it.each([
    [undefined, 'items-center'],
    ['Detalle', 'items-start'],
  ])('con descripción %s alinea el título y la × con %s', (description, expected) => {
    act(() =>
      root.render(
        <OperationalSidePeek
          open
          onOpenChange={() => undefined}
          title="Panel"
          description={description}
        >
          <p>Contenido</p>
        </OperationalSidePeek>,
      ),
    );
    const header = document.querySelector('h2')?.parentElement?.parentElement;
    expect(header?.className.split(' ')).toContain(expected);
  });
});

describe('OperationalSidePeek: cuerpo desplazable con teclado (WCAG 2.1.1)', () => {
  // jsdom no maqueta: el desborde se simula sobre el prototipo y ResizeObserver se dispara a mano.
  let overflow = true;
  let notifyResize: () => void = () => undefined;
  const originalResizeObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    overflow = true;
    jest
      .spyOn(Element.prototype, 'scrollHeight', 'get')
      .mockImplementation(() => (overflow ? 500 : 100));
    jest.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() => 100);
    globalThis.ResizeObserver = class {
      constructor(callback: ResizeObserverCallback) {
        notifyResize = () => callback([], this as unknown as ResizeObserver);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    globalThis.ResizeObserver = originalResizeObserver;
  });

  const render = (children: React.ReactNode, footer?: React.ReactNode) =>
    act(() =>
      root.render(
        <OperationalSidePeek open onOpenChange={() => undefined} title="Ficha" footer={footer}>
          {children}
        </OperationalSidePeek>,
      ),
    );
  const body = () => document.querySelector('[role="dialog"] .overflow-y-auto') as HTMLDivElement;
  const tab = (shiftKey = false) => {
    const event = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey,
      bubbles: true,
      cancelable: true,
    });
    act(() => void document.activeElement?.dispatchEvent(event));
    return event.defaultPrevented;
  };

  it('si desborda sin nada alcanzable, se enfoca, es región con el nombre del título y tiene foco visible', () => {
    render(<p>Datos eliminados</p>);
    expect(body().getAttribute('tabindex')).toBe('0');
    expect(body().getAttribute('role')).toBe('region');
    expect(body().getAttribute('aria-labelledby')).toBe(document.querySelector('h2')?.id);
    expect(body().className).toContain('focus-visible:ring-focus');
  });

  it('con un control dentro o sin desborde no añade una parada de Tab', () => {
    render(<button type="button">Acción</button>);
    expect(body().hasAttribute('tabindex')).toBe(false);
    overflow = false;
    render(<p>Corto</p>);
    expect(body().hasAttribute('tabindex')).toBe(false);
    expect(body().hasAttribute('role')).toBe(false);
  });

  it('los controles de un `<fieldset disabled>` no cuentan; los de uno habilitado sí', async () => {
    const form = (disabled: boolean) => (
      <fieldset disabled={disabled}>
        <input aria-label="Plazo" />
      </fieldset>
    );
    render(form(true));
    expect(body().getAttribute('tabindex')).toBe('0');
    await act(async () => void render(form(false)));
    expect(body().hasAttribute('tabindex')).toBe(false);
  });

  it('reacciona a los cambios de tamaño', () => {
    overflow = false;
    render(<p>Datos</p>);
    overflow = true;
    act(() => notifyResize());
    expect(body().getAttribute('tabindex')).toBe('0');
  });

  it('reacciona al contenido que cambia sin re-renderizar el panel', async () => {
    let load: (node: React.ReactNode) => void = () => undefined;
    function Async() {
      const [node, setNode] = useState<React.ReactNode>(<button type="button">Cargando</button>);
      load = setNode;
      return <>{node}</>;
    }
    render(<Async />);
    expect(body().hasAttribute('tabindex')).toBe(false);
    await act(async () => load(<p>Datos eliminados</p>));
    expect(body().getAttribute('tabindex')).toBe('0');
    await act(async () => load(<a href="/detalle">Detalle</a>));
    expect(body().hasAttribute('tabindex')).toBe(false);
  });

  it('no cambia el foco inicial: sigue en la × aunque el cuerpo sea enfocable', () => {
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 1;
    });
    render(<p>Datos</p>);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Cerrar');
  });

  it('la trampa de Tab incluye el cuerpo en los dos sentidos', () => {
    render(<p>Datos</p>);
    const close = document.querySelector<HTMLButtonElement>('button[aria-label="Cerrar"]')!;
    // Sin pie el cuerpo es el último: Tab vuelve a la × y Shift+Tab desde la × llega al cuerpo.
    act(() => body().focus());
    expect(tab()).toBe(true);
    expect(document.activeElement).toBe(close);
    expect(tab(true)).toBe(true);
    expect(document.activeElement).toBe(body());
    // Desde la × hacia delante avanza el navegador: no es el último, no se intercepta.
    act(() => close.focus());
    expect(tab()).toBe(false);
  });
});
