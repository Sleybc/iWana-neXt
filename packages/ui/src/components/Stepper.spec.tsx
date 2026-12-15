/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Stepper, type StepperProps } from './Stepper';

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

const steps = [
  { id: 'archivo', label: 'Archivo' },
  { id: 'revision', label: 'Revisión' },
  { id: 'importar', label: 'Importar' },
];

function render(props: Partial<StepperProps> = {}) {
  act(() =>
    root.render(
      <Stepper steps={steps} current="revision" aria-label="Pasos de la importación" {...props} />,
    ),
  );
}

describe('Stepper (§3.41.5)', () => {
  it('CA-1: siempre hay «Paso N de M · nombre» en texto, en un nav con su nombre', () => {
    render();
    expect(container.querySelector('nav')?.getAttribute('aria-label')).toBe(
      'Pasos de la importación',
    );
    expect(container.querySelector('nav > p')?.textContent).toBe('Paso 2 de 3 · Revisión');
    expect(container.querySelector('nav > p')?.className).toContain('tabular-nums');
  });

  it('CA-2: solo el paso actual lleva aria-current="step"', () => {
    render();
    const marked = container.querySelectorAll('[aria-current]');
    expect(marked).toHaveLength(1);
    expect(marked[0]?.tagName).toBe('LI');
    expect(marked[0]?.getAttribute('aria-current')).toBe('step');
    expect(marked[0]?.textContent).toContain('Revisión');
  });

  it('CA-3: un paso futuro no es clicable ni focusable', () => {
    render({ onStepClick: jest.fn() });
    expect(container.querySelectorAll('button')).toHaveLength(1);
    const future = container.querySelectorAll('li')[2] as HTMLElement;
    expect(future.querySelector('button, a, [tabindex]')).toBeNull();
  });

  it('CA-4: el estado se dice en texto («hecho», «pendiente»), no solo en color', () => {
    render();
    const items = Array.from(container.querySelectorAll('li'));
    expect(items[0]?.textContent).toContain('(hecho)');
    expect(items[1]?.textContent).not.toContain('(');
    expect(items[2]?.textContent).toContain('(pendiente)');
  });

  it('un paso hecho es un botón que invoca onStepClick con su id', () => {
    const onStepClick = jest.fn();
    render({ onStepClick });
    const button = container.querySelector('button') as HTMLButtonElement;
    expect(button.textContent).toBe('Archivo(hecho)');
    act(() => button.click());
    expect(onStepClick).toHaveBeenCalledWith('archivo');
  });

  it('sin onStepClick ningún paso es clicable', () => {
    render();
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });

  it('CA-5: el botón del paso hecho mide 44 px con puntero grueso', () => {
    render({ onStepClick: jest.fn() });
    const button = container.querySelector('button');
    expect(button?.className).toContain('pointer-coarse:min-h-11');
    expect(button?.className).toContain('pointer-coarse:min-w-11');
    expect(button?.className).toContain('focus-visible:ring-focus');
  });

  it('CA-6: bajo sm solo se ven los círculos; el nombre sigue en el texto y para el lector', () => {
    render();
    const names = Array.from(container.querySelectorAll('li > span > span:nth-child(2)'));
    expect(names).toHaveLength(3);
    expect(names.every((name) => name.className.includes('max-sm:sr-only'))).toBe(true);
  });

  it('receta: círculo size-7; actual iwana-primary con texto blanco y sombra activa; futuro con borde line-control', () => {
    render();
    const circles = Array.from(container.querySelectorAll('li [aria-hidden="true"].size-7'));
    expect(circles[0]?.className).toContain('bg-iwana-primary-100');
    expect(circles[1]?.className).toContain('bg-iwana-primary text-white shadow-iwana-active');
    expect(circles[2]?.className).toContain('border-line-control');
    expect(container.querySelectorAll('li > span[aria-hidden="true"].h-px')).toHaveLength(2);
  });
});
