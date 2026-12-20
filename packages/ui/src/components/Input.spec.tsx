/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { Input } from './Input';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const input = () => container.querySelector('input') as HTMLInputElement;

describe('Input mono (v2.36, §3.2)', () => {
  it('por defecto no usa tipografía monoespaciada', () => {
    act(() => root.render(<Input label="Nombre" />));
    expect(input().className).not.toContain('font-mono');
    expect(input().className).not.toContain('tabular-nums');
  });

  it('con mono suma font-mono y tabular-nums, y no filtra el atributo al DOM', () => {
    act(() => root.render(<Input label="Dirección IP" mono />));
    expect(input().className).toContain('font-mono');
    expect(input().className).toContain('tabular-nums');
    expect(input().hasAttribute('mono')).toBe(false);
  });

  it('className del consumidor se suma sin perder mono', () => {
    act(() => root.render(<Input label="SKU" mono className="uppercase" />));
    expect(input().className).toContain('font-mono');
    expect(input().className).toContain('uppercase');
  });
});

describe('Input size="lg" (v2.39, A, §3.2)', () => {
  it('mide 44 px con cualquier puntero y md no cambia', () => {
    act(() => root.render(<Input label="Nombre" size="lg" />));
    expect(input().className).toMatch(/(?<![:-])h-11\b/);
    expect(input().className).not.toMatch(/(?<![:-])h-10\b/);
    expect(input().className).toContain('pointer-coarse:text-base');
    act(() => root.render(<Input label="Nombre" />));
    expect(input().className).toContain('h-10 pointer-coarse:h-11');
  });
});

describe('Input estilo «Suave» (v2.53, §2.2 y §3.2)', () => {
  it('el borde es line-field y el hover line-field-hover; un solo par sirve a los dos temas', () => {
    act(() => root.render(<Input label="Nombre" />));
    expect(input().className).toContain('border-line-field');
    expect(input().className).toContain('hover:border-line-field-hover');
    expect(input().className).not.toContain('border-line-control');
    expect(input().className).not.toMatch(/dark:(hover:)?border-iwana-neutral/);
  });

  it('con error el borde y el hover son de error; readonly no cambia el borde al pasar el cursor', () => {
    act(() => root.render(<Input label="Nombre" error="Obligatorio" />));
    expect(input().className).toContain('border-error-600');
    expect(input().className).toContain('hover:border-error-600');
    act(() => root.render(<Input label="Nombre" readOnly />));
    expect(input().className).toContain('read-only:hover:border-line-field');
  });
});
