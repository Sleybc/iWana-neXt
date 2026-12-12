/** @jest-environment jsdom */
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Home } from 'lucide-react';
import { SidebarItem, SidebarItemSkeleton, SidebarNav } from './SidebarNav';
import { installViewport, mount, setNavState, type Mounted } from '../lib/sidebar-testing';

let view: Mounted;
let viewport: ReturnType<typeof installViewport>;

beforeEach(() => {
  viewport = installViewport(true);
  view = mount();
});

afterEach(async () => {
  view.unmount();
  viewport.restore();
  await setNavState(null);
});

const renderItem = (item: React.ReactNode) =>
  view.render(
    <SidebarNav
      open={false}
      onOpenChange={() => undefined}
      logo={<span />}
      homeHref="/"
      homeLabel="Ir al inicio"
    >
      <ul>{item}</ul>
    </SidebarNav>,
  );
const link = () => document.querySelector<HTMLAnchorElement>('nav a')!;
const tooltip = () => document.querySelector('[role="tooltip"]');

describe('SidebarItem', () => {
  it('es un enlace con su rótulo como nombre y sin estado activo en reposo', () => {
    renderItem(<SidebarItem href="/a" label="Clientes" icon={Home} />);
    expect(link().getAttribute('href')).toBe('/a');
    expect(link().textContent).toBe('Clientes');
    expect(link().hasAttribute('aria-current')).toBe(false);
    expect(link().querySelector('span[aria-hidden="true"].bg-iwana-secondary')).toBeNull();
    expect(link().className).toContain('text-iwana-neutral-800');
  });

  it('activo: aria-current, tinte, icono lima y barra lima', () => {
    renderItem(<SidebarItem href="/a" label="Clientes" icon={Home} current />);
    expect(link().getAttribute('aria-current')).toBe('page');
    expect(link().className).toContain('bg-iwana-surface-soft');
    expect(link().className).toContain('font-semibold');
    expect(link().querySelector('svg')?.getAttribute('class')).toContain(
      'text-iwana-secondary-700',
    );
    expect(link().querySelector('span[aria-hidden="true"].bg-iwana-secondary')).not.toBeNull();
  });

  it('contraído, el rótulo sigue en el DOM como sr-only (es el nombre accesible)', () => {
    renderItem(<SidebarItem href="/a" label="Clientes" icon={Home} />);
    const label = [...link().querySelectorAll('span')].find((n) => n.textContent === 'Clientes')!;
    expect(label.className).toContain('lg:in-data-[nav=collapsed]:sr-only');
    expect(link().className).toContain('lg:in-data-[nav=collapsed]:size-10');
    expect(link().className).toContain('pointer-coarse:lg:in-data-[nav=collapsed]:size-11');
  });

  describe('contador', () => {
    const counter = { count: 12, tone: 'error', description: '12 casos vencidos' } as const;

    it('la cifra visible es decorativa y el conteo con su significado entra al nombre del ítem', () => {
      renderItem(<SidebarItem href="/a" label="Casos" icon={Home} counter={counter} />);
      const decorative = [...link().querySelectorAll('[aria-hidden="true"]')].filter(
        (n) => n.textContent === '12',
      );
      expect(decorative).toHaveLength(2); // tonal expandido + sólido contraído
      expect(link().textContent).toBe('12Casos12, 12 casos vencidos');
    });

    it('contraído usa la insignia sólida con anillo; expandido, la tonal', () => {
      renderItem(<SidebarItem href="/a" label="Casos" icon={Home} counter={counter} />);
      const solid = link().querySelector('[data-sidebar-counter]')!;
      expect(solid.className).toContain('bg-error-700');
      expect(solid.className).toContain('dark:bg-error-400');
      expect(solid.className).toContain('ring-2 ring-white');
      expect(solid.className).toMatch(/(^| )hidden( |$)/);
      expect(solid.className).toContain('lg:in-data-[nav=collapsed]:inline-flex');
    });

    it('advertencia usa su par sólido', () => {
      renderItem(
        <SidebarItem
          href="/a"
          label="Visitas"
          icon={Home}
          counter={{ count: 3, tone: 'warning', description: '3 visitas vencidas' }}
        />,
      );
      expect(link().querySelector('[data-sidebar-counter]')?.className).toContain('bg-warning-700');
    });

    it('se topa en «99+» desde 100 y el nombre lleva la cifra real', () => {
      renderItem(
        <SidebarItem
          href="/a"
          label="Casos"
          icon={Home}
          counter={{ count: 100, tone: 'error', description: '100 casos vencidos' }}
        />,
      );
      expect(link().querySelector('[data-sidebar-counter]')?.textContent).toBe('99+');
      expect(link().textContent).toContain('100 casos vencidos');
    });

    it('99 se pinta tal cual', () => {
      renderItem(
        <SidebarItem
          href="/a"
          label="Casos"
          icon={Home}
          counter={{ count: 99, tone: 'error', description: '99 casos vencidos' }}
        />,
      );
      expect(link().querySelector('[data-sidebar-counter]')?.textContent).toBe('99');
    });
  });

  describe('deshabilitado', () => {
    it('lleva aria-disabled, no navega y conserva el cursor de «no permitido»', () => {
      const onClick = jest.fn();
      renderItem(<SidebarItem href="/a" label="Clientes" icon={Home} disabled onClick={onClick} />);
      expect(link().getAttribute('aria-disabled')).toBe('true');
      expect(link().className).toContain('opacity-50');
      expect(link().className).toContain('cursor-not-allowed');
      expect(link().className).not.toContain('pointer-events-none');
      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      act(() => void link().dispatchEvent(event));
      expect(event.defaultPrevented).toBe(true);
      expect(onClick).not.toHaveBeenCalled();
    });
  });

  describe('tooltip del rótulo', () => {
    it('contraído y con foco de teclado lo muestra al instante, con el rótulo', async () => {
      await setNavState('collapsed');
      renderItem(<SidebarItem href="/a" label="Clientes" icon={Home} />);
      act(() => link().focus());
      expect(tooltip()?.textContent).toBe('Clientes');
    });

    it('expandido no muestra tooltip', async () => {
      await setNavState('expanded');
      renderItem(<SidebarItem href="/a" label="Clientes" icon={Home} />);
      act(() => link().focus());
      expect(tooltip()).toBeNull();
    });

    it('bajo lg no aplica aunque la preferencia guardada sea contraído', async () => {
      viewport.set(false);
      await setNavState('collapsed');
      renderItem(<SidebarItem href="/a" label="Clientes" icon={Home} />);
      act(() => link().focus());
      expect(tooltip()).toBeNull();
    });

    it('Escape lo cierra y el foco se queda en el ítem', async () => {
      await setNavState('collapsed');
      renderItem(<SidebarItem href="/a" label="Clientes" icon={Home} />);
      act(() => link().focus());
      act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(tooltip()).toBeNull();
      expect(document.activeElement).toBe(link());
    });

    it('resize lo cierra y expandir la barra también', async () => {
      await setNavState('collapsed');
      renderItem(<SidebarItem href="/a" label="Clientes" icon={Home} />);
      act(() => link().focus());
      act(() => void window.dispatchEvent(new Event('resize')));
      expect(tooltip()).toBeNull();
      act(() => link().blur());
      act(() => link().focus());
      expect(tooltip()).not.toBeNull();
      await setNavState('expanded');
      expect(tooltip()).toBeNull();
    });

    it('cambiar el estado de la barra no remonta el enlace (conserva el foco)', async () => {
      await setNavState('expanded');
      renderItem(<SidebarItem href="/a" label="Clientes" icon={Home} />);
      const before = link();
      act(() => before.focus());
      await setNavState('collapsed');
      expect(link()).toBe(before);
      expect(document.activeElement).toBe(before);
    });
  });
});

describe('SidebarItemSkeleton', () => {
  it('es decorativo: oculto a los lectores de pantalla', () => {
    renderItem(<SidebarItemSkeleton />);
    expect(document.querySelector('nav li')?.getAttribute('aria-hidden')).toBe('true');
    expect(document.querySelector('nav a')).toBeNull();
  });
});
