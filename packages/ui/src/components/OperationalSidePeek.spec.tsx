/** @jest-environment jsdom */
import { act, createRef } from 'react';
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

  it('size: sin valor 32 rem; wide y lg (v2.39, borrador) 48 rem', () => {
    const panelClass = (size?: 'default' | 'wide' | 'lg') => {
      act(() =>
        root.render(
          <OperationalSidePeek
            open
            onOpenChange={() => undefined}
            title="Ficha"
            {...(size ? { size } : {})}
          >
            <p>Contenido</p>
          </OperationalSidePeek>,
        ),
      );
      return document.querySelector('[role="dialog"]')?.className ?? '';
    };
    expect(panelClass()).not.toContain('max-w-[48rem]');
    expect(panelClass('default')).not.toContain('max-w-[48rem]');
    expect(panelClass('wide')).toContain('md:max-w-[48rem]');
    expect(panelClass('lg')).toContain('md:max-w-[48rem]');
  });
});

describe('OperationalSidePeek titleRef (v2.39, D)', () => {
  const peek = (titleRef?: React.Ref<HTMLHeadingElement>) =>
    act(() =>
      root.render(
        <OperationalSidePeek
          open
          onOpenChange={() => undefined}
          title="Ficha"
          {...(titleRef ? { titleRef } : {})}
        >
          <p>Contenido</p>
        </OperationalSidePeek>,
      ),
    );

  it('expone el h2 y le pone tabIndex -1 solo cuando se pasa titleRef', () => {
    const ref = createRef<HTMLHeadingElement>();
    peek(ref);
    const h2 = document.querySelector('h2') as HTMLHeadingElement;
    expect(ref.current).toBe(h2);
    expect(h2.getAttribute('tabindex')).toBe('-1');
  });

  it('sin titleRef el h2 no es enfocable', () => {
    peek();
    expect(document.querySelector('h2')?.hasAttribute('tabindex')).toBe(false);
  });
});
