/** @jest-environment jsdom */
import { act } from 'react';
import type { KeyboardEvent, ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Tabs, TabsContent, TabsList, TabsTrigger, TabsNav, TabsNavLink } from './Tabs';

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

const mount = (element: ReactElement) => act(() => root.render(element));

const tab = (label: string) => {
  const found = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(
    (button) => button.textContent === label,
  );
  if (!found) throw new Error(`No existe la pestaña ${label}`);
  return found;
};

/** Pulsa la tecla sobre la pestaña y devuelve el evento para consultar `defaultPrevented`. */
const press = (label: string, key: string) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  act(() => {
    tab(label).focus();
    tab(label).dispatchEvent(event);
  });
  return event;
};

const expectActive = (label: string) => {
  expect(document.activeElement).toBe(tab(label));
  expect(tab(label).getAttribute('aria-selected')).toBe('true');
};

/** Activación manual: el foco llega a `focused` y la selección sigue en `selected`. */
const expectFocusOnly = (focused: string, selected: string) => {
  expect(document.activeElement).toBe(tab(focused));
  expect(tab(selected).getAttribute('aria-selected')).toBe('true');
  if (focused !== selected) expect(tab(focused).getAttribute('aria-selected')).toBe('false');
};

interface SampleProps {
  initial?: string;
  orientation?: 'horizontal' | 'vertical';
  disabled?: string[];
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  onValueChange?: (value: string) => void;
}

const Sample = ({
  initial = 'a',
  orientation,
  disabled = [],
  onKeyDown,
  onValueChange,
}: SampleProps) => (
  <Tabs defaultValue={initial} {...(onValueChange ? { onValueChange } : {})}>
    <TabsList
      {...(orientation ? { 'aria-orientation': orientation } : {})}
      {...(onKeyDown ? { onKeyDown } : {})}
    >
      {['a', 'b', 'c'].map((value) => (
        <TabsTrigger key={value} value={value} disabled={disabled.includes(value)}>
          {value.toUpperCase()}
        </TabsTrigger>
      ))}
    </TabsList>
    {['a', 'b', 'c'].map((value) => (
      <TabsContent key={value} value={value}>
        Panel {value}
      </TabsContent>
    ))}
  </Tabs>
);

describe('Tabs: teclado', () => {
  it.each([
    ['ArrowRight', 'A', 'B'],
    ['ArrowRight', 'C', 'A'],
    ['ArrowLeft', 'B', 'A'],
    ['ArrowLeft', 'A', 'C'],
    ['Home', 'C', 'A'],
    ['End', 'A', 'C'],
  ])('horizontal: %s desde %s lleva el foco a %s sin activarla', (key, from, to) => {
    const onValueChange = jest.fn();
    mount(<Sample initial={from.toLowerCase()} onValueChange={onValueChange} />);
    const event = press(from, key);
    expectFocusOnly(to, from);
    expect(container.querySelector('[role="tabpanel"]')?.textContent).toBe(
      `Panel ${from.toLowerCase()}`,
    );
    expect(onValueChange).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it.each([
    ['ArrowDown', 'A', 'B'],
    ['ArrowDown', 'C', 'A'],
    ['ArrowUp', 'B', 'A'],
    ['ArrowUp', 'A', 'C'],
    ['Home', 'C', 'A'],
    ['End', 'A', 'C'],
  ])('vertical: %s desde %s lleva el foco a %s sin activarla', (key, from, to) => {
    const onValueChange = jest.fn();
    mount(
      <Sample initial={from.toLowerCase()} orientation="vertical" onValueChange={onValueChange} />,
    );
    press(from, key);
    expectFocusOnly(to, from);
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it.each(['Enter', ' '])(
    '%p no lo intercepta la lista: el botón activa con su clic nativo',
    (key) => {
      const onValueChange = jest.fn();
      mount(<Sample onValueChange={onValueChange} />);
      press('A', 'ArrowRight');
      const event = press('B', key);
      expect(event.defaultPrevented).toBe(false);
      // jsdom no convierte Enter/Espacio en clic; el E2E cubre la activación nativa.
      act(() => tab('B').click());
      expectActive('B');
      expect(onValueChange).toHaveBeenCalledTimes(1);
      expect(onValueChange).toHaveBeenCalledWith('b');
    },
  );

  it.each<['horizontal' | 'vertical', string]>([
    ['horizontal', 'ArrowDown'],
    ['horizontal', 'ArrowUp'],
    ['vertical', 'ArrowRight'],
    ['vertical', 'ArrowLeft'],
  ])('%s: %s queda para el navegador', (orientation, key) => {
    mount(<Sample initial="b" orientation={orientation} />);
    const event = press('B', key);
    expectActive('B');
    expect(event.defaultPrevented).toBe(false);
  });

  it.each([
    ['ArrowRight', 'a', ['b'], 'A', 'C'],
    ['ArrowLeft', 'c', ['b'], 'C', 'A'],
    ['Home', 'c', ['a'], 'C', 'B'],
    ['End', 'a', ['c'], 'A', 'B'],
  ])('%s salta la pestaña deshabilitada', (key, initial, disabled, from, to) => {
    mount(<Sample initial={initial} disabled={disabled} />);
    press(from, key);
    expectFocusOnly(to, from);
  });

  it('respeta el preventDefault del consumidor', () => {
    const onKeyDown = jest.fn((event: KeyboardEvent<HTMLDivElement>) => event.preventDefault());
    mount(<Sample onKeyDown={onKeyDown} />);
    press('A', 'ArrowRight');
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    expectActive('A');
  });

  it('un onKeyDown del consumidor sin preventDefault no anula la navegación', () => {
    const onKeyDown = jest.fn();
    mount(<Sample onKeyDown={onKeyDown} />);
    press('A', 'ArrowRight');
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    expectFocusOnly('B', 'A');
  });

  it('el tabIndex sigue a la pestaña seleccionada, no a la enfocada', () => {
    mount(<Sample />);
    const order = () => ['A', 'B', 'C'].map((label) => tab(label).tabIndex);
    expect(order()).toEqual([0, -1, -1]);
    press('A', 'ArrowRight');
    expect(order()).toEqual([0, -1, -1]);
    act(() => tab('C').click());
    expect(order()).toEqual([-1, -1, 0]);
  });
});

describe('Tabs: sin pestaña seleccionada', () => {
  it('la primera pestaña habilitada es tabulable y, al elegir una, solo ella', () => {
    mount(<Sample initial="" />);
    const order = () => ['A', 'B', 'C'].map((label) => tab(label).tabIndex);
    expect(order()).toEqual([0, -1, -1]);

    mount(<Sample initial="" disabled={['a']} />);
    expect(order()).toEqual([-1, 0, -1]);

    act(() => tab('C').click());
    expect(order()).toEqual([-1, -1, 0]);
  });
});

describe('Tabs: lista anidada', () => {
  const outerChange = jest.fn();

  beforeEach(() => {
    outerChange.mockClear();
    mount(
      <Tabs defaultValue="a" onValueChange={outerChange}>
        <TabsList>
          <TabsTrigger value="a">A</TabsTrigger>
          <Tabs defaultValue="x">
            <TabsList aria-orientation="vertical">
              <TabsTrigger value="x">X</TabsTrigger>
              <TabsTrigger value="y">Y</TabsTrigger>
            </TabsList>
          </Tabs>
          <TabsTrigger value="b">B</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
  });

  it('la lista exterior salta las pestañas interiores', () => {
    press('A', 'ArrowRight');
    expectFocusOnly('B', 'A');
    expect(tab('X').getAttribute('aria-selected')).toBe('true');
  });

  it('la lista interior navega sin mover la exterior', () => {
    press('X', 'ArrowDown');
    expectFocusOnly('Y', 'X');
    expect(outerChange).not.toHaveBeenCalled();
  });

  it('la exterior ignora las teclas que la interior no atiende', () => {
    const event = press('X', 'ArrowRight');
    expectActive('X');
    expect(outerChange).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });
});

describe('Tabs underline: reserva del semibold (v2.36, §3.8)', () => {
  const mountUnderline = (variant: 'underline' | 'default') =>
    mount(
      <Tabs variant={variant} defaultValue="a">
        <TabsList>
          <TabsTrigger value="a">Resumen</TabsTrigger>
          <TabsTrigger value="b">Historial</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
  const reserve = () =>
    Array.from(container.querySelectorAll<HTMLElement>('[role="tab"] [aria-hidden="true"]'));

  it('cada pestaña lleva una copia semibold oculta, sin alto y sin sumar al nombre accesible', () => {
    mountUnderline('underline');
    const copies = reserve();
    expect(copies).toHaveLength(2);
    copies.forEach((copy) => {
      expect(copy.className).toContain('invisible');
      expect(copy.className).toContain('h-0');
      expect(copy.className).toContain('overflow-hidden');
      expect(copy.className).toContain('font-semibold');
    });
    const visible = container.querySelector('[role="tab"]') as HTMLElement;
    // La copia comparte celda con el texto visible y queda fuera del árbol de accesibilidad.
    expect(visible.querySelectorAll('[aria-hidden="true"]')).toHaveLength(1);
    expect(visible.querySelector('span.inline-grid')?.children).toHaveLength(2);
  });

  it('la variante por defecto no reserva nada', () => {
    mountUnderline('default');
    expect(reserve()).toHaveLength(0);
  });
});

describe('Tabs size="lg" (v2.39, A, §3.8)', () => {
  const sample = (variant: 'default' | 'underline', size?: 'md' | 'lg') => (
    <Tabs variant={variant} defaultValue="a" {...(size ? { size } : {})}>
      <TabsList>
        <TabsTrigger value="a">Uno</TabsTrigger>
        <TabsTrigger value="b">Dos</TabsTrigger>
      </TabsList>
    </Tabs>
  );

  it.each(['default', 'underline'] as const)('%s: todos los triggers miden h-11', (variant) => {
    mount(sample(variant, 'lg'));
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    expect(tabs).toHaveLength(2);
    tabs.forEach((item) => {
      expect(item.className).toMatch(/(?<![:-])h-11\b/);
      expect(item.className).not.toMatch(/(?<![:-])h-10\b/);
    });
  });

  it('sin size conserva el contrato de D3', () => {
    const first = () => container.querySelector<HTMLButtonElement>('[role="tab"]')!;
    mount(sample('underline'));
    expect(first().className).toMatch(/(?<![:-])h-10\b.*pointer-coarse:h-11/);
    mount(sample('default'));
    expect(first().className).not.toMatch(/(?<![:-])h-11\b/);
  });
});

/**
 * jsdom no trae `ResizeObserver` ni layout. El doble registra qué se observa y, como el navegador,
 * solo avisa de los elementos observados; las medidas de la lista se fijan en `metrics`.
 */
class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  readonly observed = new Set<Element>();
  readonly disconnect = jest.fn(() => this.observed.clear());
  private readonly callback: () => void;

  constructor(callback: () => void) {
    this.callback = callback;
    FakeResizeObserver.instances.push(this);
  }

  observe(target: Element) {
    this.observed.add(target);
  }

  unobserve(target: Element) {
    this.observed.delete(target);
  }

  resize(target: Element) {
    if (this.observed.has(target)) this.callback();
  }
}

describe('Tabs underline: atenuado por desborde (§3.8)', () => {
  const metrics = { scrollWidth: 0, clientWidth: 0, scrollLeft: 0 };
  const measured = ['scrollWidth', 'clientWidth', 'scrollLeft'] as const;
  const originalObserver = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;

  beforeEach(() => {
    FakeResizeObserver.instances = [];
    Object.assign(metrics, { scrollWidth: 0, clientWidth: 0, scrollLeft: 0 });
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
    // La lista es lo único que se mide: las pestañas conservan el 0 de jsdom.
    for (const key of measured) {
      Object.defineProperty(HTMLElement.prototype, key, {
        configurable: true,
        get(this: HTMLElement) {
          return this.getAttribute('role') === 'tablist' ? metrics[key] : 0;
        },
      });
    }
  });

  afterEach(() => {
    for (const key of measured)
      delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key];
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = originalObserver;
  });

  const sample = (labels: string[], variant: 'underline' | 'default' = 'underline') => (
    <Tabs variant={variant} defaultValue={labels[0] ?? ''}>
      <TabsList>
        {labels.map((label) => (
          <TabsTrigger key={label} value={label}>
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
  const list = () => container.querySelector<HTMLElement>('[role="tablist"]')!;
  // En `underline` el botón repite el texto en la copia oculta del semibold: se busca la visible.
  const underlineTab = (label: string) => {
    const found = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(
      (button) =>
        button.querySelector(':scope > span > span:not([aria-hidden])')?.textContent === label,
    );
    if (!found) throw new Error(`No existe la pestaña ${label}`);
    return found;
  };
  const fade = () => ({
    start: list().hasAttribute('data-fade-start'),
    end: list().hasAttribute('data-fade-end'),
  });
  const observedTargets = () =>
    FakeResizeObserver.instances.flatMap((observer) => Array.from(observer.observed));
  /** El navegador avisa de que `target` cambió de tamaño. */
  const resize = (target: Element) =>
    act(() => FakeResizeObserver.instances.forEach((observer) => observer.resize(target)));

  it('con desborde atenúa solo el final de la lista', () => {
    Object.assign(metrics, { scrollWidth: 300, clientWidth: 100 });
    mount(sample(['Resumen', 'Historial']));
    expect(fade()).toEqual({ start: false, end: true });
  });

  it('sin desborde no atenúa ningún lado', () => {
    Object.assign(metrics, { scrollWidth: 100, clientWidth: 100 });
    mount(sample(['Resumen', 'Historial']));
    expect(fade()).toEqual({ start: false, end: false });
  });

  it.each([
    [101, false],
    [102, true],
  ])(
    'tolera 1 px de redondeo: scrollWidth %d sobre clientWidth 100 → atenuado %p',
    (width, end) => {
      Object.assign(metrics, { scrollWidth: width, clientWidth: 100 });
      mount(sample(['Resumen', 'Historial']));
      expect(fade().end).toBe(end);
    },
  );

  it('al desplazar atenúa el inicio y retira el final al llegar al último extremo', () => {
    Object.assign(metrics, { scrollWidth: 300, clientWidth: 100 });
    mount(sample(['Resumen', 'Historial']));
    const scrollTo = (scrollLeft: number) => {
      metrics.scrollLeft = scrollLeft;
      act(() => list().dispatchEvent(new Event('scroll')));
      return fade();
    };
    expect(scrollTo(1)).toEqual({ start: false, end: true });
    expect(scrollTo(50)).toEqual({ start: true, end: true });
    expect(scrollTo(200)).toEqual({ start: true, end: false });
  });

  it('la variante por defecto no atenúa aunque desborde ni observa nada', () => {
    Object.assign(metrics, { scrollWidth: 300, clientWidth: 100 });
    mount(sample(['Resumen', 'Historial'], 'default'));
    expect(fade()).toEqual({ start: false, end: false });
    expect(FakeResizeObserver.instances).toHaveLength(0);
  });

  it('observa la lista y cada pestaña', () => {
    mount(sample(['Resumen', 'Historial']));
    const targets = observedTargets();
    expect(targets).toHaveLength(3);
    expect(targets).toEqual(
      expect.arrayContaining([list(), underlineTab('Resumen'), underlineTab('Historial')]),
    );
  });

  it('re-evalúa cuando una pestaña se ensancha sin que cambie el tamaño de la lista', () => {
    Object.assign(metrics, { scrollWidth: 100, clientWidth: 100 });
    mount(sample(['Resumen', 'Historial']));
    expect(fade().end).toBe(false);

    // Llega un conteo o una fuente: el contenido crece, la lista no (solo avisa la pestaña).
    metrics.scrollWidth = 300;
    resize(underlineTab('Historial'));
    expect(fade().end).toBe(true);

    metrics.scrollWidth = 100;
    resize(underlineTab('Historial'));
    expect(fade().end).toBe(false);
  });

  it('una pestaña añadida después del montaje re-evalúa y queda observada', async () => {
    Object.assign(metrics, { scrollWidth: 100, clientWidth: 100 });
    mount(sample(['Resumen', 'Historial']));
    expect(fade().end).toBe(false);

    metrics.scrollWidth = 300;
    await act(async () => root.render(sample(['Resumen', 'Historial', 'Notas'])));
    expect(fade().end).toBe(true);
    expect(observedTargets()).toContain(underlineTab('Notas'));

    metrics.scrollWidth = 100;
    resize(underlineTab('Notas'));
    expect(fade().end).toBe(false);
  });

  it('al desmontar desconecta los observadores y retira el listener de scroll', () => {
    mount(sample(['Resumen', 'Historial']));
    const detached = list();
    const mutations = jest.spyOn(MutationObserver.prototype, 'disconnect');
    expect(observedTargets().length).toBeGreaterThan(0);

    act(() => root.unmount());
    // `afterEach` desmonta de nuevo: se le deja una raíz viva.
    root = createRoot(container);

    expect(FakeResizeObserver.instances).toHaveLength(1);
    const [observer] = FakeResizeObserver.instances;
    expect(observer?.disconnect).toHaveBeenCalledTimes(1);
    expect(observer?.observed.size).toBe(0);
    expect(mutations).toHaveBeenCalledTimes(1);
    mutations.mockRestore();

    Object.assign(metrics, { scrollWidth: 300, clientWidth: 100 });
    detached.dispatchEvent(new Event('scroll'));
    expect(detached.hasAttribute('data-fade-end')).toBe(false);
  });
});

describe('Tabs underline: pestaña activa a la vista (§3.8)', () => {
  const rect = (left: number, right: number) => ({ left, right }) as DOMRect;

  /** Lista de 300 px; la pestaña activa va de 320 a 420 px del contenido. */
  beforeEach(() => {
    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.getAttribute('aria-selected') === 'true') {
        const offset = this.closest<HTMLElement>('[role="tablist"]')!.scrollLeft;
        return this.textContent!.startsWith('Resumen')
          ? rect(30 - offset, 130 - offset)
          : rect(320 - offset, 420 - offset);
      }
      return rect(0, 300);
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const view = (value: string, variant: 'underline' | 'default' = 'underline') => (
    <Tabs variant={variant} value={value}>
      <TabsList>
        <TabsTrigger value="a">Resumen</TabsTrigger>
        <TabsTrigger value="b">Reposición</TabsTrigger>
      </TabsList>
    </Tabs>
  );
  const list = () => container.querySelector<HTMLElement>('[role="tablist"]')!;

  it('al abrir desplaza la lista hasta la pestaña activa, sin dejarla bajo el atenuado', () => {
    mount(view('b'));
    // 420 (borde derecho) - (300 - 24 de atenuado).
    expect(list().scrollLeft).toBe(144);
  });

  it('al cambiar de pestaña desde fuera vuelve a mostrarla', () => {
    mount(view('a'));
    expect(list().scrollLeft).toBe(0);
    mount(view('b'));
    expect(list().scrollLeft).toBe(144);
  });

  it('la variante por defecto no desplaza nada', () => {
    mount(view('b', 'default'));
    expect(list().scrollLeft).toBe(0);
  });
});

describe('TabsNav: sección activa a la vista (§3.8)', () => {
  beforeEach(() => {
    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.getAttribute('aria-current') !== 'page') return { left: 0, right: 300 } as DOMRect;
      const offset = this.closest<HTMLElement>('nav')!.scrollLeft;
      return { left: 320 - offset, right: 420 - offset } as DOMRect;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('al abrir desplaza las secciones hasta el enlace activo', () => {
    mount(
      <TabsNav aria-label="Secciones">
        <TabsNavLink href="/a">Resumen</TabsNavLink>
        <TabsNavLink href="/b" active>
          Reposición
        </TabsNavLink>
      </TabsNav>,
    );
    expect(container.querySelector('nav')!.scrollLeft).toBe(144);
  });
});
