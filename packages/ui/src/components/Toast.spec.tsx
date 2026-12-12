/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Dialog, DialogContent, DialogTitle } from './Dialog';
import { Toast, ToastRegion, useToast, type ToastOptions } from './Toast';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let emit: ReturnType<typeof useToast>;

function Probe() {
  emit = useToast();
  return null;
}

const region = () => document.querySelector<HTMLElement>('[aria-live="polite"]');
const toasts = () => Array.from(region()?.children ?? []) as HTMLElement[];
const show = (options: ToastOptions) => act(() => void emit.toast(options));
const advance = (ms: number) => act(() => void jest.advanceTimersByTime(ms));

beforeEach(() => {
  jest.useFakeTimers();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root.render(
      <>
        <Probe />
        <ToastRegion />
      </>,
    ),
  );
});

afterEach(() => {
  clearAll(); // el almacén es del módulo: se vacía entre pruebas
  act(() => root.unmount());
  container.remove();
  jest.useRealTimers();
});

function clearAll() {
  act(() => {
    for (let id = 1; id < 200; id += 1) emit.dismiss(id);
  });
}

describe('ToastRegion (§3.4)', () => {
  it('está siempre en el árbol: aria-live polite, sin role y vacía sin avisos', () => {
    const live = region();
    expect(live).not.toBeNull();
    expect(live?.hasAttribute('role')).toBe(false);
    expect(live?.parentElement).toBe(document.body);
    expect(live?.children).toHaveLength(0);
    expect(live?.className).toContain('z-(--z-toast)');
    expect(live?.className).toContain('bottom-[calc(var(--bar-h,0px)+1rem)]');
  });

  it('el toast no lleva role propio (la región es la única fuente de anuncio)', () => {
    show({ title: 'Factura enviada' });
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]?.hasAttribute('role')).toBe(false);
    expect(toasts()[0]?.textContent).toContain('Factura enviada');
    expect(toasts()[0]?.querySelector('button[aria-label="Cerrar aviso"]')).not.toBeNull();
  });

  it('expira a los 6 s y a los 10 s con «Deshacer»', () => {
    show({ title: 'Listo' });
    show({ title: 'Archivada', onUndo: jest.fn() });
    advance(5_999);
    expect(toasts()).toHaveLength(2);
    advance(1);
    expect(toasts()).toHaveLength(1);
    advance(3_999);
    expect(toasts()).toHaveLength(1);
    advance(1);
    expect(toasts()).toHaveLength(0);
  });

  it('«Deshacer» revierte y cierra el toast', () => {
    const onUndo = jest.fn();
    show({ title: 'Archivada', onUndo });
    const undo = toasts()[0]?.querySelector<HTMLButtonElement>('button:not([aria-label])');
    expect(undo?.textContent).toBe('Deshacer');
    act(() => undo?.click());
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(toasts()).toHaveLength(0);
  });

  it('apila como máximo 3: el cuarto cierra el más antiguo', () => {
    ['A', 'B', 'C', 'D'].forEach((title) => show({ title }));
    expect(toasts().map((toast) => toast.textContent)).toEqual([
      expect.stringContaining('B'),
      expect.stringContaining('C'),
      expect.stringContaining('D'),
    ]);
  });

  it('el cursor encima congela el tiempo restante y al salir sigue con lo que quedaba', () => {
    show({ title: 'Listo' });
    advance(4_000);
    act(() => void toasts()[0]?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
    advance(60_000);
    expect(toasts()).toHaveLength(1);
    act(() => void toasts()[0]?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })));
    advance(1_999);
    expect(toasts()).toHaveLength(1);
    advance(1);
    expect(toasts()).toHaveLength(0);
  });

  it('con una capa modal abierta el temporizador se pausa', () => {
    act(() =>
      root.render(
        <>
          <Probe />
          <ToastRegion />
          <Dialog defaultOpen>
            <DialogContent size="sm">
              <DialogTitle>Capa</DialogTitle>
            </DialogContent>
          </Dialog>
        </>,
      ),
    );
    show({ title: 'Listo' });
    advance(30_000);
    expect(toasts()).toHaveLength(1);
    act(() =>
      root.render(
        <>
          <Probe />
          <ToastRegion />
        </>,
      ),
    );
    advance(6_000);
    expect(toasts()).toHaveLength(0);
  });

  it('el foco vuelve al elemento que lo tenía al crear el toast', () => {
    const origin = document.createElement('button');
    document.body.append(origin);
    origin.focus();
    show({ title: 'Archivada', onUndo: jest.fn() });
    const close = toasts()[0]?.querySelector<HTMLButtonElement>('[aria-label="Cerrar aviso"]');
    act(() => close?.focus());
    act(() => close?.click());
    expect(document.activeElement).toBe(origin);
    origin.remove();
  });

  it('publica --toast-h según haya o no avisos', () => {
    show({ title: 'Listo' });
    expect(document.documentElement.style.getPropertyValue('--toast-h')).toBe('16px');
    clearAll();
    expect(document.documentElement.style.getPropertyValue('--toast-h')).toBe('0px');
  });
});

describe('Toast presentacional', () => {
  it('success y primary llevan su franja; no hay otros tonos', () => {
    const el = document.createElement('div');
    document.body.append(el);
    const local = createRoot(el);
    act(() => local.render(<Toast title="Info" tone="primary" />));
    expect(el.firstElementChild?.className).toContain('border-l-iwana-primary');
    act(() => local.render(<Toast title="Ok" />));
    expect(el.firstElementChild?.className).toContain('border-l-success-500');
    expect(el.firstElementChild?.className).toContain('rounded-2xl');
    act(() => local.unmount());
    el.remove();
  });
});
