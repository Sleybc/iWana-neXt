/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { FormField } from './FormField';
import { Input } from './Input';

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

describe('FormField labelAdornment (§3.2, v2.38 d.5)', () => {
  it('el adorno va junto a la etiqueta y fuera del <label>: el nombre accesible no cambia', () => {
    act(() =>
      root.render(
        <FormField
          label="Impuesto"
          labelAdornment={
            <button type="button" aria-label="Ayuda de impuesto">
              ?
            </button>
          }
        >
          <Input />
        </FormField>,
      ),
    );
    const label = container.querySelector('label')!;
    const help = container.querySelector('button')!;
    const input = container.querySelector('input')!;

    expect(label.contains(help)).toBe(false);
    expect(label.textContent).toBe('Impuesto');
    expect(help.parentElement).toBe(label.parentElement);
    expect(help.parentElement!.className).toContain('inline-flex items-center gap-1');
    expect(label.getAttribute('for')).toBe(input.id);
  });

  it('sin adorno la etiqueta es hija directa del campo, como antes', () => {
    act(() =>
      root.render(
        <FormField label="Impuesto">
          <Input />
        </FormField>,
      ),
    );
    const label = container.querySelector('label')!;
    expect(label.parentElement!.className).toContain('flex-col');
  });
});
