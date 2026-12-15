/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { Disclosure } from './Disclosure';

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

const details = () => container.querySelector('details') as HTMLDetailsElement;
const summary = () => container.querySelector('summary') as HTMLElement;

describe('Disclosure (§3.41.4)', () => {
  it('es un details nativo cerrado por defecto con summary, descripción y contenido', () => {
    act(() =>
      root.render(
        <Disclosure summary="Agregar observaciones" description="Notas internas.">
          <p>Contenido</p>
        </Disclosure>,
      ),
    );
    expect(details().open).toBe(false);
    expect(summary().textContent).toBe('Agregar observacionesNotas internas.');
    expect(details().textContent).toContain('Contenido');
  });

  it('defaultOpen lo abre y el estado lo lleva el navegador (sin open controlado)', () => {
    act(() =>
      root.render(
        <Disclosure summary="Requisitos" defaultOpen>
          <p>Texto</p>
        </Disclosure>,
      ),
    );
    expect(details().open).toBe(true);
  });

  it('CA-1: el chevron gira con el estado abierto (group-open) y respeta motion-reduce', () => {
    act(() =>
      root.render(
        <Disclosure summary="Requisitos">
          <p>Texto</p>
        </Disclosure>,
      ),
    );
    const chevron = summary().querySelector('svg');
    expect(details().className).toContain('group');
    expect(chevron?.getAttribute('class')).toContain('group-open:rotate-180');
    expect(chevron?.getAttribute('class')).toContain('motion-reduce:transition-none');
    expect(chevron?.getAttribute('aria-hidden')).toBe('true');
    expect(chevron?.getAttribute('class')).toContain('size-4');
  });

  it('CA-2 y CA-4: foco visible en el summary, 44 px con puntero grueso y sin desborde', () => {
    act(() =>
      root.render(
        <Disclosure summary="Requisitos">
          <p>Texto</p>
        </Disclosure>,
      ),
    );
    expect(summary().className).toContain('focus-visible:ring-focus');
    expect(summary().className).toContain('pointer-coarse:min-h-11');
    expect(summary().firstElementChild?.className).toContain('min-w-0');
  });

  it('boxed lleva caja de §3.41.4 y plain no', () => {
    act(() =>
      root.render(
        <>
          <Disclosure summary="Caja">
            <p>a</p>
          </Disclosure>
          <Disclosure summary="Enlace" variant="plain">
            <p>b</p>
          </Disclosure>
        </>,
      ),
    );
    const [boxed, plain] = Array.from(container.querySelectorAll('details'));
    expect(boxed?.className).toContain('rounded-2xl border border-line p-4');
    expect(plain?.className).not.toContain('border');
    expect(plain?.querySelector('summary > span > span')?.className).toContain(
      'text-iwana-primary',
    );
  });

  it('el título es neutral-800 semibold y la descripción neutral-700 (AA)', () => {
    act(() =>
      root.render(
        <Disclosure summary="Título" description="Detalle">
          <p>a</p>
        </Disclosure>,
      ),
    );
    const [title, description] = Array.from(summary().querySelectorAll('summary > span > span'));
    expect(title?.className).toContain('font-semibold');
    expect(title?.className).toContain('text-iwana-neutral-800');
    expect(description?.className).toContain('text-iwana-neutral-700');
  });
});
