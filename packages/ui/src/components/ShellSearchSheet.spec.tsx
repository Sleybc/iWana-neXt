/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './Dialog';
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

describe('ShellSearchSheet: capas (§3.16)', () => {
  const dialogs = () => document.body.querySelectorAll('[role="dialog"]');
  const escape = () =>
    act(
      () =>
        void document.body.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        ),
    );

  it('con un Dialog encima, Escape cierra solo el Dialog; el siguiente cierra la hoja', () => {
    const onClose = jest.fn();
    const onDialogChange = jest.fn();
    const Stack = ({ dialog }: { dialog: boolean }) => (
      <>
        <ShellSearchSheet
          open
          onClose={onClose}
          title="Buscar"
          closeLabel="Cerrar búsqueda"
          triggerRef={{ current: null }}
        >
          <input role="combobox" aria-label="Buscar en el portal" />
        </ShellSearchSheet>
        <Dialog open={dialog} onOpenChange={onDialogChange}>
          <DialogContent>
            <DialogTitle>Diálogo</DialogTitle>
            <DialogDescription>Descripción</DialogDescription>
          </DialogContent>
        </Dialog>
      </>
    );
    act(() => root.render(<Stack dialog={false} />));
    act(() => root.render(<Stack dialog />));
    expect(dialogs()).toHaveLength(2);
    escape();
    expect(onDialogChange).toHaveBeenCalledWith(false);
    expect(onClose).not.toHaveBeenCalled();
    act(() => root.render(<Stack dialog={false} />));
    escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('el × es `Button ghost icon` de 40 px (44 con puntero grueso), no un óvalo (§3.7, P2-1 de B9)', () => {
    mountSheet();
    const close = byText('Cerrar búsqueda');
    expect(close.className).toContain('size-10');
    expect(close.className).toContain('pointer-coarse:size-11');
    expect(close.className).not.toContain('w-14');
    expect(close.className).not.toContain('rounded-2xl');
  });
});
