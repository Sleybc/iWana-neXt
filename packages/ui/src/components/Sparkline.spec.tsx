/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Sparkline, hasSeriesVariation, type SparklinePlotProps } from './Sparkline';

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

function StubPlot({ data }: SparklinePlotProps) {
  return <svg data-testid="stub-plot" data-points={data.length} />;
}

const rootEl = () => container.firstElementChild as HTMLElement;

describe('hasSeriesVariation (§3.41.8)', () => {
  it('exige al menos dos puntos y dos valores distintos', () => {
    expect(hasSeriesVariation([])).toBe(false);
    expect(hasSeriesVariation([4])).toBe(false);
    expect(hasSeriesVariation([0, 0, 0])).toBe(false);
    expect(hasSeriesVariation([3, 3, 3])).toBe(false);
    expect(hasSeriesVariation([0, 1])).toBe(true);
    expect(hasSeriesVariation([2, 5, 2])).toBe(true);
  });
});

describe('Sparkline (§3.41.8)', () => {
  it('CA-1: con dos o más puntos distintos entrega la serie al trazo', () => {
    act(() => root.render(<Sparkline data={[1, 3, 2]} Plot={StubPlot} />));
    expect(container.querySelector('[data-testid="stub-plot"]')?.getAttribute('data-points')).toBe(
      '3',
    );
    expect(container.textContent).toBe('');
  });

  it('CA-2: serie plana o en cero no dibuja y dice «Sin movimiento en el periodo»', () => {
    for (const data of [
      [2, 2, 2],
      [0, 0, 0, 0],
    ]) {
      act(() => root.render(<Sparkline data={data} Plot={StubPlot} />));
      expect(container.querySelector('[data-testid="stub-plot"]')).toBeNull();
      expect(container.textContent).toBe('Sin movimiento en el periodo');
    }
  });

  it('CA-2: menos de dos puntos no dibuja y dice «Sin historial suficiente»', () => {
    for (const data of [[], [5]]) {
      act(() => root.render(<Sparkline data={data} Plot={StubPlot} />));
      expect(container.querySelector('[data-testid="stub-plot"]')).toBeNull();
      expect(container.textContent).toBe('Sin historial suficiente');
    }
  });

  it('CA-3 y CA-4: aria-hidden y alto de 32 px reservado en trazo y en texto', () => {
    for (const data of [[1, 2, 3], [1, 1], [9]]) {
      act(() => root.render(<Sparkline data={data} Plot={StubPlot} />));
      expect(rootEl().getAttribute('aria-hidden')).toBe('true');
      expect(rootEl().className).toContain('h-8');
      expect(rootEl().className).toContain('w-full');
    }
  });

  it('CA-5: sin tabla, leyenda ni tooltip: solo el hueco y el trazo', () => {
    act(() => root.render(<Sparkline data={[1, 3, 2]} Plot={StubPlot} />));
    expect(container.querySelector('table, ul, [role="tooltip"], [role="img"]')).toBeNull();
  });

  it('un trazo que falla (chunk caído) deja el hueco vacío y no rompe la tarjeta', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    function BrokenPlot(): never {
      throw new Error('ChunkLoadError');
    }
    act(() => root.render(<Sparkline data={[1, 3, 2]} Plot={BrokenPlot} />));
    expect(rootEl().className).toContain('h-8');
    expect(rootEl().childElementCount).toBe(0);
    consoleError.mockRestore();
  });
});
