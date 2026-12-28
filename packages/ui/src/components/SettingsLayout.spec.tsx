/** @jest-environment jsdom */
import { act, type AnchorHTMLAttributes, type Ref } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { useLeaveGuard } from '../hooks/use-leave-guard';
import { SettingsLayout, type SettingsLayoutProps } from './SettingsLayout';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const areas: SettingsLayoutProps['areas'] = [
  {
    id: 'company',
    label: 'Empresa',
    items: [
      { id: 'organization', label: 'Datos y sedes', href: '/settings/organization' },
      { id: 'branding', label: 'Marca', href: '/settings/branding' },
    ],
  },
  { id: 'empty', label: 'Sin pantallas', items: [] },
  {
    id: 'access',
    label: 'Accesos',
    items: [{ id: 'security', label: 'Seguridad', href: '/settings/security' }],
  },
];

function render(props: Partial<SettingsLayoutProps> = {}) {
  act(() =>
    root.render(
      <SettingsLayout areas={areas} homeHref="/settings" activeItemId="branding" {...props}>
        <h1>Marca</h1>
      </SettingsLayout>,
    ),
  );
}

/** Texto visible: sin la copia oculta que reserva el semibold de las pestañas. */
const textOf = (element: Element) => {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove());
  return copy.textContent;
};
const links = () =>
  Array.from(container.querySelectorAll('a')).filter((link) => !link.closest('[hidden]'));
const linkByText = (text: string) => links().find((link) => textOf(link) === text)!;
const selector = () =>
  container.querySelector<HTMLButtonElement>('button[aria-label^="Cambiar de grupo"]')!;
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const menuItems = () =>
  Array.from(document.querySelectorAll<HTMLAnchorElement>('[role="menuitem"]'));
const tabs = () => container.querySelector('nav');
const openList = () => act(() => selector().click());
const press = (target: Element, key: string) =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.restoreAllMocks();
});

describe('SettingsLayout (contrato DS §3.18 v2.69, spec MOD00 §16)', () => {
  it('sin raíl: retorno, selector y pestañas encima de la columna, a cualquier ancho', () => {
    render();

    // El único `nav` es el de las pestañas; nada depende del corte en `xl`.
    expect(container.querySelectorAll('nav')).toHaveLength(1);
    expect(tabs()!.getAttribute('aria-label')).toBe('Secciones de Empresa');
    expect(container.innerHTML).not.toContain('xl:');
    const column = container.querySelector('[data-settings-content]')!;
    expect(column.contains(tabs())).toBe(false);
    expect(column.contains(selector())).toBe(false);
    expect(tabs()!.compareDocumentPosition(column) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // El `h1` lo pone la página; el nombre del grupo no es un encabezado.
    expect(column.querySelector('h1')).not.toBeNull();
    expect(container.querySelectorAll('h1, h2, h3, h4')).toHaveLength(1);
    expect(container.querySelector('[role="tablist"], [role="tab"]')).toBeNull();
  });

  it('las pestañas son las del grupo actual y solo una es la página', () => {
    render();
    expect(Array.from(tabs()!.querySelectorAll('a')).map(textOf)).toEqual([
      'Datos y sedes',
      'Marca',
    ]);
    expect(container.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    expect(linkByText('Marca').getAttribute('aria-current')).toBe('page');
    expect(linkByText('Datos y sedes').getAttribute('href')).toBe('/settings/organization');
  });

  it('con una sola pantalla en el grupo no pinta pestañas', () => {
    render({ activeItemId: 'security' });
    expect(tabs()).toBeNull();
    expect(selector().textContent).toBe('Accesos');
  });

  it('con un solo grupo, su nombre es texto y no un botón', () => {
    render({ areas: [areas[0]!, areas[1]!] });
    expect(selector()).toBeNull();
    expect(container.querySelector('button')).toBeNull();
    expect(container.textContent).toContain('Empresa');
    expect(tabs()).not.toBeNull();
  });

  it.each([undefined, 'no-existe'])(
    'sin pestaña actual (%s) solo queda el retorno',
    (activeItemId) => {
      render({ activeItemId });
      expect(links().map(textOf)).toEqual(['Volver a Configuración']);
      expect(container.querySelector('button, nav')).toBeNull();
      expect(container.querySelector('[aria-current]')).toBeNull();
    },
  );

  it('retorno en todos los anchos con texto para lector y navLabel propio', () => {
    render();
    const back = linkByText('Volver a Configuración');
    expect(back.getAttribute('href')).toBe('/settings');
    expect(back.className).not.toContain('hidden');
    expect(back.querySelector('.sr-only')?.textContent).toBe('Volver a ');
    expect(back.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');

    render({ navLabel: 'Preferencias' });
    expect(linkByText('Volver a Preferencias')).toBeDefined();
    openList();
    expect(menu()!.getAttribute('aria-label')).toBe('Grupos de Preferencias');
  });

  it('el selector abre los grupos con pantallas, marca el actual y enlaza a la primera', () => {
    render();
    expect(selector().getAttribute('aria-label')).toBe('Cambiar de grupo: Empresa');
    expect(selector().getAttribute('aria-expanded')).toBe('false');
    expect(menu()).toBeNull();

    openList();
    expect(selector().getAttribute('aria-expanded')).toBe('true');
    expect(menu()!.getAttribute('aria-label')).toBe('Grupos de Configuración');
    expect(menuItems().map((item) => [item.textContent, item.getAttribute('href')])).toEqual([
      ['Empresa', '/settings/organization'],
      ['Accesos', '/settings/security'],
    ]);
    expect(menuItems()[0]!.getAttribute('aria-current')).toBe('true');
    expect(menuItems()[0]!.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(menuItems()[1]!.hasAttribute('aria-current')).toBe(false);
    expect(menuItems()[1]!.querySelector('svg')).toBeNull();
    // Bajo 640 px la lista se ancla a los dos márgenes, también a 320 px.
    expect(menu()!.className).toContain('max-sm:left-4!');
    expect(menu()!.className).toContain('max-sm:right-4!');
    expect(menu()!.className).toContain('max-sm:w-auto');
  });

  it('con teclado: flechas hasta el grupo, y Escape cierra y devuelve el foco al botón', () => {
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      setTimeout(() => callback(0), 0);
      return 0;
    });
    jest.useFakeTimers();
    render();
    act(() => selector().focus());
    press(selector(), 'ArrowDown');
    act(() => jest.runAllTimers());
    expect(document.activeElement).toBe(menuItems()[0]);
    press(menuItems()[0]!, 'ArrowDown');
    expect(document.activeElement).toBe(menuItems()[1]);

    press(menuItems()[1]!, 'Escape');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(selector());
    jest.useRealTimers();
  });

  it('al elegir un grupo se cierra y el foco vuelve al botón', () => {
    const Link = (props: AnchorHTMLAttributes<HTMLAnchorElement>) => (
      <a
        {...props}
        onClick={(event) => {
          props.onClick?.(event);
          event.preventDefault();
        }}
      />
    );
    render({ linkComponent: Link });
    openList();
    act(() => {
      menuItems()[1]!.focus();
      menuItems()[1]!.click();
    });
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(selector());
  });

  it('se cierra cuando el foco sale de la lista hacia otro elemento', () => {
    render();
    openList();
    act(() => menuItems()[0]!.focus());
    act(() => selector().focus());
    expect(menu()).not.toBeNull();

    act(() => menuItems()[0]!.focus());
    act(() => linkByText('Marca').focus());
    expect(menu()).toBeNull();
  });

  it('no queda abierta si cambia de grupo sin pasar por ella («atrás»)', () => {
    render();
    openList();
    render({ activeItemId: 'security' });
    expect(menu()).toBeNull();
  });

  it('usa linkComponent en el retorno, las pestañas y la lista', () => {
    const Link = (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a data-router {...props} />;
    render({ linkComponent: Link });
    openList();

    expect(links().every((link) => link.hasAttribute('data-router'))).toBe(true);
    expect(links()).toHaveLength(3);
    expect(menuItems().every((item) => item.hasAttribute('data-router'))).toBe(true);
  });

  it('la columna es el contenedor «settings»: 768 px por defecto y sin tope con wide', () => {
    const column = () => container.querySelector('[data-settings-content]')!;

    render();
    expect(column().classList.contains('@container/settings')).toBe(true);
    expect(column().classList.contains('max-w-3xl')).toBe(true);

    render({ contentWidth: 'wide' });
    expect(column().classList.contains('max-w-3xl')).toBe(false);
    expect(column().classList.contains('min-w-0')).toBe(true);
  });
});

describe('SettingsLayout con cambios sin guardar (spec §16.2, CA-30)', () => {
  const push = jest.fn();

  /** Como `next/link`: avisa al `onClick` recibido y navega por el router, sin recarga. */
  function RouterLink({
    onClick,
    ref,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & { ref?: Ref<HTMLAnchorElement> }) {
    return (
      <a
        ref={ref}
        {...props}
        onClick={(event) => {
          onClick?.(event);
          if (event.defaultPrevented) return;
          event.preventDefault();
          push(props.href);
        }}
      />
    );
  }

  function Dirty() {
    const { dialog } = useLeaveGuard(true);
    return <>{dialog}</>;
  }

  const dialogButton = (name: string) =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')).find(
      (button) => button.textContent === name,
    )!;
  const wait = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

  async function chooseGroupWhileDirty(focusesLinkOnClick: boolean) {
    push.mockClear();
    act(() =>
      root.render(
        <SettingsLayout
          areas={areas}
          homeHref="/settings"
          activeItemId="branding"
          linkComponent={RouterLink}
        >
          <Dirty />
        </SettingsLayout>,
      ),
    );
    act(() => selector().focus());
    openList();
    const item = menuItems()[1]!;
    // Safari no enfoca los enlaces al pulsarlos; el resto de navegadores sí.
    if (focusesLinkOnClick) act(() => item.focus());
    act(() => item.click());
    await wait();
    return item;
  }

  afterEach(async () => {
    // La guarda retira su entrada de historial al desmontarse.
    act(() => root.render(null));
    await wait();
  });

  it.each([true, false])(
    'la lista no tapa la confirmación y «Seguir editando» devuelve el foco al botón (%s)',
    async (focusesLinkOnClick) => {
      await chooseGroupWhileDirty(focusesLinkOnClick);

      expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
      expect(menu()).toBeNull();
      expect(push).not.toHaveBeenCalled();

      act(() => dialogButton('Seguir editando').click());
      await wait();
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(menu()).toBeNull();
      expect(document.activeElement).toBe(selector());
      expect(push).not.toHaveBeenCalled();
    },
  );

  it('«Salir sin guardar» navega con el router a la pantalla elegida, sin recarga', async () => {
    const item = await chooseGroupWhileDirty(true);
    expect(item.isConnected).toBe(false);
    let replayPrevented: boolean | undefined;
    item.addEventListener('click', (event) => {
      replayPrevented = event.defaultPrevented;
    });

    act(() => dialogButton('Salir sin guardar').click());
    await wait();

    expect(push.mock.calls).toEqual([['/settings/security']]);
    // Cancelada la acción del navegador: no hay recarga completa.
    expect(replayPrevented).toBe(true);
  });
});
