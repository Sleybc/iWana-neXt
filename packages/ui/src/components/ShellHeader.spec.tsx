/** @jest-environment jsdom */
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ShellHeader } from './ShellHeader';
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
  localStorage.clear();
  jest.restoreAllMocks();
  await setNavState(null);
});

const header = () => document.querySelector<HTMLElement>('header')!;
const collapseButton = () =>
  header().querySelector<HTMLButtonElement>('button[aria-label$="menú lateral"]')!;
const menuButton = () =>
  header().querySelector<HTMLButtonElement>('button[aria-label="Abrir menú de navegación"]')!;

describe('ShellHeader · estructura', () => {
  it('es la cabecera sticky de 64 px con borde, en --z-sticky y con el espaciado del contrato', () => {
    view.render(<ShellHeader menuOpen={false} onMenuOpenChange={() => undefined} />);
    expect(header().tagName).toBe('HEADER');
    for (const token of [
      'sticky',
      'top-0',
      'h-16',
      'w-full',
      'border-b',
      'border-line',
      'bg-white',
      'dark:bg-dark-surface-2',
      'gap-2',
      'lg:gap-4',
      'px-4',
      'md:px-6',
      'z-(--z-sticky)',
    ]) {
      expect(header().className).toContain(token);
    }
  });

  it('con la hoja de búsqueda abierta sube a --z-shell-raised', () => {
    view.render(<ShellHeader menuOpen={false} onMenuOpenChange={() => undefined} raised />);
    expect(header().className).toContain('z-(--z-shell-raised)');
    expect(header().className).not.toContain('z-(--z-sticky)');
  });

  it('un drawer modal de la app lo vuelve inerte', () => {
    view.render(<ShellHeader menuOpen={false} onMenuOpenChange={() => undefined} inert />);
    expect(header().hasAttribute('inert')).toBe(true);
    expect(header().getAttribute('aria-hidden')).toBe('true');
  });

  it('pone la búsqueda y las acciones en sus ranuras, en ese orden tras los botones de menú', () => {
    view.render(
      <ShellHeader
        menuOpen={false}
        onMenuOpenChange={() => undefined}
        search={<input aria-label="Buscar en la plataforma" />}
        actions={<button type="button">Actividad reciente</button>}
      />,
    );
    const order = [...header().querySelectorAll('button, input')].map(
      (node) => node.getAttribute('aria-label') ?? node.textContent,
    );
    expect(order).toEqual([
      'Contraer menú lateral',
      'Abrir menú de navegación',
      'Buscar en la plataforma',
      'Actividad reciente',
    ]);
  });
});

describe('ShellHeader · botón de contraer (desde lg)', () => {
  it('es un botón de icono sin borde (§3.7, v2.53), oculto bajo lg, que controla el menú', () => {
    view.render(<ShellHeader menuOpen={false} onMenuOpenChange={() => undefined} />);
    const button = collapseButton();
    expect(button.getAttribute('aria-label')).toBe('Contraer menú lateral');
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.getAttribute('aria-controls')).toBe('sidebar');
    expect(button.className).toContain('max-lg:hidden');
    expect(button.className).toContain('size-10');
    // `ghost` (§3.7, v2.53): fondo de hover de `ghost`, ni `border` ni `secondary`.
    expect(button.className).toContain('hover:bg-iwana-neutral-100');
    expect(button.className).not.toContain('border-iwana-primary');
    expect(button.className).not.toMatch(/\bborder\b/);
    expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('alterna data-nav, el nombre y aria-expanded, y guarda la preferencia', async () => {
    await setNavState('expanded');
    view.render(<ShellHeader menuOpen={false} onMenuOpenChange={() => undefined} />);
    await act(async () => collapseButton().click());
    expect(document.documentElement.getAttribute('data-nav')).toBe('collapsed');
    expect(collapseButton().getAttribute('aria-label')).toBe('Expandir menú lateral');
    expect(collapseButton().getAttribute('aria-expanded')).toBe('false');
    expect(localStorage.getItem('iwana-portal-sidebar-collapsed')).toBe('true');
    await act(async () => collapseButton().click());
    expect(document.documentElement.getAttribute('data-nav')).toBe('expanded');
    expect(collapseButton().getAttribute('aria-label')).toBe('Contraer menú lateral');
  });

  it('con el menú ya contraído arranca como «Expandir», sin expandir', async () => {
    await setNavState('collapsed');
    view.render(<ShellHeader menuOpen={false} onMenuOpenChange={() => undefined} />);
    expect(collapseButton().getAttribute('aria-label')).toBe('Expandir menú lateral');
    expect(collapseButton().getAttribute('aria-expanded')).toBe('false');
  });

  it('su tooltip va debajo y lleva el atajo en un kbd', async () => {
    view.render(<ShellHeader menuOpen={false} onMenuOpenChange={() => undefined} />);
    await act(async () => collapseButton().focus());
    const tip = document.querySelector<HTMLElement>('[data-side="bottom"]');
    expect(tip?.textContent).toContain('Contraer menú lateral');
    expect(tip?.querySelector('kbd')?.textContent).toBe('Ctrl B');
  });
});

describe('ShellHeader · botón de menú (bajo lg)', () => {
  it('es lg:hidden, se nombra «Abrir menú de navegación» y refleja el cajón', () => {
    const calls: boolean[] = [];
    view.render(<ShellHeader menuOpen={false} onMenuOpenChange={(open) => calls.push(open)} />);
    const button = menuButton();
    expect(button.className).toContain('lg:hidden');
    expect(button.className).toContain('hover:bg-iwana-neutral-100');
    expect(button.className).not.toContain('border-iwana-primary');
    expect(button.className).not.toMatch(/\bborder\b/);
    expect(button.getAttribute('aria-controls')).toBe('sidebar');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    act(() => button.click());
    expect(calls).toEqual([true]);
    view.render(<ShellHeader menuOpen onMenuOpenChange={(open) => calls.push(open)} />);
    expect(menuButton().getAttribute('aria-expanded')).toBe('true');
    act(() => menuButton().click());
    expect(calls).toEqual([true, false]);
  });
});
