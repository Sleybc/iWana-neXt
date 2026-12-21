/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  type DropdownMenuContentProps,
} from './DropdownMenu';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = (props: DropdownMenuContentProps = {}) =>
  act(() =>
    root.render(
      <DropdownMenu defaultOpen>
        <DropdownMenuContent aria-label="Acciones" {...props}>
          <DropdownMenuItem>Ver</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    ),
  );

describe('DropdownMenuContent size="lg" (v2.37, aditivo)', () => {
  it('marca el menú con data-size="lg" y el ítem lo lee para medir h-11 con cualquier puntero', () => {
    render({ size: 'lg' });
    const menu = document.body.querySelector('[role="menu"]')!;
    expect(menu.getAttribute('data-size')).toBe('lg');
    expect(menu.querySelector('[role="menuitem"]')!.className).toContain('in-data-[size=lg]:h-11');
  });

  it('sin size no marca el menú y el ítem conserva h-8 (44 solo con puntero grueso)', () => {
    render();
    const menu = document.body.querySelector('[role="menu"]')!;
    expect(menu.hasAttribute('data-size')).toBe(false);
    const cls = menu.querySelector('[role="menuitem"]')!.className;
    expect(cls).toMatch(/\bh-8\b/);
    expect(cls).toContain('pointer-coarse:h-11');
  });
});

describe('DropdownMenu · menuitemradio (v2.53)', () => {
  it('las flechas, Inicio y Fin recorren también los ítems `menuitemradio`, con vuelta', () => {
    act(() =>
      root.render(
        <DropdownMenu defaultOpen>
          <DropdownMenuContent aria-label="Etapa">
            {['Todas', 'Nuevo', 'Precalificado'].map((label, index) => (
              <DropdownMenuItem key={label} role="menuitemradio" aria-checked={index === 0}>
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>,
      ),
    );
    const items = Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));
    const press = (key: string) =>
      act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });

    act(() => items[0]?.focus());
    press('ArrowDown');
    expect(document.activeElement).toBe(items[1]);
    press('End');
    expect(document.activeElement).toBe(items[2]);
    press('ArrowDown');
    expect(document.activeElement).toBe(items[0]);
    press('ArrowUp');
    expect(document.activeElement).toBe(items[2]);
    press('Home');
    expect(document.activeElement).toBe(items[0]);
  });
});
