/** @jest-environment jsdom */
import { createRef, useState } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { Textarea, type TextareaProps } from './Textarea';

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

const render = (ui: React.ReactElement) => act(() => root.render(ui));
const area = () => container.querySelector('textarea') as HTMLTextAreaElement;
const byId = (id: string) => container.querySelector(`[id="${id}"]`);

describe('Textarea', () => {
  it('enlaza el label con el control', () => {
    render(<Textarea id="t" label="Motivo" requiredIndicator />);
    const label = container.querySelector('label') as HTMLLabelElement;
    expect(label.htmlFor).toBe('t');
    expect(label.textContent).toBe('Motivo*');
    expect(label.querySelector('[aria-hidden="true"]')?.textContent).toBe('*');
    expect(area().rows).toBe(3);
  });

  it('con error marca aria-invalid y apunta al mensaje con role alert', () => {
    render(<Textarea id="t" label="Motivo" error="Obligatorio" />);
    expect(area().getAttribute('aria-invalid')).toBe('true');
    expect(byId('t-error')?.getAttribute('role')).toBe('alert');
    expect(area().getAttribute('aria-describedby')).toBe('t-error');
  });

  it('sin error no hay aria-invalid y la ayuda se oculta cuando hay error', () => {
    render(<Textarea id="t" helperText="Ayuda" />);
    expect(area().hasAttribute('aria-invalid')).toBe(false);
    expect(area().getAttribute('aria-describedby')).toBe('t-helper');
    render(<Textarea id="t" helperText="Ayuda" error="Falla" />);
    expect(byId('t-helper')).toBeNull();
    expect(area().getAttribute('aria-describedby')).toBe('t-error');
  });

  it('fusiona aria-describedby del consumidor sin perder el interno ni duplicar', () => {
    render(<Textarea id="t" error="x" aria-describedby="otro t-error" />);
    expect(area().getAttribute('aria-describedby')).toBe('t-error otro');
  });

  it('cuenta caracteres de un campo controlado y marca el límite', () => {
    function Controlled() {
      const [value, setValue] = useState('abc');
      return (
        <Textarea
          id="t"
          showCount
          maxLength={5}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      );
    }
    render(<Controlled />);
    const count = byId('t-count') as HTMLElement;
    expect(count.textContent).toBe('3/5 caracteres');
    expect(count.getAttribute('aria-live')).toBe('polite');
    expect(area().getAttribute('aria-describedby')).toBe('t-count');
    expect(count.className).not.toContain('text-iwana-error-700');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    act(() => {
      setter?.call(area(), 'abcde');
      area().dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(byId('t-count')?.textContent).toBe('5/5 caracteres');
    expect(byId('t-count')?.className).toContain('text-iwana-error-700');
  });

  it('cuenta caracteres de un campo no controlado desde defaultValue y onInput', () => {
    render(<Textarea id="t" showCount maxLength={10} defaultValue="hola" />);
    expect(byId('t-count')?.textContent).toBe('4/10 caracteres');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    act(() => {
      setter?.call(area(), 'hola mundo');
      area().dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(byId('t-count')?.textContent).toBe('10/10 caracteres');
  });

  it('sin maxLength no pinta contador', () => {
    render(<Textarea id="t" showCount />);
    expect(byId('t-count')).toBeNull();
    expect(area().hasAttribute('aria-describedby')).toBe(false);
  });

  it('disabled no es enfocable, readOnly sí, y ambos exponen su atributo', () => {
    const props: TextareaProps = { id: 't' };
    render(<Textarea {...props} disabled />);
    act(() => area().focus());
    expect(area().disabled).toBe(true);
    expect(document.activeElement).not.toBe(area());
    render(<Textarea {...props} readOnly />);
    act(() => area().focus());
    expect(area().readOnly).toBe(true);
    expect(document.activeElement).toBe(area());
  });

  it('entrega el ref al textarea', () => {
    const ref = createRef<HTMLTextAreaElement>();
    render(<Textarea ref={ref} />);
    expect(ref.current).toBe(area());
  });
});
