/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { StockLevelBar, StockLevelBarLegend, type StockLevelBarProps } from './StockLevelBar';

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

const mount = (props: Partial<StockLevelBarProps> = {}) =>
  act(() =>
    root.render(
      <StockLevelBar level="ok" available={40} minimum={10} reorderPoint={20} {...props} />,
    ),
  );

const slot = (name: string) => container.querySelector<HTMLElement>(`[data-slot="${name}"]`);
const width = () => Number.parseFloat(slot('fill')?.style.width ?? '0');

describe('StockLevelBar (contrato §3.21)', () => {
  it('cada nivel dice su texto con icono y tono', () => {
    const cases: [StockLevelBarProps['level'], string, string][] = [
      ['out', 'Sin disponible', 'text-error-700'],
      ['below-minimum', 'Bajo mínimo', 'text-error-700'],
      ['below-reorder', 'Por reponer', 'text-warning-700'],
      ['ok', 'Suficiente', 'text-success-700'],
    ];
    for (const [level, label, tone] of cases) {
      mount({ level });
      const badge = Array.from(container.querySelectorAll('span')).find(
        (node) => node.textContent === label,
      ) as HTMLElement;
      expect(badge.className).toContain(tone);
      expect(badge.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('el texto trae el mínimo y el punto de reorden, y la barra queda fuera del lector', () => {
    mount({ minimum: 1500, reorderPoint: 2000.5 });
    expect(container.querySelector('p')?.textContent).toContain('Mín. 1.500 · Reorden 2.000,5');
    expect(slot('track')?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('p')?.getAttribute('aria-hidden')).toBeNull();
  });

  it('no recalcula el nivel: pinta el que recibe aunque las cifras digan otra cosa', () => {
    mount({ level: 'below-minimum', available: 500 });
    expect(container.textContent).toContain('Bajo mínimo');
    expect(slot('fill')?.className).toContain('bg-error-700');
  });

  it('escala a 1,5 veces el punto de reorden y marca mínimo y reorden', () => {
    mount({ available: 15, minimum: 10, reorderPoint: 20 });
    expect(width()).toBeCloseTo(50);
    expect(Number.parseFloat(slot('mark-minimum')!.style.left)).toBeCloseTo(33.33, 1);
    expect(Number.parseFloat(slot('mark-reorder')!.style.left)).toBeCloseTo(66.67, 1);
  });

  it('con un disponible por encima de la escala, la amplía y el relleno no llega al borde', () => {
    mount({ available: 100 });
    expect(width()).toBeCloseTo(100 / 1.05);
  });

  it('sin disponible no dibuja relleno; sin umbrales no dibuja marcas', () => {
    mount({ level: 'out', available: 0 });
    expect(slot('fill')).toBeNull();
    mount({ available: 0, minimum: 0, reorderPoint: 0 });
    expect(slot('mark-minimum')).toBeNull();
    expect(slot('mark-reorder')).toBeNull();
  });

  it('las marcas llevan halo en claro y oscuro, y la de reorden se distingue con un punto', () => {
    mount();
    for (const name of ['mark-minimum', 'mark-reorder']) {
      expect(slot(name)?.className).toContain('ring-white');
      expect(slot(name)?.className).toContain('dark:ring-dark-surface-2');
    }
    expect(slot('mark-reorder')?.childElementCount).toBe(1);
    expect(slot('mark-minimum')?.childElementCount).toBe(0);
  });

  it('la leyenda nombra las dos marcas y sus muestras son decorativas', () => {
    act(() => root.render(<StockLevelBarLegend />));
    expect(container.textContent).toBe('MínimoPunto de reorden');
    expect(container.querySelectorAll('[aria-hidden="true"]')).toHaveLength(2);
  });
});
