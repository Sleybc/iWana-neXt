/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { pressKey } from '../lib/keyboard-testing';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from './Dialog';
import { InfoHint } from './InfoHint';
import { OperationalSidePeek } from './OperationalSidePeek';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let frames: Map<number, FrameRequestCallback>;

const runFrames = () =>
  act(() => {
    const pending = Array.from(frames.values());
    frames.clear();
    pending.forEach((callback) => callback(0));
  });
const trigger = () =>
  document.querySelector<HTMLButtonElement>('button[aria-label="Más información"]')!;
const hint = () =>
  document.querySelector<HTMLElement>('[role="dialog"][aria-label="Más información"]');

beforeEach(() => {
  frames = new Map();
  let frameId = 0;
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  jest.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => void frames.delete(id));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.restoreAllMocks();
});

describe('InfoHint (contrato DS §3.41.11)', () => {
  it('CA-1: es un botón real que abre con clic y cierra con Escape', () => {
    act(() => root.render(<InfoHint label="Más información">Explicación del campo</InfoHint>));

    expect(trigger().tagName).toBe('BUTTON');
    expect(trigger().type).toBe('button');
    expect(hint()).toBeNull();

    act(() => trigger().click());
    expect(hint()?.textContent).toBe('Explicación del campo');

    trigger().focus();
    pressKey('Escape', { target: hint() });
    expect(hint()).toBeNull();
  });

  it('CA-2: el disparador de solo icono mide 44 px con puntero grueso (min-h-11 min-w-11)', () => {
    act(() => root.render(<InfoHint label="Más información">Texto</InfoHint>));

    expect(trigger().className).toContain('min-h-11');
    expect(trigger().className).toContain('min-w-11');
    expect(trigger().querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('con text el disparador muestra el texto junto al icono', () => {
    act(() =>
      root.render(
        <InfoHint label="Más información" text="¿Qué es?">
          Texto
        </InfoHint>,
      ),
    );

    expect(trigger().textContent).toBe('¿Qué es?');
    expect(trigger().className).toContain('px-2');
  });

  it('acepta un disparador propio y le pone el nombre accesible', () => {
    act(() =>
      root.render(
        <InfoHint label="Más información" trigger={<button type="button">Ver</button>}>
          Texto
        </InfoHint>,
      ),
    );

    expect(trigger().textContent).toBe('Ver');
    act(() => trigger().click());
    expect(hint()).not.toBeNull();
  });

  it('CA-4: el contenido parte las palabras largas y no pasa del ancho del viewport', () => {
    act(() => root.render(<InfoHint label="Más información">Texto</InfoHint>));
    act(() => trigger().click());

    expect(hint()?.className).toContain('[overflow-wrap:anywhere]');
    expect(hint()?.className).toContain('max-w-[calc(100vw-1rem)]');
    expect(hint()?.className).toContain('bg-iwana-primary');
    expect(hint()?.className).toContain('text-white');
    expect(hint()?.className).toContain('dark:bg-iwana-neutral-50');
    expect(hint()?.className).toContain('dark:text-iwana-primary');
  });

  it('un clic dentro no se propaga a la fila o tarjeta que lo contiene', () => {
    const onRowClick = jest.fn();
    act(() =>
      root.render(
        <div onClick={onRowClick}>
          <InfoHint label="Más información">Texto</InfoHint>
        </div>,
      ),
    );

    act(() => trigger().click());
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('CA-3: dentro de un diálogo modal el contenido se monta en la capa y no en body', () => {
    act(() =>
      root.render(
        <Dialog defaultOpen>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Datos</DialogTitle>
            </DialogHeader>
            <InfoHint label="Más información">Explicación del campo</InfoHint>
          </DialogContent>
        </Dialog>,
      ),
    );
    runFrames();

    act(() => trigger().click());

    const capa = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
    expect(capa).not.toBeNull();
    expect(hint()).not.toBeNull();
    expect(capa?.contains(hint())).toBe(true);
  });

  it('CA-3: lo mismo dentro de un panel lateral', () => {
    act(() =>
      root.render(
        <OperationalSidePeek open onOpenChange={() => undefined} title="Detalle">
          <InfoHint label="Más información">Explicación del campo</InfoHint>
        </OperationalSidePeek>,
      ),
    );
    runFrames();

    act(() => trigger().click());

    const capa = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
    expect(capa?.contains(hint())).toBe(true);
  });
});
