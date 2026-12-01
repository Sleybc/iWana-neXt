/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ShellSearchSheet } from './ShellSearchSheet';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** Hoja con el buscador del portal: campo, «Borrar búsqueda» y filas `<a role="option" tabindex="-1">`. */
function mountSheet() {
  act(() =>
    root.render(
      <ShellSearchSheet
        open
        onClose={jest.fn()}
        title="Buscar"
        closeLabel="Cerrar búsqueda"
        triggerRef={{ current: null }}
      >
        <input role="combobox" aria-label="Buscar en el portal" />
        <button type="button">Borrar búsqueda</button>
        <div role="listbox" aria-label="Resultados">
          <a role="option" href="/dashboard/crm/subscribers/1" tabIndex={-1}>
            Fila con enlace
          </a>
          <button type="button" hidden>
            Oculto
          </button>
          <button type="button" disabled>
            Deshabilitado
          </button>
          <a role="option" href="/dashboard/crm/subscribers/2" tabIndex={-1}>
            Última fila
          </a>
        </div>
      </ShellSearchSheet>,
    ),
  );
}

const byText = (text: string) =>
  Array.from(document.body.querySelectorAll<HTMLElement>('button, input, a')).find(
    (element) => element.textContent === text || element.getAttribute('aria-label') === text,
  ) as HTMLElement;

function pressTab(shiftKey = false) {
  const event = new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    document.dispatchEvent(event);
  });
  return event;
}

describe('ShellSearchSheet: trampa de Tab', () => {
  it('Búsqueda CA-10: con filas `tabindex=-1` al final, Tab desde el último control real vuelve al primero', () => {
    mountSheet();
    const first = byText('Cerrar búsqueda');
    act(() => byText('Borrar búsqueda').focus());

    const event = pressTab();

    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
  });

  it('Búsqueda CA-10: Shift+Tab desde el primer control va al último control real, no a una fila', () => {
    mountSheet();
    act(() => byText('Cerrar búsqueda').focus());

    const event = pressTab(true);

    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(byText('Borrar búsqueda'));
  });

  it('un Tab entre controles intermedios no se intercepta', () => {
    mountSheet();
    act(() => byText('Cerrar búsqueda').focus());

    expect(pressTab().defaultPrevented).toBe(false);
  });
});
