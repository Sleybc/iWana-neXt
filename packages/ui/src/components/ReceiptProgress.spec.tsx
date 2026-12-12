/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { ReceiptProgress, type ReceiptProgressProps } from './ReceiptProgress';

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

const mount = (props: Partial<ReceiptProgressProps> = {}) =>
  act(() =>
    root.render(
      <ReceiptProgress
        received={6}
        ordered={10}
        label="Recepción de la orden 2026-0141"
        {...props}
      />,
    ),
  );

const bar = () => container.querySelector('[role="progressbar"]') as HTMLElement;

describe('ReceiptProgress (contrato DS §3.39)', () => {
  it('parcial: progressbar con rango, valor, texto y nombre del objeto', () => {
    mount();
    expect(bar().getAttribute('aria-label')).toBe('Recepción de la orden 2026-0141');
    expect(bar().getAttribute('aria-valuemin')).toBe('0');
    expect(bar().getAttribute('aria-valuemax')).toBe('10');
    expect(bar().getAttribute('aria-valuenow')).toBe('6');
    expect(bar().getAttribute('aria-valuetext')).toBe('6 de 10 unidades');
    expect(container.textContent).toBe('6 de 10');
    expect((bar().firstElementChild as HTMLElement).style.width).toBe('60%');
  });

  it('el texto «N de M» no se parte en dos líneas', () => {
    mount();
    expect(container.querySelector('span[aria-hidden="true"]')?.className).toContain(
      'whitespace-nowrap',
    );
  });

  it('el texto visible no se repite al lector: lo dice aria-valuetext', () => {
    mount();
    expect(container.querySelector('span[aria-hidden="true"]')?.textContent).toBe('6 de 10');
  });

  it('completo y en cero siguen siendo barra; una unidad va en singular', () => {
    mount({ received: 10 });
    expect(bar().getAttribute('aria-valuetext')).toBe('10 de 10 unidades');
    expect((bar().firstElementChild as HTMLElement).style.width).toBe('100%');
    mount({ received: 0 });
    expect(bar().getAttribute('aria-valuenow')).toBe('0');
    expect((bar().firstElementChild as HTMLElement).style.width).toBe('0%');
    mount({ received: 1, ordered: 1 });
    expect(bar().getAttribute('aria-valuetext')).toBe('1 de 1 unidad');
  });

  it('acota lo recibido al rango de lo pedido', () => {
    mount({ received: 14 });
    expect(bar().getAttribute('aria-valuenow')).toBe('10');
    mount({ received: -2 });
    expect(bar().getAttribute('aria-valuenow')).toBe('0');
  });

  it('sin recepción: texto «Sin recepción» y ninguna barra vacía', () => {
    mount({ received: null });
    expect(container.textContent).toBe('Sin recepción');
    expect(bar()).toBeNull();
  });

  it('pista con borde line-control y relleno sólido, sin degradado ni hex', () => {
    mount();
    expect(bar().className).toContain('border-line-control');
    expect(bar().className).toContain('bg-iwana-neutral-200');
    expect(bar().className).toContain('dark:bg-dark-surface-4');
    expect(bar().className).toContain('h-2.5');
    expect(bar().className).toContain('w-24');
    const fill = (bar().firstElementChild as HTMLElement).className;
    expect(fill).toContain('bg-iwana-primary-700');
    expect(fill).toContain('dark:bg-iwana-primary-300');
    expect(`${bar().className} ${fill}`).not.toMatch(/gradient|linear|#[0-9a-f]{3,6}/i);
  });
});
