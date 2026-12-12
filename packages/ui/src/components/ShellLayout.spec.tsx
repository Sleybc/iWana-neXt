/** @jest-environment jsdom */
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Alert } from './Alert';
import { Dialog, DialogContent, DialogTitle } from './Dialog';
import { ShellHeader } from './ShellHeader';
import { ShellLayout, ShellNoticeRegion } from './ShellLayout';
import { SidebarGroup, SidebarItem, SidebarNav } from './SidebarNav';
import { useLayerStack } from '../lib/layer-stack';
import { installViewport, mount, press, setNavState, type Mounted } from '../lib/sidebar-testing';

let view: Mounted;
let viewport: ReturnType<typeof installViewport>;

beforeEach(() => {
  viewport = installViewport(true);
  view = mount();
});

afterEach(async () => {
  view.unmount();
  viewport.restore();
  jest.restoreAllMocks();
  await setNavState(null);
});

const q = <T extends Element = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;
const region = () => q('[role="region"][aria-label="Avisos del sistema"]');
const main = () => q('main');
const settle = () =>
  act(async () => void (await new Promise((resolve) => setTimeout(resolve, 30))));

const Frame = (props: {
  stripe?: boolean;
  notices?: React.ReactNode;
  children?: React.ReactNode;
}) => (
  <ShellLayout
    sidebar={<aside id="sidebar" aria-label="Navegación principal" />}
    header={<header>Cabecera</header>}
    {...(props.stripe ? { stripe: true } : {})}
    {...(props.notices ? { notices: props.notices } : {})}
  >
    {props.children ?? <p>Contenido</p>}
  </ShellLayout>
);

describe('ShellLayout · marco', () => {
  it('apila cabecera → franja → avisos → main dentro de la columna del contenido', () => {
    view.render(<Frame stripe />);
    const stripe = q('[aria-hidden="true"].h-1');
    const nodes = [q('header'), stripe, region(), main()];
    nodes
      .slice(1)
      .forEach((node, i) =>
        expect(
          nodes[i]!.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy(),
      );
    expect(new Set(nodes.map((n) => n.parentElement)).size).toBe(1);
    expect(
      q('aside').compareDocumentPosition(q('header')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('la franja es decorativa, de 4 px y con el color de marca claro y oscuro; sin ella no existe', () => {
    view.render(<Frame stripe />);
    const stripe = q('.h-1');
    expect(stripe.getAttribute('aria-hidden')).toBe('true');
    expect(stripe.textContent).toBe('');
    expect(stripe.className).toContain('bg-iwana-primary');
    expect(stripe.className).toContain('dark:bg-iwana-primary-300');
    view.render(<Frame />);
    expect(document.querySelector('.h-1')).toBeNull();
  });

  it('el host de avisos está siempre, vacío, fuera del main y es la región viva', () => {
    view.render(<Frame />);
    expect(region().getAttribute('aria-live')).toBe('polite');
    expect(region().childElementCount).toBe(0);
    expect(main().contains(region())).toBe(false);
  });

  it('un aviso de shell entra al host sin role propio y el host conserva su nodo', () => {
    view.render(<Frame />);
    const host = region();
    view.render(
      <Frame
        notices={
          <Alert variant="warning" placement="shell">
            Mantenimiento
          </Alert>
        }
      />,
    );
    expect(region()).toBe(host);
    const notice = host.firstElementChild!;
    expect(notice.textContent).toContain('Mantenimiento');
    expect(notice.hasAttribute('role')).toBe(false);
  });

  it('el main es el lienzo: id, tabIndex -1 como último recurso de foco y contexto de apilamiento propio', () => {
    view.render(<Frame />);
    expect(main().id).toBe('main');
    expect(main().getAttribute('tabindex')).toBe('-1');
    expect(main().className).toContain('isolate');
    expect(main().className).toContain('flex-1');
    expect(main().textContent).toBe('Contenido');
  });

  it('rejilla desde lg: 18 rem ↔ 5,5 rem por data-nav, una sola transición de 200 ms y sin recorte', () => {
    view.render(<Frame />);
    const grid = q('aside').parentElement!;
    for (const token of [
      'lg:grid',
      'lg:grid-cols-[18rem_1fr]',
      'lg:in-data-[nav=collapsed]:grid-cols-[5.5rem_1fr]',
      'lg:transition-[grid-template-columns]',
      'lg:duration-200',
      'lg:ease-linear',
      'motion-reduce:lg:transition-none',
    ]) {
      expect(grid.className).toContain(token);
    }
    expect(grid.className).not.toContain('transition-all');
    // Un solo modelo de desplazamiento (el del documento): nada en el marco recorta ni desplaza.
    for (const node of [grid, main()]) {
      expect(node.className).not.toMatch(/overflow-|h-screen|max-h-/);
    }
    // La columna recorta solo el desborde horizontal con `clip` (no crea contenedor de scroll: la cabecera sigue sticky).
    const column = main().parentElement!;
    expect(column.className).toContain('overflow-x-clip');
    // `relative`: bloque contenedor de los `absolute` sin ancestro posicionado; sin él el recorte no los alcanza.
    expect(column.className).toMatch(/(^|\s)relative(\s|$)/);
    expect(column.className).not.toMatch(
      /overflow-(x-)?(hidden|auto|scroll)|overflow-y|h-screen|max-h-/,
    );
    // Ningún ancestro de la cabecera crea contenedor de scroll.
    for (
      let node: HTMLElement | null = q('header').parentElement;
      node;
      node = node.parentElement
    ) {
      expect(node.className).not.toMatch(/overflow-(x-|y-)?(hidden|auto|scroll)/);
    }
    expect(main().parentElement?.className).toContain('min-w-0');
  });

  it('ShellNoticeRegion suelto es la misma región viva', () => {
    view.render(<ShellNoticeRegion />);
    expect(region().getAttribute('aria-live')).toBe('polite');
  });
});

// --- Foco al cerrar capas ---------------------------------------------------------------------

function Probe({ open }: { open: boolean }) {
  useLayerStack(open);
  return null;
}

describe('ShellLayout · foco de último recurso (§3.16 req. 4, v2.34)', () => {
  it('cerrar una capa sin disparador ni respaldo deja el foco en el main', () => {
    const probe = (open: boolean) => (
      <Frame>
        <Probe open={open} />
      </Frame>
    );
    view.render(probe(true));
    expect(document.activeElement).toBe(document.body);
    view.render(probe(false));
    expect(document.activeElement).toBe(main());
  });

  it('no pisa el foco que ya está en otro control', () => {
    const probe = (open: boolean) => (
      <Frame>
        <Probe open={open} />
        <button type="button">Otro</button>
      </Frame>
    );
    view.render(probe(true));
    const other = q<HTMLButtonElement>('main button');
    other.focus();
    view.render(probe(false));
    expect(document.activeElement).toBe(other);
  });
});

function Shell() {
  const [menu, setMenu] = useState(false);
  const [dialog, setDialog] = useState(false);
  return (
    <ShellLayout
      sidebar={
        <SidebarNav
          open={menu}
          onOpenChange={setMenu}
          logo={<span />}
          homeHref="/dashboard"
          homeLabel="Ir al inicio"
        >
          <SidebarGroup id="g">
            <SidebarItem href="/a" label="Clientes" icon={() => <svg />} />
          </SidebarGroup>
          <button type="button" onClick={() => setDialog(true)}>
            Abrir diálogo
          </button>
        </SidebarNav>
      }
      header={<ShellHeader menuOpen={menu} onMenuOpenChange={setMenu} />}
    >
      <Dialog open={dialog} onOpenChange={setDialog}>
        <DialogContent>
          <DialogTitle>Confirmar</DialogTitle>
          <button type="button">Aceptar</button>
        </DialogContent>
      </Dialog>
      <p>Contenido</p>
    </ShellLayout>
  );
}

describe('ShellLayout · dos capas (cajón de SidebarNav + Dialog)', () => {
  it('Escape cierra solo la superior y el foco vuelve bien en cada paso', async () => {
    viewport.set(false);
    view.render(<Shell />);
    const menuButton = q<HTMLButtonElement>('header button[aria-label="Abrir menú de navegación"]');
    menuButton.focus();
    act(() => menuButton.click());
    await settle();
    expect(q('aside').getAttribute('data-open')).toBe('true');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Cerrar menú de navegación');

    const opener = [...document.querySelectorAll('button')].find(
      (b) => b.textContent === 'Abrir diálogo',
    )!;
    opener.focus();
    act(() => opener.click());
    await settle();
    // El cajón abierto es también `role="dialog"` (B1b-1): el diálogo de la prueba es el otro.
    expect(q('[role="dialog"]:not(aside)')).not.toBeNull();

    press(document.body, 'Escape');
    await settle();
    expect(document.querySelector('[role="dialog"]:not(aside)')).toBeNull();
    expect(q('aside').getAttribute('data-open')).toBe('true');
    expect(document.activeElement).toBe(opener);

    press(document.body, 'Escape');
    await settle();
    expect(q('aside').getAttribute('data-open')).toBe('false');
    expect(document.activeElement).toBe(menuButton);
  });
});

describe('ShellLayout · cajón modal (B1b-1)', () => {
  const content = () => q('main').parentElement!;
  const menuButton = () =>
    q<HTMLButtonElement>('header button[aria-label="Abrir menú de navegación"]');
  const openDrawer = async () => {
    menuButton().focus();
    act(() => menuButton().click());
    await settle();
  };
  const tab = (shiftKey = false) => press(document.body, 'Tab', { shiftKey, cancelable: true });

  beforeEach(() => {
    viewport.set(false);
    // Como el navegador: enfocar un elemento `inert` no hace nada (jsdom no lo implementa).
    const focus = HTMLElement.prototype.focus;
    jest.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (
      this: HTMLElement,
      options?: FocusOptions,
    ) {
      if (!this.closest('[inert]')) focus.call(this, options);
    });
  });

  it('abierto: cabecera, franja, avisos y main quedan inert y el aside es el diálogo modal', async () => {
    view.render(<Shell />);
    expect(content().hasAttribute('inert')).toBe(false);
    expect(q('aside').getAttribute('role')).toBeNull();
    await openDrawer();
    expect(content().hasAttribute('inert')).toBe(true);
    expect(content().contains(q('header'))).toBe(true);
    expect(content().contains(q('[role="region"][aria-label="Avisos del sistema"]'))).toBe(true);
    expect(q('aside').getAttribute('role')).toBe('dialog');
    expect(q('aside').getAttribute('aria-modal')).toBe('true');
  });

  it('Tab y Shift+Tab nunca salen del cajón', async () => {
    view.render(<Shell />);
    await openDrawer();
    const aside = q('aside');
    const items = [...aside.querySelectorAll<HTMLElement>('a[href], button')];
    const first = items[0]!;
    const last = items[items.length - 1]!;
    last.focus();
    tab();
    expect(document.activeElement).toBe(first);
    tab(true);
    expect(document.activeElement).toBe(last);
    // Foco fuera del cajón (p. ej. tras un clic en un texto): entra por el extremo que corresponde.
    (document.activeElement as HTMLElement).blur();
    tab();
    expect(document.activeElement).toBe(first);
    (document.activeElement as HTMLElement).blur();
    tab(true);
    expect(document.activeElement).toBe(last);
  });

  it.each([
    ['Escape', () => press(document.body, 'Escape')],
    ['el velo', () => act(() => q('[data-sidebar-veil]').click())],
    ['navegar por un enlace', () => act(() => q('nav a[href="/a"]').click())],
  ])('cerrar con %s retira el inert y devuelve el foco al botón de menú', async (_name, close) => {
    document.addEventListener('click', prevent);
    view.render(<Shell />);
    await openDrawer();
    close();
    await settle();
    document.removeEventListener('click', prevent);
    expect(q('aside').getAttribute('data-open')).toBe('false');
    expect(content().hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(menuButton());
  });

  it('cruzar lg y desmontar liberan el contenido', async () => {
    view.render(<Shell />);
    await openDrawer();
    viewport.set(true);
    await settle();
    expect(content().hasAttribute('inert')).toBe(false);
    viewport.set(false);
    await openDrawer();
    expect(content().hasAttribute('inert')).toBe(true);
    view.render(<Frame />);
    expect(content().hasAttribute('inert')).toBe(false);
  });

  it('con un diálogo encima, Tab lo atrapa el diálogo y no el cajón', async () => {
    view.render(<Shell />);
    await openDrawer();
    const opener = [...document.querySelectorAll('button')].find(
      (b) => b.textContent === 'Abrir diálogo',
    )!;
    opener.focus();
    act(() => opener.click());
    await settle();
    const dialogEl = q('[role="dialog"]:not(aside)');
    const focusables = [...dialogEl.querySelectorAll<HTMLElement>('button, [href]')];
    focusables[focusables.length - 1]!.focus();
    tab();
    expect(dialogEl.contains(document.activeElement)).toBe(true);
  });
});

function prevent(event: Event) {
  event.preventDefault();
}
