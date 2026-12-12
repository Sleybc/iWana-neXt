/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { useHasOpenLayer, useLayerStack } from './layer-stack';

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

function Layer(props: { open: boolean; modal: boolean; onEscape: () => void; name: string }) {
  useLayerStack(props.open, props.onEscape, undefined, { modal: props.modal });
  return <span data-layer={props.name} />;
}
function Watcher() {
  return <output>{String(useHasOpenLayer())}</output>;
}

const escape = () =>
  act(
    () =>
      void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
  );
const locked = () => document.body.classList.contains('overflow-hidden');
const render = (node: React.ReactNode) => act(() => root.render(node));

describe('useLayerStack · capas no modales (flyout del menú, §3.6)', () => {
  it('una capa no modal escucha Escape pero no bloquea el scroll ni cuenta como capa abierta', () => {
    const onEscape = jest.fn();
    render(
      <>
        <Layer open modal={false} onEscape={onEscape} name="flyout" />
        <Watcher />
      </>,
    );
    expect(locked()).toBe(false);
    expect(document.documentElement.style.scrollbarGutter).toBeFalsy();
    expect(document.querySelector('output')?.textContent).toBe('false');
    escape();
    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it('el candado lo gobiernan solo las capas modales y se libera al cerrar la última modal', () => {
    const flyout = jest.fn();
    const dialog = jest.fn();
    const tree = (dialogOpen: boolean) => (
      <>
        <Layer open modal={false} onEscape={flyout} name="flyout" />
        <Layer open={dialogOpen} modal onEscape={dialog} name="dialog" />
      </>
    );
    render(tree(true));
    expect(locked()).toBe(true);
    escape();
    expect(dialog).toHaveBeenCalledTimes(1);
    expect(flyout).not.toHaveBeenCalled();
    render(tree(false));
    expect(locked()).toBe(false);
    expect(document.documentElement.style.scrollbarGutter).toBe('');
    escape();
    expect(flyout).toHaveBeenCalledTimes(1);
  });

  it('cerrar la última capa, sea cual sea, quita el oyente de Escape', () => {
    const onEscape = jest.fn();
    render(<Layer open modal={false} onEscape={onEscape} name="flyout" />);
    render(<Layer open={false} modal={false} onEscape={onEscape} name="flyout" />);
    escape();
    expect(onEscape).not.toHaveBeenCalled();
  });

  it('una capa no modal no devuelve el foco al cerrarse', () => {
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    render(<Layer open modal={false} onEscape={() => undefined} name="flyout" />);
    const other = document.createElement('button');
    document.body.append(other);
    other.focus();
    render(<Layer open={false} modal={false} onEscape={() => undefined} name="flyout" />);
    expect(document.activeElement).toBe(other);
    button.remove();
    other.remove();
  });
});
