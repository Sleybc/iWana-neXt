/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Button } from './Button';
import { DropdownMenuItem, DropdownMenuSeparator } from './DropdownMenu';
import { TableRowActions } from './TableRowActions';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const onSuspend = jest.fn();

beforeEach(() => {
  jest.useFakeTimers();
  onSuspend.mockClear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.useRealTimers();
});

const more = () => container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
const menu = () => document.body.querySelector<HTMLElement>('[role="menu"]');
const items = () => Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'));
const settle = () => act(() => void jest.advanceTimersByTime(20));

function render(disabled = false, busy = false) {
  act(() =>
    root.render(
      <TableRowActions
        moreLabel="Más acciones de Ana Pérez"
        disabled={disabled}
        busy={busy}
        action={
          <Button variant="secondary" size="sm" aria-label="Cambiar plan de Ana Pérez">
            Cambiar plan
          </Button>
        }
      >
        <DropdownMenuItem>Abrir ficha</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="danger" onClick={onSuspend}>
          Suspender
        </DropdownMenuItem>
      </TableRowActions>,
    ),
  );
}

describe('TableRowActions (§3.12 «RowActions»)', () => {
  it('muestra una acción visible y el ⋯ con nombre de la fila, haspopup y expanded', () => {
    render();

    expect(container.querySelector('[aria-label="Cambiar plan de Ana Pérez"]')).not.toBeNull();
    expect(more().getAttribute('aria-label')).toBe('Más acciones de Ana Pérez');
    expect(more().getAttribute('aria-haspopup')).toBe('menu');
    expect(more().getAttribute('aria-expanded')).toBe('false');
    expect(more().className).toContain('size-8');
    expect(menu()).toBeNull();
  });

  it('al abrir lleva el foco al primer ítem y expone el menú', () => {
    render();
    act(() => more().click());
    settle();

    expect(more().getAttribute('aria-expanded')).toBe('true');
    expect(menu()).not.toBeNull();
    expect(items().map((item) => item.textContent)).toEqual(['Abrir ficha', 'Suspender']);
    expect(document.activeElement).toBe(items()[0]);
  });

  it('las flechas recorren el menú y Esc lo cierra devolviendo el foco al ⋯', () => {
    render();
    act(() => more().click());
    settle();

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(document.activeElement).toBe(items()[1]);

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(more());
  });

  it('elegir una acción la ejecuta y devuelve el foco al ⋯ de la misma fila', () => {
    render();
    act(() => more().click());
    settle();

    act(() => items()[1]!.click());
    settle();

    expect(onSuspend).toHaveBeenCalledTimes(1);
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(more());
  });

  it('un clic fuera cierra el menú sin mover el foco al ⋯', () => {
    render();
    act(() => more().click());
    settle();

    act(() => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    settle();

    expect(menu()).toBeNull();
    expect(document.activeElement).not.toBe(more());
  });

  it('ocupado: el ⋯ gira con aria-busy y su nombre, conserva el foco y abre', () => {
    render();
    act(() => more().focus());
    expect(more().hasAttribute('aria-busy')).toBe(false);
    render(false, true);

    expect(more().getAttribute('aria-busy')).toBe('true');
    expect(more().getAttribute('aria-label')).toBe('Más acciones de Ana Pérez');
    expect(more().querySelector('svg')?.getAttribute('class')).toContain('animate-spin');
    expect(more().disabled).toBe(false);
    expect(document.activeElement).toBe(more());
    act(() => more().click());
    expect(menu()).not.toBeNull();
  });

  it('sin permiso el ⋯ queda disabled y no abre', () => {
    render(true);
    expect(more().disabled).toBe(true);
    act(() => more().click());
    expect(menu()).toBeNull();
  });
});
