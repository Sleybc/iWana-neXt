/** @jest-environment jsdom */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { CodeField, type CodeFieldProps } from './CodeField';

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

const field = () => container.querySelector<HTMLInputElement>('input')!;

function Harness({ onValueChange, ...props }: Partial<CodeFieldProps>) {
  const [value, setValue] = useState('');
  return (
    <CodeField
      label="Código de verificación"
      value={value}
      onValueChange={(next) => {
        onValueChange?.(next);
        setValue(next);
      }}
      {...props}
    />
  );
}

const type = (text: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(field(), text);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const paste = (text: string) => {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } });
  act(() => {
    field().focus();
    field().dispatchEvent(event);
  });
  return event;
};

describe('CodeField', () => {
  it('es un solo campo numérico con los atributos del contrato y nombre por etiqueta', () => {
    act(() => root.render(<Harness />));

    expect(container.querySelectorAll('input')).toHaveLength(1);
    expect(field().getAttribute('autocomplete')).toBe('one-time-code');
    expect(field().getAttribute('inputmode')).toBe('numeric');
    expect(field().getAttribute('maxlength')).toBe('6');
    expect(field().getAttribute('pattern')).toBe('[0-9]*');
    expect(field().getAttribute('enterkeyhint')).toBe('done');
    expect(container.querySelector('label')?.getAttribute('for')).toBe(field().id);
  });

  it('muestra la ayuda de 6 dígitos y la enlaza al campo', () => {
    act(() => root.render(<Harness />));
    const help = container.querySelector('p');

    expect(help?.textContent).toBe('Son 6 dígitos. Puedes pegarlos con espacios o guiones.');
    expect(field().getAttribute('aria-describedby')).toBe(help?.id);
  });

  it('al escribir conserva solo dígitos y no pasa de 6', () => {
    act(() => root.render(<Harness />));

    type('12a3-4');
    expect(field().value).toBe('1234');
    type('1234567');
    expect(field().value).toBe('123456');
  });

  it.each([
    ['123 456', '123456'],
    ['123-456', '123456'],
    [' 12 34-56 ', '123456'],
  ])('al pegar «%s» deja «%s»', (pasted, expected) => {
    const onValueChange = jest.fn();
    act(() => root.render(<Harness onValueChange={onValueChange} />));

    const event = paste(pasted);
    expect(event.defaultPrevented).toBe(true);
    expect(field().value).toBe(expected);
    expect(onValueChange).toHaveBeenLastCalledWith(expected);
  });

  it('sin value propio funciona como campo no controlado', () => {
    const onValueChange = jest.fn();
    act(() => root.render(<CodeField label="Código" onValueChange={onValueChange} />));

    type('98 76');
    expect(field().value).toBe('9876');
    expect(onValueChange).toHaveBeenLastCalledWith('9876');
  });

  it('error: aria-invalid, mensaje enlazado y sin la ayuda', () => {
    act(() => root.render(<Harness error="El código no es correcto" />));
    const alert = container.querySelector('[role="alert"]');

    expect(field().getAttribute('aria-invalid')).toBe('true');
    expect(alert?.textContent).toContain('El código no es correcto');
    expect(field().getAttribute('aria-describedby')).toBe(alert?.id);
    expect(container.textContent).not.toContain('Puedes pegarlos');
  });

  it('inactivo y con longitud propia', () => {
    act(() => root.render(<Harness disabled length={8} />));

    expect(field().disabled).toBe(true);
    expect(field().getAttribute('maxlength')).toBe('8');
    expect(container.textContent).toContain('Son 8 dígitos.');
  });

  it('centra el texto compensando el espaciado de letras', () => {
    act(() => root.render(<Harness />));

    expect(field().className).toContain('text-center');
    expect(field().className).toContain('tracking-[0.5em]');
    expect(field().className).toContain('indent-[0.5em]');
  });
});
