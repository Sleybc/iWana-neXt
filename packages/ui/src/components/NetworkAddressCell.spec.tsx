/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { NetworkAddressCell, type NetworkAddressCellProps } from './NetworkAddressCell';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type AxeResults = { violations: { id: string; nodes: unknown[] }[] };
const { axe: runAxe } = require('jest-axe') as { axe: (node: Element) => Promise<AxeResults> };

let host: HTMLDivElement;
let root: Root;
const originalExec = document.execCommand;
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

function mount(props: NetworkAddressCellProps) {
  act(() => root.render(<NetworkAddressCell {...props} />));
}

function mockClipboard(writeText: () => Promise<void>, exec: () => boolean = () => false) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const execCommand = jest.fn(exec);
  document.execCommand = execCommand as unknown as typeof document.execCommand;
  return execCommand;
}

const button = () => host.querySelector('button') as HTMLButtonElement;
const status = () => host.querySelector('[role="status"]') as HTMLElement;

async function clickCopy() {
  await act(async () => {
    button().dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
  if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
  else delete (navigator as unknown as Record<string, unknown>).clipboard;
  document.execCommand = originalExec;
});

describe('NetworkAddressCell (§3.29, v2.47)', () => {
  it('sin copyLabel es solo texto en mono, sin botón ni aria-label en el valor', () => {
    mount({ value: '203.0.113.11' });

    const value = host.querySelector('span span') as HTMLElement;
    expect(value.textContent).toBe('203.0.113.11');
    expect(value.className).toContain('font-mono');
    expect(value.className).toContain('tabular-nums');
    expect(value.className).toContain('whitespace-nowrap');
    expect(value.className).toContain('select-all');
    expect(value.hasAttribute('aria-label')).toBe(false);
    expect(button()).toBeNull();
  });

  it('con copyLabel el botón se llama «Copiar {qué} {valor}»', () => {
    mount({ value: '192.0.2.0/24', copyLabel: 'red' });

    expect(button().getAttribute('aria-label')).toBe('Copiar red 192.0.2.0/24');
  });

  it('éxito: anuncia «{Qué} copiada.» y se vacía a los 2,2 s', async () => {
    jest.useFakeTimers();
    const writeText = jest.fn(() => Promise.resolve());
    mockClipboard(writeText);
    mount({ value: '203.0.113.11', copyLabel: 'dirección de gestión' });

    await clickCopy();

    expect(writeText).toHaveBeenCalledWith('203.0.113.11');
    expect(status().textContent).toBe('Dirección de gestión copiada.');
    expect(button().getAttribute('aria-label')).toBe('Copiar dirección de gestión 203.0.113.11');
    act(() => {
      jest.advanceTimersByTime(2200);
    });
    expect(status().textContent).toBe('');
  });

  it('si el portapapeles rechaza, usa execCommand antes de avisar', async () => {
    const execCommand = mockClipboard(
      () => Promise.reject(new Error('denegado')),
      () => true,
    );
    mount({ value: '198.51.100.1', copyLabel: 'puerta de enlace' });

    await clickCopy();

    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(status().textContent).toBe('Puerta de enlace copiada.');
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('fallo total: Alert «No pudimos copiar» bajo el valor, sin «copiada» y sin violaciones axe', async () => {
    mockClipboard(() => Promise.reject(new Error('denegado')));
    mount({ value: '203.0.113.11', copyLabel: 'red' });

    await clickCopy();

    const alert = host.querySelector('[role="alert"]') as HTMLElement;
    expect(alert.textContent).toContain('No pudimos copiar');
    expect(alert.textContent).toContain('Selecciona el texto y cópialo manualmente.');
    expect(status().textContent).toBe('');
    let results!: AxeResults;
    await act(async () => {
      results = await runAxe(host);
    });
    expect(results.violations).toEqual([]);
  });
});
