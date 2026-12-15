import { act } from 'react';
import { tabbableIn } from './focus-trap';

/** Utilidades de las specs de teclado de los primitives (no salen del barrel). */

// Radix mide el anclaje con ResizeObserver, que jsdom no trae.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

/**
 * Pulsa una tecla sobre `target` (o el elemento enfocado) y devuelve si algún manejador canceló
 * el evento. Con `Tab` sin cancelar imita la acción por defecto del navegador: mueve el foco al
 * siguiente (o anterior) control de la página, en orden de documento.
 */
export function pressKey(
  key: string,
  options: { target?: Element | null; shiftKey?: boolean } = {},
): boolean {
  const target = options.target ?? document.activeElement ?? document.body;
  const event = new KeyboardEvent('keydown', {
    key,
    shiftKey: options.shiftKey ?? false,
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  if (key === 'Tab' && !event.defaultPrevented) {
    const order = tabbableIn(document.body);
    const index = order.indexOf(document.activeElement as HTMLElement);
    const step = options.shiftKey ? -1 : 1;
    const next = order[(index + step + order.length) % order.length];
    act(() => next?.focus());
  }
  return event.defaultPrevented;
}

/** Escribe `text` en un `input` controlado de React (valor nativo + evento `input`). */
export function typeText(input: HTMLInputElement, text: string): void {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => {
    setValue?.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
