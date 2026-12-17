/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { DragHandle } from './DragHandle';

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

const handle = () => container.querySelector<HTMLElement>('[data-edge]')!;

describe('DragHandle: asa del borrador (§3.19, §3.41.14 CA 5)', () => {
  it('es decorativa: oculta al lector y fuera del orden de Tab', () => {
    act(() => root.render(<DragHandle edge="start" />));
    expect(handle().getAttribute('aria-hidden')).toBe('true');
    expect(handle().getAttribute('tabindex')).toBe('-1');
    expect(handle().getAttribute('role')).toBeNull();
    expect(handle().textContent).toBe('');
  });

  it('indica qué borde mueve', () => {
    act(() =>
      root.render(
        <>
          <DragHandle edge="start" />
          <DragHandle edge="end" />
        </>,
      ),
    );
    expect(
      [...container.querySelectorAll('[data-edge]')].map((el) => el.getAttribute('data-edge')),
    ).toEqual(['start', 'end']);
  });

  it('solo se pinta con puntero fino y mide 8 px (el tacto no la ve ni la opera)', () => {
    act(() => root.render(<DragHandle edge="end" />));
    const classes = handle().className.split(/\s+/);
    expect(classes).toContain('hidden');
    expect(classes).toContain('pointer-fine:block');
    expect(classes).toContain('touch-none');
    expect(classes).toContain('w-2');
  });

  it('Día estira el borde derecho y Semana el inferior, con el cursor de su eje', () => {
    act(() => root.render(<DragHandle edge="end" />));
    expect(handle().className).toContain('cursor-ew-resize');
    expect(handle().className).toContain('right-0');
    act(() => root.render(<DragHandle edge="start" orientation="horizontal" />));
    expect(handle().className).toContain('left-0');
    act(() => root.render(<DragHandle edge="end" orientation="vertical" />));
    expect(handle().className).toContain('cursor-ns-resize');
    expect(handle().className).toContain('bottom-0');
    expect(handle().className).toContain('h-2');
    act(() => root.render(<DragHandle edge="start" orientation="vertical" />));
    expect(handle().className).toContain('top-0');
  });

  it('pinta una marca de agarre decorativa que no intercepta el puntero ni cambia las medidas', () => {
    act(() => root.render(<DragHandle edge="end" />));
    const grip = handle().querySelector<HTMLElement>('[data-grip]')!;
    expect(grip.getAttribute('aria-hidden')).toBe('true');
    expect(grip.className).toContain('pointer-events-none');
    // Tokens existentes: neutral-800 en claro y neutral-400 en oscuro (contraste ≥ 3:1).
    expect(grip.className).toContain('bg-iwana-neutral-800');
    expect(grip.className).toContain('dark:bg-iwana-neutral-400');
    // Cabe en los 8 px del asa: 4 px de ancho en Día y 4 px de alto en Semana.
    expect(grip.className).toContain('w-1');
    expect(handle().className).toContain('w-2');
    act(() => root.render(<DragHandle edge="end" orientation="vertical" />));
    const vertical = handle().querySelector<HTMLElement>('[data-grip]')!;
    expect(vertical.className).toContain('h-1');
    expect(vertical.className).toContain('w-5');
    expect(handle().className).toContain('h-2');
  });

  it('entrega el puntero al arrastre: respeta `onPointerDown`, `className` y el resto de atributos', () => {
    const onPointerDown = jest.fn();
    act(() =>
      root.render(
        <DragHandle
          edge="start"
          className="extra"
          data-testid="asa"
          onPointerDown={onPointerDown}
        />,
      ),
    );
    expect(handle().className).toContain('extra');
    expect(handle().getAttribute('data-testid')).toBe('asa');
    act(() => {
      handle().dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(onPointerDown).toHaveBeenCalledTimes(1);
  });

  it('reenvía la referencia al elemento', () => {
    const ref = React.createRef<HTMLDivElement>();
    act(() => root.render(<DragHandle ref={ref} edge="end" />));
    expect(ref.current).toBe(handle());
  });
});
