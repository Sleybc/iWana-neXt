/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { useMediaQuery } from './use-media-query';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Listener = () => void;

let container: HTMLDivElement;
let root: Root;
const original = window.matchMedia;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: original,
  });
});

function Probe({ query, snapshot }: { query: string; snapshot: boolean }) {
  return <span data-testid="valor">{String(useMediaQuery(query, snapshot))}</span>;
}

const valor = () => container.querySelector('[data-testid="valor"]')?.textContent;

function mockMatchMedia(initial: boolean) {
  const listeners = new Set<Listener>();
  const state = { matches: initial };
  const matchMedia = jest.fn((query: string) => ({
    get matches() {
      return state.matches;
    },
    media: query,
    addEventListener: (_: string, listener: Listener) => listeners.add(listener),
    removeEventListener: (_: string, listener: Listener) => listeners.delete(listener),
  }));
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: matchMedia,
  });
  return {
    matchMedia,
    listeners,
    set(next: boolean) {
      state.matches = next;
      act(() => listeners.forEach((listener) => listener()));
    },
  };
}

describe('useMediaQuery (contrato DS §3.41.13, fila 20)', () => {
  it('devuelve la coincidencia de la consulta y reacciona a sus cambios', () => {
    const media = mockMatchMedia(false);
    act(() => root.render(<Probe query="(min-width: 768px)" snapshot />));

    expect(valor()).toBe('false');
    expect(media.matchMedia).toHaveBeenCalledWith('(min-width: 768px)');

    media.set(true);
    expect(valor()).toBe('true');
  });

  it('sin matchMedia el valor es el serverSnapshot que pasa quien llama', () => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: undefined,
    });

    act(() => root.render(<Probe query="(min-width: 768px)" snapshot />));
    expect(valor()).toBe('true');

    act(() => root.render(<Probe query="(min-width: 768px)" snapshot={false} />));
    expect(valor()).toBe('false');
  });

  it('deja de escuchar al desmontar y al cambiar la consulta', () => {
    const media = mockMatchMedia(true);
    act(() => root.render(<Probe query="(min-width: 1024px)" snapshot />));
    expect(media.listeners.size).toBe(1);

    act(() => root.render(<Probe query="(min-width: 768px)" snapshot />));
    expect(media.listeners.size).toBe(1);

    act(() => root.unmount());
    expect(media.listeners.size).toBe(0);
    root = createRoot(container);
  });
});
