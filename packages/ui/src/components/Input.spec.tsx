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
