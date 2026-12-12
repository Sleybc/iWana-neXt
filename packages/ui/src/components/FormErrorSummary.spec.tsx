/** @jest-environment jsdom */
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { FormErrorSummary, type FormErrorSummaryItem } from './FormErrorSummary';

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

const errors: FormErrorSummaryItem[] = [
  { fieldId: 'nombre', label: 'Nombre', message: 'Escribe el nombre.' },
  { fieldId: 'correo', label: 'Correo', message: 'Escribe un correo válido.' },
];

function render(list: FormErrorSummaryItem[], attempted = true, ref?: React.Ref<HTMLDivElement>) {
  act(() =>
    root.render(
      <form>
        <FormErrorSummary errors={list} attempted={attempted} ref={ref} />
        <input id="nombre" />
        <input id="correo" />
      </form>,
    ),
  );
}

const summary = () => container.querySelector<HTMLElement>('[aria-labelledby]')!;

describe('FormErrorSummary (§3.13)', () => {
  it('es un group con nombre (el título) y no un role="alert"; es enfocable por código', () => {
    render(errors);

    expect(summary().getAttribute('role')).toBe('group');
    expect(summary().hasAttribute('hidden')).toBe(false);
    expect(summary().tabIndex).toBe(-1);
    const title = document.getElementById(summary().getAttribute('aria-labelledby')!)!;
    expect(title.textContent).toBe('Hay 2 campos por corregir');
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('lista un enlace por campo con su etiqueta y el mensaje de su error', () => {
    render(errors);

    const items = [...container.querySelectorAll('li')];
    expect(items.map((item) => item.textContent)).toEqual([
      'Nombre: Escribe el nombre.',
      'Correo: Escribe un correo válido.',
    ]);
    expect(items[0]!.querySelector('a')!.getAttribute('href')).toBe('#nombre');
  });

  it('el enlace da el foco al campo y no navega', () => {
    render(errors);

    const link = container.querySelector('a')!;
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    act(() => {
      link.dispatchEvent(event);
    });

    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(document.getElementById('nombre'));
  });

  it('solo aparece tras un intento de envío y con dos o más errores', () => {
    render(errors, false);
    expect(summary().hasAttribute('hidden')).toBe(true);
    expect(summary().querySelector('li')).toBeNull();

    render(errors.slice(0, 1), true);
    expect(summary().hasAttribute('hidden')).toBe(true);
    expect(summary().querySelector('li')).toBeNull();
  });

  it('se recalcula al corregir y mantiene el mismo nodo del resumen', () => {
    const ref = createRef<HTMLDivElement>();
    const three = [...errors, { fieldId: 'doc', label: 'Documento', message: 'Falta.' }];
    render(three, true, ref);
    const node = ref.current!;
    expect(node.querySelector('[id]')!.textContent).toBe('Hay 3 campos por corregir');

    render(errors, true, ref);
    expect(ref.current).toBe(node);
    expect(node.querySelector('[id]')!.textContent).toBe('Hay 2 campos por corregir');
  });

  it('la pantalla puede darle el foco por ref', () => {
    const ref = createRef<HTMLDivElement>();
    render(errors, true, ref);

    act(() => ref.current!.focus());

    expect(document.activeElement).toBe(ref.current);
  });
});
