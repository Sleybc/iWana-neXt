/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Layers } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ModuleSubnav, type ModuleSubnavGroup, type ModuleSubnavProps } from './ModuleSubnav';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let frames: Map<number, FrameRequestCallback>;
const originalMatchMedia = window.matchMedia;

const groups: ModuleSubnavGroup[] = [
  {
    id: 'catalog',
    label: 'Catálogo',
    items: [
      { id: 'plans', label: 'Planes', icon: Layers },
      { id: 'products', label: 'Productos' },
    ],
  },
  { id: 'rules', label: 'Reglas', items: [{ id: 'tax-simulator', label: 'Simulador' }] },
];

const anchoredGroups: ModuleSubnavGroup[] = [
  {
    id: 'overview',
    label: 'Vista general',
    hideLabel: true,
    items: [{ id: 'overview', label: 'Vista general', icon: Layers }],
  },
  ...groups,
];

function mockMatchMedia(lg: boolean | undefined) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value:
      lg === undefined
        ? undefined
        : (query: string) => ({
            matches: query.includes('1024') ? lg : false,
            media: query,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
          }),
  });
}

function render(props: Partial<ModuleSubnavProps> = {}) {
  const onValueChange = jest.fn<(id: string) => void>();
  act(() =>
    root.render(
      <ModuleSubnav
        groups={groups}
        value="plans"
        onValueChange={onValueChange}
        ariaLabel="Secciones comerciales"
        {...props}
      />,
    ),
  );
  return onValueChange;
}

const runFrames = () =>
  act(() => {
    const pending = Array.from(frames.values());
    frames.clear();
    pending.forEach((callback) => callback(0));
  });
const nav = () => container.querySelector<HTMLElement>('nav');
const buttonByName = (scope: ParentNode, name: string) =>
  Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) => button.textContent?.trim() === name,
  );
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');

/** Nombre accesible por `aria-label` o `aria-labelledby` (lo que dan listas, diálogos y `nav`). */
const nameOf = (element: Element) =>
  element.getAttribute('aria-label') ??
  element
    .getAttribute('aria-labelledby')
    ?.split(' ')
    .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
    .join(' ') ??
  '';
const byRoleAndName = (scope: ParentNode, selector: string, name: string) =>
  Array.from(scope.querySelectorAll<HTMLElement>(selector)).filter(
    (element) => nameOf(element) === name,
  );

beforeEach(() => {
  frames = new Map();
  let frameId = 0;
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  jest.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => void frames.delete(id));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.restoreAllMocks();
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: originalMatchMedia,
  });
});

describe('ModuleSubnav (contrato DS §3.41.9)', () => {
  it('CA-1 y CA-2: desde lg es un nav horizontal con grupos y marca el actual con aria-current', () => {
    mockMatchMedia(true);
    const onValueChange = render();

    expect(nav()?.getAttribute('aria-label')).toBe('Secciones comerciales');
    expect(nav()?.querySelector('.flex-row')).not.toBeNull();
    expect(nav()?.firstElementChild?.className).toContain('overflow-x-auto');
    expect(nav()?.className).toContain('lg:sticky');
    expect(nav()?.className).toContain('lg:top-(--portal-sticky-offset)');
    expect(nav()?.className).toContain('lg:z-(--z-sticky)');
    expect(container.querySelector('[role="tablist"]')).toBeNull();
    expect(container.querySelector('ul[aria-labelledby]')?.textContent).toContain('Planes');

    const active = buttonByName(container, 'Planes')!;
    expect(active.getAttribute('aria-current')).toBe('page');
    expect(buttonByName(container, 'Productos')!.hasAttribute('aria-current')).toBe(false);
    expect(active.className).toContain('bg-iwana-surface-soft');
    const icon = active.querySelector('svg');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(icon?.getAttribute('class')).toContain('text-iwana-secondary-700');
    const lima = active.querySelector('.bg-iwana-secondary');
    expect(lima?.className).toContain('bottom-0');
    expect(lima?.className).toContain('h-0.5');
    expect(lima?.className).not.toContain('w-1');

    act(() => buttonByName(container, 'Simulador')!.click());
    expect(onValueChange).toHaveBeenCalledWith('tax-simulator');
  });

  it('CA-1: bajo lg es un botón «Sección: …» que abre un Dialog con la barra vertical lima', () => {
    mockMatchMedia(false);
    render({ value: 'products' });

    expect(nav()).toBeNull();
    const trigger = buttonByName(container, 'Sección: Productos')!;
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');

    act(() => trigger.click());
    runFrames();

    expect(dialog()?.textContent).toContain('Elegir sección');
    expect(dialog()?.textContent).toContain('Catálogo');
    expect(dialog()?.textContent).toContain('Reglas');
    const lima = buttonByName(dialog()!, 'Productos')!.querySelector('.bg-iwana-secondary');
    expect(lima?.className).toContain('w-1');
    expect(lima?.className).not.toContain('h-0.5');
  });

  it('CA-3: elegir un ítem en el diálogo lo cierra y devuelve el foco al botón', () => {
    mockMatchMedia(false);
    const onValueChange = render({ value: 'products' });
    const trigger = buttonByName(container, 'Sección: Productos')!;
    trigger.focus();

    act(() => trigger.click());
    runFrames();
    expect(dialog()).not.toBeNull();

    act(() => buttonByName(dialog()!, 'Simulador')!.click());
    runFrames();

    expect(onValueChange).toHaveBeenCalledWith('tax-simulator');
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('el nombre de la sección y el chevron del botón llevan par oscuro legible (P1-1 de la ola 5)', () => {
    mockMatchMedia(false);
    render({ value: 'products' });

    const trigger = buttonByName(container, 'Sección: Productos')!;
    const name = Array.from(trigger.querySelectorAll('span')).find(
      (span) => span.textContent === 'Productos',
    );
    expect(name?.className).toContain('text-iwana-primary');
    expect(name?.className).toContain('dark:text-white/90');
    const chevron = trigger.querySelector('svg:last-of-type');
    expect(chevron?.getAttribute('class')).toContain('text-iwana-neutral-700');
    expect(chevron?.getAttribute('class')).toContain('dark:text-iwana-neutral-400');
  });

  it('CA-1: desde lg cada grupo es una lista con el nombre de su eyebrow, y los botones cuelgan de ella', () => {
    mockMatchMedia(true);
    render();

    const lists = Array.from(container.querySelectorAll('ul'));
    expect(lists.map(nameOf)).toEqual(['Catálogo', 'Reglas']);
    expect(byRoleAndName(container, 'ul', 'Catálogo')).toHaveLength(1);
    expect(
      Array.from(byRoleAndName(container, 'ul', 'Catálogo')[0]!.querySelectorAll('button')).map(
        (button) => button.textContent,
      ),
    ).toEqual(['Planes', 'Productos']);
    expect(
      Array.from(byRoleAndName(container, 'ul', 'Reglas')[0]!.querySelectorAll('button')).map(
        (button) => button.textContent,
      ),
    ).toEqual(['Simulador']);
  });

  it('CA-1: bajo lg el diálogo se llama «Elegir sección» y reparte los ítems en listas por nombre', () => {
    mockMatchMedia(false);
    render({ value: 'products' });

    act(() => buttonByName(container, 'Sección: Productos')!.click());
    runFrames();

    const dialogs = byRoleAndName(document, '[role="dialog"]', 'Elegir sección');
    expect(dialogs).toHaveLength(1);
    expect(dialogs[0]!.getAttribute('aria-modal')).toBe('true');
    expect(byRoleAndName(dialogs[0]!, 'nav', 'Secciones comerciales')).toHaveLength(1);
    expect(Array.from(dialogs[0]!.querySelectorAll('ul')).map(nameOf)).toEqual([
      'Catálogo',
      'Reglas',
    ]);
    expect(
      buttonByName(byRoleAndName(dialogs[0]!, 'ul', 'Catálogo')[0]!, 'Productos')?.getAttribute(
        'aria-current',
      ),
    ).toBe('page');
  });

  it('sin matchMedia (jsdom sin mock) asume escritorio: dibuja el nav y no el selector', () => {
    mockMatchMedia(undefined);
    render();

    expect(nav()).not.toBeNull();
    expect(buttonByName(container, 'Sección: Planes')).toBeUndefined();
  });

  describe('hideLabel (v1.3, spec subnav Inventario §2.2)', () => {
    it('en lg+ oculta el eyebrow, nombra la lista con aria-label y no deja aria-labelledby colgante', () => {
      mockMatchMedia(true);
      render({ groups: anchoredGroups, value: 'overview', ariaLabel: 'Secciones de inventario' });

      const eyebrows = Array.from(container.querySelectorAll('p.portal-eyebrow')).map(
        (node) => node.textContent,
      );
      expect(eyebrows).toEqual(['Catálogo', 'Reglas']);

      const hiddenList = container.querySelector('ul[aria-label="Vista general"]')!;
      expect(hiddenList.hasAttribute('aria-labelledby')).toBe(false);
      expect(Array.from(container.querySelectorAll('ul')).map(nameOf)).toEqual([
        'Vista general',
        'Catálogo',
        'Reglas',
      ]);
      expect(hiddenList.parentElement?.className).toContain('portal-subnav-group-sans-label');
      expect(hiddenList.parentElement?.className).toContain('space-y-1');
      // El divisor solo precede a grupos con índice > 0: el grupo anclado no lleva.
      expect(container.querySelectorAll('[role="separator"]')).toHaveLength(2);
    });

    it('en el diálogo bajo lg aplica igual: grupo sin eyebrow y lista con aria-label', () => {
      mockMatchMedia(false);
      render({ groups: anchoredGroups, value: 'overview', ariaLabel: 'Secciones de inventario' });

      act(() => buttonByName(container, 'Sección: Vista general')!.click());
      runFrames();

      const eyebrows = Array.from(dialog()!.querySelectorAll('p.portal-eyebrow')).map(
        (node) => node.textContent,
      );
      expect(eyebrows).toEqual(['Catálogo', 'Reglas']);
      const hiddenList = dialog()!.querySelector('ul[aria-label="Vista general"]')!;
      expect(hiddenList.hasAttribute('aria-labelledby')).toBe(false);
      expect(hiddenList.parentElement?.className).toContain('portal-subnav-group-sans-label');
    });
  });
});

describe('ModuleSubnav: desborde (contrato DS §3.8)', () => {
  const rect = (left: number, right: number) => ({ left, right }) as DOMRect;

  /** Raíl de 300 px sobre 900 px de contenido; la sección activa empieza en `activeLeft`. */
  function mockLayout(activeLeft: number) {
    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.getAttribute('aria-current') === 'page') {
        const offset = this.closest<HTMLElement>('.iwana-tabs-fade')!.scrollLeft;
        return rect(activeLeft - offset, activeLeft + 100 - offset);
      }
      return rect(0, 300);
    });
    jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
    jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(900);
  }

  const scroller = () => container.querySelector<HTMLElement>('.iwana-tabs-fade')!;

  it('deja la sección activa a la vista al cargar y avisa el borde con contenido oculto', () => {
    mockMatchMedia(true);
    mockLayout(700);
    render({ value: 'tax-simulator' });

    // 800 (borde derecho) - (300 - 24 de degradado).
    expect(scroller().scrollLeft).toBe(524);
    act(() => void scroller().dispatchEvent(new Event('scroll')));
    expect(scroller().hasAttribute('data-fade-start')).toBe(true);
    expect(scroller().hasAttribute('data-fade-end')).toBe(true);
  });

  it('vuelve a mostrarla al cambiar de sección y no desplaza la que ya se ve', () => {
    mockMatchMedia(true);
    mockLayout(100);
    render({ value: 'plans' });
    expect(scroller().scrollLeft).toBe(0);
    expect(scroller().hasAttribute('data-fade-start')).toBe(false);
    expect(scroller().hasAttribute('data-fade-end')).toBe(true);

    jest.restoreAllMocks();
    mockLayout(500);
    render({ value: 'tax-simulator' });
    expect(scroller().scrollLeft).toBe(324);
  });
});
