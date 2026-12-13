/** @jest-environment jsdom */
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Home } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from './Dialog';
import {
  SidebarGroup,
  SidebarItem,
  SidebarNav,
  getSidebarShortcutKeys,
  setSidebarCollapsed,
  toggleSidebarCollapsed,
  useSidebarCollapsed,
} from './SidebarNav';
import { SIDEBAR_COLLAPSED_STORAGE_KEY, SIDEBAR_NAV_BOOTSTRAP_SCRIPT } from '../sidebar-bootstrap';
import { installViewport, mount, press, setNavState, type Mounted } from '../lib/sidebar-testing';

let view: Mounted;
let viewport: ReturnType<typeof installViewport>;

const preventNavigation = (event: Event) => event.preventDefault();

beforeEach(() => {
  viewport = installViewport(false);
  view = mount();
  document.addEventListener('click', preventNavigation);
});

afterEach(async () => {
  document.removeEventListener('click', preventNavigation);
  view.unmount();
  viewport.restore();
  localStorage.clear();
  jest.restoreAllMocks();
  await setNavState(null);
});

const aside = () => document.querySelector<HTMLElement>('aside')!;
const veil = () => document.querySelector<HTMLElement>('[data-sidebar-veil]');
const closeButton = () =>
  document.querySelector<HTMLButtonElement>('button[aria-label="Cerrar menú de navegación"]')!;
const menuLink = () => document.querySelector<HTMLAnchorElement>('nav a[href="/a"]')!;

function Menu(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  badge?: boolean;
  brandName?: string;
}) {
  return (
    <SidebarNav
      open={props.open}
      onOpenChange={props.onOpenChange}
      logo={<span data-logo />}
      {...(props.brandName ? { brandName: props.brandName } : {})}
      homeHref="/dashboard"
      homeLabel="Ir al inicio"
      {...(props.badge ? { badge: <span>Plataforma</span> } : {})}
      footer={<a href="/novedades">v1.0</a>}
    >
      <SidebarGroup id="g">
        <SidebarItem href="/a" label="Clientes" icon={Home} />
      </SidebarGroup>
    </SidebarNav>
  );
}

describe('SidebarNav · estructura', () => {
  it('es el aside «sidebar» con su nav, la marca como enlace y el pie', () => {
    view.render(<Menu open={false} onOpenChange={() => undefined} brandName="Acme" />);
    expect(aside().id).toBe('sidebar');
    expect(aside().getAttribute('aria-label')).toBe('Navegación principal');
    expect(aside().querySelector('nav')?.getAttribute('aria-label')).toBe('Menú principal');
    const home = aside().querySelector<HTMLAnchorElement>('a[href="/dashboard"]')!;
    expect(home.textContent).toBe('Acme');
    // Piso táctil §3.7: el enlace de marca mide 44 px con puntero grueso.
    expect(home.className).toContain('pointer-coarse:min-h-11');
    expect(home.className).toContain('pointer-coarse:min-w-11');
    expect(home.hasAttribute('aria-label')).toBe(false);
    expect(aside().querySelector('a[href="/novedades"]')).not.toBeNull();
  });

  it('sin rótulo de marca, el enlace se nombra con homeLabel', () => {
    view.render(<Menu open={false} onOpenChange={() => undefined} />);
    expect(aside().querySelector('a[href="/dashboard"]')?.getAttribute('aria-label')).toBe(
      'Ir al inicio',
    );
  });

  it('la ranura de insignia («Plataforma») va al final de la cabecera y se oculta contraído', () => {
    view.render(<Menu open={false} onOpenChange={() => undefined} badge />);
    const slot = [...aside().querySelectorAll('span')].find((n) => n.textContent === 'Plataforma')!;
    expect(slot.className).toContain('ml-auto');
    expect(slot.className).toContain('lg:in-data-[nav=collapsed]:hidden');
    expect(closeButton().className).toContain('ml-auto');
  });

  it('cajón: la etiqueta baja a su línea y el nombre de marca no se trunca junto a ella (P2-2 de B9)', () => {
    view.render(<Menu open onOpenChange={() => undefined} brandName="iWana neXt" badge />);
    const header = aside().firstElementChild as HTMLElement;
    expect(header.className).toContain('flex-wrap');
    expect(header.className).toContain('lg:flex-nowrap');
    const slot = [...aside().querySelectorAll('span')].find((n) => n.textContent === 'Plataforma')!;
    expect(slot.className).toContain('order-last');
    expect(slot.className).toContain('basis-full');
    expect(slot.className).toContain('lg:basis-auto');
  });

  it('receta del aside: borde, ancho de columna desde lg y sin recorte horizontal', () => {
    view.render(<Menu open={false} onOpenChange={() => undefined} />);
    for (const token of [
      'w-72',
      'max-w-[85vw]',
      'border-r border-line',
      'overflow-x-hidden',
      'lg:w-auto',
      'lg:sticky',
      'z-(--z-shell-panel)',
      'dark:bg-dark-surface-2',
      'motion-reduce:transition-none',
    ]) {
      expect(aside().className).toContain(token);
    }
  });
});

describe('SidebarNav · cajón bajo lg', () => {
  it('cerrado es inerte y aria-hidden; sin velo', () => {
    view.render(<Menu open={false} onOpenChange={() => undefined} />);
    expect(aside().hasAttribute('inert')).toBe(true);
    expect(aside().getAttribute('aria-hidden')).toBe('true');
    expect(aside().getAttribute('data-open')).toBe('false');
    expect(veil()).toBeNull();
  });

  it('abierto: sin inert, velo con el token, y el foco entra al botón de cerrar', () => {
    view.render(<Menu open onOpenChange={() => undefined} />);
    expect(aside().hasAttribute('inert')).toBe(false);
    expect(aside().getAttribute('data-open')).toBe('true');
    expect(veil()?.className).toContain('bg-(--color-veil)');
    expect(veil()?.className).toContain('z-(--z-shell-raised)');
    expect(veil()?.className).toContain('lg:hidden');
    expect(document.activeElement).toBe(closeButton());
  });

  it('el velo, el botón de cerrar y Escape piden cerrar', () => {
    const onOpenChange = jest.fn();
    view.render(<Menu open onOpenChange={onOpenChange} />);
    act(() => veil()?.click());
    act(() => closeButton().click());
    press(document.body, 'Escape');
    expect(onOpenChange).toHaveBeenCalledTimes(3);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it('navegar por un enlace cierra el cajón', () => {
    const onOpenChange = jest.fn();
    view.render(<Menu open onOpenChange={onOpenChange} />);
    act(() => menuLink().click());
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('cruzar lg cierra el cajón; en escritorio nunca es inerte ni hay velo', () => {
    const onOpenChange = jest.fn();
    view.render(<Menu open onOpenChange={onOpenChange} />);
    viewport.set(true);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(veil()).toBeNull();
    view.render(<Menu open={false} onOpenChange={onOpenChange} />);
    expect(aside().hasAttribute('inert')).toBe(false);
    expect(aside().hasAttribute('aria-hidden')).toBe(false);
  });

  it('un drawer modal de la app lo vuelve inerte aunque esté a la vista', () => {
    viewport.set(true);
    view.render(
      <SidebarNav
        open={false}
        onOpenChange={() => undefined}
        logo={<span />}
        homeHref="/"
        homeLabel="Inicio"
        inert
      >
        <span />
      </SidebarNav>,
    );
    expect(aside().hasAttribute('inert')).toBe(true);
  });

  it('abierto bloquea el scroll del documento y lo libera al cerrar', () => {
    view.render(<Menu open onOpenChange={() => undefined} />);
    expect(document.body.classList.contains('overflow-hidden')).toBe(true);
    view.render(<Menu open={false} onOpenChange={() => undefined} />);
    expect(document.body.classList.contains('overflow-hidden')).toBe(false);
  });
});

describe('SidebarNav · cajón modal (B1b-1)', () => {
  it('abierto bajo lg es un diálogo modal con su nombre; cerrado y en escritorio sigue siendo aside', () => {
    view.render(<Menu open onOpenChange={() => undefined} />);
    expect(aside().getAttribute('role')).toBe('dialog');
    expect(aside().getAttribute('aria-modal')).toBe('true');
    expect(aside().getAttribute('aria-label')).toBe('Navegación principal');
    view.render(<Menu open={false} onOpenChange={() => undefined} />);
    expect(aside().hasAttribute('role')).toBe(false);
    expect(aside().hasAttribute('aria-modal')).toBe(false);
    viewport.set(true);
    view.render(<Menu open onOpenChange={() => undefined} />);
    expect(aside().hasAttribute('role')).toBe(false);
    expect(aside().hasAttribute('aria-modal')).toBe(false);
  });
});

describe('SidebarNav · foco de ida y vuelta con dos capas abiertas', () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    const [dialog, setDialog] = useState(false);
    return (
      <>
        <button type="button" id="menu" onClick={() => setOpen(true)}>
          Menú
        </button>
        <SidebarNav
          open={open}
          onOpenChange={setOpen}
          logo={<span />}
          homeHref="/"
          homeLabel="Inicio"
        >
          <button type="button" id="abrir" onClick={() => setDialog(true)}>
            Abrir diálogo
          </button>
        </SidebarNav>
        <Dialog open={dialog} onOpenChange={setDialog}>
          <DialogContent size="sm">
            <DialogTitle>Confirmar</DialogTitle>
          </DialogContent>
        </Dialog>
      </>
    );
  }
  const byId = (id: string) => document.getElementById(id)!;
  // El cajón abierto también es `role="dialog"` (B1b-1): se cuentan solo los diálogos de la prueba.
  const dialogs = () =>
    document.querySelectorAll('[role="dialog"]:not(aside), [role="alertdialog"]');

  it('cajón + diálogo: Escape cierra solo el diálogo (foco a su disparador) y luego el cajón (foco al menú)', () => {
    view.render(<Harness />);
    act(() => byId('menu').click());
    expect(aside().getAttribute('data-open')).toBe('true');
    expect(document.activeElement).toBe(closeButton());

    act(() => byId('abrir').click());
    expect(dialogs()).toHaveLength(1);

    press(document.body, 'Escape');
    expect(dialogs()).toHaveLength(0);
    expect(aside().getAttribute('data-open')).toBe('true');
    expect(document.activeElement).toBe(byId('abrir'));
    expect(document.body.classList.contains('overflow-hidden')).toBe(true);

    press(document.body, 'Escape');
    expect(aside().getAttribute('data-open')).toBe('false');
    expect(document.activeElement).toBe(byId('menu'));
    expect(document.body.classList.contains('overflow-hidden')).toBe(false);
  });

  it('cerrar el cajón con el botón también devuelve el foco al botón de menú', () => {
    view.render(<Harness />);
    act(() => byId('menu').click());
    act(() => closeButton().click());
    expect(document.activeElement).toBe(byId('menu'));
  });

  it('cerrar por el velo devuelve el foco al botón de menú', () => {
    view.render(<Harness />);
    act(() => byId('menu').click());
    act(() => veil()?.click());
    expect(document.activeElement).toBe(byId('menu'));
  });

  it('un ítem del menú que navega cierra el cajón y el foco vuelve al botón de menú', () => {
    function WithLink() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" id="menu" onClick={() => setOpen(true)}>
            Menú
          </button>
          <Menu open={open} onOpenChange={setOpen} />
        </>
      );
    }
    view.render(<WithLink />);
    act(() => byId('menu').click());
    act(() => menuLink().click());
    expect(aside().getAttribute('data-open')).toBe('false');
    expect(document.activeElement).toBe(byId('menu'));
  });
});

describe('estado contraído (data-nav) y persistencia', () => {
  it('el script previo al pintado fija data-nav desde la clave y solo escribe ese atributo', () => {
    const run = () => new Function(SIDEBAR_NAV_BOOTSTRAP_SCRIPT)();
    document.documentElement.className = 'dark';
    localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, 'true');
    run();
    expect(document.documentElement.getAttribute('data-nav')).toBe('collapsed');
    expect(document.documentElement.className).toBe('dark');
    localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, 'false');
    run();
    expect(document.documentElement.getAttribute('data-nav')).toBe('expanded');
    localStorage.clear();
    run();
    expect(document.documentElement.getAttribute('data-nav')).toBe('expanded');
    expect(document.documentElement.getAttributeNames().sort()).toEqual(['class', 'data-nav']);
    document.documentElement.className = '';
  });

  it('sin almacenamiento disponible el script deja el menú expandido', () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('bloqueado');
    });
    new Function(SIDEBAR_NAV_BOOTSTRAP_SCRIPT)();
    expect(document.documentElement.getAttribute('data-nav')).toBe('expanded');
  });

  it('la clave es la que ya usa el portal', () => {
    expect(SIDEBAR_COLLAPSED_STORAGE_KEY).toBe('iwana-portal-sidebar-collapsed');
  });

  it('setSidebarCollapsed escribe data-nav y guarda «true»/«false»; sin almacenamiento no falla', () => {
    setSidebarCollapsed(true);
    expect(document.documentElement.getAttribute('data-nav')).toBe('collapsed');
    expect(localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('true');
    toggleSidebarCollapsed();
    expect(document.documentElement.getAttribute('data-nav')).toBe('expanded');
    expect(localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('false');
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('cuota');
    });
    expect(() => setSidebarCollapsed(true)).not.toThrow();
    expect(document.documentElement.getAttribute('data-nav')).toBe('collapsed');
  });

  it('useSidebarCollapsed sigue a data-nav sin una segunda copia del estado', async () => {
    function Probe() {
      return <span data-probe>{String(useSidebarCollapsed())}</span>;
    }
    view.render(<Probe />);
    const probe = () => document.querySelector('[data-probe]')?.textContent;
    expect(probe()).toBe('false');
    await setNavState('collapsed');
    expect(probe()).toBe('true');
    await setNavState('expanded');
    expect(probe()).toBe('false');
  });
});

describe('atajo Ctrl/⌘ + B', () => {
  const nav = () => document.documentElement.getAttribute('data-nav');
  const chord = async (init: KeyboardEventInit, target: Element = document.body) => {
    const event = new KeyboardEvent('keydown', {
      key: 'b',
      bubbles: true,
      cancelable: true,
      ...init,
    });
    await act(async () => void target.dispatchEvent(event));
    return event;
  };
  const mac = (isMac: boolean) =>
    jest
      .spyOn(window.navigator, 'platform', 'get')
      .mockReturnValue(isMac ? 'MacIntel' : 'Linux x86_64');

  beforeEach(async () => {
    viewport.set(true);
    await setNavState('expanded');
    view.render(<Menu open={false} onOpenChange={() => undefined} />);
  });

  it('Ctrl+B alterna, evita el comportamiento del navegador y guarda la preferencia', async () => {
    mac(false);
    const event = await chord({ ctrlKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(nav()).toBe('collapsed');
    expect(localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('true');
    await chord({ ctrlKey: true });
    expect(nav()).toBe('expanded');
  });

  it('en macOS actúa ⌘+B y Ctrl+B no', async () => {
    mac(true);
    await chord({ ctrlKey: true });
    expect(nav()).toBe('expanded');
    await chord({ metaKey: true });
    expect(nav()).toBe('collapsed');
  });

  it('fuera de macOS ⌘+B no actúa', async () => {
    mac(false);
    await chord({ metaKey: true });
    expect(nav()).toBe('expanded');
  });

  it('no actúa con Alt o Shift, con la tecla repetida ni durante una composición (IME)', async () => {
    mac(false);
    await chord({ ctrlKey: true, altKey: true });
    await chord({ ctrlKey: true, shiftKey: true });
    await chord({ ctrlKey: true, repeat: true });
    await chord({ ctrlKey: true, isComposing: true });
    expect(nav()).toBe('expanded');
  });

  it('se retira el atajo de un carácter: «b» sin modificador no hace nada', async () => {
    mac(false);
    const event = await chord({});
    expect(event.defaultPrevented).toBe(false);
    expect(nav()).toBe('expanded');
  });

  it('no actúa con el foco en input, textarea, select o contenteditable (allí Ctrl+B es negrita)', async () => {
    mac(false);
    const field = (html: string) => {
      const host = document.createElement('div');
      host.innerHTML = html;
      document.body.append(host);
      return host.firstElementChild!;
    };
    for (const html of [
      '<input />',
      '<textarea></textarea>',
      '<select><option>a</option></select>',
      '<div contenteditable="true">x</div>',
    ]) {
      const event = await chord({ ctrlKey: true }, field(html));
      expect(event.defaultPrevented).toBe(false);
    }
    expect(nav()).toBe('expanded');
    document.querySelectorAll('body > div:not([id])').forEach((n) => n.remove());
  });

  it('bajo lg no actúa', async () => {
    mac(false);
    viewport.set(false);
    await chord({ ctrlKey: true });
    expect(nav()).toBe('expanded');
  });

  it('se retira el oyente al desmontar', async () => {
    mac(false);
    view.render(null);
    await chord({ ctrlKey: true });
    expect(nav()).toBe('expanded');
  });

  it('las teclas del tooltip del botón: «Ctrl B» o «⌘ B» según la plataforma', async () => {
    mac(false);
    expect(getSidebarShortcutKeys()).toEqual(['Ctrl', 'B']);
    mac(true);
    expect(getSidebarShortcutKeys()).toEqual(['⌘', 'B']);
  });
});
