/** @jest-environment jsdom */
import { act, type AnchorHTMLAttributes } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { SettingsLayout, type SettingsLayoutProps } from './SettingsLayout';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const areas: SettingsLayoutProps['areas'] = [
  {
    id: 'company',
    label: 'Empresa',
    items: [{ id: 'organization', label: 'Organización', href: '/settings/organization' }],
  },
  { id: 'empty', label: 'Sin secciones', items: [] },
  {
    id: 'access',
    label: 'Accesos',
    items: [{ id: 'security', label: 'Seguridad', href: '/settings/security' }],
  },
];

function render(props: Partial<SettingsLayoutProps> = {}) {
  act(() =>
    root.render(
      <SettingsLayout areas={areas} homeHref="/settings" {...props}>
        <h1>Seguridad</h1>
      </SettingsLayout>,
    ),
  );
}

const nav = () => container.querySelector<HTMLElement>('nav')!;
/** La tarjeta del raíl: es la que se desplaza. */
const rail = () => nav().firstElementChild as HTMLElement;
const linkByText = (text: string) =>
  Array.from(container.querySelectorAll('a')).find((link) => link.textContent === text)!;
const current = () => container.querySelectorAll('[aria-current]');

/** jsdom no maqueta: la tarjeta del raíl ocupa 0-200 px y cada ítem, la posición que se le dé. */
function mockLayout(itemTops: Record<string, number>) {
  return jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const isRail = this.parentElement?.tagName === 'NAV';
    const top = isRail ? 0 : (itemTops[this.textContent ?? ''] ?? 0);
    const height = isRail ? 200 : 40;
    return { top, bottom: top + height } as DOMRect;
  });
}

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

describe('SettingsLayout (contrato DS §3.18, spec MOD00 §13)', () => {
  it('raíl con nombre accesible, áreas agrupadas y área sin ítems sin pintar', () => {
    render();

    expect(nav().getAttribute('aria-label')).toBe('Configuración');
    const groups = Array.from(nav().querySelectorAll('[role="group"]'));
    expect(
      groups.map((g) => document.getElementById(g.getAttribute('aria-labelledby')!)?.textContent),
    ).toEqual(['Empresa', 'Accesos']);
    expect(nav().textContent).not.toContain('Sin secciones');
    expect(nav().className).toContain('max-xl:hidden');
    expect(nav().className).toContain('xl:sticky');
    expect(nav().className).not.toContain('overflow');
    expect(rail().classList).toContain('xl:overflow-y-auto');
    expect(rail().classList).toContain('xl:max-h-[calc(100vh-7rem)]');
    expect(rail().classList).toContain('rounded-2xl');
    // La `FormActionBar` de la columna se redondea desde `xl` al verse dentro de ella.
    expect(container.querySelector('[data-settings-content] h1')).not.toBeNull();
    // El `h1` lo pone la página.
    expect(container.querySelectorAll('h1')).toHaveLength(1);
  });

  it('marca solo la sección actual, y ninguna sin activeItemId', () => {
    render({ activeItemId: 'security' });
    expect(current()).toHaveLength(1);
    expect(linkByText('Seguridad').getAttribute('aria-current')).toBe('page');

    render({ activeItemId: undefined });
    expect(current()).toHaveLength(0);
  });

  it('retorno bajo xl con texto para lector y navLabel propio', () => {
    render();
    const back = linkByText('Volver a Configuración');
    expect(back.getAttribute('href')).toBe('/settings');
    expect(back.className).toContain('xl:hidden');
    expect(back.querySelector('.sr-only')?.textContent).toBe('Volver a ');
    expect(back.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');

    render({ navLabel: 'Preferencias' });
    expect(nav().getAttribute('aria-label')).toBe('Preferencias');
    expect(linkByText('Volver a Preferencias')).toBeDefined();
  });

  it('usa linkComponent en los ítems y en el retorno', () => {
    const Link = (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a data-router {...props} />;
    render({ linkComponent: Link, activeItemId: 'security' });

    expect(container.querySelectorAll('a[data-router]')).toHaveLength(3);
    expect(linkByText('Seguridad').getAttribute('href')).toBe('/settings/security');
    expect(linkByText('Seguridad').getAttribute('aria-current')).toBe('page');
  });

  it('la columna es el contenedor «settings»: 768 px por defecto y sin tope con wide', () => {
    const column = () => container.querySelector('h1')!.closest('[class*="@container/settings"]')!;

    render();
    expect(column().classList.contains('max-w-3xl')).toBe(true);

    render({ contentWidth: 'wide' });
    expect(column().classList.contains('max-w-3xl')).toBe(false);
    expect(column().classList.contains('min-w-0')).toBe(true);
  });

  it('deja el ítem activo a la vista desplazando solo el raíl, al abrir y al cambiar', () => {
    const scrollIntoView = jest.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    const scrollTo = jest.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    mockLayout({ Organización: -60, Seguridad: 500 });

    render({ activeItemId: 'security' });
    expect(rail().scrollTop).toBe(352); // 540 - 200 + 12
    expect(document.documentElement.scrollTop).toBe(0);

    // Un `areas` nuevo con las mismas secciones no vuelve a mover el raíl.
    rail().scrollTop = 100;
    render({ activeItemId: 'security', areas: [...areas] });
    expect(rail().scrollTop).toBe(100);

    render({ activeItemId: 'organization' });
    expect(rail().scrollTop).toBe(28); // 100 - (60 + 12)
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(scrollTo).not.toHaveBeenCalled();
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  });
});
