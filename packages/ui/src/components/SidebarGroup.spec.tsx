/** @jest-environment jsdom */
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Home } from 'lucide-react';
import { SidebarGroup, SidebarItem, SidebarNav } from './SidebarNav';
import { installViewport, mount, type Mounted } from '../lib/sidebar-testing';

let view: Mounted;
let viewport: ReturnType<typeof installViewport>;

beforeEach(() => {
  viewport = installViewport(true);
  view = mount();
});

afterEach(() => {
  view.unmount();
  viewport.restore();
});

const renderGroups = (...groups: React.ReactNode[]) =>
  view.render(
    <SidebarNav
      open={false}
      onOpenChange={() => undefined}
      logo={<span />}
      homeHref="/"
      homeLabel="Ir al inicio"
    >
      {groups}
    </SidebarNav>,
  );
const header = () => document.querySelector<HTMLButtonElement>('nav button')!;
const list = () => document.querySelector<HTMLElement>('nav ul')!;

describe('SidebarGroup', () => {
  it('el encabezado es un botón con aria-expanded y aria-controls hacia su lista', () => {
    renderGroups(
      <SidebarGroup key="a" id="red" label="Red">
        <SidebarItem href="/a" label="Equipos" icon={Home} />
      </SidebarGroup>,
    );
    expect(header().textContent).toBe('Red');
    expect(header().getAttribute('aria-expanded')).toBe('true');
    expect(header().getAttribute('aria-controls')).toBe(list().id);
    expect(header().className).toContain('text-iwana-neutral-700');
    expect(header().className).toContain('pointer-coarse:h-11');
  });

  it('plegar oculta la lista (no se pinta) y rota el chevron; desplegar la devuelve', () => {
    renderGroups(
      <SidebarGroup key="a" id="red" label="Red">
        <SidebarItem href="/a" label="Equipos" icon={Home} />
      </SidebarGroup>,
    );
    act(() => header().click());
    expect(header().getAttribute('aria-expanded')).toBe('false');
    expect(list().className).toContain('hidden');
    expect(header().querySelector('svg')?.getAttribute('class')).toContain('-rotate-90');
    act(() => header().click());
    expect(header().getAttribute('aria-expanded')).toBe('true');
    expect(list().className).not.toMatch(/(^| )hidden( |$)/);
  });

  it('contraído todos los ítems se ven aunque el grupo esté plegado y el encabezado se oculta', () => {
    renderGroups(
      <SidebarGroup key="a" id="red" label="Red" defaultOpen={false}>
        <SidebarItem href="/a" label="Equipos" icon={Home} />
      </SidebarGroup>,
    );
    expect(list().className).toContain('lg:in-data-[nav=collapsed]:flex');
    expect(header().className).toContain('lg:in-data-[nav=collapsed]:hidden');
  });

  it('controlado: la app decide el plegado y recibe el cambio', () => {
    const onOpenChange = jest.fn();
    renderGroups(
      <SidebarGroup key="a" id="red" label="Red" open={false} onOpenChange={onOpenChange}>
        <SidebarItem href="/a" label="Equipos" icon={Home} />
      </SidebarGroup>,
    );
    act(() => header().click());
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(header().getAttribute('aria-expanded')).toBe('false');
  });

  it('un grupo sin rótulo no tiene botón ni se pliega', () => {
    renderGroups(
      <SidebarGroup key="a" id="inicio">
        <SidebarItem href="/" label="Inicio" icon={Home} />
      </SidebarGroup>,
    );
    expect(document.querySelector('nav button')).toBeNull();
    expect(list().className).not.toMatch(/(^| )hidden( |$)/);
  });

  it('con pendientes lo dice en el nombre solo cuando está plegado', () => {
    renderGroups(
      <SidebarGroup key="a" id="red" label="Red" pending open={false}>
        <SidebarItem href="/a" label="Equipos" icon={Home} />
      </SidebarGroup>,
    );
    expect(header().textContent).toBe('Red, con pendientes');
    renderGroups(
      <SidebarGroup key="a" id="red" label="Red" pending open>
        <SidebarItem href="/a" label="Equipos" icon={Home} />
      </SidebarGroup>,
    );
    expect(header().textContent).toBe('Red');
  });

  it('entre grupos pone un separador decorativo (oculto en el primero y expandido)', () => {
    renderGroups(
      <SidebarGroup key="a" id="a" label="Uno">
        <SidebarItem href="/a" label="A" icon={Home} />
      </SidebarGroup>,
      <SidebarGroup key="b" id="b" label="Dos">
        <SidebarItem href="/b" label="B" icon={Home} />
      </SidebarGroup>,
    );
    const separators = document.querySelectorAll('nav section > div[aria-hidden="true"]');
    expect(separators).toHaveLength(2);
    expect(separators[0]?.className).toContain('group-first-of-type/nav-group:hidden!');
    expect(separators[1]?.className).toContain('lg:in-data-[nav=collapsed]:block');
    expect(separators[1]?.className).toContain('bg-line');
  });
});
