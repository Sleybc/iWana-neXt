/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { Tooltip, TooltipProvider } from './Tooltip';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Radix mide el trigger con ResizeObserver, que jsdom no trae.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      <TooltipProvider>
        <Tooltip label="Suscriptores">
          <a href="/subscribers" aria-label="Suscriptores">
            icono
          </a>
        </Tooltip>
      </TooltipProvider>,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const link = () => container.querySelector('a') as HTMLAnchorElement;
const tooltip = () => document.querySelector('[role="tooltip"]');

describe('Tooltip', () => {
  it('no se muestra mientras nadie enfoca ni pasa el cursor', () => {
    expect(tooltip()).toBeNull();
  });

  it('CA-7: el foco por teclado lo abre al instante, sin descripción duplicada', () => {
    act(() => link().focus());

    expect(tooltip()?.textContent).toBe('Suscriptores');
    expect(link().hasAttribute('aria-describedby')).toBe(false);
    expect(link().hasAttribute('title')).toBe(false);
  });

  it('CA-7: Escape lo cierra sin quitar el foco al trigger', () => {
    act(() => link().focus());
    expect(tooltip()).not.toBeNull();

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(tooltip()).toBeNull();
    expect(document.activeElement).toBe(link());
  });

  it('al perder el foco se cierra', () => {
    act(() => link().focus());
    act(() => link().blur());

    expect(tooltip()).toBeNull();
  });
});
