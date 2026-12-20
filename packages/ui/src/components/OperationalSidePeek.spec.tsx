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
    // §2.3: el side peek es capa superior y lleva `overlay`; `soft` es de la superficie en reposo y en oscuro es nula.
    expect(dialog?.className).toContain('shadow-iwana-overlay');
    expect(dialog?.className).not.toContain('shadow-iwana-soft');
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

  it('size: sin valor 32 rem; wide y lg (v2.39) 48 rem; xl (v2.42, §3.41.12) 48 rem desde md y 56 rem desde lg', () => {
    const panelClass = (size?: 'default' | 'wide' | 'lg' | 'xl') => {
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
    // §3.41.12 y CA 4 de la ficha (mod05, :220): 768 px bajo `lg`, 896 px desde `lg`.
    expect(panelClass('xl')).toContain('md:max-w-[48rem]');
    expect(panelClass('xl')).toContain('lg:max-w-[56rem]');
    expect(panelClass('xl')).not.toContain('md:max-w-[56rem]');
    expect(panelClass('lg')).not.toContain('lg:max-w-[56rem]');
    expect(panelClass('wide')).not.toContain('lg:max-w-[56rem]');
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
