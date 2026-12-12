/** @jest-environment jsdom */
import { act, Fragment, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Home, Users } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from './Dialog';
import { SidebarGroup, SidebarItem, SidebarNav, SidebarSubmenu } from './SidebarNav';
import {
  hover,
  installViewport,
  mount,
  press,
  setNavState,
  type Mounted,
} from '../lib/sidebar-testing';

let view: Mounted;
let viewport: ReturnType<typeof installViewport>;

const preventNavigation = (event: Event) => event.preventDefault();

beforeEach(() => {
  viewport = installViewport(true);
  view = mount();
  document.addEventListener('click', preventNavigation);
});

afterEach(async () => {
  document.removeEventListener('click', preventNavigation);
  view.unmount();
  viewport.restore();
  jest.useRealTimers();
  await setNavState(null);
});

const items = [
  { href: '/u/internos', label: 'Usuarios internos' },
  { href: '/u/empresa', label: 'Usuarios de empresa' },
];
const withCurrent = (index: number) =>
  items.map((item, i) => ({ ...item, ...(i === index ? { current: true } : {}) }));

// El árbol conserva su forma entre renders (`extra` siempre existe) para no remontar el menú.
const renderNav = (nodes: ReactNode[], extra: ReactNode = null) =>
  view.render(
    <>
      <SidebarNav
        open={false}
        onOpenChange={() => undefined}
        logo={<span />}
        homeHref="/"
        homeLabel="Ir al inicio"
      >
        <SidebarGroup id="g" label="Administración">
          {nodes.map((node, index) => (
            <Fragment key={index}>{node}</Fragment>
          ))}
          <SidebarItem href="/siguiente" label="Siguiente" icon={Home} />
        </SidebarGroup>
      </SidebarNav>
      {extra}
    </>,
  );
const submenu = (props: Partial<React.ComponentProps<typeof SidebarSubmenu>> = {}) => (
  <SidebarSubmenu label="Usuarios" href="/u" icon={Users} items={items} {...props} />
);

const parentLink = () => document.querySelector<HTMLAnchorElement>('nav a[href="/u"]');
const chevron = () =>
  document.querySelector<HTMLButtonElement>('nav button[aria-label^="Mostrar"]');
const trigger = () =>
  document.querySelector<HTMLButtonElement>('nav button[aria-controls^="sidebar-flyout"]')!;
const flyout = () =>
  document.querySelector<HTMLElement>('[role="group"][aria-label^="Subsecciones"]');
const flyoutLinks = () => [...(flyout()?.querySelectorAll<HTMLAnchorElement>('a') ?? [])];
const sublist = () => document.querySelector<HTMLElement>('[data-sidebar-sublist]')!;
const visibleBars = () =>
  [...document.querySelectorAll('nav span[aria-hidden="true"].bg-iwana-secondary')].filter(
    (bar) => !/(^| )hidden( |$)/.test(bar.className),
  );
const clickOutside = () =>
  act(() => void document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
const advance = (ms: number) => act(() => void jest.advanceTimersByTime(ms));

describe('SidebarSubmenu · expandido', () => {
  it('sin subsecciones el padre es un ítem simple: un enlace, sin chevron', () => {
    renderNav([submenu({ items: [] })]);
    expect(parentLink()?.textContent).toBe('Usuarios');
    expect(chevron()).toBeNull();
    expect(document.querySelector('[data-sidebar-sublist]')).toBeNull();
  });

  it('el padre navega y el chevron es un botón aparte con su nombre y aria-controls', () => {
    renderNav([submenu()]);
    expect(parentLink()?.getAttribute('href')).toBe('/u');
    expect(chevron()?.getAttribute('aria-label')).toBe('Mostrar subsecciones de Usuarios');
    expect(chevron()?.getAttribute('aria-expanded')).toBe('false');
    expect(chevron()?.getAttribute('aria-controls')).toBe(sublist().id);
  });

  it('el chevron despliega y pliega; cerrada, la lista queda inerte y sin opacidad', () => {
    renderNav([submenu()]);
    expect(sublist().hasAttribute('inert')).toBe(true);
    expect(sublist().className).toContain('opacity-0');
    act(() => chevron()?.click());
    expect(chevron()?.getAttribute('aria-expanded')).toBe('true');
    expect(sublist().hasAttribute('inert')).toBe(false);
    expect(sublist().className).toContain('grid-rows-[1fr]');
    expect(sublist().className).toContain('duration-200');
    expect(sublist().className).toContain('motion-reduce:transition-none');
    act(() => chevron()?.click());
    expect(sublist().hasAttribute('inert')).toBe(true);
  });

  it('navegar por el padre también despliega', () => {
    renderNav([submenu()]);
    act(() => parentLink()?.click());
    expect(chevron()?.getAttribute('aria-expanded')).toBe('true');
  });

  it('la lista guía recorre los hijos como enlaces', () => {
    renderNav([submenu({ defaultOpen: true })]);
    const list = sublist().querySelector('ul')!;
    expect(list.className).toContain('border-l border-line-subtle');
    expect([...list.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
      'Usuarios internos',
      'Usuarios de empresa',
    ]);
  });

  it('desplegado con un hijo activo: una sola barra, la del hijo; el padre toma peso e icono lima', () => {
    renderNav([submenu({ items: withCurrent(1) })]);
    expect(chevron()?.getAttribute('aria-expanded')).toBe('true');
    const child = sublist().querySelector('a[aria-current="page"]')!;
    expect(child.textContent).toBe('Usuarios de empresa');
    expect(child.className).toContain('bg-iwana-surface-soft');
    expect(visibleBars()).toHaveLength(1);
    expect(sublist().contains(visibleBars()[0] ?? null)).toBe(true);
    expect(parentLink()?.className).toContain('font-semibold');
    expect(parentLink()?.className).not.toMatch(/(^| )bg-iwana-surface-soft/);
    expect(parentLink()?.querySelector('svg')?.getAttribute('class')).toContain(
      'text-iwana-secondary-700',
    );
  });

  it('plegado con un hijo activo el padre muestra el estado activo completo', () => {
    renderNav([submenu({ items: withCurrent(0), defaultOpen: false })]);
    expect(parentLink()?.className).toContain('bg-iwana-surface-soft');
    expect(visibleBars().filter((bar) => parentLink()?.contains(bar))).toHaveLength(1);
  });

  it('la ruta de la sección misma es el estado activo del padre', () => {
    renderNav([submenu({ current: true })]);
    expect(parentLink()?.getAttribute('aria-current')).toBe('page');
    expect(parentLink()?.className).toContain('bg-iwana-surface-soft');
  });

  it('si un hijo pasa a ser el activo tras navegar, la lista se abre sola', () => {
    renderNav([submenu({ defaultOpen: false })]);
    expect(chevron()?.getAttribute('aria-expanded')).toBe('false');
    renderNav([submenu({ items: withCurrent(0), defaultOpen: false })]);
    expect(chevron()?.getAttribute('aria-expanded')).toBe('true');
  });

  it('controlado: avisa el cambio y no se mueve solo', () => {
    const onOpenChange = jest.fn();
    renderNav([submenu({ open: false, onOpenChange })]);
    act(() => chevron()?.click());
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(chevron()?.getAttribute('aria-expanded')).toBe('false');
  });

  it('un contador entra al nombre del padre', () => {
    renderNav([
      submenu({ counter: { count: 4, tone: 'warning', description: '4 usuarios por revisar' } }),
    ]);
    expect(parentLink()?.textContent).toBe('4Usuarios4, 4 usuarios por revisar');
  });
});

describe('SidebarSubmenu · contraído', () => {
  beforeEach(async () => {
    await setNavState('collapsed');
  });

  it('el padre pasa a ser un botón (no navega) sin chevron y sin lista guía visible', () => {
    renderNav([submenu()]);
    expect(parentLink()).toBeNull();
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(trigger().textContent).toBe('Usuarios');
    expect(chevron()).toBeNull();
    expect(sublist().className).toContain('lg:in-data-[nav=collapsed]:hidden');
  });

  it('el pase del puntero lo abre a los 120 ms; la salida lo cierra a los 250 ms', () => {
    jest.useFakeTimers();
    renderNav([submenu()]);
    hover(trigger(), 'enter');
    advance(119);
    expect(flyout()).toBeNull();
    advance(1);
    expect(flyout()).not.toBeNull();
    hover(trigger(), 'leave');
    advance(249);
    expect(flyout()).not.toBeNull();
    advance(1);
    expect(flyout()).toBeNull();
  });

  it('entrar al flyout durante la espera cancela el cierre (puente de cruce)', () => {
    jest.useFakeTimers();
    renderNav([submenu()]);
    hover(trigger(), 'enter');
    advance(120);
    hover(trigger(), 'leave');
    advance(100);
    hover(flyout(), 'enter');
    advance(1000);
    expect(flyout()).not.toBeNull();
    hover(flyout(), 'leave');
    advance(250);
    expect(flyout()).toBeNull();
  });

  it('el flyout trae el puente invisible de 8 px y la receta de superficie', () => {
    jest.useFakeTimers();
    renderNav([submenu()]);
    hover(trigger(), 'enter');
    advance(120);
    const cls = flyout()!.className;
    expect(cls).toContain('before:-left-2');
    expect(cls).toContain('before:w-2');
    expect(cls).toContain('overflow-visible');
    expect(cls).toContain('rounded-2xl');
    expect(cls).toContain('w-56');
    expect(cls).toContain('z-(--z-popover)');
    expect(flyout()?.parentElement).toBe(document.body);
  });

  it('el clic abre y fija: la salida del puntero no lo cierra; otro clic lo cierra', () => {
    jest.useFakeTimers();
    renderNav([submenu()]);
    act(() => trigger().click());
    expect(flyout()).not.toBeNull();
    hover(trigger(), 'leave');
    advance(1000);
    expect(flyout()).not.toBeNull();
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    act(() => trigger().click());
    expect(flyout()).toBeNull();
  });

  it('con otro flyout abierto se cambia de uno a otro sin esperar', () => {
    jest.useFakeTimers();
    renderNav([
      submenu({ label: 'Usuarios', href: '/u' }),
      submenu({ label: 'Redes', href: '/r', items: [{ href: '/r/a', label: 'Equipos' }] }),
    ]);
    const [first, second] = [
      ...document.querySelectorAll<HTMLButtonElement>(
        'nav button[aria-controls^="sidebar-flyout"]',
      ),
    ];
    hover(first ?? null, 'enter');
    advance(120);
    expect(flyoutLinks()[0]?.textContent).toBe('Usuarios');
    hover(first ?? null, 'leave');
    hover(second ?? null, 'enter');
    expect(document.querySelectorAll('[role="group"][aria-label^="Subsecciones"]')).toHaveLength(1);
    expect(flyoutLinks()[0]?.textContent).toBe('Redes');
  });

  it('anatomía: grupo con nombre, rótulo del grupo, la sección como enlace con chevron, separador y los hijos', () => {
    renderNav([submenu({ items: withCurrent(1) })]);
    act(() => trigger().click());
    expect(flyout()?.getAttribute('aria-label')).toBe('Subsecciones de Usuarios');
    expect(flyout()?.getAttribute('role')).toBe('group');
    expect(flyout()?.querySelector('[role="menu"]')).toBeNull();
    expect(flyout()?.querySelector('p')?.textContent).toBe('Administración');
    const [section, ...children] = flyoutLinks();
    expect(section?.getAttribute('href')).toBe('/u');
    expect(section?.className).toContain('font-semibold');
    expect(section?.querySelector('svg')).not.toBeNull();
    expect(children.map((a) => a.textContent)).toEqual([
      'Usuarios internos',
      'Usuarios de empresa',
    ]);
    expect(children[1]?.getAttribute('aria-current')).toBe('page');
    expect(children[1]?.className).toContain('dark:bg-dark-surface-4');
    expect(children[1]?.querySelector('.bg-iwana-secondary')).not.toBeNull();
    expect(flyout()?.querySelector('.bg-line-subtle')).not.toBeNull();
  });

  it('Enter abre, fija y mueve el foco al primer enlace', () => {
    renderNav([submenu()]);
    act(() => trigger().focus());
    press(trigger(), 'Enter');
    expect(flyout()).not.toBeNull();
    expect(document.activeElement).toBe(flyoutLinks()[0]);
  });

  it.each([' ', 'ArrowRight'])('«%s» también abre y entra al flyout', (key) => {
    renderNav([submenu()]);
    act(() => trigger().focus());
    press(trigger(), key);
    expect(document.activeElement).toBe(flyoutLinks()[0]);
  });

  it('con el flyout abierto por el puntero, ↓ en el ítem pasa el foco al primer enlace', () => {
    jest.useFakeTimers();
    renderNav([submenu()]);
    act(() => trigger().focus());
    hover(trigger(), 'enter');
    advance(120);
    expect(document.activeElement).toBe(trigger());
    press(trigger(), 'ArrowDown');
    expect(document.activeElement).toBe(flyoutLinks()[0]);
  });

  it('el clic de ratón no mueve el foco al flyout', () => {
    renderNav([submenu()]);
    act(() => trigger().focus());
    act(() => trigger().click());
    expect(document.activeElement).toBe(trigger());
  });

  it('↓ y ↑ recorren los enlaces con vuelta circular; Inicio y Fin van a los extremos', () => {
    renderNav([submenu()]);
    act(() => trigger().focus());
    press(trigger(), 'Enter');
    const links = flyoutLinks();
    press(document.activeElement, 'ArrowDown');
    expect(document.activeElement).toBe(links[1]);
    press(document.activeElement, 'End');
    expect(document.activeElement).toBe(links[2]);
    press(document.activeElement, 'ArrowDown');
    expect(document.activeElement).toBe(links[0]);
    press(document.activeElement, 'ArrowUp');
    expect(document.activeElement).toBe(links[2]);
    press(document.activeElement, 'Home');
    expect(document.activeElement).toBe(links[0]);
  });

  it('Escape cierra y el foco vuelve al icono del padre', () => {
    renderNav([submenu()]);
    act(() => trigger().focus());
    press(trigger(), 'Enter');
    press(document.activeElement, 'Escape');
    expect(flyout()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('← cierra y el foco vuelve al padre', () => {
    renderNav([submenu()]);
    act(() => trigger().focus());
    press(trigger(), 'Enter');
    press(document.activeElement, 'ArrowLeft');
    expect(flyout()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('Escape con el foco fuera del flyout lo cierra sin mover el foco', () => {
    jest.useFakeTimers();
    renderNav([submenu()]);
    const other = document.querySelector<HTMLAnchorElement>('nav a[href="/siguiente"]')!;
    act(() => other.focus());
    hover(trigger(), 'enter');
    advance(120);
    press(document.activeElement, 'Escape');
    expect(flyout()).toBeNull();
    expect(document.activeElement).toBe(other);
  });

  it('Tab cierra y el foco va al siguiente enfocable tras el padre, sin trampa', () => {
    renderNav([submenu()]);
    act(() => trigger().focus());
    press(trigger(), 'Enter');
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    act(() => void document.activeElement?.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(flyout()).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('nav a[href="/siguiente"]'));
  });

  it('Shift+Tab cierra y el foco va al propio padre', () => {
    renderNav([submenu()]);
    act(() => trigger().focus());
    press(trigger(), 'Enter');
    press(document.activeElement, 'Tab', { shiftKey: true });
    expect(flyout()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('cierran: clic fuera, elegir un enlace, resize, scroll y expandir la barra', async () => {
    const open = () => {
      act(() => trigger().click());
      expect(flyout()).not.toBeNull();
    };
    renderNav([submenu()]);
    open();
    clickOutside();
    expect(flyout()).toBeNull();
    open();
    act(() => flyoutLinks()[1]?.click());
    expect(flyout()).toBeNull();
    open();
    act(() => void window.dispatchEvent(new Event('resize')));
    expect(flyout()).toBeNull();
    open();
    act(() => void window.dispatchEvent(new Event('scroll')));
    expect(flyout()).toBeNull();
    open();
    await setNavState('expanded');
    expect(flyout()).toBeNull();
    expect(parentLink()).not.toBeNull();
  });

  it('un clic dentro del flyout no lo cierra', () => {
    renderNav([submenu()]);
    act(() => trigger().click());
    act(
      () =>
        void flyout()
          ?.querySelector('p')
          ?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })),
    );
    expect(flyout()).not.toBeNull();
  });

  it('bajo lg no hay flyout aunque la preferencia guardada sea contraído', () => {
    viewport.set(false);
    renderNav([submenu()]);
    expect(trigger as unknown).toBeDefined();
    expect(document.querySelector('nav button[aria-controls^="sidebar-flyout"]')).toBeNull();
    expect(parentLink()).not.toBeNull();
  });

  it('el puntero abre el flyout y no el tooltip; el foco de teclado sí muestra el tooltip', () => {
    jest.useFakeTimers();
    renderNav([submenu()]);
    hover(trigger(), 'enter');
    advance(300);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(flyout()).not.toBeNull();
    clickOutside();
    act(() => trigger().blur());
    act(() => trigger().focus());
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe('Usuarios');
    // Al abrirse el flyout el tooltip se cierra.
    act(() => trigger().click());
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
  });

  it('Escape cierra solo la capa superior: un diálogo encima se cierra antes que el flyout', () => {
    renderNav([submenu()]);
    act(() => trigger().click());
    renderNav(
      [submenu()],
      <Dialog defaultOpen>
        <DialogContent size="sm">
          <DialogTitle>Confirmar</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    expect(flyout()).not.toBeNull();
    press(document.body, 'Escape');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(flyout()).not.toBeNull();
    press(document.body, 'Escape');
    expect(flyout()).toBeNull();
  });

  it('el flyout no bloquea el scroll del documento (capa no modal)', () => {
    renderNav([submenu()]);
    act(() => trigger().click());
    expect(flyout()).not.toBeNull();
    expect(document.body.classList.contains('overflow-hidden')).toBe(false);
    expect(document.documentElement.style.scrollbarGutter).toBe('');
  });
});

describe('SidebarSubmenu · Ctrl/⌘+B con el foco en una sección con subsecciones (B1b-2)', () => {
  const chord = async () =>
    act(async () => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true, cancelable: true }),
      );
    });
  const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));
  const nav = () => document.documentElement.getAttribute('data-nav');

  beforeEach(async () => {
    jest.spyOn(window.navigator, 'platform', 'get').mockReturnValue('Linux x86_64');
    await setNavState('expanded');
  });

  it('foco en una subsección: contraer lo pasa al padre (botón) y expandir lo deja en él (enlace)', async () => {
    renderNav([submenu({ defaultOpen: true })]);
    const child = document.querySelector<HTMLAnchorElement>('nav a[href="/u/empresa"]')!;
    child.focus();
    await chord();
    await settle();
    expect(nav()).toBe('collapsed');
    expect(document.activeElement).toBe(trigger());
    expect(document.activeElement).not.toBe(document.body);

    await chord();
    await settle();
    expect(nav()).toBe('expanded');
    expect(document.activeElement).toBe(parentLink());
  });

  it('foco en el chevron o en el flyout abierto: también vuelve al padre', async () => {
    renderNav([submenu({ defaultOpen: true })]);
    chevron()!.focus();
    await chord();
    await settle();
    expect(document.activeElement).toBe(trigger());

    act(() => trigger().click());
    flyoutLinks()[1]!.focus();
    await chord();
    await settle();
    expect(document.activeElement).toBe(parentLink());
  });

  it('con el foco fuera del menú, el atajo no mueve el foco', async () => {
    renderNav([submenu({ defaultOpen: true })], <button type="button">Fuera</button>);
    const outside = [...document.querySelectorAll('button')].find(
      (b) => b.textContent === 'Fuera',
    )!;
    outside.focus();
    await chord();
    await settle();
    expect(document.activeElement).toBe(outside);
  });
});
