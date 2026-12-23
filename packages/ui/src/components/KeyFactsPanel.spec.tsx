/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { KeyFactsPanel, KeyFactsSection } from './KeyFactsPanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let desktop = true;
let listeners: Array<() => void> = [];

beforeEach(() => {
  desktop = true;
  listeners = [];
  window.matchMedia = ((query: string) => ({
    get matches() {
      return desktop;
    },
    media: query,
    addEventListener: (_: string, listener: () => void) => listeners.push(listener),
    removeEventListener: (_: string, listener: () => void) => {
      listeners = listeners.filter((item) => item !== listener);
    },
  })) as unknown as typeof window.matchMedia;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render() {
  act(() =>
    root.render(
      <KeyFactsPanel
        facts={
          <KeyFactsSection title="Contacto">
            <p>300 000 0001</p>
          </KeyFactsSection>
        }
      >
        <button type="button">Contenido de la pestaña</button>
      </KeyFactsPanel>,
    ),
  );
}

const panel = () => container.querySelector<HTMLElement>('[role="complementary"]')!;
const grid = () => container.firstElementChild!;

describe('KeyFactsPanel (§3.14)', () => {
  it('desde lg: panel con nombre único «Datos clave» como texto, después del contenido, sin botón', () => {
    render();

    expect(panel().getAttribute('aria-labelledby')).toBe(panel().querySelector('h3')!.id);
    expect(panel().querySelector('h3')!.textContent).toBe('Datos clave');
    expect(panel().querySelector('h3 button')).toBeNull();
    expect(grid().lastElementChild).toBe(panel());
    expect(panel().textContent).toContain('300 000 0001');
  });

  it('bajo lg: mueve el mismo nodo antes del contenido y el h3 pasa a ser un botón plegable', () => {
    desktop = false;
    render();
    const node = panel();

    expect(grid().firstElementChild).toBe(node);
    const toggle = node.querySelector('h3 button')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    const body = document.getElementById(toggle.getAttribute('aria-controls')!)!;
    expect(body.getAttribute('data-open')).toBe('false');
    expect(body.className).toContain('data-[open=false]:hidden');

    act(() => (toggle as HTMLButtonElement).click());
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(body.getAttribute('data-open')).toBe('true');
  });

  it('al cruzar a escritorio devuelve el mismo nodo después del contenido', () => {
    desktop = false;
    render();
    const node = panel();
    expect(grid().firstElementChild).toBe(node);

    desktop = true;
    act(() => listeners.forEach((listener) => listener()));

    expect(panel()).toBe(node);
    expect(grid().lastElementChild).toBe(node);
    expect(node.querySelector('h3 button')).toBeNull();
  });

  it('el foco que estaba en el panel sobrevive a moverlo', () => {
    desktop = false;
    render();
    act(() => (panel().querySelector('h3 button') as HTMLButtonElement).click());
    const body = panel().querySelector<HTMLElement>('[data-open]')!;
    const focusable = document.createElement('button');
    body.append(focusable);
    focusable.focus();

    desktop = true;
    act(() => listeners.forEach((listener) => listener()));

    expect(document.activeElement).toBe(focusable);
  });

  it('el contenido de la pestaña no depende del panel y KeyFactsSection lleva un h4', () => {
    render();

    expect(container.textContent).toContain('Contenido de la pestaña');
    expect(panel().querySelector('h4')!.textContent).toBe('Contacto');
  });
});

describe('KeyFactsPanel · nivel del encabezado', () => {
  it('usa h3 por defecto y h2 cuando se pide', () => {
    act(() => root.render(<KeyFactsPanel facts="datos">contenido</KeyFactsPanel>));
    expect(container.querySelector('h3')).not.toBeNull();

    act(() =>
      root.render(
        <KeyFactsPanel facts="datos" headingLevel={2}>
          contenido
        </KeyFactsPanel>,
      ),
    );
    expect(container.querySelector('h2')).not.toBeNull();
    expect(container.querySelector('h3')).toBeNull();
  });
});

describe('KeyFactsPanel · fila a todo el ancho y tarjetas bajo el panel', () => {
  const renderSlots = () =>
    act(() =>
      root.render(
        <KeyFactsPanel
          facts="datos"
          header={<div data-testid="header">pestañas</div>}
          asideExtra={<div data-testid="extra">autorizaciones</div>}
        >
          contenido
        </KeyFactsPanel>,
      ),
    );
  const texts = () => Array.from(grid().children).map((child) => child.textContent);

  it('desde lg: fila, contenido, panel y tarjetas, en ese orden de lectura', () => {
    renderSlots();

    expect(texts()).toEqual([
      'pestañas',
      'contenido',
      expect.stringContaining('datos'),
      'autorizaciones',
    ]);
    expect(grid().children[0]!.className).toContain('lg:col-span-2');
    expect(panel().className).toContain('lg:row-start-2');
    // Fijo, taparía las tarjetas de su columna al desplazar.
    expect(panel().className).not.toContain('lg:sticky');
  });

  it('bajo lg: el panel queda sobre la fila y las tarjetas al final; al ensanchar vuelve', () => {
    desktop = false;
    renderSlots();
    expect(texts()).toEqual([
      expect.stringContaining('datos'),
      'pestañas',
      'contenido',
      'autorizaciones',
    ]);

    desktop = true;
    act(() => listeners.forEach((listener) => listener()));

    expect(texts()).toEqual([
      'pestañas',
      'contenido',
      expect.stringContaining('datos'),
      'autorizaciones',
    ]);
  });
});
