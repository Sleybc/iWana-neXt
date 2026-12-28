/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { TabsNav, TabsNavLink } from './Tabs';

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

function mountNav() {
  act(() =>
    root.render(
      <TabsNav aria-label="Secciones de prueba">
        <TabsNavLink href="/uno" active>
          Uno
        </TabsNavLink>
        <TabsNavLink asChild>
          <a href="/dos">Dos</a>
        </TabsNavLink>
      </TabsNav>,
    ),
  );
}

describe('TabsNav', () => {
  it('es un nav con nombre y enlaces, sin role tablist ni tab', () => {
    mountNav();
    const nav = container.querySelector('nav');
    expect(nav?.getAttribute('aria-label')).toBe('Secciones de prueba');
    expect(container.querySelector('[role="tablist"], [role="tab"]')).toBeNull();
    expect(container.querySelectorAll('a')).toHaveLength(2);
  });

  it('marca la ruta activa con aria-current y la receta de «Activa»; la otra no', () => {
    mountNav();
    const uno = container.querySelectorAll('a')[0] as HTMLAnchorElement;
    const dos = container.querySelectorAll('a')[1] as HTMLAnchorElement;
    expect(uno.getAttribute('aria-current')).toBe('page');
    expect(uno.getAttribute('data-state')).toBe('active');
    expect(dos.hasAttribute('aria-current')).toBe(false);
    expect(dos.getAttribute('data-state')).toBe('inactive');
  });

  it('con asChild el hijo recibe la receta subrayada y conserva su href', () => {
    mountNav();
    const dos = container.querySelectorAll('a')[1] as HTMLAnchorElement;
    expect(dos.getAttribute('href')).toBe('/dos');
    expect(dos.className).toContain('border-b-2');
  });

  it('el foco desplaza el enlace parcialmente oculto (scroll-px-6 de la pista)', () => {
    mountNav();
    const uno = container.querySelector('a') as HTMLAnchorElement;
    let called: unknown;
    uno.scrollIntoView = ((arg: unknown) => {
      called = arg;
    }) as typeof uno.scrollIntoView;
    act(() => uno.focus());
    expect(called).toEqual({ inline: 'nearest', block: 'nearest' });
  });
  it('reserva el ancho del semibold con una copia oculta, también con asChild (v2.36, §3.8)', () => {
    mountNav();
    container.querySelectorAll('a').forEach((link) => {
      const copies = link.querySelectorAll('[aria-hidden="true"]');
      expect(copies).toHaveLength(1);
      expect(copies[0]?.className).toContain('invisible');
      expect(copies[0]?.className).toContain('h-0');
      expect(copies[0]?.className).toContain('font-semibold');
      // Un solo texto visible (el nombre accesible no se duplica) más la copia oculta.
      expect(link.textContent?.length).toBe((copies[0]?.textContent?.length ?? 0) * 2);
    });
    expect(container.querySelectorAll('a')[1]?.getAttribute('href')).toBe('/dos');
  });

  it('deja a la vista la activa cuando solo cambia aria-current, p. ej. con «atrás»', async () => {
    const lefts: Record<string, number> = { '/uno': 40, '/dos': 300 };
    const rect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const left = lefts[this.getAttribute('href') ?? ''] ?? 0;
      const width = this.tagName === 'NAV' ? 200 : 60;
      return { left, right: left + width } as DOMRect;
    };
    const nav = (active: string) =>
      act(async () =>
        root.render(
          <TabsNav aria-label="Secciones de prueba">
            <TabsNavLink href="/uno" active={active === '/uno'}>
              Uno
            </TabsNavLink>
            <TabsNavLink href="/dos" active={active === '/dos'}>
              Dos
            </TabsNavLink>
          </TabsNav>,
        ),
      );
    try {
      await nav('/uno');
      const list = container.querySelector('nav')!;
      expect(list.scrollLeft).toBe(0);
      await nav('/dos');
      expect(list.scrollLeft).toBe(184); // 360 - (200 - 24)
    } finally {
      HTMLElement.prototype.getBoundingClientRect = rect;
    }
  });
});
