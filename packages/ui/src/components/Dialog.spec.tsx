/** @jest-environment jsdom */
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Dialog, DialogClose, DialogContent, DialogTitle } from './Dialog';
import { Tooltip, TooltipProvider } from './Tooltip';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let opener: HTMLButtonElement;
let root: Root;
let frames: Map<number, FrameRequestCallback>;

const runFrames = () =>
  act(() => {
    const pending = Array.from(frames.values());
    frames.clear();
    pending.forEach((callback) => callback(0));
  });

function BornOpen({ withRef = true }: { withRef?: boolean }) {
  const target = useRef<HTMLInputElement>(null);
  return (
    <Dialog defaultOpen>
      <DialogContent {...(withRef ? { initialFocusRef: target } : {})}>
        <DialogTitle>Diálogo</DialogTitle>
        <DialogClose>Cerrar</DialogClose>
        <input ref={target} aria-label="Destino" />
      </DialogContent>
    </Dialog>
  );
}

const closeButton = () =>
  document.querySelector<HTMLButtonElement>('[role="dialog"] button') as HTMLButtonElement;

beforeEach(() => {
  frames = new Map();
  let frameId = 0;
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  jest.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    frames.delete(id);
  });
  opener = document.createElement('button');
  container = document.createElement('div');
  document.body.append(opener, container);
  root = createRoot(container);
  opener.focus();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  opener.remove();
  jest.restoreAllMocks();
});

describe('Dialog que nace abierto', () => {
  it('lleva el foco inicial a initialFocusRef', () => {
    act(() => root.render(<BornOpen />));
    runFrames();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Destino');
  });

  // §3.16: con el modo heredado retirado, el foco inicial es siempre el primer campo editable.
  it('sin initialFocusRef enfoca el primer campo editable', () => {
    act(() => root.render(<BornOpen withRef={false} />));
    runFrames();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Destino');
  });

  it('sin campos editables enfoca el primer control', () => {
    act(() =>
      root.render(
        <Dialog defaultOpen>
          <DialogContent>
            <DialogTitle>Lectura</DialogTitle>
            <DialogClose>Cerrar</DialogClose>
          </DialogContent>
        </Dialog>,
      ),
    );
    runFrames();
    expect(document.activeElement).toBe(closeButton());
  });

  it('devuelve el foco al elemento previo al cerrarse', () => {
    act(() => root.render(<BornOpen />));
    runFrames();
    expect(document.activeElement).not.toBe(opener);
    act(() => closeButton().click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('deja abierto el diálogo cuando Escape cierra un aviso del control enfocado', () => {
    act(() =>
      root.render(
        <TooltipProvider>
          <Dialog defaultOpen>
            <DialogContent>
              <DialogTitle>Contraseña temporal</DialogTitle>
              <Tooltip label="Copiar">
                <button type="button">Copiar</button>
              </Tooltip>
            </DialogContent>
          </Dialog>
        </TooltipProvider>,
      ),
    );
    runFrames();
    const trigger = closeButton();
    expect(document.querySelector('[role="tooltip"]')).not.toBeNull();
    act(() =>
      trigger.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      ),
    );
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.activeElement).toBe(trigger);

    act(() =>
      trigger.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      ),
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('devuelve el foco también si se desmonta abierto', () => {
    act(() => root.render(<BornOpen />));
    runFrames();
    expect(document.activeElement).not.toBe(opener);
    act(() => root.render(null));
    expect(document.activeElement).toBe(opener);
  });
});
