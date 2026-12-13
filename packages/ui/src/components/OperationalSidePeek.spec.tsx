/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { OperationalSidePeek } from './OperationalSidePeek';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
  jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.restoreAllMocks();
});

describe('OperationalSidePeek: contenedor accesible', () => {
  it('el panel es un div con role="dialog" y no un aside (axe aria-allowed-role)', () => {
    act(() =>
      root.render(
        <OperationalSidePeek open onOpenChange={() => undefined} title="Ficha" footer={<p>Pie</p>}>
          <p>Contenido</p>
        </OperationalSidePeek>,
      ),
    );
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.tagName).toBe('DIV');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(document.querySelector('aside')).toBeNull();
  });

  it('la cabecera y el pie no son landmarks banner ni contentinfo', () => {
    act(() =>
      root.render(
        <OperationalSidePeek open onOpenChange={() => undefined} title="Ficha" footer={<p>Pie</p>}>
          <p>Contenido</p>
        </OperationalSidePeek>,
      ),
    );
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.querySelector('header, footer')).toBeNull();
  });
});
