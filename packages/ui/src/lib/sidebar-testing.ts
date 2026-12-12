import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/** Utilidades de las specs del menú lateral (no salen del barrel). */

// Radix mide el trigger del tooltip con ResizeObserver, que jsdom no trae.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

export interface Mounted {
  container: HTMLDivElement;
  render: (node: ReactNode) => void;
  unmount: () => void;
}

export function mount(): Mounted {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.append(container);
  const root: Root = createRoot(container);
  return {
    container,
    render: (node) => act(() => root.render(node)),
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

/** `matchMedia` controlable: `set(true)` = escritorio (≥ lg), `set(false)` = cajón (< lg). */
export function installViewport(initialDesktop: boolean) {
  let desktop = initialDesktop;
  const listeners = new Set<() => void>();
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    get matches() {
      return query.includes('min-width') ? desktop : !desktop;
    },
    media: query,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  })) as unknown as typeof window.matchMedia;
  return {
    set(next: boolean) {
      desktop = next;
      act(() => listeners.forEach((listener) => listener()));
    },
    restore() {
      window.matchMedia = original;
    },
  };
}

/** Estado del menú en `<html>`, como lo deja el script previo al pintado. */
export const setNavState = (state: 'collapsed' | 'expanded' | null) =>
  act(async () => {
    if (state) document.documentElement.setAttribute('data-nav', state);
    else document.documentElement.removeAttribute('data-nav');
  });

export const press = (target: Element | null, key: string, init: KeyboardEventInit = {}) =>
  act(
    () => void target?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init })),
  );

/** React deriva `onPointerEnter/Leave` de `pointerover/out`; jsdom no trae `PointerEvent`. */
export const hover = (target: Element | null, type: 'enter' | 'leave') =>
  act(() => {
    const event = new MouseEvent(type === 'enter' ? 'pointerover' : 'pointerout', {
      bubbles: true,
      relatedTarget: document.body,
    });
    Object.defineProperty(event, 'pointerType', { value: 'mouse' });
    target?.dispatchEvent(event);
  });
