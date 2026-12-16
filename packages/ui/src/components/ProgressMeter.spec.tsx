/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { MetricCard } from './MetricCard';
import { ProgressMeter } from './ProgressMeter';
import { PulseStrip } from './PulseStrip';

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

describe('ProgressMeter', () => {
  it('por defecto muestra rótulo, porcentaje y barra', () => {
    act(() => root.render(<ProgressMeter value={81} label="De lo facturado" />));
    expect(container.textContent).toContain('De lo facturado');
    expect(container.textContent).toContain('81%');
    const bar = container.querySelector('progress');
    expect(bar?.getAttribute('aria-label')).toBe('De lo facturado: 81%');
    expect(bar?.getAttribute('value')).toBe('81');
  });

  it('compact: solo la barra, con el mismo nombre accesible y el valor recortado a 0–100', () => {
    act(() =>
      root.render(
        <ProgressMeter compact value={130} label="Recaudo" ariaLabel="Recaudo del mes" />,
      ),
    );
    const bar = container.querySelector('progress');
    expect(bar?.getAttribute('aria-label')).toBe('Recaudo del mes');
    expect(bar?.getAttribute('value')).toBe('100');
    expect(bar?.className).toMatch(/\bh-2\b/);
    expect(container.textContent).toBe('');
  });

  // §3.5bis: el hueco `visual` es flex; sin `w-full` la barra compact colapsa a ~2 px.
  it('compact: el contenedor ocupa todo el ancho dentro del hueco visual de MetricCard y PulseStrip', () => {
    const meter = <ProgressMeter compact value={40} label="Recaudo" />;
    act(() => root.render(<MetricCard label="Recaudo" value="40 %" visual={meter} />));
    expect(container.querySelector('progress')?.parentElement?.className).toMatch(/\bw-full\b/);
    act(() =>
      root.render(
        <PulseStrip
          ariaLabel="Pulso"
          labels={{
            unavailable: 'No disponible',
            noData: 'Sin datos',
            retry: 'Reintentar',
            updating: 'Actualizando',
          }}
          cells={[{ id: 'a', label: 'Recaudo', value: 40, state: 'idle', visual: meter }]}
        />,
      ),
    );
    expect(container.querySelector('progress')?.parentElement?.className).toMatch(/\bw-full\b/);
  });
  // §3.41.14: la sobrecarga de Día usa tono liso y `aria-valuetext`.
  it('tone="error" pinta el relleno liso y valueText llega a aria-valuetext', () => {
    act(() =>
      root.render(
        <ProgressMeter
          compact
          tone="error"
          value={100}
          ariaLabel="Carga"
          valueText="sobre la capacidad"
        />,
      ),
    );
    const bar = container.querySelector('progress');
    expect(bar?.getAttribute('aria-valuetext')).toBe('sobre la capacidad');
    expect(bar?.className).toContain('bg-error-600');
    expect(bar?.className).toContain('dark:[&::-webkit-progress-value]:bg-error-400');
    expect(bar?.className).not.toContain('from-(--chart-1)');
  });
});
