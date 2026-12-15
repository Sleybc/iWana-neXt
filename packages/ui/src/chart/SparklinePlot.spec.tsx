/** @jest-environment jsdom */
import * as React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, jest } from '@jest/globals';

const mockAreaProps: { current: Record<string, unknown> } = { current: {} };

// jsdom no mide: el contenedor responsivo entrega un tamaño fijo para que Recharts dibuje.
jest.mock('recharts', () => {
  const actual = jest.requireActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    Area: (props: Record<string, unknown>) => {
      mockAreaProps.current = props;
      return React.createElement(
        actual.Area as unknown as React.ComponentType<Record<string, unknown>>,
        props,
      );
    },
    ResponsiveContainer: ({
      children,
      height,
    }: {
      children: React.ReactElement<{ width?: number; height?: number }>;
      height?: number;
    }) => React.cloneElement(children, { width: 200, height: height ?? 32 }),
  };
});

import { SparklinePlot } from './index';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function render(data: readonly number[]) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<SparklinePlot data={data} />));
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('SparklinePlot (entrada @iwana/ui/chart, §3.41.8)', () => {
  it('pinta una línea de 2 px, el área y un solo punto final de 6 px en --chart-1', () => {
    const { container, unmount } = render([2, 5, 3, 8]);
    const line = container.querySelector('.recharts-area-curve');
    expect(line?.getAttribute('stroke')).toBe('var(--chart-1)');
    expect(line?.getAttribute('stroke-width')).toBe('2');
    expect(container.querySelector('.recharts-area-area')).not.toBeNull();
    const dots = container.querySelectorAll('circle');
    expect(dots).toHaveLength(1);
    expect(dots[0]?.getAttribute('r')).toBe('3');
    expect(dots[0]?.getAttribute('fill')).toBe('var(--chart-1)');
    unmount();
  });

  it('el área va del 16 % al 0 % de opacidad', () => {
    const { container, unmount } = render([1, 2]);
    const stops = Array.from(container.querySelectorAll('linearGradient stop'));
    expect(stops.map((stop) => stop.getAttribute('stop-opacity'))).toEqual(['0.16', '0']);
    unmount();
  });

  it('sin ejes, rejilla, tooltip ni animación', () => {
    const { container, unmount } = render([1, 4, 2]);
    expect(container.querySelector('.recharts-xAxis, .recharts-yAxis')).toBeNull();
    expect(container.querySelector('.recharts-cartesian-grid')).toBeNull();
    expect(container.querySelector('.recharts-tooltip-wrapper')).toBeNull();
    // Sin animación también cubre `prefers-reduced-motion` (§3.5bis).
    expect(mockAreaProps.current['isAnimationActive']).toBe(false);
    unmount();
  });

  it('el eje Y sin base en cero: el mínimo de la serie no queda pegado al borde', () => {
    // Serie alta y casi plana: con base en cero la línea quedaría arriba y aplastada.
    const { container, unmount } = render([1000, 1010]);
    const path = container.querySelector('.recharts-area-curve')?.getAttribute('d') ?? '';
    const ys = Array.from(path.matchAll(/[ML]\s*[\d.]+[ ,]([\d.]+)/g)).map((m) => Number(m[1]));
    expect(ys).toHaveLength(2);
    expect(Math.abs(ys[0]! - ys[1]!)).toBeGreaterThan(15);
    unmount();
  });
});
